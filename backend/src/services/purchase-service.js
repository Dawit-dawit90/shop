const { pool } = require('../config/database');
const createHttpError = require('../http-error');
const {
  paginationMetadata,
  parsePagination,
  totalRecordsFromRows,
} = require('./pagination');

const MAX_INTEGER = 2147483647;
const PURCHASE_SELECT =
  'SELECT p.purchase_id, p.supplier_id, s.supplier_name, p.user_id, ' +
  'u.username, p.purchase_date, pi.purchase_item_id, pi.product_id, ' +
  'pr.product_name, pi.quantity, pi.unit_cost ' +
  'FROM purchases p ' +
  'JOIN suppliers s ON s.supplier_id = p.supplier_id ' +
  'LEFT JOIN users u ON u.user_id = p.user_id ' +
  'LEFT JOIN purchase_items pi ON pi.purchase_id = p.purchase_id ' +
  'LEFT JOIN products pr ON pr.product_id = pi.product_id ';

function validatePurchaseId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw createHttpError(400, 'Purchase ID must be a positive integer.');
  }

  const purchaseId = Number(value);
  if (!Number.isSafeInteger(purchaseId) || purchaseId > MAX_INTEGER) {
    throw createHttpError(400, 'Purchase ID must be a valid integer.');
  }

  return purchaseId;
}

function validatePurchaseInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw createHttpError(400, 'Purchase details must be an object.');
  }

  return value;
}

function validateSupplierId(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_INTEGER) {
    throw createHttpError(400, 'Supplier ID must be a positive integer.');
  }

  return value;
}

function validateItems(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw createHttpError(400, 'At least one purchase item is required.');
  }

  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw createHttpError(400, 'Each purchase item must be an object.');
    }

    if (
      !Number.isSafeInteger(item.product_id) ||
      item.product_id < 1 ||
      item.product_id > MAX_INTEGER
    ) {
      throw createHttpError(400, 'Product ID must be a positive integer.');
    }

    if (
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > MAX_INTEGER
    ) {
      throw createHttpError(400, 'Quantity must be a positive integer.');
    }

    if (
      typeof item.unit_cost !== 'number' ||
      !Number.isFinite(item.unit_cost) ||
      item.unit_cost < 0 ||
      item.unit_cost > 9999999999.99
    ) {
      throw createHttpError(
        400,
        'Unit cost must be a valid number greater than or equal to zero.'
      );
    }

    return {
      product_id: item.product_id,
      quantity: item.quantity,
      unit_cost: item.unit_cost,
    };
  });
}

function mapPurchaseRows(rows) {
  const purchases = new Map();

  for (const row of rows) {
    let purchase = purchases.get(row.purchase_id);
    if (!purchase) {
      purchase = {
        purchase_id: row.purchase_id,
        supplier_id: row.supplier_id,
        supplier_name: row.supplier_name,
        user_id: row.user_id,
        username: row.username,
        purchase_date: row.purchase_date,
        items: [],
      };
      purchases.set(row.purchase_id, purchase);
    }

    if (row.purchase_item_id !== null) {
      purchase.items.push({
        purchase_item_id: row.purchase_item_id,
        product_id: row.product_id,
        product_name: row.product_name,
        quantity: row.quantity,
        unit_cost: row.unit_cost,
      });
    }
  }

  return [...purchases.values()];
}

async function getPurchases(query) {
  const pagination = parsePagination(query);
  const result = await pool.query(
    'WITH total AS (SELECT COUNT(*) AS total_records FROM purchases), ' +
      'paged AS (' +
      'SELECT purchase_id FROM purchases ' +
      'ORDER BY purchase_date DESC, purchase_id DESC LIMIT $1 OFFSET $2' +
      ') SELECT p.purchase_id, p.supplier_id, s.supplier_name, p.user_id, ' +
      'u.username, p.purchase_date, pi.purchase_item_id, pi.product_id, ' +
      'pr.product_name, pi.quantity, pi.unit_cost, total.total_records ' +
      'FROM total LEFT JOIN paged pg ON TRUE ' +
      'LEFT JOIN purchases p ON p.purchase_id = pg.purchase_id ' +
      'LEFT JOIN suppliers s ON s.supplier_id = p.supplier_id ' +
      'LEFT JOIN users u ON u.user_id = p.user_id ' +
      'LEFT JOIN purchase_items pi ON pi.purchase_id = p.purchase_id ' +
      'LEFT JOIN products pr ON pr.product_id = pi.product_id ' +
      'ORDER BY p.purchase_date DESC, p.purchase_id DESC, pi.purchase_item_id',
    [pagination.limit, pagination.offset]
  );
  const totalRecords = totalRecordsFromRows(result.rows);
  const data = mapPurchaseRows(
    result.rows.filter((row) => row.purchase_id !== null)
  );

  return {
    data,
    pagination: paginationMetadata(totalRecords, pagination),
  };
}

