const assert = require('node:assert/strict');
const { after, afterEach, test } = require('node:test');
const jwt = require('jsonwebtoken');

const TEST_SECRET = 'test-only-secret-with-at-least-32-bytes';
process.env.DATABASE_URL =
  'postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=verify-full';
process.env.JWT_SECRET = TEST_SECRET;

const app = require('../src/app');
const { JWT_AUDIENCE, JWT_ISSUER } = require('../src/config/jwt');
const { pool } = require('../src/config/database');

const originalQuery = pool.query;

afterEach(() => {
  pool.query = originalQuery;
});

after(async () => {
  await pool.end();
});

async function withServer(run) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  try {
    const address = server.address();
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

function authorization(role, userId = role === 'admin' ? 1 : 2) {
  const token = jwt.sign(
    { role },
    TEST_SECRET,
    {
      algorithm: 'HS256',
      subject: String(userId),
      expiresIn: '5m',
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }
  );
  return { authorization: `Bearer ${token}` };
}

function assertReadOnly(query) {
  assert.doesNotMatch(query, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i);
}

test('all report endpoints require authentication', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };

  await withServer(async (baseUrl) => {
    for (const path of [
      '/api/reports/sales',
      '/api/reports/purchases',
      '/api/reports/inventory',
      '/api/reports/low-stock',
      '/api/reports/profit',
    ]) {
      const response = await fetch(`${baseUrl}${path}`);
      assert.equal(response.status, 401, path);
    }
  });

  assert.equal(queryCalled, false);
});

test('sales report is available to admins and cashiers with date filters and totals', async () => {
  const rows = [
    {
      sale_id: 15,
      sale_date: '2026-03-20T14:00:00.000Z',
      username: 'cashier_one',
      total: '12.50',
      total_sales_count: '2',
      total_revenue: '17.75',
    },
    {
      sale_id: 14,
      sale_date: '2026-03-19T10:00:00.000Z',
      username: 'admin_one',
      total: '5.25',
      total_sales_count: '2',
      total_revenue: '17.75',
    },
  ];
  pool.query = async (query, values) => {
    assertReadOnly(query);
    assert.match(query, /FROM sale_items GROUP BY sale_id/);
    assert.match(query, /COUNT\(\*\) AS total_sales_count/);
    assert.match(query, /LIMIT \$3 OFFSET \$4/);
    assert.match(query, /s\.sale_date >= \$1::date/);
    assert.match(query, /s\.sale_date < \(\$2::date \+ INTERVAL '1 day'\)/);
    assert.deepEqual(values, ['2026-03-01', '2026-03-31', 20, 0]);
    return { rows };
  };

  await withServer(async (baseUrl) => {
    for (const role of ['admin', 'cashier']) {
      const response = await fetch(
        `${baseUrl}/api/reports/sales?start_date=2026-03-01&end_date=2026-03-31`,
        { headers: authorization(role) }
      );
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        sales: rows.map(({ total_sales_count, total_revenue, ...sale }) => sale),
        total_sales_count: 2,
        total_revenue: '17.75',
        pagination: {
          current_page: 1,
          page_size: 20,
          total_records: 2,
          total_pages: 1,
        },
      });
    }
  });
});

