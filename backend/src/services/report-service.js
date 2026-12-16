const { pool } = require('../config/database');
const createHttpError = require('../http-error');
const {
  paginationMetadata,
  parsePagination,
} = require('./pagination');

function validateDate(value, fieldName) {
  if (value === undefined) {
    return null;
  }

  if (typeof value !== 'string') {
    throw createHttpError(400, `${fieldName} must be a valid YYYY-MM-DD date.`);
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw createHttpError(400, `${fieldName} must be a valid YYYY-MM-DD date.`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysPerMonth = [
    31,
    leapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];

  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysPerMonth[month - 1]) {
    throw createHttpError(400, `${fieldName} must be a valid YYYY-MM-DD date.`);
  }

  return value;
}

function validateDateRange(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) {
    throw createHttpError(400, 'Report filters must be an object.');
  }

  const startDate = validateDate(query.start_date, 'start_date');
  const endDate = validateDate(query.end_date, 'end_date');
  if (startDate && endDate && startDate > endDate) {
    throw createHttpError(400, 'start_date must be on or before end_date.');
  }

  return { startDate, endDate };
}

function toCount(value) {
  return value === undefined ? 0 : Number(value);
}

async function getSalesReport(query) {
  const { startDate, endDate } = validateDateRange(query);
  const pagination = parsePagination(query);
  const result = await pool.query(
    'WITH item_totals AS (' +
      'SELECT sale_id, ROUND(SUM(quantity::numeric * unit_price), 2) AS total ' +
      'FROM sale_items GROUP BY sale_id' +
      '), selected_sales AS (' +
      'SELECT s.sale_id, s.sale_date, u.username, ' +
      'COALESCE(t.total, 0::numeric) AS total ' +
      'FROM sales s ' +
      'LEFT JOIN users u ON u.user_id = s.user_id ' +
      'LEFT JOIN item_totals t ON t.sale_id = s.sale_id ' +
      'WHERE ($1::date IS NULL OR s.sale_date >= $1::date) ' +
      'AND ($2::date IS NULL OR s.sale_date < ($2::date + INTERVAL \'1 day\'))' +
      '), summary AS (' +
      'SELECT COUNT(*) AS total_sales_count, ' +
      'COALESCE(ROUND(SUM(total), 2), 0::numeric) AS total_revenue ' +
      'FROM selected_sales' +
      '), paged AS (' +
      'SELECT * FROM selected_sales ORDER BY sale_date DESC, sale_id DESC ' +
      'LIMIT $3 OFFSET $4' +
      ') SELECT paged.sale_id, paged.sale_date, paged.username, paged.total, ' +
      'summary.total_sales_count, summary.total_revenue ' +
      'FROM summary LEFT JOIN paged ON TRUE ' +
      'ORDER BY paged.sale_date DESC NULLS LAST, paged.sale_id DESC NULLS LAST',
    [startDate, endDate, pagination.limit, pagination.offset]
  );
  const sales = result.rows
    .filter((row) => row.sale_id !== null)
    .map(({ total_sales_count, total_revenue, ...sale }) => sale);
  const totalRecords = toCount(result.rows[0]?.total_sales_count);

  return {
    sales,
    total_sales_count: totalRecords,
    total_revenue: result.rows[0]?.total_revenue ?? '0.00',
    pagination: paginationMetadata(totalRecords, pagination),
  };
}

async function getPurchasesReport(query) {
  const { startDate, endDate } = validateDateRange(query);
  const pagination = parsePagination(query);
  const result = await pool.query(
    'WITH item_totals AS (' +
      'SELECT purchase_id, ROUND(SUM(quantity::numeric * unit_cost), 2) AS total ' +
      'FROM purchase_items GROUP BY purchase_id' +
      '), selected_purchases AS (' +
      'SELECT p.purchase_id, p.purchase_date, s.supplier_name, u.username, ' +
      'COALESCE(t.total, 0::numeric) AS total ' +
      'FROM purchases p ' +
      'LEFT JOIN suppliers s ON s.supplier_id = p.supplier_id ' +
      'LEFT JOIN users u ON u.user_id = p.user_id ' +
      'LEFT JOIN item_totals t ON t.purchase_id = p.purchase_id ' +
      'WHERE ($1::date IS NULL OR p.purchase_date >= $1::date) ' +
      'AND ($2::date IS NULL OR p.purchase_date < ($2::date + INTERVAL \'1 day\'))' +
      '), summary AS (' +
      'SELECT COUNT(*) AS total_purchase_count, ' +
      'COALESCE(ROUND(SUM(total), 2), 0::numeric) AS total_purchase_cost ' +
      'FROM selected_purchases' +
      '), paged AS (' +
      'SELECT * FROM selected_purchases ' +
      'ORDER BY purchase_date DESC, purchase_id DESC LIMIT $3 OFFSET $4' +
      ') SELECT paged.purchase_id, paged.purchase_date, paged.supplier_name, ' +
      'paged.username, paged.total, summary.total_purchase_count, ' +
      'summary.total_purchase_cost FROM summary LEFT JOIN paged ON TRUE ' +
      'ORDER BY paged.purchase_date DESC NULLS LAST, paged.purchase_id DESC NULLS LAST',
    [startDate, endDate, pagination.limit, pagination.offset]
  );
  const purchases = result.rows
    .filter((row) => row.purchase_id !== null)
    .map(({ total_purchase_count, total_purchase_cost, ...purchase }) => purchase);
  const totalRecords = toCount(result.rows[0]?.total_purchase_count);

  return {
    purchases,
    total_purchase_count: totalRecords,
    total_purchase_cost: result.rows[0]?.total_purchase_cost ?? '0.00',
    pagination: paginationMetadata(totalRecords, pagination),
  };
}

