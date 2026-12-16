const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { pool } = require('../config/database');
const { JWT_AUDIENCE, JWT_ISSUER, getJwtSecret } = require('../config/jwt');
const ROLES = require('../config/roles');
const createHttpError = require('../http-error');
const { validatePassword, validateUsername } = require('./user-service');

const TOKEN_LIFETIME_SECONDS = 15 * 60;
const DUMMY_PASSWORD_HASH = '$2b$12$y6ANIt7U5jqB5fKCW2VDZ.jHWHIqCxH1ILPufhsfpVyVdPfi/oAFS';

async function login(username, password) {
  const validatedUsername = validateUsername(username);
  const validatedPassword = validatePassword(password, 1);
  const result = await pool.query(
    'SELECT user_id, username, password_hash, role ' +
      'FROM users WHERE username = $1 LIMIT 1',
    [validatedUsername]
  );
  const user = result.rows[0];
  const passwordMatches = await bcrypt.compare(
    validatedPassword,
    user ? user.password_hash : DUMMY_PASSWORD_HASH
  );

  if (!user || !passwordMatches) {
    throw createHttpError(401, 'Invalid username or password.');
  }

  if (!ROLES.includes(user.role)) {
    throw createHttpError(500, 'User account configuration is invalid.');
  }

  const accessToken = jwt.sign(
    { role: user.role },
    getJwtSecret(),
    {
      algorithm: 'HS256',
      subject: String(user.user_id),
      expiresIn: TOKEN_LIFETIME_SECONDS,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }
  );

  return {
    accessToken,
    tokenType: 'Bearer',
    expiresIn: TOKEN_LIFETIME_SECONDS,
    user: {
      user_id: user.user_id,
      username: user.username,
      role: user.role,
    },
  };
}

module.exports = { login };