test('purchase report is admin-only and calculates purchase costs with date filters', async () => {
  let queryCount = 0;
  pool.query = async (query, values) => {
    queryCount += 1;
    assertReadOnly(query);
    assert.match(query, /FROM purchase_items GROUP BY purchase_id/);
    assert.match(query, /JOIN item_totals t ON t\.purchase_id = p\.purchase_id/);
    assert.match(query, /COUNT\(\*\) AS total_purchase_count/);
    assert.match(query, /LIMIT \$3 OFFSET \$4/);
    assert.deepEqual(values, ['2026-02-01', '2026-02-28', 20, 0]);
    return {
      rows: [{
        purchase_id: 9,
        purchase_date: '2026-02-12T12:00:00.000Z',
        supplier_name: 'Tea Wholesale',
        username: 'admin_one',
        total: '43.50',
        total_purchase_count: '1',
        total_purchase_cost: '43.50',
      }],
    };
  };

  await withServer(async (baseUrl) => {
    const cashierResponse = await fetch(
      `${baseUrl}/api/reports/purchases?start_date=2026-02-01&end_date=2026-02-28`,
      { headers: authorization('cashier') }
    );
    assert.equal(cashierResponse.status, 403);

    const adminResponse = await fetch(
      `${baseUrl}/api/reports/purchases?start_date=2026-02-01&end_date=2026-02-28`,
      { headers: authorization('admin') }
    );
    assert.equal(adminResponse.status, 200);
    assert.deepEqual(await adminResponse.json(), {
      purchases: [{
        purchase_id: 9,
        purchase_date: '2026-02-12T12:00:00.000Z',
        supplier_name: 'Tea Wholesale',
        username: 'admin_one',
        total: '43.50',
      }],
      total_purchase_count: 1,
      total_purchase_cost: '43.50',
      pagination: {
        current_page: 1,
        page_size: 20,
        total_records: 1,
        total_pages: 1,
      },
    });
  });

  assert.equal(queryCount, 1);
});

test('inventory report calculates per-product and total selling value', async () => {
  const rows = [
    {
      product_id: 4,
      product_name: 'Coffee',
      category: 'Drinks',
      stock_quantity: 3,
      selling_price: '8.25',
      reorder_level: 2,
      inventory_selling_value: '24.75',
      total_product_count: '2',
      total_inventory_selling_value: '34.75',
    },
    {
      product_id: 5,
      product_name: 'Mug',
      category: 'Uncategorized',
      stock_quantity: 2,
      selling_price: '5.00',
      reorder_level: 2,
      inventory_selling_value: '10.00',
      total_product_count: '2',
      total_inventory_selling_value: '34.75',
    },
  ];
  pool.query = async (query) => {
    assertReadOnly(query);
    assert.match(query, /stock_quantity::numeric \* p\.selling_price/);
    assert.match(query, /LEFT JOIN categories/);
    return { rows };
  };

  await withServer(async (baseUrl) => {
    for (const role of ['admin', 'cashier']) {
      const response = await fetch(`${baseUrl}/api/reports/inventory`, {
        headers: authorization(role),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        products: rows.map(
          ({ total_product_count, total_inventory_selling_value, ...product }) => product
        ),
        total_product_count: 2,
        total_inventory_selling_value: '34.75',
        pagination: {
          current_page: 1,
          page_size: 20,
          total_records: 2,
          total_pages: 1,
        },
      });
    }
  });
});

test('low-stock report includes products at or below their reorder level', async () => {
  const rows = [
    {
      product_id: 2,
      product_name: 'Tea',
      stock_quantity: 0,
      reorder_level: 4,
      total_records: '2',
    },
    {
      product_id: 8,
      product_name: 'Mug',
      stock_quantity: 2,
      reorder_level: 2,
      total_records: '2',
    },
  ];
  pool.query = async (query) => {
    assertReadOnly(query);
    assert.match(query, /stock_quantity <= reorder_level/);
    return { rows };
  };

  await withServer(async (baseUrl) => {
    for (const role of ['admin', 'cashier']) {
      const response = await fetch(`${baseUrl}/api/reports/low-stock`, {
        headers: authorization(role),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        products: rows.map(({ total_records, ...product }) => product),
        pagination: {
          current_page: 1,
          page_size: 20,
          total_records: 2,
          total_pages: 1,
        },
      });
    }
  });
});