async function getInventoryReport(query) {
  const pagination = parsePagination(query);
  const result = await pool.query(
    'WITH inventory AS (' +
      'SELECT p.product_id, p.product_name, ' +
      'COALESCE(c.category_name, \'Uncategorized\') AS category, ' +
      'p.stock_quantity, p.selling_price, p.reorder_level, ' +
      'ROUND(p.stock_quantity::numeric * p.selling_price, 2) AS inventory_selling_value ' +
      'FROM products p ' +
      'LEFT JOIN categories c ON c.category_id = p.category_id' +
      '), summary AS (' +
      'SELECT COUNT(*) AS total_product_count, ' +
      'COALESCE(ROUND(SUM(inventory_selling_value), 2), 0::numeric) ' +
      'AS total_inventory_selling_value FROM inventory' +
      '), paged AS (' +
      'SELECT * FROM inventory ORDER BY product_name, product_id ' +
      'LIMIT $1 OFFSET $2' +
      ') SELECT paged.product_id, paged.product_name, paged.category, ' +
      'paged.stock_quantity, paged.selling_price, paged.reorder_level, ' +
      'paged.inventory_selling_value, summary.total_product_count, ' +
      'summary.total_inventory_selling_value FROM summary LEFT JOIN paged ON TRUE ' +
      'ORDER BY paged.product_name NULLS LAST, paged.product_id NULLS LAST',
    [pagination.limit, pagination.offset]
  );
  const products = result.rows
    .filter((row) => row.product_id !== null)
    .map(
      ({ total_product_count, total_inventory_selling_value, ...product }) => product
    );
  const totalRecords = toCount(result.rows[0]?.total_product_count);

  return {
    products,
    total_product_count: totalRecords,
    total_inventory_selling_value:
      result.rows[0]?.total_inventory_selling_value ?? '0.00',
    pagination: paginationMetadata(totalRecords, pagination),
  };
}

async function getLowStockReport(query) {
  const pagination = parsePagination(query);
  const result = await pool.query(
    'WITH low_stock AS (' +
      'SELECT product_id, product_name, stock_quantity, reorder_level ' +
      'FROM products WHERE stock_quantity <= reorder_level' +
      '), summary AS (SELECT COUNT(*) AS total_records FROM low_stock), ' +
      'paged AS (' +
      'SELECT * FROM low_stock ORDER BY stock_quantity, product_name, product_id ' +
      'LIMIT $1 OFFSET $2' +
      ') SELECT paged.product_id, paged.product_name, paged.stock_quantity, ' +
      'paged.reorder_level, summary.total_records ' +
      'FROM summary LEFT JOIN paged ON TRUE ' +
      'ORDER BY paged.stock_quantity NULLS LAST, paged.product_name NULLS LAST, ' +
      'paged.product_id NULLS LAST',
    [pagination.limit, pagination.offset]
  );
  const products = result.rows
    .filter((row) => row.product_id !== null)
    .map(({ total_records, ...product }) => product);
  const totalRecords = toCount(result.rows[0]?.total_records);

  return {
    products,
    pagination: paginationMetadata(totalRecords, pagination),
  };
}

async function getProfitReport() {
  const result = await pool.query(
    'WITH sales_revenue AS (' +
      'SELECT COALESCE(ROUND(SUM(quantity::numeric * unit_price), 2), 0::numeric) AS total ' +
      'FROM sale_items' +
      '), purchase_cost AS (' +
      'SELECT COALESCE(ROUND(SUM(quantity::numeric * unit_cost), 2), 0::numeric) AS total ' +
      'FROM purchase_items' +
      ') SELECT sales_revenue.total AS sales_revenue, ' +
      'purchase_cost.total AS purchase_cost, ' +
      'sales_revenue.total - purchase_cost.total AS estimated_gross_profit ' +
      'FROM sales_revenue CROSS JOIN purchase_cost'
  );

  return {
    ...result.rows[0],
    calculation_assumptions: [
      'Sales revenue is the sum of sale_items.quantity multiplied by sale_items.unit_price.',
      'Purchase cost is the sum of purchase_items.quantity multiplied by purchase_items.unit_cost.',
      'Estimated gross profit is sales revenue minus recorded purchase cost.',
    ],
    limitations: [
      'Purchase batches are not linked to the items sold, so purchase cost is not matched cost of goods sold.',
      'The estimate may differ from accounting gross profit because inventory costing and timing are not recorded.',
      'Operating expenses are not recorded; this is not net profit.',
    ],
  };
}

module.exports = {
  getInventoryReport,
  getLowStockReport,
  getProfitReport,
  getPurchasesReport,
  getSalesReport,
};
