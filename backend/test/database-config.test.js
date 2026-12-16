const assert = require('node:assert/strict');
const { after, test } = require('node:test');

process.env.DATABASE_URL =
  'postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=require&uselibpqcompat=true';

const { pool, testDatabaseConnection } = require('../src/config/database');

after(async () => {
  await pool.end();
});

test('database pool requires certificate verification', () => {
  assert.equal(pool.options.ssl.rejectUnauthorized, true);
  const connectionUrl = new URL(pool.options.connectionString);
  assert.equal(connectionUrl.searchParams.get('sslmode'), 'verify-full');
  assert.equal(connectionUrl.searchParams.has('uselibpqcompat'), false);
});

test('connection check runs a harmless SELECT 1 query', async () => {
  const originalQuery = pool.query;
  let executedQuery;

  pool.query = async (query) => {
    executedQuery = query;
    return { rows: [{ connection_test: 1 }] };
  };

  try {
    assert.equal(await testDatabaseConnection(), true);
    assert.equal(executedQuery, 'SELECT 1 AS connection_test');
  } finally {
    pool.query = originalQuery;
  }
});
