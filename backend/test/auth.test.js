const assert = require('node:assert/strict');
const { after, afterEach, before, test } = require('node:test');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const TEST_SECRET = 'test-only-secret-with-at-least-32-bytes';
const TEST_PASSWORD = 'Correct-Horse-Battery-123!';
process.env.DATABASE_URL =
  'postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=verify-full';
process.env.JWT_SECRET = TEST_SECRET;
process.env.LOGIN_RATE_LIMIT_MAX = '100';
process.env.LOGIN_RATE_LIMIT_WINDOW_MS = '900000';

const app = require('../src/app');
const { JWT_AUDIENCE, JWT_ISSUER } = require('../src/config/jwt');
const { pool } = require('../src/config/database');
const { createInitialAdmin } = require('../src/services/user-service');

let passwordHash;
const originalQuery = pool.query;
const originalConnect = pool.connect;
const originalCompare = bcrypt.compare;

before(async () => {
  passwordHash = await bcrypt.hash(TEST_PASSWORD, 4);
});

afterEach(() => {
  pool.query = originalQuery;
  pool.connect = originalConnect;
  bcrypt.compare = originalCompare;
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

function authorizationToken(role, userId = 7) {
  return jwt.sign(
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
}

test('login returns a signed token and never returns the password hash', async () => {
  pool.query = async (query, values) => {
    assert.match(query, /FROM users WHERE username = \$1/);
    assert.deepEqual(values, ['store_admin']);
    return {
      rows: [{
        user_id: 7,
        username: 'store_admin',
        password_hash: passwordHash,
        role: 'admin',
      }],
    };
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'store_admin', password: TEST_PASSWORD }),
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.tokenType, 'Bearer');
    assert.equal(body.expiresIn, 900);
    assert.equal(body.user.user_id, 7);
    assert.equal(body.user.role, 'admin');
    assert.equal(Object.hasOwn(body.user, 'password_hash'), false);

    const claims = jwt.verify(body.accessToken, TEST_SECRET, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    assert.equal(claims.sub, '7');
    assert.equal(claims.role, 'admin');
  });
});

test('login rejects an incorrect password with a generic 401', async () => {
  pool.query = async () => ({
    rows: [{
      user_id: 7,
      username: 'store_admin',
      password_hash: passwordHash,
      role: 'admin',
    }],
  });

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'store_admin', password: 'wrong-password' }),
    });

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      error: { message: 'Invalid username or password.' },
    });
  });
});

test('login compares a dummy hash for an unknown username and returns the same generic 401', async () => {
  const comparedHashes = [];
  pool.query = async () => ({ rows: [] });
  bcrypt.compare = async (password, hash) => {
    assert.equal(password, TEST_PASSWORD);
    comparedHashes.push(hash);
    return false;
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'unknown_user', password: TEST_PASSWORD }),
    });

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      error: { message: 'Invalid username or password.' },
    });
  });

  assert.equal(comparedHashes.length, 1);
  assert.notEqual(comparedHashes[0], passwordHash);
});

test('admin and cashier accounts can both log in successfully', async () => {
  pool.query = async (query, values) => ({
    rows: [{
      user_id: values[0] === 'store_admin' ? 7 : 8,
      username: values[0],
      password_hash: passwordHash,
      role: values[0] === 'store_admin' ? 'admin' : 'cashier',
    }],
  });

  await withServer(async (baseUrl) => {
    for (const [username, role] of [
      ['store_admin', 'admin'],
      ['store_cashier', 'cashier'],
    ]) {
      const response = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password: TEST_PASSWORD }),
      });

      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.user.username, username);
      assert.equal(body.user.role, role);
      assert.equal(Object.hasOwn(body.user, 'password_hash'), false);
    }
  });
});

test('user creation requires authentication and an administrator role', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };

  await withServer(async (baseUrl) => {
    const missingToken = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'new_cashier',
        password: TEST_PASSWORD,
        role: 'cashier',
      }),
    });
    assert.equal(missingToken.status, 401);

    const invalidToken = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer not-a-valid-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        username: 'new_cashier',
        password: TEST_PASSWORD,
        role: 'cashier',
      }),
    });
    assert.equal(invalidToken.status, 401);

    const cashierToken = authorizationToken('cashier');
    const forbidden = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${cashierToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        username: 'new_cashier',
        password: TEST_PASSWORD,
        role: 'cashier',
      }),
    });
    assert.equal(forbidden.status, 403);
    assert.equal(queryCalled, false);
  });
});

