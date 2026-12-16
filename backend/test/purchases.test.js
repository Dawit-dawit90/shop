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
const originalConnect = pool.connect;

afterEach(() => {
  pool.query = originalQuery;
  pool.connect = originalConnect;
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

function purchaseRow(overrides = {}) {
  return {
    purchase_id: 20,
    supplier_id: 3,
    supplier_name: 'Acme Supplies',
    user_id: 1,
    username: 'admin_user',
    purchase_date: '2026-01-01T00:00:00.000Z',
    purchase_item_id: 100,
    product_id: 10,
    product_name: 'Coffee',
    quantity: 4,
    unit_cost: '2.25',
    total_records: '1',
    ...overrides,
  };
}

test('all purchase endpoints require authentication', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };
  pool.connect = async () => {
    queryCalled = true;
    throw new Error('database must not be reached');
  };

  await withServer(async (baseUrl) => {
    const requests = [
      ['GET', '/api/purchases'],
      ['GET', '/api/purchases/1'],
      ['POST', '/api/purchases', {
        supplier_id: 3,
        items: [{ product_id: 10, quantity: 1, unit_cost: 1 }],
      }],
    ];

    for (const [method, path, body] of requests) {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: body ? { 'content-type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
      });

      assert.equal(response.status, 401, `${method} ${path}`);
    }
  });

  assert.equal(queryCalled, false);
});

test('administrators and cashiers can list and retrieve purchases with items', async () => {
  const rows = [
    purchaseRow(),
    purchaseRow({
      purchase_item_id: 101,
      product_id: 11,
      product_name: 'Tea',
      quantity: 2,
      unit_cost: '4.00',
    }),
  ];
  pool.query = async (query, values) => {
    assert.match(query, /LEFT JOIN purchase_items/);
    if (query.includes('WHERE p.purchase_id = $1')) {
      assert.deepEqual(values, [20]);
    } else {
      assert.match(query, /ORDER BY p\.purchase_date DESC/);
      assert.deepEqual(values, [20, 0]);
    }
    return { rows };
  };

  await withServer(async (baseUrl) => {
    for (const role of ['admin', 'cashier']) {
      const headers = authorization(role);
      const listResponse = await fetch(`${baseUrl}/api/purchases`, { headers });
      assert.equal(listResponse.status, 200);
      const expected = {
        purchase_id: 20,
        supplier_id: 3,
        supplier_name: 'Acme Supplies',
        user_id: 1,
        username: 'admin_user',
        purchase_date: '2026-01-01T00:00:00.000Z',
        items: [
          {
            purchase_item_id: 100,
            product_id: 10,
            product_name: 'Coffee',
            quantity: 4,
            unit_cost: '2.25',
          },
          {
            purchase_item_id: 101,
            product_id: 11,
            product_name: 'Tea',
            quantity: 2,
            unit_cost: '4.00',
          },
        ],
      };
      assert.deepEqual(await listResponse.json(), {
        data: [expected],
        pagination: {
          current_page: 1,
          page_size: 20,
          total_records: 1,
          total_pages: 1,
        },
      });

      const detailResponse = await fetch(`${baseUrl}/api/purchases/20`, { headers });
      assert.equal(detailResponse.status, 200);
      assert.deepEqual(await detailResponse.json(), { purchase: expected });
    }
  });
});

