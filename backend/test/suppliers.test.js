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

function supplier(overrides = {}) {
  return {
    supplier_id: 7,
    supplier_name: 'Acme Supplies',
    phone: '555-0100',
    address: '12 Market Street',
    ...overrides,
  };
}

test('all supplier endpoints require authentication', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };

  await withServer(async (baseUrl) => {
    const requests = [
      ['GET', '/api/suppliers'],
      ['GET', '/api/suppliers/1'],
      ['POST', '/api/suppliers', { supplier_name: 'Acme Supplies' }],
      ['PUT', '/api/suppliers/1', { supplier_name: 'Acme Supplies' }],
      ['DELETE', '/api/suppliers/1'],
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

test('administrators and cashiers can list and retrieve suppliers', async () => {
  const rows = [
    supplier({ total_records: '2' }),
    supplier({ supplier_id: 8, supplier_name: 'Other Supplies', total_records: '2' }),
  ];
  pool.query = async (query, values) => {
    if (query.includes('ORDER BY supplier_name')) {
      assert.deepEqual(values, [20, 0]);
      return { rows };
    }

    assert.match(query, /WHERE supplier_id = \$1/);
    assert.deepEqual(values, [7]);
    return { rows: [supplier()] };
  };

  await withServer(async (baseUrl) => {
    for (const role of ['admin', 'cashier']) {
      const headers = authorization(role);
      const listResponse = await fetch(`${baseUrl}/api/suppliers`, { headers });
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

      const detailResponse = await fetch(`${baseUrl}/api/suppliers/7`, { headers });
      assert.equal(detailResponse.status, 200);
      const { total_records, ...expectedSupplier } = rows[0];
      assert.deepEqual(await detailResponse.json(), { supplier: expectedSupplier });
    }
  });
});

test('administrator can create a supplier with parameterized values', async () => {
  pool.query = async (query, values) => {
    assert.match(query, /INSERT INTO suppliers \(supplier_name, phone, address\)/);
    assert.match(query, /VALUES \(\$1, \$2, \$3\)/);
    assert.deepEqual(values, ['Acme Supplies', '555-0100', '12 Market Street']);
    return { rows: [supplier()] };
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/suppliers`, {
      method: 'POST',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        supplier_name: ' Acme Supplies ',
        phone: '555-0100',
        address: '12 Market Street',
      }),
    });

    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { supplier: supplier() });
  });
});

test('omitted supplier phone and address are stored as null', async () => {
  pool.query = async (query, values) => {
    assert.deepEqual(values, ['Acme Supplies', null, null]);
    return { rows: [supplier({ phone: null, address: null })] };
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/suppliers`, {
      method: 'POST',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ supplier_name: 'Acme Supplies' }),
    });

    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), {
      supplier: supplier({ phone: null, address: null }),
    });
  });
});

test('cashiers cannot create, update, or delete suppliers', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };

  await withServer(async (baseUrl) => {
    const requests = [
      ['POST', '/api/suppliers', { supplier_name: 'Acme Supplies' }],
      ['PUT', '/api/suppliers/1', { supplier_name: 'Acme Supplies' }],
      ['DELETE', '/api/suppliers/1'],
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

test('supplier names, phone numbers, and addresses are validated', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };

  const invalidSuppliers = [
    {},
    { supplier_name: '' },
    { supplier_name: '   ' },
    { supplier_name: 'x'.repeat(101) },
    { supplier_name: 'Acme Supplies', phone: 'x'.repeat(21) },
    { supplier_name: 'Acme Supplies', phone: 123 },
    { supplier_name: 'Acme Supplies', address: 'x'.repeat(151) },
    { supplier_name: 'Acme Supplies', address: 123 },
  ];

  await withServer(async (baseUrl) => {
    for (const body of invalidSuppliers) {
      const response = await fetch(`${baseUrl}/api/suppliers`, {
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
      { supplier_name: 'Acme Supplies', phone: 'x'.repeat(21) },
      { supplier_name: 'Acme Supplies', address: 'x'.repeat(151) },
    ]) {
      const response = await fetch(`${baseUrl}/api/suppliers/1`, {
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

test('invalid supplier IDs are rejected before querying', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };

  await withServer(async (baseUrl) => {
    for (const id of ['0', '-1', '1.5', 'abc', '2147483648']) {
      const response = await fetch(`${baseUrl}/api/suppliers/${id}`, {
        headers: authorization('admin'),
      });
      assert.equal(response.status, 400, `ID ${id}`);
    }
  });

  assert.equal(queryCalled, false);
});

test('administrator can update a supplier and clear nullable fields', async () => {
  pool.query = async (query, values) => {
    assert.match(query, /UPDATE suppliers SET supplier_name = \$1, phone = \$2, address = \$3/);
    assert.deepEqual(values, ['Acme Trading', null, null, 7]);
    return { rows: [supplier({
      supplier_name: 'Acme Trading',
      phone: null,
      address: null,
    })] };
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/suppliers/7`, {
      method: 'PUT',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        supplier_name: 'Acme Trading',
        phone: null,
        address: null,
      }),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      supplier: supplier({
        supplier_name: 'Acme Trading',
        phone: null,
        address: null,
      }),
    });
  });
});

test('missing suppliers return 404 for retrieval, update, and deletion', async () => {
  pool.query = async () => ({ rows: [] });

  await withServer(async (baseUrl) => {
    const getResponse = await fetch(`${baseUrl}/api/suppliers/42`, {
      headers: authorization('admin'),
    });
    assert.equal(getResponse.status, 404);
    assert.deepEqual(await getResponse.json(), {
      error: { message: 'Supplier not found.' },
    });

    const updateResponse = await fetch(`${baseUrl}/api/suppliers/42`, {
      method: 'PUT',
      headers: {
        ...authorization('admin'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ supplier_name: 'Acme Supplies' }),
    });
    assert.equal(updateResponse.status, 404);

    const deleteResponse = await fetch(`${baseUrl}/api/suppliers/42`, {
      method: 'DELETE',
      headers: authorization('admin'),
    });
    assert.equal(deleteResponse.status, 404);
  });
});

test('administrator can delete a supplier; purchase references return a safe conflict', async () => {
  pool.query = async (query, values) => {
    assert.match(query, /DELETE FROM suppliers WHERE supplier_id = \$1/);
    assert.deepEqual(values, [7]);
    return { rows: [supplier()] };
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/suppliers/7`, {
      method: 'DELETE',
      headers: authorization('admin'),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      message: 'Supplier deleted successfully.',
      supplier: supplier(),
    });
  });

  pool.query = async () => {
    const error = new Error('internal foreign-key detail');
    error.code = '23503';
    throw error;
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/suppliers/7`, {
      method: 'DELETE',
      headers: authorization('admin'),
    });

    assert.equal(response.status, 409);
    const body = await response.json();
    assert.deepEqual(body, {
      error: {
        message: 'Cannot delete this supplier because it is referenced by existing purchase records.',
      },
    });
    assert.doesNotMatch(JSON.stringify(body), /internal foreign-key detail/);
  });
});
