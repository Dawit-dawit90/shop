const express = require('express');
const { authenticate } = require('../middleware/authentication');
const { authorizeRoles } = require('../middleware/authorize-roles');
const {
  getInventoryReport,
  getLowStockReport,
  getProfitReport,
  getPurchasesReport,
  getSalesReport,
} = require('../services/report-service');

const router = express.Router();
const canViewReports = [authenticate, authorizeRoles('admin', 'cashier')];
const adminOnly = [authenticate, authorizeRoles('admin')];

router.get('/sales', ...canViewReports, async (req, res) => {
  const report = await getSalesReport(req.query);
  res.status(200).json(report);
});

router.get('/purchases', ...adminOnly, async (req, res) => {
  const report = await getPurchasesReport(req.query);
  res.status(200).json(report);
});

router.get('/inventory', ...canViewReports, async (req, res) => {
  const report = await getInventoryReport(req.query);
  res.status(200).json(report);
});

router.get('/low-stock', ...canViewReports, async (req, res) => {
  const report = await getLowStockReport(req.query);
  res.status(200).json(report);
});

router.get('/profit', ...adminOnly, async (req, res) => {
  const report = await getProfitReport();
  res.status(200).json(report);
});

module.exports = router;
