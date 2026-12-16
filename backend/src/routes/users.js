const express = require('express');
const { authenticate } = require('../middleware/authentication');
const { authorizeRoles } = require('../middleware/authorize-roles');
const { createUser } = require('../services/user-service');

const router = express.Router();

router.post('/', authenticate, authorizeRoles('admin'), async (req, res) => {
  const user = await createUser(req.body || {});
  res.status(201).json({ user });
});

module.exports = router;