test('profit report is admin-only and documents its estimate and limitations', async () => {
  let queryCount = 0;
  pool.query = async (query, values) => {
    queryCount += 1;
    assertReadOnly(query);
    assert.deepEqual(values, undefined);
    assert.match(query, /quantity::numeric \* unit_price/);
    assert.match(query, /quantity::numeric \* unit_cost/);
    assert.doesNotMatch(query, /stock_quantity/);
    return {
      rows: [{
        sales_revenue: '100.00',
        purchase_cost: '65.00',
        estimated_gross_profit: '35.00',
      }],
    };
  };

  await withServer(async (baseUrl) => {
    const cashierResponse = await fetch(`${baseUrl}/api/reports/profit`, {
      headers: authorization('cashier'),
    });
    assert.equal(cashierResponse.status, 403);

    const adminResponse = await fetch(`${baseUrl}/api/reports/profit`, {
      headers: authorization('admin'),
    });
    assert.equal(adminResponse.status, 200);
    const report = await adminResponse.json();
    assert.equal(report.sales_revenue, '100.00');
    assert.equal(report.purchase_cost, '65.00');
    assert.equal(report.estimated_gross_profit, '35.00');
    assert.match(report.calculation_assumptions.join(' '), /unit_price/);
    assert.match(report.calculation_assumptions.join(' '), /unit_cost/);
    assert.match(report.limitations.join(' '), /not matched cost of goods sold/);
    assert.match(report.limitations.join(' '), /not net profit/);
  });

  assert.equal(queryCount, 1);
});

test('empty report results return empty arrays and zero totals', async () => {
  pool.query = async (query) => {
    assertReadOnly(query);
    if (query.includes('FROM sales s')) return { rows: [] };
    if (query.includes('FROM purchases p')) return { rows: [] };
    if (query.includes('FROM products WHERE stock_quantity')) return { rows: [] };
    if (query.includes('FROM products p')) return { rows: [] };
    if (query.includes('FROM sales_revenue CROSS JOIN purchase_cost')) {
      return {
        rows: [{
          sales_revenue: '0.00',
          purchase_cost: '0.00',
          estimated_gross_profit: '0.00',
        }],
      };
    }
    assert.fail(`Unexpected report query: ${query}`);
  };

  await withServer(async (baseUrl) => {
    const sales = await fetch(`${baseUrl}/api/reports/sales`, {
      headers: authorization('cashier'),
    });
    assert.deepEqual(await sales.json(), {
      sales: [],
      total_sales_count: 0,
      total_revenue: '0.00',
      pagination: {
        current_page: 1,
        page_size: 20,
        total_records: 0,
        total_pages: 0,
      },
    });

    const purchases = await fetch(`${baseUrl}/api/reports/purchases`, {
      headers: authorization('admin'),
    });
    assert.deepEqual(await purchases.json(), {
      purchases: [],
      total_purchase_count: 0,
      total_purchase_cost: '0.00',
      pagination: {
        current_page: 1,
        page_size: 20,
        total_records: 0,
        total_pages: 0,
      },
    });

    const inventory = await fetch(`${baseUrl}/api/reports/inventory`, {
      headers: authorization('cashier'),
    });
    assert.deepEqual(await inventory.json(), {
      products: [],
      total_product_count: 0,
      total_inventory_selling_value: '0.00',
      pagination: {
        current_page: 1,
        page_size: 20,
        total_records: 0,
        total_pages: 0,
      },
    });

    const lowStock = await fetch(`${baseUrl}/api/reports/low-stock`, {
      headers: authorization('cashier'),
    });
    assert.deepEqual(await lowStock.json(), {
      products: [],
      pagination: {
        current_page: 1,
        page_size: 20,
        total_records: 0,
        total_pages: 0,
      },
    });

    const profit = await fetch(`${baseUrl}/api/reports/profit`, {
      headers: authorization('admin'),
    });
    assert.deepEqual(await profit.json(), {
      sales_revenue: '0.00',
      purchase_cost: '0.00',
      estimated_gross_profit: '0.00',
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
    });
  });
});

test('sales and purchase reports reject invalid dates and reversed ranges', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };

  await withServer(async (baseUrl) => {
    for (const path of [
      '/api/reports/sales?start_date=2026-02-29',
      '/api/reports/sales?end_date=not-a-date',
      '/api/reports/sales?start_date=2026-04-02&end_date=2026-04-01',
      '/api/reports/purchases?start_date=2026-13-01',
      '/api/reports/purchases?end_date=2026-02-01&end_date=2026-02-02',
      '/api/reports/sales?limit=101',
      '/api/reports/inventory?page=-1',
      '/api/reports/low-stock?limit=0',
    ]) {
      const response = await fetch(`${baseUrl}${path}`, {
        headers: authorization('admin'),
      });
      assert.equal(response.status, 400, path);
    }
  });

  assert.equal(queryCalled, false);
});

