const express = require('express');
const { authenticate } = require('../middleware/authentication');
const { authorizeRoles } = require('../middleware/authorize-roles');
const {
  createCategory,
  deleteCategory,
  getCategories,
  getCategory,
  updateCategory,
} = require('../services/category-service');

const router = express.Router();
const canViewCategories = [authenticate, authorizeRoles('admin', 'cashier')];
const canManageCategories = [authenticate, authorizeRoles('admin')];

router.get('/', ...canViewCategories, async (req, res) => {
  const result = await getCategories(req.query);
  res.status(200).json(result);
});

router.get('/:id', ...canViewCategories, async (req, res) => {
  const category = await getCategory(req.params.id);
  res.status(200).json({ category });
});

router.post('/', ...canManageCategories, async (req, res) => {
  const category = await createCategory(req.body?.category_name);
  res.status(201).json({ category });
});

router.put('/:id', ...canManageCategories, async (req, res) => {
  const category = await updateCategory(req.params.id, req.body?.category_name);
  res.status(200).json({ category });
});

router.delete('/:id', ...canManageCategories, async (req, res) => {
  const category = await deleteCategory(req.params.id);
  res.status(200).json({
    message: 'Category deleted successfully.',
    category,
  });
});

module.exports = router;
