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

function authorization() {
  const token = jwt.sign(
    { role: 'admin' },
    TEST_SECRET,
    {
      algorithm: 'HS256',
      subject: '1',
      expiresIn: '5m',
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }
  );
  return { authorization: `Bearer ${token}` };
}

const listEndpoints = [
  {
    path: '/api/categories',
    marker: 'FROM categories ',
    order: /ORDER BY category_name, category_id LIMIT \$1 OFFSET \$2/,
    id: 'category_id',
    row: { category_id: 1, category_name: 'Drinks' },
  },
  {
    path: '/api/products',
    marker: 'FROM products ',
    order: /ORDER BY product_name, product_id LIMIT \$1 OFFSET \$2/,
    id: 'product_id',
    row: {
      product_id: 1,
      product_name: 'Coffee',
      category_id: 2,
      unit: 'bag',
      selling_price: '5.00',
      stock_quantity: 4,
      reorder_level: 2,
      created_at: '2026-01-01T00:00:00.000Z',
    },
  },
  {
    path: '/api/suppliers',
    marker: 'FROM suppliers ',
    order: /ORDER BY supplier_name, supplier_id LIMIT \$1 OFFSET \$2/,
    id: 'supplier_id',
    row: {
      supplier_id: 1,
      supplier_name: 'Acme',
      phone: null,
      address: null,
    },
  },
  {
    path: '/api/purchases',
    marker: 'FROM purchases ',
    order: /ORDER BY purchase_date DESC, purchase_id DESC LIMIT \$1 OFFSET \$2/,
    id: 'purchase_id',
    row: {
      purchase_id: 1,
      supplier_id: 1,
      supplier_name: 'Acme',
      user_id: 1,
      username: 'admin',
      purchase_date: '2026-01-01T00:00:00.000Z',
      purchase_item_id: null,
      product_id: null,
      product_name: null,
      quantity: null,
      unit_cost: null,
    },
  },
  {
    path: '/api/sales',
    marker: 'FROM sales ',
    order: /ORDER BY sale_date DESC, sale_id DESC LIMIT \$1 OFFSET \$2/,
    id: 'sale_id',
    row: {
      sale_id: 1,
      user_id: 1,
      username: 'admin',
      sale_date: '2026-01-01T00:00:00.000Z',
      sale_item_id: null,
      product_id: null,
      product_name: null,
      quantity: null,
      unit_price: null,
    },
  },
];

function isEndpointQuery(query, endpoint) {
  return query.includes(endpoint.marker);
}

test('all core list endpoints honor custom paging and stable ordering', async () => {
  pool.query = async (query, values) => {
    const endpoint = listEndpoints.find((item) => isEndpointQuery(query, item));
    assert.ok(endpoint, `Unexpected list query: ${query}`);
    assert.match(query, endpoint.order);
    assert.deepEqual(values, [5, 5]);
    return {
      rows: [{ ...endpoint.row, total_records: '12' }],
    };
  };

  await withServer(async (baseUrl) => {
    for (const endpoint of listEndpoints) {
      const response = await fetch(`${baseUrl}${endpoint.path}?page=2&limit=5`, {
        headers: authorization(),
      });
      assert.equal(response.status, 200, endpoint.path);
      const body = await response.json();
      assert.deepEqual(body.pagination, {
        current_page: 2,
        page_size: 5,
        total_records: 12,
        total_pages: 3,
      });
      assert.equal(body.data.length, 1, endpoint.path);
    }
  });
});

test('page size 100 is accepted and invalid pagination is rejected before querying', async () => {
  let queryCount = 0;
  pool.query = async (query, values) => {
    queryCount += 1;
    assert.deepEqual(values, [100, 0]);
    return { rows: [] };
  };

  await withServer(async (baseUrl) => {
    const maximum = await fetch(`${baseUrl}/api/categories?limit=100`, {
      headers: authorization(),
    });
    assert.equal(maximum.status, 200);
    assert.deepEqual((await maximum.json()).pagination, {
      current_page: 1,
      page_size: 100,
      total_records: 0,
      total_pages: 0,
    });

    for (const endpoint of listEndpoints) {
      for (const query of [
        'page=0',
        'page=-1',
        'page=1.5',
        'page=abc',
        'page=9007199254740991&limit=100',
        'limit=0',
        'limit=-1',
        'limit=1.5',
        'limit=abc',
        'limit=101',
        'limit=1&limit=2',
      ]) {
        const response = await fetch(`${baseUrl}${endpoint.path}?${query}`, {
          headers: authorization(),
        });
        assert.equal(response.status, 400, `${endpoint.path}?${query}`);
      }
    }
  });

  assert.equal(queryCount, 1);
});

test('out-of-range pages return an empty data array and retain the full count', async () => {
  pool.query = async () => ({
    rows: [{
      ...Object.fromEntries(listEndpoints.map(({ id }) => [id, null])),
      total_records: '3',
    }],
  });

  await withServer(async (baseUrl) => {
    for (const endpoint of listEndpoints) {
      const response = await fetch(
        `${baseUrl}${endpoint.path}?page=4&limit=1`,
        { headers: authorization() }
      );
      assert.equal(response.status, 200, endpoint.path);
      const body = await response.json();
      assert.deepEqual(body.data, []);
      assert.deepEqual(body.pagination, {
        current_page: 4,
        page_size: 1,
        total_records: 3,
        total_pages: 3,
      });
    }
  });
});