test('cashiers cannot create purchases', async () => {
  let connectCalled = false;
  pool.connect = async () => {
    connectCalled = true;
    throw new Error('database must not be reached');
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/purchases`, {
      method: 'POST',
      headers: {
        ...authorization('cashier'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        supplier_id: 3,
        items: [{ product_id: 10, quantity: 1, unit_cost: 1 }],
      }),
    });

    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), {
      error: { message: 'You do not have permission to perform this action.' },
    });
  });

  assert.equal(connectCalled, false);
});

test('purchase creation inserts all items, records the authenticated user, and increases stock', async () => {
  const statements = [];
  const stock = new Map([[10, 5], [11, 0]]);
  let releaseCalled = false;

  pool.connect = async () => ({
    query: async (query, values) => {
      statements.push({ query, values });

      if (query === 'BEGIN' || query === 'COMMIT' || query === 'ROLLBACK') {
        return { rows: [] };
      }
      if (query.includes('FROM suppliers WHERE supplier_id')) {
        assert.deepEqual(values, [3]);
        return { rows: [{ supplier_id: 3 }] };
      }
      if (query.includes('FROM products') && query.includes('FOR UPDATE')) {
        return {
          rows: [{ product_id: values[0], stock_quantity: stock.get(values[0]) }],
        };
      }
      if (query.startsWith('INSERT INTO purchases')) {
        assert.deepEqual(values, [3, 1]);
        return { rows: [{ purchase_id: 20 }] };
      }
      if (query.startsWith('INSERT INTO purchase_items')) {
        return { rows: [] };
      }
      if (query.startsWith('UPDATE products')) {
        const [quantity, productId] = values;
        stock.set(productId, stock.get(productId) + quantity);
        return { rows: [] };
      }
      if (query.includes('FROM purchases p')) {
        assert.deepEqual(values, [20]);
        return {
          rows: [
            purchaseRow(),
            purchaseRow({
              purchase_item_id: 101,
              product_id: 11,
              product_name: 'Tea',
              quantity: 2,
              unit_cost: '4.00',
            }),
          ],
        };
      }

      assert.fail(`Unexpected transaction query: ${query}`);
    },
    release() {
      releaseCalled = true;
    },
  });

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/purchases`, {
      method: 'POST',
      headers: {
        ...authorization('admin', 1),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        supplier_id: 3,
        user_id: 999,
        items: [
          { product_id: 10, quantity: 4, unit_cost: 2.25 },
          { product_id: 11, quantity: 2, unit_cost: 4 },
        ],
      }),
    });

    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.purchase.purchase_id, 20);
    assert.equal(body.purchase.items.length, 2);
  });

  assert.equal(stock.get(10), 9);
  assert.equal(stock.get(11), 2);
  assert.equal(releaseCalled, true);
  assert.equal(statements[0].query, 'BEGIN');
  assert.equal(statements.at(-1).query, 'COMMIT');
  assert.equal(
    statements.filter(({ query }) => query.startsWith('INSERT INTO purchase_items')).length,
    2
  );
  assert.deepEqual(
    statements
      .filter(({ query }) => query.startsWith('UPDATE products'))
      .map(({ values }) => values),
    [[4, 10], [2, 11]]
  );
});

