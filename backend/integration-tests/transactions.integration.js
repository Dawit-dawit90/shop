const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { after, before, test } = require('node:test');
const jwt = require('jsonwebtoken');
const { Client } = require('pg');

const JWT_SECRET = 'integration-test-secret-with-at-least-32-bytes';
const TEST_DATABASE_URL = process.env.INTEGRATION_TEST_DATABASE_URL;
const TEST_DATABASE_MARKER = /(?:^|[-_])(test|testing|integration|ci)(?:[-_]|$)/i;

function parseDatabaseUrl(value, variableName) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${variableName} must be a valid PostgreSQL URL.`);
  }

  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error(`${variableName} must use the postgres or postgresql scheme.`);
  }

  const databaseName = decodeURIComponent(url.pathname.slice(1));
  if (!databaseName) {
    throw new Error(`${variableName} must specify a database name.`);
  }

  return { url, databaseName };
}

function normalizedDatabaseHostname(url) {
  return url.hostname.toLowerCase().replace(/-pooler(?=\.|$)/g, '');
}

function assertDirectNeonEndpoint(url) {
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  const isNeonEndpoint = hostname.endsWith('.neon.tech');
  const hasPoolerLabel = hostname
    .split('.')
    .some((label) => /(?:^|-)pooler(?:-|$)/.test(label));

  if (isNeonEndpoint && hasPoolerLabel) {
    throw new Error(
      'INTEGRATION_TEST_DATABASE_URL must use a direct Neon endpoint, not a pooled endpoint.'
    );
  }
}

if (!TEST_DATABASE_URL) {
  throw new Error(
    'INTEGRATION_TEST_DATABASE_URL is required; integration tests will not use DATABASE_URL or backend/.env.'
  );
}

const testTarget = parseDatabaseUrl(
  TEST_DATABASE_URL,
  'INTEGRATION_TEST_DATABASE_URL'
);
assertDirectNeonEndpoint(testTarget.url);
if (!TEST_DATABASE_MARKER.test(testTarget.databaseName)) {
  throw new Error(
    'The integration database name must contain a separate test, testing, integration, or ci segment.'
  );
}

for (const variableName of ['DATABASE_URL', 'PRODUCTION_DATABASE_URL']) {
  const otherUrl = process.env[variableName];
  if (!otherUrl) continue;

  const otherTarget = parseDatabaseUrl(otherUrl, variableName);
  if (
    normalizedDatabaseHostname(testTarget.url) ===
      normalizedDatabaseHostname(otherTarget.url) &&
    (testTarget.url.port || '5432') === (otherTarget.url.port || '5432') &&
    testTarget.databaseName === otherTarget.databaseName
  ) {
    throw new Error(
      'The integration test database must not be the same database as DATABASE_URL or PRODUCTION_DATABASE_URL.'
    );
  }
}

const runId = randomBytes(6).toString('hex');
const schemaName = `it_${runId}`;
const dataPrefix = `INTEGRATION TEST ${runId}`;
const testUserId = 1;
const testUserName = `${dataPrefix} user`;

if (!/^it_[0-9a-f]{12}$/.test(schemaName)) {
  throw new Error('The generated integration schema name is invalid.');
}

let setupClient;
let schemaCreated = false;
let pool;
let app;
let server;
let baseUrl;
let JWT_ISSUER;
let JWT_AUDIENCE;

function databaseUrlWithoutStartupOptions(url) {
  const connectionUrl = new URL(url);
  connectionUrl.searchParams.delete('options');
  return connectionUrl.toString();
}

async function setTestSchemaSearchPath(client) {
  await client.query("SELECT set_config('search_path', $1, false)", [
    schemaName,
  ]);
}

function authorization(role) {
  const token = jwt.sign(
    { role },
    JWT_SECRET,
    {
      algorithm: 'HS256',
      subject: String(testUserId),
      expiresIn: '5m',
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }
  );
  return { authorization: `Bearer ${token}` };
}

async function postJson(path, body, role = 'admin') {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      ...authorization(role),
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

async function insertProduct(label, stockQuantity, sellingPrice = '10.00') {
  const result = await pool.query(
    'INSERT INTO products ' +
      '(product_name, selling_price, stock_quantity) VALUES ($1, $2, $3) ' +
      'RETURNING product_id',
    [`${dataPrefix} ${label}`, sellingPrice, stockQuantity]
  );
  return result.rows[0].product_id;
}

async function insertSupplier() {
  const result = await pool.query(
    'INSERT INTO suppliers (supplier_name) VALUES ($1) RETURNING supplier_id',
    [`${dataPrefix} supplier`]
  );
  return result.rows[0].supplier_id;
}

async function stockFor(productId) {
  const result = await pool.query(
    'SELECT stock_quantity FROM products WHERE product_id = $1',
    [productId]
  );
  return result.rows[0].stock_quantity;
}

async function rowCount(tableName) {
  const result = await pool.query(`SELECT COUNT(*)::integer AS count FROM ${tableName}`);
  return result.rows[0].count;
}

async function setUpTestSchema() {
  await setupClient.query(`CREATE SCHEMA "${schemaName}"`);
  schemaCreated = true;
  await setTestSchemaSearchPath(setupClient);

  const schema = `"${schemaName}"`;
  const statements = [
    `CREATE TABLE ${schema}.users (` +
      'user_id integer PRIMARY KEY, username text NOT NULL)',
    `CREATE TABLE ${schema}.suppliers (` +
      'supplier_id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, ' +
      'supplier_name text NOT NULL)',
    `CREATE TABLE ${schema}.products (` +
      'product_id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, ' +
      'product_name text NOT NULL, selling_price numeric(12, 2) NOT NULL ' +
      'CHECK (selling_price >= 0), stock_quantity integer NOT NULL ' +
      'CHECK (stock_quantity >= 0))',
    `CREATE TABLE ${schema}.purchases (` +
      'purchase_id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, ' +
      'supplier_id integer NOT NULL REFERENCES ' + schema + '.suppliers(supplier_id), ' +
      'user_id integer REFERENCES ' + schema + '.users(user_id), ' +
      'purchase_date timestamptz NOT NULL DEFAULT now())',
    `CREATE TABLE ${schema}.purchase_items (` +
      'purchase_item_id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, ' +
      'purchase_id integer NOT NULL REFERENCES ' + schema + '.purchases(purchase_id), ' +
      'product_id integer NOT NULL REFERENCES ' + schema + '.products(product_id), ' +
      'quantity integer NOT NULL CHECK (quantity > 0), ' +
      'unit_cost numeric(12, 2) NOT NULL CHECK (' +
      'unit_cost >= 0 AND unit_cost <> 9999999999.99))',
    `CREATE TABLE ${schema}.sales (` +
      'sale_id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, ' +
      'user_id integer REFERENCES ' + schema + '.users(user_id), ' +
      'sale_date timestamptz NOT NULL DEFAULT now())',
    `CREATE TABLE ${schema}.sale_items (` +
      'sale_item_id integer GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, ' +
      'sale_id integer NOT NULL REFERENCES ' + schema + '.sales(sale_id), ' +
      'product_id integer NOT NULL REFERENCES ' + schema + '.products(product_id), ' +
      'quantity integer NOT NULL CHECK (quantity > 0), ' +
      'unit_price numeric(12, 2) NOT NULL CHECK (' +
      'unit_price >= 0 AND unit_price <> 9999999999.99))',
  ];

  for (const statement of statements) {
    await setupClient.query(statement);
  }
}

before(async () => {
  process.env.DATABASE_URL = databaseUrlWithoutStartupOptions(TEST_DATABASE_URL);
  process.env.JWT_SECRET = JWT_SECRET;

  const connectionUrl = new URL(databaseUrlWithoutStartupOptions(TEST_DATABASE_URL));
  connectionUrl.searchParams.set('sslmode', 'verify-full');
  connectionUrl.searchParams.delete('uselibpqcompat');
  setupClient = new Client({
    connectionString: connectionUrl.toString(),
    ssl: { rejectUnauthorized: true },
  });
  try {
    await setupClient.connect();
  } catch (error) {
    const code = typeof error.code === 'string' ? error.code : 'unknown';
    throw new Error(
      `Could not connect to the integration PostgreSQL database (${code}); connection details were not logged.`
    );
  }
  const connectedDatabase = await setupClient.query(
    'SELECT current_database() AS database_name'
  );
  if (!TEST_DATABASE_MARKER.test(connectedDatabase.rows[0].database_name)) {
    throw new Error(
      'The connected PostgreSQL database name is not marked for testing; refusing to continue.'
    );
  }
  await setUpTestSchema();

  const database = require('../src/config/database');
  pool = database.pool;
  assert.equal(pool.totalCount, 0);
  pool.options.onConnect = setTestSchemaSearchPath;
  const schemaResult = await pool.query('SELECT current_schema() AS schema_name');
  assert.equal(schemaResult.rows[0].schema_name, schemaName);

  const jwtConfig = require('../src/config/jwt');
  JWT_ISSUER = jwtConfig.JWT_ISSUER;
  JWT_AUDIENCE = jwtConfig.JWT_AUDIENCE;
  app = require('../src/app');

  await pool.query(
    'INSERT INTO users (user_id, username) VALUES ($1, $2)',
    [testUserId, testUserName]
  );
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  console.log('Integration tests use real PostgreSQL connections and transactions (no database mocks).');
});

after(async () => {
  const cleanupErrors = [];

  if (server) {
    try {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    } catch (error) {
      cleanupErrors.push(error);
    }
  }

  if (pool) {
    try {
      await pool.end();
    } catch (error) {
      cleanupErrors.push(error);
    }
  }

  if (setupClient) {
    if (schemaCreated) {
      try {
        await setupClient.query(`DROP SCHEMA "${schemaName}" CASCADE`);
      } catch (error) {
        cleanupErrors.push(error);
      }
    }
    try {
      await setupClient.end();
    } catch (error) {
      cleanupErrors.push(error);
    }
  }

  if (cleanupErrors.length > 0) {
    throw new AggregateError(cleanupErrors, 'Integration test cleanup failed.');
  }
});

test('a successful purchase persists its header and items and increases stock', async () => {
  const supplierId = await insertSupplier();
  const firstProduct = await insertProduct('purchase coffee', 2);
  const secondProduct = await insertProduct('purchase tea', 0);

  const response = await postJson('/api/purchases', {
    supplier_id: supplierId,
    items: [
      { product_id: firstProduct, quantity: 4, unit_cost: 2.25 },
      { product_id: secondProduct, quantity: 3, unit_cost: 4 },
    ],
  });

  assert.equal(response.status, 201);
  const { purchase } = await response.json();
  assert.equal(purchase.user_id, testUserId);
  assert.equal(purchase.items.length, 2);
  assert.equal(await rowCount('purchases'), 1);
  assert.equal(await rowCount('purchase_items'), 2);
  assert.equal(await stockFor(firstProduct), 6);
  assert.equal(await stockFor(secondProduct), 3);
});

test('a failed purchase item rolls back the header, prior items, and stock changes', async () => {
  const supplierId = await insertSupplier();
  const firstProduct = await insertProduct('rollback purchase first', 4);
  const secondProduct = await insertProduct('rollback purchase failing', 1);
  const purchaseCountBefore = await rowCount('purchases');
  const purchaseItemCountBefore = await rowCount('purchase_items');

  const response = await postJson('/api/purchases', {
    supplier_id: supplierId,
    items: [
      { product_id: firstProduct, quantity: 2, unit_cost: 1.5 },
      { product_id: secondProduct, quantity: 3, unit_cost: 9999999999.99 },
    ],
  });

  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {
    error: { message: 'Internal server error' },
  });
  assert.equal(await rowCount('purchases'), purchaseCountBefore);
  assert.equal(await rowCount('purchase_items'), purchaseItemCountBefore);
  assert.equal(await stockFor(firstProduct), 4);
  assert.equal(await stockFor(secondProduct), 1);
});

test('a successful sale persists its header and items and decreases stock', async () => {
  const firstProduct = await insertProduct('sale coffee', 8, '3.50');
  const secondProduct = await insertProduct('sale tea', 5, '4.25');

  const response = await postJson(
    '/api/sales',
    {
      items: [
        { product_id: firstProduct, quantity: 3 },
        { product_id: secondProduct, quantity: 2 },
      ],
    },
    'cashier'
  );

  assert.equal(response.status, 201);
  const { sale } = await response.json();
  assert.equal(sale.user_id, testUserId);
  assert.equal(sale.items.length, 2);
  assert.equal(await rowCount('sales'), 1);
  assert.equal(await rowCount('sale_items'), 2);
  assert.equal(await stockFor(firstProduct), 5);
  assert.equal(await stockFor(secondProduct), 3);
});

test('selling more than available stock is rejected without creating sale records', async () => {
  const productId = await insertProduct('insufficient stock sale', 2);
  const saleCountBefore = await rowCount('sales');
  const saleItemCountBefore = await rowCount('sale_items');

  const response = await postJson('/api/sales', {
    items: [{ product_id: productId, quantity: 3 }],
  }, 'cashier');

  assert.equal(response.status, 409);
  assert.equal(await rowCount('sales'), saleCountBefore);
  assert.equal(await rowCount('sale_items'), saleItemCountBefore);
  assert.equal(await stockFor(productId), 2);
});

test('a failed sale item rolls back the header, prior items, and stock changes', async () => {
  const firstProduct = await insertProduct('rollback sale first', 5, '10.00');
  const failingProduct = await insertProduct(
    'rollback sale failing',
    6,
    '9999999999.99'
  );
  const saleCountBefore = await rowCount('sales');
  const saleItemCountBefore = await rowCount('sale_items');

  const response = await postJson('/api/sales', {
    items: [
      { product_id: firstProduct, quantity: 2 },
      { product_id: failingProduct, quantity: 3 },
    ],
  }, 'cashier');

  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {
    error: { message: 'Internal server error' },
  });
  assert.equal(await rowCount('sales'), saleCountBefore);
  assert.equal(await rowCount('sale_items'), saleItemCountBefore);
  assert.equal(await stockFor(firstProduct), 5);
  assert.equal(await stockFor(failingProduct), 6);
});

test('concurrent sales cannot oversell limited stock', async () => {
  const productId = await insertProduct('concurrent sale stock', 5);
  const makeSale = () => postJson('/api/sales', {
    items: [{ product_id: productId, quantity: 4 }],
  }, 'cashier');

  const responses = await Promise.all([makeSale(), makeSale()]);
  assert.deepEqual(
    responses.map((response) => response.status).sort(),
    [201, 409]
  );

  const result = await pool.query(
    'SELECT stock_quantity, COALESCE(SUM(si.quantity), 0)::integer AS sold_quantity ' +
      'FROM products p LEFT JOIN sale_items si ON si.product_id = p.product_id ' +
      'WHERE p.product_id = $1 GROUP BY p.product_id',
    [productId]
  );
  assert.equal(result.rows[0].stock_quantity, 1);
  assert.equal(result.rows[0].sold_quantity, 4);
  assert.ok(result.rows[0].stock_quantity >= 0);
});

test('concurrent purchases serialize inventory increases correctly', async () => {
  const supplierId = await insertSupplier();
  const productId = await insertProduct('concurrent purchase stock', 0);
  const makePurchase = (quantity) => postJson('/api/purchases', {
    supplier_id: supplierId,
    items: [{ product_id: productId, quantity, unit_cost: 2 }],
  });

  const responses = await Promise.all([makePurchase(3), makePurchase(4)]);
  assert.deepEqual(responses.map((response) => response.status), [201, 201]);

  const result = await pool.query(
    'SELECT p.stock_quantity, COALESCE(SUM(pi.quantity), 0)::integer AS purchased_quantity ' +
      'FROM products p LEFT JOIN purchase_items pi ON pi.product_id = p.product_id ' +
      'WHERE p.product_id = $1 GROUP BY p.product_id',
    [productId]
  );
  assert.equal(result.rows[0].stock_quantity, 7);
  assert.equal(result.rows[0].purchased_quantity, 7);
});