test('report arrays paginate without changing full-filter summary totals', async () => {
  pool.query = async (query, values) => {
    assertReadOnly(query);
    if (query.includes('FROM selected_sales')) {
      assert.deepEqual(values, [null, null, 5, 5]);
      return {
        rows: [{
          sale_id: 7,
          sale_date: '2026-03-20T14:00:00.000Z',
          username: 'cashier_one',
          total: '12.50',
          total_sales_count: '12',
          total_revenue: '250.00',
        }],
      };
    }
    if (query.includes('FROM selected_purchases')) {
      assert.deepEqual(values, [null, null, 5, 5]);
      return {
        rows: [{
          purchase_id: 8,
          purchase_date: '2026-02-20T14:00:00.000Z',
          supplier_name: 'Tea Wholesale',
          username: 'admin_one',
          total: '20.00',
          total_purchase_count: '12',
          total_purchase_cost: '300.00',
        }],
      };
    }
    if (query.includes('FROM inventory')) {
      assert.match(query, /LIMIT \$1 OFFSET \$2/);
      assert.deepEqual(values, [5, 5]);
      return {
        rows: [{
          product_id: 9,
          product_name: 'Coffee',
          category: 'Drinks',
          stock_quantity: 3,
          selling_price: '8.25',
          reorder_level: 2,
          inventory_selling_value: '24.75',
          total_product_count: '12',
          total_inventory_selling_value: '500.00',
        }],
      };
    }
    if (query.includes('FROM low_stock')) {
      assert.match(query, /LIMIT \$1 OFFSET \$2/);
      assert.deepEqual(values, [5, 5]);
      return {
        rows: [{
          product_id: 9,
          product_name: 'Coffee',
          stock_quantity: 1,
          reorder_level: 2,
          total_records: '12',
        }],
      };
    }
    assert.fail(`Unexpected report query: ${query}`);
  };

  await withServer(async (baseUrl) => {
    const sales = await fetch(
      `${baseUrl}/api/reports/sales?page=2&limit=5`,
      { headers: authorization('cashier') }
    );
    assert.equal(sales.status, 200);
    const salesReport = await sales.json();
    assert.equal(salesReport.sales.length, 1);
    assert.equal(salesReport.total_sales_count, 12);
    assert.equal(salesReport.total_revenue, '250.00');
    assert.deepEqual(salesReport.pagination, {
      current_page: 2,
      page_size: 5,
      total_records: 12,
      total_pages: 3,
    });

    const purchases = await fetch(
      `${baseUrl}/api/reports/purchases?page=2&limit=5`,
      { headers: authorization('admin') }
    );
    assert.equal(purchases.status, 200);
    const purchaseReport = await purchases.json();
    assert.equal(purchaseReport.purchases.length, 1);
    assert.equal(purchaseReport.total_purchase_count, 12);
    assert.equal(purchaseReport.total_purchase_cost, '300.00');
    assert.deepEqual(purchaseReport.pagination, {
      current_page: 2,
      page_size: 5,
      total_records: 12,
      total_pages: 3,
    });

    const inventory = await fetch(
      `${baseUrl}/api/reports/inventory?page=2&limit=5`,
      { headers: authorization('cashier') }
    );
    assert.equal(inventory.status, 200);
    const inventoryReport = await inventory.json();
    assert.equal(inventoryReport.products.length, 1);
    assert.equal(inventoryReport.total_inventory_selling_value, '500.00');
    assert.deepEqual(inventoryReport.pagination, {
      current_page: 2,
      page_size: 5,
      total_records: 12,
      total_pages: 3,
    });

    const lowStock = await fetch(
      `${baseUrl}/api/reports/low-stock?page=2&limit=5`,
      { headers: authorization('cashier') }
    );
    assert.equal(lowStock.status, 200);
    const lowStockReport = await lowStock.json();
    assert.equal(lowStockReport.products.length, 1);
    assert.deepEqual(lowStockReport.pagination, {
      current_page: 2,
      page_size: 5,
      total_records: 12,
      total_pages: 3,
    });
  });
});
