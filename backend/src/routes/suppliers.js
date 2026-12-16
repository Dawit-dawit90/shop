const express = require('express');
const { authenticate } = require('../middleware/authentication');
const { authorizeRoles } = require('../middleware/authorize-roles');
const {
  createSupplier,
  deleteSupplier,
  getSupplier,
  getSuppliers,
  updateSupplier,
} = require('../services/supplier-service');

const router = express.Router();
const canViewSuppliers = [authenticate, authorizeRoles('admin', 'cashier')];
const canManageSuppliers = [authenticate, authorizeRoles('admin')];

router.get('/', ...canViewSuppliers, async (req, res) => {
  const result = await getSuppliers(req.query);
  res.status(200).json(result);
});

router.get('/:id', ...canViewSuppliers, async (req, res) => {
  const supplier = await getSupplier(req.params.id);
  res.status(200).json({ supplier });
});

router.post('/', ...canManageSuppliers, async (req, res) => {
  const supplier = await createSupplier(req.body);
  res.status(201).json({ supplier });
});

router.put('/:id', ...canManageSuppliers, async (req, res) => {
  const supplier = await updateSupplier(req.params.id, req.body);
  res.status(200).json({ supplier });
});

router.delete('/:id', ...canManageSuppliers, async (req, res) => {
  const supplier = await deleteSupplier(req.params.id);
  res.status(200).json({
    message: 'Supplier deleted successfully.',
    supplier,
  });
});

module.exports = router;
