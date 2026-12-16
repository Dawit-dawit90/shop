const express = require('express');
const { loginRateLimiter } = require('../middleware/login-rate-limit');
const { login } = require('../services/auth-service');

const router = express.Router();

router.post('/login', loginRateLimiter, async (req, res) => {
  const result = await login(req.body?.username, req.body?.password);
  res.status(200).json(result);
});

module.exports = router;
