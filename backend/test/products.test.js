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

function authorization(role) {
  const token = jwt.sign(
    { role },
    TEST_SECRET,
    {
      algorithm: 'HS256',
      subject: role === 'admin' ? '1' : '2',
      expiresIn: '5m',
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }
  );
  return { authorization: `Bearer ${token}` };
}

function product(overrides = {}) {
  return {
    product_id: 7,
    product_name: 'Coffee',
    category_id: 2,
    unit: 'bag',
    selling_price: '12.50',
    stock_quantity: 8,
    reorder_level: 3,
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('all product endpoints require authentication', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };

  await withServer(async (baseUrl) => {
    const requests = [
      ['GET', '/api/products'],
      ['GET', '/api/products/1'],
      ['POST', '/api/products', { product_name: 'Coffee', selling_price: 1 }],
      ['PUT', '/api/products/1', { product_name: 'Coffee' }],
      ['DELETE', '/api/products/1'],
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

test('administrators and cashiers can list and retrieve products', async () => {
  const rows = [
    product({ total_records: '2' }),
    product({ product_id: 8, product_name: 'Tea', total_records: '2' }),
  ];
  pool.query = async (query, values) => {
    if (query.includes('ORDER BY product_name')) {
      assert.deepEqual(values, [20, 0]);
      return { rows };
    }

    assert.match(query, /WHERE product_id = \$1/);
    assert.deepEqual(values, [7]);
    return { rows: [product()] };
  };

  await withServer(async (baseUrl) => {
    for (const role of ['admin', 'cashier']) {
      const headers = authorization(role);
      const listResponse = await fetch(`${baseUrl}/api/products`, { headers });
      assert.equal(listResponse.status, 200);
      assert.deepEqual(await listResponse.json(), {
        data: rows.map(({ total_records, ...item }) => item),
        pagination: {
          current_page: 1,
          page_size: 20,
          total_records: 2,
          total_pages: 1,
        },
      });

      const detailResponse = await fetch(`${baseUrl}/api/products/7`, { headers });
      assert.equal(detailResponse.status, 200);
      const { total_records, ...expectedProduct } = rows[0];
      assert.deepEqual(await detailResponse.json(), { product: expectedProduct });
    }
  });
});

test('administrator can create a product using a parameterized query and schema defaults', async () => {
  pool.query = async (query, values) => {
    assert.match(
      query,
      /INSERT INTO products \(product_name, category_id, unit, selling_price, stock_quantity, reorder_level\)/
    );
    assert.match(query, /VALUES \(\$1, \$2, \$3, \$4, \$5, \$6\)/);
    assert.deepEqual(values, ['Coffee', null, 'piece', 0, 0, 5]);
    return { rows: [product({ category_id: null, unit: 'piece', selling_price: '0.00',
      stock_quantity: 0, reorder_level: 5 })] };
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ product_name: ' Coffee ', selling_price: 0 }),
    });

    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.product.product_name, 'Coffee');
    assert.equal(body.product.category_id, null);
    assert.equal(body.product.unit, 'piece');
    assert.equal(body.product.stock_quantity, 0);
    assert.equal(body.product.reorder_level, 5);
  });
});

test('cashiers cannot create, update, or delete products', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };

  await withServer(async (baseUrl) => {
    const requests = [
      ['POST', '/api/products', { product_name: 'Coffee', selling_price: 1 }],
      ['PUT', '/api/products/1', { product_name: 'Coffee' }],
      ['DELETE', '/api/products/1'],
    ];

    for (const [method, path, body] of requests) {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          ...authorization('cashier'),
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });

      assert.equal(response.status, 403, `${method} ${path}`);
      assert.deepEqual(await response.json(), {
        error: { message: 'You do not have permission to perform this action.' },
      });
    }
  });

  assert.equal(queryCalled, false);
});

