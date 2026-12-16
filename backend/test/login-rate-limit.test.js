const assert = require('node:assert/strict');
const { after, test } = require('node:test');
const bcrypt = require('bcrypt');

const TEST_SECRET = 'test-only-secret-with-at-least-32-bytes';
process.env.DATABASE_URL =
  'postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=verify-full';
process.env.JWT_SECRET = TEST_SECRET;
process.env.LOGIN_RATE_LIMIT_MAX = '2';
process.env.LOGIN_RATE_LIMIT_WINDOW_MS = '250';

const app = require('../src/app');
const { pool } = require('../src/config/database');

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

test('login attempts from one IP are limited and the quota resets after its window', async () => {
  const originalQuery = pool.query;
  const originalCompare = bcrypt.compare;
  let queryCount = 0;
  let comparisonResult = true;
  pool.query = async () => {
    queryCount += 1;
    return {
      rows: [{
        user_id: 7,
        username: 'store_admin',
        password_hash: 'test-hash',
        role: 'admin',
      }],
    };
  };
  bcrypt.compare = async () => comparisonResult;

  try {
    await withServer(async (baseUrl) => {
      const login = () => fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'store_admin', password: 'wrong-password' }),
      });

      assert.equal((await login()).status, 200);
      comparisonResult = false;
      assert.equal((await login()).status, 401);
      assert.equal((await login()).status, 401);

      const limited = await login();
      assert.equal(limited.status, 429);
      assert.deepEqual(await limited.json(), {
        error: {
          message: 'Too many failed login attempts. Please try again later.',
        },
      });
      assert.equal(queryCount, 3);
      assert.equal((await fetch(`${baseUrl}/api/health`)).status, 200);

      await new Promise((resolve) => setTimeout(resolve, 300));
      assert.equal((await login()).status, 401);
      assert.equal(queryCount, 4);
    });
  } finally {
    pool.query = originalQuery;
    bcrypt.compare = originalCompare;
  }
});
