const { pool } = require('../config/database');
const createHttpError = require('../http-error');
const {
  paginationMetadata,
  parsePagination,
  totalRecordsFromRows,
} = require('./pagination');

const SUPPLIER_COLUMNS = 'supplier_id, supplier_name, phone, address';
const MAX_INTEGER = 2147483647;

function validateSupplierId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw createHttpError(400, 'Supplier ID must be a positive integer.');
  }

  const supplierId = Number(value);
  if (!Number.isSafeInteger(supplierId) || supplierId > MAX_INTEGER) {
    throw createHttpError(400, 'Supplier ID must be a valid integer.');
  }

  return supplierId;
}

function validateSupplierInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw createHttpError(400, 'Supplier details must be an object.');
  }

  return value;
}

function validateSupplierName(value) {
  if (typeof value !== 'string') {
    throw createHttpError(400, 'Supplier name is required and must be a string.');
  }

  const supplierName = value.trim();
  if (!supplierName) {
    throw createHttpError(400, 'Supplier name cannot be empty.');
  }

  if ([...supplierName].length > 100) {
    throw createHttpError(400, 'Supplier name cannot exceed 100 characters.');
  }

  return supplierName;
}

function validateOptionalText(value, fieldName, maximumLength) {
  if (value === null) {
    return null;
  }

  if (typeof value !== 'string') {
    throw createHttpError(400, `${fieldName} must be a string or null.`);
  }

  if ([...value].length > maximumLength) {
    throw createHttpError(
      400,
      `${fieldName} cannot exceed ${maximumLength} characters.`
    );
  }

  return value;
}

async function getSuppliers(query) {
  const pagination = parsePagination(query);
  const result = await pool.query(
    'WITH total AS (SELECT COUNT(*) AS total_records FROM suppliers), ' +
      'paged AS (' +
      `SELECT ${SUPPLIER_COLUMNS} FROM suppliers ` +
      'ORDER BY supplier_name, supplier_id LIMIT $1 OFFSET $2' +
      ') SELECT paged.*, total.total_records ' +
      'FROM total LEFT JOIN paged ON TRUE ' +
      'ORDER BY paged.supplier_name, paged.supplier_id',
    [pagination.limit, pagination.offset]
  );
  const totalRecords = totalRecordsFromRows(result.rows);
  const data = result.rows
    .filter((row) => row.supplier_id !== null)
    .map(({ total_records, ...supplier }) => supplier);

  return {
    data,
    pagination: paginationMetadata(totalRecords, pagination),
  };
}

async function getSupplier(id) {
  const supplierId = validateSupplierId(id);
  const result = await pool.query(
    `SELECT ${SUPPLIER_COLUMNS} FROM suppliers WHERE supplier_id = $1`,
    [supplierId]
  );

  if (result.rows.length === 0) {
    throw createHttpError(404, 'Supplier not found.');
  }

  return result.rows[0];
}

async function createSupplier(value) {
  const input = validateSupplierInput(value);
  const supplierName = validateSupplierName(input.supplier_name);
  const phone = Object.hasOwn(input, 'phone')
    ? validateOptionalText(input.phone, 'Phone', 20)
    : null;
  const address = Object.hasOwn(input, 'address')
    ? validateOptionalText(input.address, 'Address', 150)
    : null;

  const result = await pool.query(
    'INSERT INTO suppliers (supplier_name, phone, address) ' +
      'VALUES ($1, $2, $3) ' +
      `RETURNING ${SUPPLIER_COLUMNS}`,
    [supplierName, phone, address]
  );
  return result.rows[0];
}

async function updateSupplier(id, value) {
  const supplierId = validateSupplierId(id);
  const input = validateSupplierInput(value);
  const assignments = ['supplier_name = $1'];
  const values = [validateSupplierName(input.supplier_name)];

  for (const [field, column, label, maximumLength] of [
    ['phone', 'phone', 'Phone', 20],
    ['address', 'address', 'Address', 150],
  ]) {
    if (Object.hasOwn(input, field)) {
      values.push(validateOptionalText(input[field], label, maximumLength));
      assignments.push(`${column} = $${values.length}`);
    }
  }

  values.push(supplierId);
  const result = await pool.query(
    `UPDATE suppliers SET ${assignments.join(', ')} ` +
      `WHERE supplier_id = $${values.length} RETURNING ${SUPPLIER_COLUMNS}`,
    values
  );

  if (result.rows.length === 0) {
    throw createHttpError(404, 'Supplier not found.');
  }

  return result.rows[0];
}

async function deleteSupplier(id) {
  const supplierId = validateSupplierId(id);
  let result;

  try {
    result = await pool.query(
      `DELETE FROM suppliers WHERE supplier_id = $1 RETURNING ${SUPPLIER_COLUMNS}`,
      [supplierId]
    );
  } catch (error) {
    if (error.code === '23503') {
      throw createHttpError(
        409,
        'Cannot delete this supplier because it is referenced by existing purchase records.'
      );
    }

    throw error;
  }

  if (result.rows.length === 0) {
    throw createHttpError(404, 'Supplier not found.');
  }

  return result.rows[0];
}

module.exports = {
  createSupplier,
  deleteSupplier,
  getSupplier,
  getSuppliers,
  updateSupplier,
};