test('purchase inputs reject missing suppliers, empty items, invalid products, quantities, and costs', async () => {
  let connectCalled = false;
  pool.connect = async () => {
    connectCalled = true;
    throw new Error('invalid input must be rejected before connecting');
  };

  const invalidBodies = [
    { items: [{ product_id: 10, quantity: 1, unit_cost: 1 }] },
    { supplier_id: 3, items: [] },
    { supplier_id: 0, items: [{ product_id: 10, quantity: 1, unit_cost: 1 }] },
    { supplier_id: 3, items: [{ quantity: 1, unit_cost: 1 }] },
    { supplier_id: 3, items: [{ product_id: 0, quantity: 1, unit_cost: 1 }] },
    { supplier_id: 3, items: [{ product_id: 10, quantity: 0, unit_cost: 1 }] },
    { supplier_id: 3, items: [{ product_id: 10, quantity: 1.5, unit_cost: 1 }] },
    { supplier_id: 3, items: [{ product_id: 10, quantity: 1, unit_cost: -1 }] },
    { supplier_id: 3, items: [{ product_id: 10, quantity: 1, unit_cost: '1.00' }] },
  ];

  await withServer(async (baseUrl) => {
    for (const body of invalidBodies) {
      const response = await fetch(`${baseUrl}/api/purchases`, {
        method: 'POST',
        headers: {
          ...authorization('admin'),
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, 400, JSON.stringify(body));
    }
  });

  assert.equal(connectCalled, false);
});

test('unknown supplier and product IDs roll back purchase transactions', async () => {
  let rollbackCount = 0;
  let supplierExists = false;
  let productExists = false;

  pool.connect = async () => ({
    query: async (query) => {
      if (query === 'ROLLBACK') {
        rollbackCount += 1;
        return { rows: [] };
      }
      if (query.includes('FROM suppliers WHERE supplier_id')) {
        return { rows: supplierExists ? [{ supplier_id: 3 }] : [] };
      }
      if (query.includes('FROM products') && query.includes('FOR UPDATE')) {
        return { rows: productExists ? [{ product_id: 10, stock_quantity: 0 }] : [] };
      }
      assert.equal(query, 'BEGIN');
      return { rows: [] };
    },
    release() {},
  });

  await withServer(async (baseUrl) => {
    const missingSupplier = await fetch(`${baseUrl}/api/purchases`, {
      method: 'POST',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        supplier_id: 99,
        items: [{ product_id: 10, quantity: 1, unit_cost: 1 }],
      }),
    });
    assert.equal(missingSupplier.status, 400);
    assert.deepEqual(await missingSupplier.json(), {
      error: { message: 'Supplier does not exist.' },
    });

    supplierExists = true;
    const missingProduct = await fetch(`${baseUrl}/api/purchases`, {
      method: 'POST',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        supplier_id: 3,
        items: [{ product_id: 99, quantity: 1, unit_cost: 1 }],
      }),
    });
    assert.equal(missingProduct.status, 400);
    assert.deepEqual(await missingProduct.json(), {
      error: { message: 'Product does not exist.' },
    });
  });

  assert.equal(rollbackCount, 2);
});

test('a failed purchase item rolls back the header and earlier items without changing stock', async () => {
  const statements = [];
  let releaseCalled = false;
  pool.connect = async () => ({
    query: async (query, values) => {
      statements.push({ query, values });
      if (query === 'BEGIN' || query === 'ROLLBACK') {
        return { rows: [] };
      }
      if (query.includes('FROM suppliers WHERE supplier_id')) {
        return { rows: [{ supplier_id: 3 }] };
      }
      if (query.includes('FROM products') && query.includes('FOR UPDATE')) {
        return { rows: [{ product_id: values[0], stock_quantity: 0 }] };
      }
      if (query.startsWith('INSERT INTO purchases')) {
        return { rows: [{ purchase_id: 20 }] };
      }
      if (query.startsWith('INSERT INTO purchase_items')) {
        if (values[1] === 11) {
          const error = new Error('simulated item constraint failure');
          error.code = '23514';
          throw error;
        }
        return { rows: [] };
      }
      assert.fail(`Unexpected transaction query after item failure: ${query}`);
    },
    release() {
      releaseCalled = true;
    },
  });

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/purchases`, {
      method: 'POST',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        supplier_id: 3,
        items: [
          { product_id: 10, quantity: 1, unit_cost: 1 },
          { product_id: 11, quantity: 1, unit_cost: 1 },
        ],
      }),
    });

    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      error: { message: 'Internal server error' },
    });
  });

  assert.ok(statements.some(({ query }) => query === 'ROLLBACK'));
  assert.equal(statements.some(({ query }) => query === 'COMMIT'), false);
  assert.equal(statements.some(({ query }) => query.startsWith('UPDATE products')), false);
  assert.equal(releaseCalled, true);
});

test('missing purchases return 404 and invalid purchase IDs return 400', async () => {
  pool.query = async () => ({ rows: [] });

  await withServer(async (baseUrl) => {
    const missing = await fetch(`${baseUrl}/api/purchases/42`, {
      headers: authorization('cashier'),
    });
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), {
      error: { message: 'Purchase not found.' },
    });

    const invalid = await fetch(`${baseUrl}/api/purchases/invalid`, {
      headers: authorization('admin'),
    });
    assert.equal(invalid.status, 400);
  });
});
