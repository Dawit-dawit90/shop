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

function saleRows(overrides = {}) {
  return {
    sale_id: 20,
    user_id: 2,
    username: 'cashier_user',
    sale_date: '2026-01-01T00:00:00.000Z',
    sale_item_id: 100,
    product_id: 10,
    product_name: 'Coffee',
    quantity: 2,
    unit_price: '3.50',
    total_records: '1',
    ...overrides,
  };
}

function product(productId, overrides = {}) {
  return {
    product_id: productId,
    product_name: `Product ${productId}`,
    selling_price: '3.50',
    stock_quantity: 10,
    ...overrides,
  };
}

function createTransactionClient(products, options = {}) {
  const statements = [];
  const saleItems = [];
  let releaseCalled = false;
  let saleId = 20;
  let saleUserId;

  return {
    statements,
    saleItems,
    get releaseCalled() {
      return releaseCalled;
    },
    client: {
      async query(query, values) {
        statements.push({ query, values });
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(query)) {
          return { rows: [] };
        }
        if (query.includes('FROM products WHERE product_id = ANY')) {
          assert.match(query, /ORDER BY product_id FOR UPDATE/);
          return {
            rows: values[0]
              .filter((id) => products.has(id))
              .map((id) => products.get(id)),
          };
        }
        if (query.startsWith('INSERT INTO sales')) {
          assert.deepEqual(values, [options.expectedUserId || 1]);
          saleUserId = values[0];
          return { rows: [{ sale_id: saleId }] };
        }
        if (query.startsWith('INSERT INTO sale_items')) {
          if (options.failOnProductId === values[1]) {
            const error = new Error('simulated sale item failure');
            error.code = '23514';
            throw error;
          }
          const item = {
            sale_item_id: 100 + saleItems.length,
            sale_id: values[0],
            product_id: values[1],
            quantity: values[2],
            unit_price: values[3],
          };
          saleItems.push(item);
          return { rows: [] };
        }
        if (query.startsWith('UPDATE products')) {
          const [quantity, productId] = values;
          const row = products.get(productId);
          if (!row || row.stock_quantity < quantity) {
            return { rows: [] };
          }
          row.stock_quantity -= quantity;
          return { rows: [{ product_id: productId }] };
        }
        if (query.includes('WHERE s.sale_id = $1')) {
          assert.deepEqual(values, [saleId]);
          const rows = saleItems.map((item) => ({
            ...saleRows(),
            sale_item_id: item.sale_item_id,
            sale_id: item.sale_id,
            user_id: saleUserId,
            product_id: item.product_id,
            product_name: products.get(item.product_id).product_name,
            quantity: item.quantity,
            unit_price: item.unit_price,
          }));
          return { rows };
        }
        assert.fail(`Unexpected transaction query: ${query}`);
      },
      release() {
        releaseCalled = true;
      },
    },
  };
}

