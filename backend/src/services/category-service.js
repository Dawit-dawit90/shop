const { pool } = require('../config/database');
const createHttpError = require('../http-error');
const {
  paginationMetadata,
  parsePagination,
  totalRecordsFromRows,
} = require('./pagination');

function validateCategoryId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw createHttpError(400, 'Category ID must be a positive integer.');
  }

  const categoryId = Number(value);
  if (!Number.isSafeInteger(categoryId) || categoryId > 2147483647) {
    throw createHttpError(400, 'Category ID must be a valid integer.');
  }

  return categoryId;
}

function validateCategoryName(value) {
  if (typeof value !== 'string') {
    throw createHttpError(400, 'Category name must be a string.');
  }

  const categoryName = value.trim();
  if (!categoryName) {
    throw createHttpError(400, 'Category name cannot be empty.');
  }

  if ([...categoryName].length > 100) {
    throw createHttpError(400, 'Category name cannot exceed 100 characters.');
  }

  return categoryName;
}

function throwIfDuplicateName(error) {
  if (error.code === '23505') {
    throw createHttpError(409, 'A category with this name already exists.');
  }

  throw error;
}

async function getCategories(query) {
  const pagination = parsePagination(query);
  const result = await pool.query(
    'WITH total AS (SELECT COUNT(*) AS total_records FROM categories), ' +
      'paged AS (' +
      'SELECT category_id, category_name FROM categories ' +
      'ORDER BY category_name, category_id LIMIT $1 OFFSET $2' +
      ') SELECT paged.category_id, paged.category_name, total.total_records ' +
      'FROM total LEFT JOIN paged ON TRUE ' +
      'ORDER BY paged.category_name, paged.category_id',
    [pagination.limit, pagination.offset]
  );
  const totalRecords = totalRecordsFromRows(result.rows);
  const data = result.rows
    .filter((row) => row.category_id !== null)
    .map(({ total_records, ...category }) => category);

  return {
    data,
    pagination: paginationMetadata(totalRecords, pagination),
  };
}

async function getCategory(id) {
  const categoryId = validateCategoryId(id);
  const result = await pool.query(
    'SELECT category_id, category_name FROM categories WHERE category_id = $1',
    [categoryId]
  );

  if (result.rows.length === 0) {
    throw createHttpError(404, 'Category not found.');
  }

  return result.rows[0];
}

async function createCategory(name) {
  const categoryName = validateCategoryName(name);

  try {
    const result = await pool.query(
      'INSERT INTO categories (category_name) VALUES ($1) ' +
        'RETURNING category_id, category_name',
      [categoryName]
    );
    return result.rows[0];
  } catch (error) {
    throwIfDuplicateName(error);
  }
}

async function updateCategory(id, name) {
  const categoryId = validateCategoryId(id);
  const categoryName = validateCategoryName(name);

  try {
    const result = await pool.query(
      'UPDATE categories SET category_name = $1 WHERE category_id = $2 ' +
        'RETURNING category_id, category_name',
      [categoryName, categoryId]
    );

    if (result.rows.length === 0) {
      throw createHttpError(404, 'Category not found.');
    }

    return result.rows[0];
  } catch (error) {
    if (error.status === 404) {
      throw error;
    }

    throwIfDuplicateName(error);
  }
}

async function deleteCategory(id) {
  const categoryId = validateCategoryId(id);
  let result;

  try {
    result = await pool.query(
      'DELETE FROM categories WHERE category_id = $1 ' +
        'RETURNING category_id, category_name',
      [categoryId]
    );
  } catch (error) {
    if (error.code === '23503') {
      throw createHttpError(
        409,
        'Cannot delete this category because it is used by one or more products.'
      );
    }

    throw error;
  }

  if (result.rows.length === 0) {
    throw createHttpError(404, 'Category not found.');
  }

  return result.rows[0];
}

module.exports = {
  createCategory,
  deleteCategory,
  getCategories,
  getCategory,
  updateCategory,
};
