const createHttpError = require('../http-error');

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

function parsePositiveInteger(value, defaultValue, fieldName) {
  if (value === undefined) {
    return defaultValue;
  }

  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw createHttpError(400, `${fieldName} must be a positive integer.`);
  }

  const parsedValue = Number(value);
  if (!Number.isSafeInteger(parsedValue)) {
    throw createHttpError(400, `${fieldName} must be a valid integer.`);
  }

  return parsedValue;
}

function parsePagination(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) {
    throw createHttpError(400, 'Pagination parameters must be an object.');
  }

  const page = parsePositiveInteger(query.page, DEFAULT_PAGE, 'page');
  const limit = parsePositiveInteger(query.limit, DEFAULT_LIMIT, 'limit');

  if (limit > MAX_LIMIT) {
    throw createHttpError(400, `limit must not exceed ${MAX_LIMIT}.`);
  }

  const offset = (page - 1) * limit;
  if (!Number.isSafeInteger(offset)) {
    throw createHttpError(400, 'page is too large.');
  }

  return { page, limit, offset };
}

function paginationMetadata(totalRecords, { page, limit }) {
  return {
    current_page: page,
    page_size: limit,
    total_records: totalRecords,
    total_pages: Math.ceil(totalRecords / limit),
  };
}

function totalRecordsFromRows(rows) {
  return Number(rows[0]?.total_records ?? 0);
}

module.exports = {
  paginationMetadata,
  parsePagination,
  totalRecordsFromRows,
};
