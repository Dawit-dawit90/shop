const path = require('node:path');
const dotenv = require('dotenv');
const { Pool } = require('pg');

if (!process.env.DATABASE_URL) {
  dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });
}

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL must be set before using the database pool.');
}

function secureConnectionString(connectionString) {
  let url;

  try {
    url = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL.');
  }

  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL must use the postgres or postgresql scheme.');
  }

  url.searchParams.set('sslmode', 'verify-full');
  url.searchParams.delete('uselibpqcompat');
  return url.toString();
}

const pool = new Pool({
  connectionString: secureConnectionString(process.env.DATABASE_URL),
  ssl: {
    rejectUnauthorized: true,
  },
});

pool.on('error', (error) => {
  const code = typeof error.code === 'string' ? error.code : 'unknown';
  console.error(`Unexpected idle PostgreSQL client error (${code}).`);
});

async function testDatabaseConnection() {
  const result = await pool.query('SELECT 1 AS connection_test');

  if (result.rows[0]?.connection_test !== 1) {
    throw new Error('Database connectivity check returned an unexpected result.');
  }

  return true;
}

module.exports = { pool, testDatabaseConnection };
