const express = require('express');
const { authenticate } = require('../middleware/authentication');
const { authorizeRoles } = require('../middleware/authorize-roles');
const {
  createPurchase,
  getPurchase,
  getPurchases,
} = require('../services/purchase-service');

const router = express.Router();
const canViewPurchases = [authenticate, authorizeRoles('admin', 'cashier')];
const canCreatePurchases = [authenticate, authorizeRoles('admin')];

router.get('/', ...canViewPurchases, async (req, res) => {
  const result = await getPurchases(req.query);
  res.status(200).json(result);
});

router.get('/:id', ...canViewPurchases, async (req, res) => {
  const purchase = await getPurchase(req.params.id);
  res.status(200).json({ purchase });
});

router.post('/', ...canCreatePurchases, async (req, res) => {
  const purchase = await createPurchase(req.body, req.auth.userId);
  res.status(201).json({ purchase });
});

module.exports = router;
