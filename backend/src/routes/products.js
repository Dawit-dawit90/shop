const express = require('express');
const { authenticate } = require('../middleware/authentication');
const { authorizeRoles } = require('../middleware/authorize-roles');
const {
  createProduct,
  deleteProduct,
  getProduct,
  getProducts,
  updateProduct,
} = require('../services/product-service');

const router = express.Router();
const canViewProducts = [authenticate, authorizeRoles('admin', 'cashier')];
const canManageProducts = [authenticate, authorizeRoles('admin')];

router.get('/', ...canViewProducts, async (req, res) => {
  const result = await getProducts(req.query);
  res.status(200).json(result);
});

router.get('/:id', ...canViewProducts, async (req, res) => {
  const product = await getProduct(req.params.id);
  res.status(200).json({ product });
});

router.post('/', ...canManageProducts, async (req, res) => {
  const product = await createProduct(req.body);
  res.status(201).json({ product });
});

router.put('/:id', ...canManageProducts, async (req, res) => {
  const product = await updateProduct(req.params.id, req.body);
  res.status(200).json({ product });
});

router.delete('/:id', ...canManageProducts, async (req, res) => {
  const product = await deleteProduct(req.params.id);
  res.status(200).json({
    message: 'Product deleted successfully.',
    product,
  });
});

module.exports = router;