test('product creation and updates validate required and supplied fields', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };

  const invalidProducts = [
    { selling_price: 1 },
    { product_name: '   ', selling_price: 1 },
    { product_name: 'x'.repeat(101), selling_price: 1 },
    { product_name: 'Coffee' },
    { product_name: 'Coffee', selling_price: -1 },
    { product_name: 'Coffee', selling_price: '1.00' },
    { product_name: 'Coffee', selling_price: 1, category_id: 0 },
    { product_name: 'Coffee', selling_price: 1, category_id: '2' },
    { product_name: 'Coffee', selling_price: 1, unit: 'x'.repeat(21) },
    { product_name: 'Coffee', selling_price: 1, unit: null },
    { product_name: 'Coffee', selling_price: 1, stock_quantity: -1 },
    { product_name: 'Coffee', selling_price: 1, stock_quantity: 1.5 },
    { product_name: 'Coffee', selling_price: 1, reorder_level: -1 },
    { product_name: 'Coffee', selling_price: 1, reorder_level: 1.5 },
  ];

  await withServer(async (baseUrl) => {
    for (const body of invalidProducts) {
      const response = await fetch(`${baseUrl}/api/products`, {
        method: 'POST',
        headers: {
          ...authorization('admin'),
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      assert.equal(response.status, 400, JSON.stringify(body));
    }

    for (const body of [
      { product_name: 'Coffee', selling_price: -1 },
      { product_name: 'Coffee', category_id: 1.5 },
      { product_name: 'Coffee', unit: 'x'.repeat(21) },
      { product_name: 'Coffee', stock_quantity: -1 },
      { product_name: 'Coffee', reorder_level: 1.5 },
    ]) {
      const response = await fetch(`${baseUrl}/api/products/1`, {
        method: 'PUT',
        headers: {
          ...authorization('admin'),
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      assert.equal(response.status, 400, JSON.stringify(body));
    }
  });

  assert.equal(queryCalled, false);
});

test('invalid product path IDs are rejected before querying', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };

  await withServer(async (baseUrl) => {
    for (const id of ['0', '-1', '1.5', 'abc', '2147483648']) {
      const response = await fetch(`${baseUrl}/api/products/${id}`, {
        headers: authorization('admin'),
      });
      assert.equal(response.status, 400, `ID ${id}`);
    }
  });

  assert.equal(queryCalled, false);
});

test('administrator can update a product and clear its category', async () => {
  pool.query = async (query, values) => {
    assert.match(query, /UPDATE products SET product_name = \$1, category_id = \$2/);
    assert.deepEqual(values, ['Coffee beans', null, 7]);
    return { rows: [product({ product_name: 'Coffee beans', category_id: null })] };
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/products/7`, {
      method: 'PUT',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ product_name: 'Coffee beans', category_id: null }),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      product: product({ product_name: 'Coffee beans', category_id: null }),
    });
  });
});

test('missing products return 404 for retrieval, update, and deletion', async () => {
  pool.query = async () => ({ rows: [] });

  await withServer(async (baseUrl) => {
    const getResponse = await fetch(`${baseUrl}/api/products/42`, {
      headers: authorization('admin'),
    });
    assert.equal(getResponse.status, 404);
    assert.deepEqual(await getResponse.json(), {
      error: { message: 'Product not found.' },
    });

    const updateResponse = await fetch(`${baseUrl}/api/products/42`, {
      method: 'PUT',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ product_name: 'Coffee' }),
    });
    assert.equal(updateResponse.status, 404);

    const deleteResponse = await fetch(`${baseUrl}/api/products/42`, {
      method: 'DELETE',
      headers: authorization('admin'),
    });
    assert.equal(deleteResponse.status, 404);
  });
});

test('invalid category references return a client error on create and update', async () => {
  pool.query = async () => {
    const error = new Error('internal foreign-key detail');
    error.code = '23503';
    throw error;
  };

  await withServer(async (baseUrl) => {
    const createResponse = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ product_name: 'Coffee', selling_price: 1, category_id: 999 }),
    });
    assert.equal(createResponse.status, 400);
    assert.deepEqual(await createResponse.json(), {
      error: { message: 'Category does not exist.' },
    });

    const updateResponse = await fetch(`${baseUrl}/api/products/7`, {
      method: 'PUT',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ product_name: 'Coffee', category_id: 999 }),
    });
    assert.equal(updateResponse.status, 400);
    assert.doesNotMatch(JSON.stringify(await updateResponse.json()), /internal foreign-key detail/);
  });
});

test('administrator can delete a product; historical references return a safe conflict', async () => {
  pool.query = async (query, values) => {
    assert.match(query, /DELETE FROM products WHERE product_id = \$1/);
    assert.deepEqual(values, [7]);
    return { rows: [product()] };
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/products/7`, {
      method: 'DELETE',
      headers: authorization('admin'),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      message: 'Product deleted successfully.',
      product: product(),
    });
  });

  pool.query = async () => {
    const error = new Error('internal foreign-key detail');
    error.code = '23503';
    throw error;
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/products/7`, {
      method: 'DELETE',
      headers: authorization('admin'),
    });
    assert.equal(response.status, 409);

    const body = await response.json();
    assert.deepEqual(body, {
      error: {
        message: 'Cannot delete this product because it is referenced by existing records.',
      },
    });
    assert.doesNotMatch(JSON.stringify(body), /internal foreign-key detail/);
  });
});