test('all sales endpoints require authentication', async () => {
  let databaseCalled = false;
  pool.query = async () => {
    databaseCalled = true;
    return { rows: [] };
  };
  pool.connect = async () => {
    databaseCalled = true;
    throw new Error('database must not be reached');
  };

  await withServer(async (baseUrl) => {
    const requests = [
      ['GET', '/api/sales'],
      ['GET', '/api/sales/1'],
      ['POST', '/api/sales', { items: [{ product_id: 10, quantity: 1 }] }],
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

  assert.equal(databaseCalled, false);
});

test('administrators and cashiers can list and retrieve sales with calculated totals', async () => {
  const rows = [
    saleRows(),
    saleRows({
      sale_item_id: 101,
      product_id: 11,
      product_name: 'Tea',
      quantity: 3,
      unit_price: '5.00',
    }),
  ];
  pool.query = async (query, values) => {
    assert.match(query, /LEFT JOIN sale_items/);
    if (query.includes('WHERE s.sale_id = $1')) {
      assert.deepEqual(values, [20]);
    } else {
      assert.match(query, /ORDER BY s\.sale_date DESC/);
      assert.deepEqual(values, [20, 0]);
    }
    return { rows };
  };

  await withServer(async (baseUrl) => {
    const expected = {
      sale_id: 20,
      user_id: 2,
      username: 'cashier_user',
      sale_date: '2026-01-01T00:00:00.000Z',
      items: [
        {
          sale_item_id: 100,
          product_id: 10,
          product_name: 'Coffee',
          quantity: 2,
          unit_price: '3.50',
        },
        {
          sale_item_id: 101,
          product_id: 11,
          product_name: 'Tea',
          quantity: 3,
          unit_price: '5.00',
        },
      ],
      total: '22.00',
    };

    for (const role of ['admin', 'cashier']) {
      const headers = authorization(role);
      const listResponse = await fetch(`${baseUrl}/api/sales`, { headers });
      assert.equal(listResponse.status, 200);
      assert.deepEqual(await listResponse.json(), {
        data: [expected],
        pagination: {
          current_page: 1,
          page_size: 20,
          total_records: 1,
          total_pages: 1,
        },
      });

      const detailResponse = await fetch(`${baseUrl}/api/sales/20`, { headers });
      assert.equal(detailResponse.status, 200);
      assert.deepEqual(await detailResponse.json(), { sale: expected });
    }
  });
});

test('an administrator can create a sale using the current price and authenticated user', async () => {
  const products = new Map([
    [10, product(10, { selling_price: '12.75', stock_quantity: 8 })],
  ]);
  const transaction = createTransactionClient(products, { expectedUserId: 1 });
  pool.connect = async () => transaction.client;

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/sales`, {
      method: 'POST',
      headers: {
        ...authorization('admin', 1),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        user_id: 999,
        items: [{ product_id: 10, quantity: 3, unit_price: 0.01 }],
      }),
    });

    assert.equal(response.status, 201);
    const { sale } = await response.json();
    assert.equal(sale.user_id, 1);
    assert.equal(sale.items[0].unit_price, '12.75');
    assert.equal(sale.total, '38.25');
  });

  assert.equal(products.get(10).stock_quantity, 5);
  assert.deepEqual(transaction.saleItems.map(({ product_id, quantity, unit_price }) => ({
    product_id,
    quantity,
    unit_price,
  })), [{ product_id: 10, quantity: 3, unit_price: '12.75' }]);
  assert.equal(transaction.statements[0].query, 'BEGIN');
  assert.equal(transaction.statements.at(-1).query, 'COMMIT');
  assert.equal(transaction.releaseCalled, true);
});

test('cashiers can create a multi-item sale and duplicate product lines reduce stock once in aggregate', async () => {
  const products = new Map([
    [10, product(10, { selling_price: '2.25', stock_quantity: 8 })],
    [11, product(11, { selling_price: '4.00', stock_quantity: 5 })],
  ]);
  const transaction = createTransactionClient(products, { expectedUserId: 2 });
  pool.connect = async () => transaction.client;

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/sales`, {
      method: 'POST',
      headers: {
        ...authorization('cashier', 2),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        items: [
          { product_id: 10, quantity: 2 },
          { product_id: 11, quantity: 1 },
          { product_id: 10, quantity: 3 },
        ],
      }),
    });

    assert.equal(response.status, 201);
    const { sale } = await response.json();
    assert.equal(sale.items.length, 3);
    assert.equal(sale.total, '15.25');
  });

  assert.equal(products.get(10).stock_quantity, 3);
  assert.equal(products.get(11).stock_quantity, 4);
  assert.deepEqual(
    transaction.statements
      .filter(({ query }) => query.startsWith('UPDATE products'))
      .map(({ values }) => values),
    [[5, 10], [1, 11]]
  );
});

