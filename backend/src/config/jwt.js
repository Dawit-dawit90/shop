const JWT_ISSUER = 'shop-inventory-api';
const JWT_AUDIENCE = 'shop-inventory-client';

function validateJwtSecret() {
  const secret = process.env.JWT_SECRET;

  if (typeof secret !== 'string' || secret.trim().length === 0) {
    const error = new Error('JWT_SECRET is required and must not be empty.');
    error.status = 500;
    throw error;
  }

  if (Buffer.byteLength(secret, 'utf8') < 32) {
    const error = new Error('JWT_SECRET must be at least 32 UTF-8 bytes.');
    error.status = 500;
    throw error;
  }
}

function getJwtSecret() {
  validateJwtSecret();
  const secret = process.env.JWT_SECRET;
  return secret;
}

module.exports = {
  JWT_ISSUER,
  JWT_AUDIENCE,
  getJwtSecret,
  validateJwtSecret,
};
