const bcrypt = require('bcrypt');
const { pool } = require('../config/database');
const ROLES = require('../config/roles');
const createHttpError = require('../http-error');

const BCRYPT_ROUNDS = 12;
const MAX_BCRYPT_PASSWORD_BYTES = 72;
const ADMIN_BOOTSTRAP_LOCK_ID = 71119821;
const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,64}$/;

function validateUsername(username) {
  if (typeof username !== 'string') {
    throw createHttpError(400, 'Username must be a string.');
  }

  const normalizedUsername = username.trim();
  if (!USERNAME_PATTERN.test(normalizedUsername)) {
    throw createHttpError(
      400,
      'Username must be 3-64 characters and use only letters, numbers, ".", "_" or "-".'
    );
  }

  return normalizedUsername;
}

function validatePassword(password, minimumBytes = 12) {
  if (typeof password !== 'string') {
    throw createHttpError(400, 'Password must be a string.');
  }

  const lengthInBytes = Buffer.byteLength(password, 'utf8');
  if (lengthInBytes < minimumBytes || lengthInBytes > MAX_BCRYPT_PASSWORD_BYTES) {
    throw createHttpError(
      400,
      minimumBytes > 1
        ? `Password must be ${minimumBytes}-72 UTF-8 bytes.`
        : 'Password must be 1-72 UTF-8 bytes.'
    );
  }

  return password;
}

function validateRole(role) {
  if (!ROLES.includes(role)) {
    throw createHttpError(400, 'Role must be either "admin" or "cashier".');
  }

  return role;
}

function toPublicUser(row) {
  return {
    user_id: row.user_id,
    username: row.username,
    role: row.role,
    created_at: row.created_at,
  };
}

async function insertUser(queryable, username, passwordHash, role) {
  try {
    const result = await queryable.query(
      'INSERT INTO users (username, password_hash, role) ' +
        'VALUES ($1, $2, $3) ' +
        'RETURNING user_id, username, role, created_at',
      [username, passwordHash, role]
    );

    return toPublicUser(result.rows[0]);
  } catch (error) {
    if (error.code === '23505') {
      throw createHttpError(409, 'Username already exists.');
    }

    throw error;
  }
}

async function createUser({ username, password, role }) {
  const validatedUsername = validateUsername(username);
  const validatedPassword = validatePassword(password);
  const validatedRole = validateRole(role);
  const passwordHash = await bcrypt.hash(validatedPassword, BCRYPT_ROUNDS);

  return insertUser(pool, validatedUsername, passwordHash, validatedRole);
}

async function createInitialAdmin({ username, password }) {
  const validatedUsername = validateUsername(username);
  const validatedPassword = validatePassword(password);
  const passwordHash = await bcrypt.hash(validatedPassword, BCRYPT_ROUNDS);
  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query('BEGIN');
    transactionStarted = true;
    await client.query(
      'SELECT pg_advisory_xact_lock($1::bigint)',
      [ADMIN_BOOTSTRAP_LOCK_ID]
    );

    const existingAdmin = await client.query(
      'SELECT user_id FROM users WHERE role = $1 LIMIT 1',
      ['admin']
    );

    if (existingAdmin.rowCount > 0) {
      throw createHttpError(409, 'An administrator already exists.');
    }

    const user = await insertUser(
      client,
      validatedUsername,
      passwordHash,
      'admin'
    );

    await client.query('COMMIT');
    transactionStarted = false;
    return user;
  } catch (error) {
    if (transactionStarted) {
      await client.query('ROLLBACK');
    }

    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  createInitialAdmin,
  createUser,
  validatePassword,
  validateRole,
  validateUsername,
};