test('administrator creation hashes the password and returns only public fields', async () => {
  let insertedValues;
  pool.query = async (query, values) => {
    assert.match(query, /INSERT INTO users \(username, password_hash, role\)/);
    insertedValues = values;
    return {
      rows: [{
        user_id: 11,
        username: values[0],
        role: values[2],
        created_at: new Date('2026-01-01T00:00:00.000Z'),
      }],
    };
  };

  const adminToken = authorizationToken('admin');
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        username: 'new_cashier',
        password: TEST_PASSWORD,
        role: 'cashier',
      }),
    });
    const body = await response.json();

    assert.equal(response.status, 201);
    assert.equal(body.user.user_id, 11);
    assert.equal(body.user.username, 'new_cashier');
    assert.equal(body.user.role, 'cashier');
    assert.equal(Object.hasOwn(body.user, 'password_hash'), false);
    assert.notEqual(insertedValues[1], TEST_PASSWORD);
    assert.equal(await bcrypt.compare(TEST_PASSWORD, insertedValues[1]), true);
  });
});

test('administrator user creation validates roles and handles duplicate usernames', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    const error = new Error('unique constraint');
    error.code = '23505';
    throw error;
  };
  const adminToken = authorizationToken('admin');

  await withServer(async (baseUrl) => {
    const invalidRole = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        username: 'new_cashier',
        password: TEST_PASSWORD,
        role: 'manager',
      }),
    });
    assert.equal(invalidRole.status, 400);
    assert.equal(queryCalled, false);

    const duplicate = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        username: 'existing_user',
        password: TEST_PASSWORD,
        role: 'cashier',
      }),
    });
    assert.equal(duplicate.status, 409);
    assert.deepEqual(await duplicate.json(), {
      error: { message: 'Username already exists.' },
    });
  });
});

test('administrator user creation rejects invalid usernames and short passwords', async () => {
  let queryCalled = false;
  pool.query = async () => {
    queryCalled = true;
    return { rows: [] };
  };
  const adminToken = authorizationToken('admin');

  await withServer(async (baseUrl) => {
    for (const body of [
      { username: 'bad username', password: TEST_PASSWORD, role: 'cashier' },
      { username: 'new_cashier', password: 'short', role: 'cashier' },
    ]) {
      const response = await fetch(`${baseUrl}/api/users`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      assert.equal(response.status, 400);
    }

    assert.equal(queryCalled, false);
  });
});

test('initial admin bootstrap serializes creation and stores only a bcrypt hash', async () => {
  const statements = [];
  let insertedValues;

  pool.connect = async () => ({
    query: async (query, values = []) => {
      statements.push(query);

      if (query === 'SELECT user_id FROM users WHERE role = $1 LIMIT 1') {
        return { rows: [], rowCount: 0 };
      }

      if (query.startsWith('INSERT INTO users')) {
        insertedValues = values;
        return {
          rows: [{
            user_id: 21,
            username: values[0],
            role: values[2],
            created_at: new Date('2026-01-01T00:00:00.000Z'),
          }],
        };
      }

      return { rows: [], rowCount: 0 };
    },
    release() {},
  });

  const admin = await createInitialAdmin({
    username: 'first_admin',
    password: TEST_PASSWORD,
  });

  assert.equal(admin.user_id, 21);
  assert.equal(admin.role, 'admin');
  assert.ok(statements.some((query) => query.includes('pg_advisory_xact_lock')));
  assert.ok(statements.includes('COMMIT'));
  assert.equal(insertedValues[2], 'admin');
  assert.notEqual(insertedValues[1], TEST_PASSWORD);
  assert.equal(await bcrypt.compare(TEST_PASSWORD, insertedValues[1]), true);
});

test('initial admin bootstrap refuses a second administrator', async () => {
  const statements = [];
  pool.connect = async () => ({
    query: async (query) => {
      statements.push(query);

      if (query === 'SELECT user_id FROM users WHERE role = $1 LIMIT 1') {
        return { rows: [{ user_id: 1 }], rowCount: 1 };
      }

      return { rows: [], rowCount: 0 };
    },
    release() {},
  });

  await assert.rejects(
    createInitialAdmin({
      username: 'second_admin',
      password: TEST_PASSWORD,
    }),
    { status: 409, message: 'An administrator already exists.' }
  );
  assert.ok(statements.includes('ROLLBACK'));
  assert.equal(statements.some((query) => query.startsWith('INSERT INTO users')), false);
});
