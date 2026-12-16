const { pool } = require('../config/database');
const createHttpError = require('../http-error');
const {
  paginationMetadata,
  parsePagination,
  totalRecordsFromRows,
} = require('./pagination');

const MAX_INTEGER = 2147483647;
const SALE_SELECT =
  'SELECT s.sale_id, s.user_id, u.username, s.sale_date, ' +
  'si.sale_item_id, si.product_id, pr.product_name, si.quantity, si.unit_price ' +
  'FROM sales s ' +
  'LEFT JOIN users u ON u.user_id = s.user_id ' +
  'LEFT JOIN sale_items si ON si.sale_id = s.sale_id ' +
  'LEFT JOIN products pr ON pr.product_id = si.product_id ';

function validateSaleId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw createHttpError(400, 'Sale ID must be a positive integer.');
  }

  const saleId = Number(value);
  if (!Number.isSafeInteger(saleId) || saleId > MAX_INTEGER) {
    throw createHttpError(400, 'Sale ID must be a valid integer.');
  }

  return saleId;
}

function validateSaleInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw createHttpError(400, 'Sale details must be an object.');
  }

  return value;
}

function validateItems(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw createHttpError(400, 'At least one sale item is required.');
  }

  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw createHttpError(400, 'Each sale item must be an object.');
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

    return { product_id: item.product_id, quantity: item.quantity };
  });
}

function priceToCents(value) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) {
    throw new Error('Database returned an invalid product price.');
  }

  const fractionalDigits = (match[2] || '').padEnd(2, '0') || '0';
  return BigInt(match[1]) * 100n + BigInt(fractionalDigits);
}

function formatCents(cents) {
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}

function mapSaleRows(rows) {
  const sales = new Map();

  for (const row of rows) {
    let sale = sales.get(row.sale_id);
    if (!sale) {
      sale = {
        sale_id: row.sale_id,
        user_id: row.user_id,
        username: row.username,
        sale_date: row.sale_date,
        items: [],
        totalCents: 0n,
      };
      sales.set(row.sale_id, sale);
    }

    if (row.sale_item_id !== null) {
      sale.items.push({
        sale_item_id: row.sale_item_id,
        product_id: row.product_id,
        product_name: row.product_name,
        quantity: row.quantity,
        unit_price: row.unit_price,
      });
      sale.totalCents += priceToCents(row.unit_price) * BigInt(row.quantity);
    }
  }

  return [...sales.values()].map(({ totalCents, ...sale }) => ({
    ...sale,
    total: formatCents(totalCents),
  }));
}

async function getSales(query) {
  const pagination = parsePagination(query);
  const result = await pool.query(
    'WITH total AS (SELECT COUNT(*) AS total_records FROM sales), ' +
      'paged AS (' +
      'SELECT sale_id FROM sales ' +
      'ORDER BY sale_date DESC, sale_id DESC LIMIT $1 OFFSET $2' +
      ') SELECT s.sale_id, s.user_id, u.username, s.sale_date, ' +
      'si.sale_item_id, si.product_id, pr.product_name, si.quantity, si.unit_price, ' +
      'total.total_records FROM total LEFT JOIN paged pg ON TRUE ' +
      'LEFT JOIN sales s ON s.sale_id = pg.sale_id ' +
      'LEFT JOIN users u ON u.user_id = s.user_id ' +
      'LEFT JOIN sale_items si ON si.sale_id = s.sale_id ' +
      'LEFT JOIN products pr ON pr.product_id = si.product_id ' +
      'ORDER BY s.sale_date DESC, s.sale_id DESC, si.sale_item_id',
    [pagination.limit, pagination.offset]
  );
  const totalRecords = totalRecordsFromRows(result.rows);
  const data = mapSaleRows(
    result.rows.filter((row) => row.sale_id !== null)
  );

  return {
    data,
    pagination: paginationMetadata(totalRecords, pagination),
  };
}

async function getSale(id) {
  const saleId = validateSaleId(id);
  const result = await pool.query(
    `${SALE_SELECT}WHERE s.sale_id = $1 ORDER BY si.sale_item_id`,
    [saleId]
  );
  const sales = mapSaleRows(result.rows);

  if (sales.length === 0) {
    throw createHttpError(404, 'Sale not found.');
  }

  return sales[0];
}

async function createSale(value, userId) {
  const input = validateSaleInput(value);
  const items = validateItems(input.items);
  const quantityByProduct = new Map();

  for (const item of items) {
    const totalQuantity =
      (quantityByProduct.get(item.product_id) || 0) + item.quantity;
    if (totalQuantity > MAX_INTEGER) {
      throw createHttpError(400, 'Total product quantity is too large.');
    }
    quantityByProduct.set(item.product_id, totalQuantity);
  }

  const productIds = [...quantityByProduct.keys()].sort(
    (left, right) => left - right
  );
  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query('BEGIN');
    transactionStarted = true;

    const productResult = await client.query(
      'SELECT product_id, product_name, selling_price, stock_quantity ' +
        'FROM products WHERE product_id = ANY($1::integer[]) ' +
        'ORDER BY product_id FOR UPDATE',
      [productIds]
    );
    const products = new Map(
      productResult.rows.map((product) => [product.product_id, product])
    );

    if (products.size !== productIds.length) {
      throw createHttpError(400, 'Product does not exist.');
    }

    for (const [productId, quantity] of quantityByProduct) {
      if (products.get(productId).stock_quantity < quantity) {
        throw createHttpError(
          409,
          `Insufficient stock for product ID ${productId}.`
        );
      }
    }

    const saleResult = await client.query(
      'INSERT INTO sales (user_id) VALUES ($1) RETURNING sale_id',
      [userId]
    );
    const saleId = saleResult.rows[0].sale_id;

    for (const item of items) {
      await client.query(
        'INSERT INTO sale_items (sale_id, product_id, quantity, unit_price) ' +
          'VALUES ($1, $2, $3, $4)',
        [
          saleId,
          item.product_id,
          item.quantity,
          products.get(item.product_id).selling_price,
        ]
      );
    }

    for (const [productId, quantity] of quantityByProduct) {
      const updateResult = await client.query(
        'UPDATE products SET stock_quantity = stock_quantity - $1 ' +
          'WHERE product_id = $2 AND stock_quantity >= $1 RETURNING product_id',
        [quantity, productId]
      );
      if (updateResult.rows.length === 0) {
        throw createHttpError(
          409,
          `Insufficient stock for product ID ${productId}.`
        );
      }
    }

    const saleRows = await client.query(
      `${SALE_SELECT}WHERE s.sale_id = $1 ORDER BY si.sale_item_id`,
      [saleId]
    );
    await client.query('COMMIT');
    transactionStarted = false;

    return mapSaleRows(saleRows.rows)[0];
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        const code = typeof rollbackError.code === 'string'
          ? rollbackError.code
          : rollbackError.name || 'Error';
        console.error(`Sale transaction rollback failed (${code}).`);
      }
    }

    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  createSale,
  getSale,
  getSales,
};
