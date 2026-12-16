const express = require('express');
const { authenticate } = require('../middleware/authentication');
const { authorizeRoles } = require('../middleware/authorize-roles');
const {
  createSale,
  getSale,
  getSales,
} = require('../services/sale-service');

const router = express.Router();
const canAccessSales = [authenticate, authorizeRoles('admin', 'cashier')];

router.get('/', ...canAccessSales, async (req, res) => {
  const result = await getSales(req.query);
  res.status(200).json(result);
});

router.get('/:id', ...canAccessSales, async (req, res) => {
  const sale = await getSale(req.params.id);
  res.status(200).json({ sale });
});

router.post('/', ...canAccessSales, async (req, res) => {
  const sale = await createSale(req.body, req.auth.userId);
  res.status(201).json({ sale });
});

module.exports = router;
