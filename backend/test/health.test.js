const assert = require('node:assert/strict');
const { once } = require('node:events');
const { after, afterEach, test } = require('node:test');

process.env.DATABASE_URL =
  'postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=verify-full';

const app = require('../src/app');
const { pool } = require('../src/config/database');

const originalQuery = pool.query;

afterEach(() => {
  pool.query = originalQuery;
});

after(async () => {
  await pool.end();
});

async function withServer(run) {
  const server = app.listen(0);
  await once(server, 'listening');

  try {
    const address = server.address();
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

test('GET /api/health returns a JSON status', async () => {
  pool.query = async () => {
    throw new Error('Database must not be queried for liveness.');
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`);

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await response.json(), { status: 'ok' });
  });
});

test('GET /api/health remains healthy when the database is unavailable', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    throw new Error('database unavailable');
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
  });

  assert.equal(queryCalled, false);
});

test('GET /api/ready returns ready when the database query succeeds', async () => {
  pool.query = async (query) => {
    assert.equal(query, 'SELECT 1 AS connection_test');
    return { rows: [{ connection_test: 1 }] };
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/ready`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      status: 'ready',
      database: 'connected',
    });
  });
});

test('GET /api/ready returns a sanitized 503 when the database query fails', async () => {
  const sensitiveMessage = 'password=private database-url=postgres://private';
  const logMessages = [];
  const originalConsoleError = console.error;
  pool.query = async () => {
    const error = new Error(sensitiveMessage);
    error.code = '08006';
    throw error;
  };
  console.error = (message) => logMessages.push(message);

  try {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/ready`);
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), {
        status: 'not_ready',
        database: 'unavailable',
      });
    });
  } finally {
    console.error = originalConsoleError;
  }

  assert.equal(logMessages.length, 1);
  assert.match(logMessages[0], /Database readiness check failed \(08006\)\./);
  assert.doesNotMatch(logMessages[0], /private|password|postgres:\/\//i);
});

test('invalid JSON receives a clear client error', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      error: { message: 'Invalid JSON request body' },
    });
  });
});

test('unknown routes return a JSON 404', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/unknown`);

    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), {
      error: { message: 'Route not found' },
    });
  });
});
