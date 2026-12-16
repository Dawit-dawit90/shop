const express = require('express');
const authRoutes = require('./routes/auth');
const categoryRoutes = require('./routes/categories');
const productRoutes = require('./routes/products');
const purchaseRoutes = require('./routes/purchases');
const reportRoutes = require('./routes/reports');
const saleRoutes = require('./routes/sales');
const supplierRoutes = require('./routes/suppliers');
const userRoutes = require('./routes/users');
const { testDatabaseConnection } = require('./config/database');

const app = express();

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.get('/api/ready', async (req, res) => {
  try {
    await testDatabaseConnection();
    res.status(200).json({ status: 'ready', database: 'connected' });
  } catch (error) {
    const code = typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code)
      ? ` (${error.code})`
      : '';
    console.error(`Database readiness check failed${code}.`);
    res.status(503).json({ status: 'not_ready', database: 'unavailable' });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/products', productRoutes);
app.use('/api/purchases', purchaseRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/sales', saleRoutes);
app.use('/api/suppliers', supplierRoutes);
app.use('/api/users', userRoutes);

app.use((req, res) => {
  res.status(404).json({ error: { message: 'Route not found' } });
});

app.use((error, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }

  const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600
    ? error.status
    : 500;
  const message = error.type === 'entity.parse.failed'
    ? 'Invalid JSON request body'
    : status < 500
      ? error.message
      : 'Internal server error';

  if (status >= 500) {
    const code = typeof error.code === 'string' ? error.code : error.name || 'Error';
    console.error(`Unhandled request error (${code}).`);
  }

  res.status(status).json({ error: { message } });
});

module.exports = app;
