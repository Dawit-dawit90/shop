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

function tokenFor(role) {
  return jwt.sign(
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
}

function authorization(role) {
  return { authorization: `Bearer ${tokenFor(role)}` };
}

test('all category endpoints require authentication', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };

  await withServer(async (baseUrl) => {
    const requests = [
      ['GET', '/api/categories'],
      ['GET', '/api/categories/1'],
      ['POST', '/api/categories', { category_name: 'Beverages' }],
      ['PUT', '/api/categories/1', { category_name: 'Beverages' }],
      ['DELETE', '/api/categories/1'],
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

test('administrators and cashiers can list and retrieve categories', async () => {
  pool.query = async (query, values) => {
    if (query.includes('ORDER BY category_name')) {
      assert.deepEqual(values, [20, 0]);
      return {
        rows: [
          { category_id: 1, category_name: 'Beverages', total_records: '2' },
          { category_id: 2, category_name: 'Food', total_records: '2' },
        ],
      };
    }

    assert.match(query, /WHERE category_id = \$1/);
    assert.deepEqual(values, [2]);
    return { rows: [{ category_id: 2, category_name: 'Food' }] };
  };

  await withServer(async (baseUrl) => {
    for (const role of ['admin', 'cashier']) {
      const headers = authorization(role);
      const listResponse = await fetch(`${baseUrl}/api/categories`, { headers });
      assert.equal(listResponse.status, 200);
      assert.deepEqual(await listResponse.json(), {
        data: [
          { category_id: 1, category_name: 'Beverages' },
          { category_id: 2, category_name: 'Food' },
        ],
        pagination: {
          current_page: 1,
          page_size: 20,
          total_records: 2,
          total_pages: 1,
        },
      });

      const detailResponse = await fetch(`${baseUrl}/api/categories/2`, { headers });
      assert.equal(detailResponse.status, 200);
      assert.deepEqual(await detailResponse.json(), {
        category: { category_id: 2, category_name: 'Food' },
      });
    }
  });
});

test('administrator can create a category with a parameterized query', async () => {
  pool.query = async (query, values) => {
    assert.match(query, /INSERT INTO categories \(category_name\) VALUES \(\$1\)/);
    assert.deepEqual(values, ['Beverages']);
    return { rows: [{ category_id: 9, category_name: 'Beverages' }] };
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/categories`, {
      method: 'POST',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ category_name: '  Beverages  ' }),
    });

    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), {
      category: { category_id: 9, category_name: 'Beverages' },
    });
  });
});

test('cashiers cannot create, update, or delete categories', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };

  await withServer(async (baseUrl) => {
    const requests = [
      ['POST', '/api/categories', { category_name: 'Beverages' }],
      ['PUT', '/api/categories/1', { category_name: 'Beverages' }],
      ['DELETE', '/api/categories/1'],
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

test('category names are validated for create and update', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };

  await withServer(async (baseUrl) => {
    for (const name of ['', '   ', 'x'.repeat(101)]) {
      const createResponse = await fetch(`${baseUrl}/api/categories`, {
        method: 'POST',
        headers: {
          ...authorization('admin'),
          'content-type': 'application/json',
        },
        body: JSON.stringify({ category_name: name }),
      });

      assert.equal(createResponse.status, 400);
    }

    const updateResponse = await fetch(`${baseUrl}/api/categories/1`, {
      method: 'PUT',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ category_name: '   ' }),
    });
    assert.equal(updateResponse.status, 400);
  });

  assert.equal(queryCalled, false);
});

test('category IDs are validated before querying', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };

  await withServer(async (baseUrl) => {
    for (const id of ['0', '-1', '1.5', 'abc', '2147483648']) {
      const response = await fetch(`${baseUrl}/api/categories/${id}`, {
        headers: authorization('admin'),
      });
      assert.equal(response.status, 400, `ID ${id}`);
    }
  });

  assert.equal(queryCalled, false);
});

test('missing categories return 404 for retrieval and update', async () => {
  pool.query = async () => ({ rows: [] });

  await withServer(async (baseUrl) => {
    const getResponse = await fetch(`${baseUrl}/api/categories/42`, {
      headers: authorization('admin'),
    });
    assert.equal(getResponse.status, 404);
    assert.deepEqual(await getResponse.json(), {
      error: { message: 'Category not found.' },
    });

    const updateResponse = await fetch(`${baseUrl}/api/categories/42`, {
      method: 'PUT',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ category_name: 'Food' }),
    });
    assert.equal(updateResponse.status, 404);
  });
});

test('duplicate category names return 409 on create and update', async () => {
  pool.query = async () => {
    const error = new Error('internal duplicate detail');
    error.code = '23505';
    throw error;
  };

  await withServer(async (baseUrl) => {
    const createResponse = await fetch(`${baseUrl}/api/categories`, {
      method: 'POST',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ category_name: 'Food' }),
    });
    assert.equal(createResponse.status, 409);

    const updateResponse = await fetch(`${baseUrl}/api/categories/1`, {
      method: 'PUT',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ category_name: 'Food' }),
    });
    assert.equal(updateResponse.status, 409);

    assert.deepEqual(await updateResponse.json(), {
      error: { message: 'A category with this name already exists.' },
    });
  });
});

test('administrator can update an existing category', async () => {
  pool.query = async (query, values) => {
    assert.match(query, /UPDATE categories SET category_name = \$1 WHERE category_id = \$2/);
    assert.deepEqual(values, ['Drinks', 3]);
    return { rows: [{ category_id: 3, category_name: 'Drinks' }] };
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/categories/3`, {
      method: 'PUT',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ category_name: 'Drinks' }),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      category: { category_id: 3, category_name: 'Drinks' },
    });
  });
});

test('administrator can delete a category and missing IDs return 404', async () => {
  pool.query = async (query, values) => {
    assert.match(query, /DELETE FROM categories WHERE category_id = \$1/);
    assert.deepEqual(values, [5]);
    return { rows: [{ category_id: 5, category_name: 'Seasonal' }] };
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/categories/5`, {
      method: 'DELETE',
      headers: authorization('admin'),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      message: 'Category deleted successfully.',
      category: { category_id: 5, category_name: 'Seasonal' },
    });
  });

  pool.query = async () => ({ rows: [] });
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/categories/5`, {
      method: 'DELETE',
      headers: authorization('admin'),
    });

    assert.equal(response.status, 404);
  });
});

test('deleting a category used by products returns a safe 409 conflict', async () => {
  pool.query = async () => {
    const error = new Error('internal foreign-key detail');
    error.code = '23503';
    throw error;
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/categories/5`, {
      method: 'DELETE',
      headers: authorization('admin'),
    });

    assert.equal(response.status, 409);
    const body = await response.json();
    assert.deepEqual(body, {
      error: {
        message: 'Cannot delete this category because it is used by one or more products.',
      },
    });
    assert.doesNotMatch(JSON.stringify(body), /internal foreign-key detail/);
  });
});