async function getPurchase(id) {
  const purchaseId = validatePurchaseId(id);
  const result = await pool.query(
    `${PURCHASE_SELECT}WHERE p.purchase_id = $1 ORDER BY pi.purchase_item_id`,
    [purchaseId]
  );
  const purchases = mapPurchaseRows(result.rows);

  if (purchases.length === 0) {
    throw createHttpError(404, 'Purchase not found.');
  }

  return purchases[0];
}

async function createPurchase(value, userId) {
  const input = validatePurchaseInput(value);
  const supplierId = validateSupplierId(input.supplier_id);
  const items = validateItems(input.items);
  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query('BEGIN');
    transactionStarted = true;

    const supplierResult = await client.query(
      'SELECT supplier_id FROM suppliers WHERE supplier_id = $1',
      [supplierId]
    );
    if (supplierResult.rows.length === 0) {
      throw createHttpError(400, 'Supplier does not exist.');
    }

    const productIds = [...new Set(items.map((item) => item.product_id))].sort(
      (left, right) => left - right
    );
    const products = new Map();
    for (const productId of productIds) {
      const result = await client.query(
        'SELECT product_id, stock_quantity FROM products ' +
          'WHERE product_id = $1 FOR UPDATE',
        [productId]
      );
      if (result.rows.length === 0) {
        throw createHttpError(400, 'Product does not exist.');
      }

      products.set(productId, result.rows[0]);
    }

    const quantityByProduct = new Map();
    for (const item of items) {
      const totalQuantity =
        (quantityByProduct.get(item.product_id) || 0) + item.quantity;
      if (totalQuantity > MAX_INTEGER) {
        throw createHttpError(400, 'Total product quantity is too large.');
      }
      quantityByProduct.set(item.product_id, totalQuantity);
    }

    for (const [productId, quantity] of quantityByProduct) {
      if (products.get(productId).stock_quantity > MAX_INTEGER - quantity) {
        throw createHttpError(
          400,
          'Product stock quantity would exceed the supported integer range.'
        );
      }
    }

    const purchaseResult = await client.query(
      'INSERT INTO purchases (supplier_id, user_id) VALUES ($1, $2) ' +
        'RETURNING purchase_id',
      [supplierId, userId]
    );
    const purchaseId = purchaseResult.rows[0].purchase_id;

    for (const item of items) {
      await client.query(
        'INSERT INTO purchase_items (purchase_id, product_id, quantity, unit_cost) ' +
          'VALUES ($1, $2, $3, $4)',
        [purchaseId, item.product_id, item.quantity, item.unit_cost]
      );
    }

    for (const [productId, quantity] of quantityByProduct) {
      await client.query(
        'UPDATE products SET stock_quantity = stock_quantity + $1 ' +
          'WHERE product_id = $2',
        [quantity, productId]
      );
    }

    const purchaseRows = await client.query(
      `${PURCHASE_SELECT}WHERE p.purchase_id = $1 ORDER BY pi.purchase_item_id`,
      [purchaseId]
    );
    await client.query('COMMIT');
    transactionStarted = false;

    return mapPurchaseRows(purchaseRows.rows)[0];
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        const code = typeof rollbackError.code === 'string'
          ? rollbackError.code
          : rollbackError.name || 'Error';
        console.error(`Purchase transaction rollback failed (${code}).`);
      }
    }

    if (error.code === '23503') {
      throw createHttpError(400, 'Supplier or product does not exist.');
    }

    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  createPurchase,
  getPurchase,
  getPurchases,
};
