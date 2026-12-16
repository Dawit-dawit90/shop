const jwt = require('jsonwebtoken');
const { JWT_AUDIENCE, JWT_ISSUER, getJwtSecret } = require('../config/jwt');
const ROLES = require('../config/roles');

function sendUnauthorized(res) {
  return res.status(401).json({
    error: { message: 'A valid bearer token is required.' },
  });
}

function authenticate(req, res, next) {
  const authorization = req.get('authorization') || '';
  const match = /^Bearer\s+([^\s]+)$/i.exec(authorization);

  if (!match) {
    return sendUnauthorized(res);
  }

  let secret;
  try {
    secret = getJwtSecret();
  } catch (error) {
    return next(error);
  }

  let payload;
  try {
    payload = jwt.verify(match[1], secret, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
  } catch {
    return sendUnauthorized(res);
  }

  const userId = Number(payload.sub);
  if (
    !Number.isSafeInteger(userId) ||
    userId < 1 ||
    !ROLES.includes(payload.role)
  ) {
    return sendUnauthorized(res);
  }

  req.auth = { userId, role: payload.role };
  return next();
}

module.exports = { authenticate };
