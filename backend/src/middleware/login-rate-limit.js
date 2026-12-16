const { rateLimit } = require('express-rate-limit');

function positiveIntegerFromEnv(name, defaultValue) {
  const value = process.env[name];
  if (value === undefined) {
    return defaultValue;
  }

  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`${name} must be a positive integer.`);
  }

  return Number(value);
}

const loginRateLimiter = rateLimit({
  windowMs: positiveIntegerFromEnv('LOGIN_RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
  limit: positiveIntegerFromEnv('LOGIN_RATE_LIMIT_MAX', 5),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (req, res) => {
    res.status(429).json({
      error: { message: 'Too many failed login attempts. Please try again later.' },
    });
  },
});

module.exports = { loginRateLimiter };