test('invalid sale bodies, product IDs, and quantities are rejected before connecting', async () => {
  let connectCalled = false;
  pool.connect = async () => {
    connectCalled = true;
    throw new Error('invalid input must be rejected before connecting');
  };
  const invalidBodies = [
    null,
    [],
    {},
    { items: [] },
    { items: 'not-an-array' },
    { items: [null] },
    { items: [{}] },
    { items: [{ product_id: 0, quantity: 1 }] },
    { items: [{ product_id: '10', quantity: 1 }] },
    { items: [{ product_id: 10.5, quantity: 1 }] },
    { items: [{ product_id: 10, quantity: 0 }] },
    { items: [{ product_id: 10, quantity: -1 }] },
    { items: [{ product_id: 10, quantity: 1.5 }] },
    { items: [{ product_id: 10, quantity: 2147483648 }] },
    { items: [{ product_id: 10, quantity: 2147483647 }, { product_id: 10, quantity: 1 }] },
  ];

  await withServer(async (baseUrl) => {
    for (const body of invalidBodies) {
      const response = await fetch(`${baseUrl}/api/sales`, {
        method: 'POST',
        headers: {
          ...authorization('cashier'),
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, 400, JSON.stringify(body));
    }

    const invalidJson = await fetch(`${baseUrl}/api/sales`, {
      method: 'POST',
      headers: {
        ...authorization('cashier'),
        'content-type': 'application/json',
      },
      body: '{"items":',
    });
    assert.equal(invalidJson.status, 400);
  });

  assert.equal(connectCalled, false);
});

test('missing products and insufficient stock roll back sale transactions', async () => {
  const outcomes = [
    {
      products: new Map(),
      expectedMessage: 'Product does not exist.',
    },
    {
      products: new Map([[10, product(10, { stock_quantity: 1 })]]),
      expectedMessage: 'Insufficient stock for product ID 10.',
    },
  ];
  const transactions = outcomes.map(({ products }) => createTransactionClient(products));
  let index = 0;
  pool.connect = async () => transactions[index++].client;

  await withServer(async (baseUrl) => {
    for (const { expectedMessage } of outcomes) {
      const response = await fetch(`${baseUrl}/api/sales`, {
        method: 'POST',
        headers: {
          ...authorization('cashier'),
          'content-type': 'application/json',
        },
        body: JSON.stringify({ items: [{ product_id: 10, quantity: 2 }] }),
      });
      assert.equal(response.status, expectedMessage.startsWith('Insufficient') ? 409 : 400);
      assert.deepEqual(await response.json(), {
        error: { message: expectedMessage },
      });
    }
  });

  for (const transaction of transactions) {
    assert.ok(transaction.statements.some(({ query }) => query === 'ROLLBACK'));
    assert.equal(transaction.statements.some(({ query }) => query === 'COMMIT'), false);
  }
});

test('a failed sale item rolls back the sale header and preceding items', async () => {
  const products = new Map([[10, product(10)], [11, product(11)]]);
  const transaction = createTransactionClient(products, { failOnProductId: 11 });
  pool.connect = async () => transaction.client;

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/sales`, {
      method: 'POST',
      headers: {
        ...authorization('cashier'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        items: [
          { product_id: 10, quantity: 1 },
          { product_id: 11, quantity: 1 },
        ],
      }),
    });

    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      error: { message: 'Internal server error' },
    });
  });

  assert.ok(transaction.statements.some(({ query }) => query === 'ROLLBACK'));
  assert.equal(transaction.statements.some(({ query }) => query === 'COMMIT'), false);
  assert.equal(
    transaction.statements.some(({ query }) => query.startsWith('UPDATE products')),
    false
  );
  assert.equal(products.get(10).stock_quantity, 10);
  assert.equal(transaction.releaseCalled, true);
});

test('concurrent sales lock stock and reject the sale that would oversell', async () => {
  const stock = { quantity: 1 };
  const insertGate = {};
  insertGate.promise = new Promise((resolve) => {
    insertGate.open = resolve;
  });
  let resolveFirstInsert;
  const firstInsertStarted = new Promise((resolve) => {
    resolveFirstInsert = resolve;
  });
  let resolveSecondLockAttempt;
  const secondLockAttempt = new Promise((resolve) => {
    resolveSecondLockAttempt = resolve;
  });
  let lockTail = Promise.resolve();
  let lockAttemptCount = 0;
  let nextSaleId = 1;
  let nextClientId = 0;
  pool.connect = async () => {
    const clientId = nextClientId++;
    let releaseLock;
    let hasLock = false;
    let item = null;
    let saleId;
    return {
      async query(query, values) {
        if (query === 'BEGIN') return { rows: [] };
        if (query.includes('FROM products WHERE product_id = ANY')) {
          lockAttemptCount += 1;
          if (lockAttemptCount === 2) resolveSecondLockAttempt();
          const previous = lockTail;
          lockTail = new Promise((resolve) => {
            releaseLock = resolve;
          });
          await previous;
          hasLock = true;
          assert.deepEqual(values, [[10]]);
          return stock.quantity === 0
            ? { rows: [{ ...product(10), stock_quantity: 0 }] }
            : { rows: [{ ...product(10), stock_quantity: stock.quantity }] };
        }
        if (query.startsWith('INSERT INTO sales')) {
          saleId = nextSaleId++;
          if (clientId === 0) {
            resolveFirstInsert();
            await insertGate.promise;
          }
          return { rows: [{ sale_id: saleId }] };
        }
        if (query.startsWith('INSERT INTO sale_items')) {
          item = {
            sale_item_id: saleId,
            product_id: values[1],
            quantity: values[2],
            unit_price: values[3],
          };
          return { rows: [] };
        }
        if (query.startsWith('UPDATE products')) {
          if (stock.quantity < values[0]) return { rows: [] };
          stock.quantity -= values[0];
          return { rows: [{ product_id: values[1] }] };
        }
        if (query.includes('WHERE s.sale_id = $1')) {
          return {
            rows: [
              saleRows({
                sale_id: saleId,
                sale_item_id: item.sale_item_id,
                product_id: item.product_id,
                product_name: 'Product 10',
                quantity: item.quantity,
                unit_price: item.unit_price,
              }),
            ],
          };
        }
        if (query === 'COMMIT' || query === 'ROLLBACK') {
          if (hasLock) releaseLock();
          return { rows: [] };
        }
        assert.fail(`Unexpected concurrent transaction query: ${query}`);
      },
      release() {},
    };
  };

  await withServer(async (baseUrl) => {
    const createRequest = () => fetch(`${baseUrl}/api/sales`, {
      method: 'POST',
      headers: {
        ...authorization('cashier'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ items: [{ product_id: 10, quantity: 1 }] }),
    });
    const firstRequest = createRequest();
    await firstInsertStarted;
    const secondRequest = createRequest();
    await secondLockAttempt;
    insertGate.open();

    const responses = await Promise.all([firstRequest, secondRequest]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
  });

  assert.equal(stock.quantity, 0);
});
