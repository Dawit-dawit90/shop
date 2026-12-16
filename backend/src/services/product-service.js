const { pool } = require('../config/database');
const createHttpError = require('../http-error');
const {
  paginationMetadata,
  parsePagination,
  totalRecordsFromRows,
} = require('./pagination');

const PRODUCT_COLUMNS =
  'product_id, product_name, category_id, unit, selling_price, ' +
  'stock_quantity, reorder_level, created_at';
const MAX_INTEGER = 2147483647;

function validateProductId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw createHttpError(400, 'Product ID must be a positive integer.');
  }

  const productId = Number(value);
  if (!Number.isSafeInteger(productId) || productId > MAX_INTEGER) {
    throw createHttpError(400, 'Product ID must be a valid integer.');
  }

  return productId;
}

function validateProductInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw createHttpError(400, 'Product details must be an object.');
  }

  return value;
}

function validateProductName(value) {
  if (typeof value !== 'string') {
    throw createHttpError(400, 'Product name is required and must be a string.');
  }

  const productName = value.trim();
  if (!productName) {
    throw createHttpError(400, 'Product name cannot be empty.');
  }

  if ([...productName].length > 100) {
    throw createHttpError(400, 'Product name cannot exceed 100 characters.');
  }

  return productName;
}

function validateCategoryId(value) {
  if (value === null) {
    return null;
  }

  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_INTEGER) {
    throw createHttpError(400, 'Category ID must be a positive integer or null.');
  }

  return value;
}

function validateUnit(value) {
  if (typeof value !== 'string') {
    throw createHttpError(400, 'Unit must be a string.');
  }

  if ([...value].length > 20) {
    throw createHttpError(400, 'Unit cannot exceed 20 characters.');
  }

  return value;
}

function validateSellingPrice(value) {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 9999999999.99
  ) {
    throw createHttpError(
      400,
      'Selling price must be a valid number greater than or equal to zero.'
    );
  }

  return value;
}

function validateNonNegativeInteger(value, fieldName) {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_INTEGER) {
    throw createHttpError(
      400,
      `${fieldName} must be a non-negative integer.`
    );
  }

  return value;
}

function throwIfInvalidCategory(error) {
  if (error.code === '23503') {
    throw createHttpError(400, 'Category does not exist.');
  }

  throw error;
}

async function getProducts(query) {
  const pagination = parsePagination(query);
  const result = await pool.query(
    'WITH total AS (SELECT COUNT(*) AS total_records FROM products), ' +
      'paged AS (' +
      `SELECT ${PRODUCT_COLUMNS} FROM products ` +
      'ORDER BY product_name, product_id LIMIT $1 OFFSET $2' +
      ') SELECT paged.*, total.total_records ' +
      'FROM total LEFT JOIN paged ON TRUE ' +
      'ORDER BY paged.product_name, paged.product_id',
    [pagination.limit, pagination.offset]
  );
  const totalRecords = totalRecordsFromRows(result.rows);
  const data = result.rows
    .filter((row) => row.product_id !== null)
    .map(({ total_records, ...product }) => product);

  return {
    data,
    pagination: paginationMetadata(totalRecords, pagination),
  };
}

async function getProduct(id) {
  const productId = validateProductId(id);
  const result = await pool.query(
    `SELECT ${PRODUCT_COLUMNS} FROM products WHERE product_id = $1`,
    [productId]
  );

  if (result.rows.length === 0) {
    throw createHttpError(404, 'Product not found.');
  }

  return result.rows[0];
}

async function createProduct(value) {
  const input = validateProductInput(value);
  const productName = validateProductName(input.product_name);
  const categoryId = Object.hasOwn(input, 'category_id')
    ? validateCategoryId(input.category_id)
    : null;
  const unit = Object.hasOwn(input, 'unit')
    ? validateUnit(input.unit)
    : 'piece';
  const sellingPrice = validateSellingPrice(input.selling_price);
  const stockQuantity = Object.hasOwn(input, 'stock_quantity')
    ? validateNonNegativeInteger(input.stock_quantity, 'Stock quantity')
    : 0;
  const reorderLevel = Object.hasOwn(input, 'reorder_level')
    ? validateNonNegativeInteger(input.reorder_level, 'Reorder level')
    : 5;

  try {
    const result = await pool.query(
      'INSERT INTO products ' +
        '(product_name, category_id, unit, selling_price, stock_quantity, reorder_level) ' +
        'VALUES ($1, $2, $3, $4, $5, $6) ' +
        `RETURNING ${PRODUCT_COLUMNS}`,
      [productName, categoryId, unit, sellingPrice, stockQuantity, reorderLevel]
    );
    return result.rows[0];
  } catch (error) {
    throwIfInvalidCategory(error);
  }
}

async function updateProduct(id, value) {
  const productId = validateProductId(id);
  const input = validateProductInput(value);
  const assignments = ['product_name = $1'];
  const values = [validateProductName(input.product_name)];

  for (const [field, column, validate] of [
    ['category_id', 'category_id', validateCategoryId],
    ['unit', 'unit', validateUnit],
    ['selling_price', 'selling_price', validateSellingPrice],
    ['stock_quantity', 'stock_quantity', (item) =>
      validateNonNegativeInteger(item, 'Stock quantity')],
    ['reorder_level', 'reorder_level', (item) =>
      validateNonNegativeInteger(item, 'Reorder level')],
  ]) {
    if (Object.hasOwn(input, field)) {
      values.push(validate(input[field]));
      assignments.push(`${column} = $${values.length}`);
    }
  }

  values.push(productId);

  try {
    const result = await pool.query(
      `UPDATE products SET ${assignments.join(', ')} ` +
        `WHERE product_id = $${values.length} RETURNING ${PRODUCT_COLUMNS}`,
      values
    );

    if (result.rows.length === 0) {
      throw createHttpError(404, 'Product not found.');
    }

    return result.rows[0];
  } catch (error) {
    if (error.status === 404) {
      throw error;
    }

    throwIfInvalidCategory(error);
  }
}

async function deleteProduct(id) {
  const productId = validateProductId(id);
  let result;

  try {
    result = await pool.query(
      `DELETE FROM products WHERE product_id = $1 RETURNING ${PRODUCT_COLUMNS}`,
      [productId]
    );
  } catch (error) {
    if (error.code === '23503') {
      throw createHttpError(
        409,
        'Cannot delete this product because it is referenced by existing records.'
      );
    }

    throw error;
  }

  if (result.rows.length === 0) {
    throw createHttpError(404, 'Product not found.');
  }

  return result.rows[0];
}

module.exports = {
  createProduct,
  deleteProduct,
  getProduct,
  getProducts,
  updateProduct,
};
