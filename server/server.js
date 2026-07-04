const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

const { pool } = require('./db');
const {
  ADMIN_ROLES,
  publicUser,
  hashPassword,
  verifyPassword,
  setSessionCookie,
  clearSessionCookie,
  requireAuth,
  optionalAuth,
  requireStaff,
  requireSuperAdmin
} = require('./auth');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const ROOT_DIR = path.join(__dirname, '..');

app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: false // storefront loads assets from several CDNs; keep off to avoid breaking pages.
}));
app.use(express.json({ limit: '5mb' }));
app.use(cookieParser());

if (process.env.CORS_ORIGIN) {
  app.use(cors({
    origin: process.env.CORS_ORIGIN,
    credentials: true
  }));
}

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'TOO_MANY_ATTEMPTS' }
});

app.use('/api/', apiLimiter);
app.use('/api/auth/', authLimiter);

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

app.get('/api/health', asyncRoute(async (req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true, database: 'postgresql' });
}));

app.post('/api/auth/register', asyncRoute(async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = normalizeEmail(req.body.email);
  const phone = String(req.body.phone || '').trim();
  const password = String(req.body.password || '');

  if (name.length < 3) {
    return res.status(400).json({ error: 'INVALID_NAME' });
  }
  if (!validateEmail(email)) {
    return res.status(400).json({ error: 'INVALID_EMAIL' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'WEAK_PASSWORD' });
  }

  const passwordHash = await hashPassword(password);

  try {
    const { rows } = await pool.query(
      `INSERT INTO users (name, email, phone, password_hash, role)
       VALUES ($1, $2, $3, $4, 'Customer')
       RETURNING id, name, email, phone, role, active, created_at, last_login_at`,
      [name, email, phone, passwordHash]
    );

    res.status(201).json({ user: publicUser(rows[0]) });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'EMAIL_EXISTS' });
    }
    throw err;
  }
}));

app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const email = normalizeEmail(req.body.email);
  const password = String(req.body.password || '');

  if (!validateEmail(email) || !password) {
    return res.status(400).json({ error: 'INVALID_CREDENTIALS' });
  }

  const { rows } = await pool.query(
    `SELECT id, name, email, phone, password_hash, role, active, created_at, last_login_at
     FROM users
     WHERE LOWER(email) = LOWER($1)`,
    [email]
  );

  const account = rows[0];
  if (!account || !account.active) {
    return res.status(401).json({ error: 'INVALID_CREDENTIALS' });
  }

  const passwordOk = await verifyPassword(password, account.password_hash);
  if (!passwordOk) {
    return res.status(401).json({ error: 'INVALID_CREDENTIALS' });
  }

  const updated = await pool.query(
    `UPDATE users
     SET last_login_at = NOW()
     WHERE id = $1
     RETURNING id, name, email, phone, role, active, created_at, last_login_at`,
    [account.id]
  );

  const user = updated.rows[0];
  setSessionCookie(res, user);

  res.json({
    user: publicUser(user),
    isStaff: ADMIN_ROLES.includes(user.role)
  });
}));

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({
    user: publicUser(req.user),
    isStaff: ADMIN_ROLES.includes(req.user.role)
  });
});

app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/admin/users', requireAuth, requireStaff, asyncRoute(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, name, email, phone, role, active, created_at, last_login_at
     FROM users
     ORDER BY created_at DESC`
  );
  res.json({ users: rows.map(publicUser) });
}));

app.post('/api/admin/staff', requireAuth, requireSuperAdmin, asyncRoute(async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = normalizeEmail(req.body.email);
  const password = String(req.body.password || '');
  const role = String(req.body.role || 'Employee');

  if (!ADMIN_ROLES.includes(role)) {
    return res.status(400).json({ error: 'INVALID_ROLE' });
  }
  if (name.length < 3 || !validateEmail(email) || password.length < 8) {
    return res.status(400).json({ error: 'INVALID_STAFF_PAYLOAD' });
  }

  const passwordHash = await hashPassword(password);
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, email, phone, role, active, created_at, last_login_at`,
      [name, email, passwordHash, role]
    );
    res.status(201).json({ user: publicUser(rows[0]) });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'EMAIL_EXISTS' });
    }
    throw err;
  }
}));

const PUBLIC_COLLECTIONS = new Set(['products', 'categories', 'brands', 'offers', 'settings', 'reviews']);
const ADMIN_COLLECTIONS = new Set([
  'products',
  'categories',
  'brands',
  'coupons',
  'offers',
  'orders',
  'messages',
  'reviews',
  'notifications',
  'settings'
]);

app.get('/api/store/:collection', asyncRoute(async (req, res) => {
  const collection = req.params.collection;
  if (!PUBLIC_COLLECTIONS.has(collection)) {
    return res.status(404).json({ error: 'COLLECTION_NOT_FOUND' });
  }

  const { rows } = await pool.query(
    'SELECT payload, updated_at FROM app_collections WHERE name = $1',
    [collection]
  );

  if (!rows[0]) {
    return res.status(404).json({ error: 'COLLECTION_NOT_FOUND' });
  }

  res.json({ name: collection, payload: rows[0].payload, updatedAt: rows[0].updated_at });
}));

app.put('/api/admin/store/:collection', requireAuth, requireStaff, asyncRoute(async (req, res) => {
  const collection = req.params.collection;
  if (!ADMIN_COLLECTIONS.has(collection)) {
    return res.status(404).json({ error: 'COLLECTION_NOT_FOUND' });
  }

  const payload = req.body.payload;
  if (typeof payload === 'undefined') {
    return res.status(400).json({ error: 'PAYLOAD_REQUIRED' });
  }

  const { rows } = await pool.query(
    `INSERT INTO app_collections (name, payload, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, NOW())
     ON CONFLICT (name)
     DO UPDATE SET payload = EXCLUDED.payload, updated_by = EXCLUDED.updated_by, updated_at = NOW()
     RETURNING name, payload, updated_at`,
    [collection, JSON.stringify(payload), req.user.id]
  );

  await pool.query(
    'INSERT INTO activity_log (user_id, action, metadata) VALUES ($1, $2, $3::jsonb)',
    [req.user.id, `Updated ${collection}`, JSON.stringify({ collection })]
  );

  res.json({ name: rows[0].name, payload: rows[0].payload, updatedAt: rows[0].updated_at });
}));

app.post('/api/orders', optionalAuth, asyncRoute(async (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  const customer = req.body.customer || {};

  if (items.length === 0) {
    return res.status(400).json({ error: 'EMPTY_CART' });
  }
  if (!String(customer.name || '').trim() || !String(customer.phone || '').trim() || !String(customer.address || '').trim()) {
    return res.status(400).json({ error: 'CUSTOMER_INFO_REQUIRED' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const productsRow = await client.query(
      `SELECT payload FROM app_collections WHERE name = 'products' FOR UPDATE`
    );
    const products = productsRow.rows[0] ? productsRow.rows[0].payload : [];

    let subtotal = 0;
    const orderItems = [];

    for (const item of items) {
      const product = products.find((p) => String(p.id) === String(item.id));
      if (!product) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'PRODUCT_NOT_FOUND', productId: item.id });
      }

      const quantity = Math.max(1, Number(item.quantity) || 1);
      const stock = Number(product.stock || 0);
      if (stock < quantity) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'OUT_OF_STOCK', productId: item.id });
      }

      product.stock = stock - quantity;
      if (product.stock === 0) {
        product.availability_en = 'Out of Stock';
        product.availability_ar = 'نفذت الكمية';
      }

      subtotal += Number(product.price || 0) * quantity;
      orderItems.push({
        id: product.id,
        name_en: product.name_en,
        name_ar: product.name_ar,
        price: product.price,
        quantity
      });
    }

    const discount = Math.max(0, Number(req.body.discount) || 0);
    const total = Math.max(0, subtotal - discount);
    const invoiceId = 'GPU-' + Math.floor(100000 + Math.random() * 900000);

    const ordersRow = await client.query(
      `SELECT payload FROM app_collections WHERE name = 'orders' FOR UPDATE`
    );
    const orders = ordersRow.rows[0] ? ordersRow.rows[0].payload : [];

    const newOrder = {
      id: invoiceId,
      date: new Date().toISOString(),
      createdAt: Date.now(),
      items: orderItems,
      customer: {
        name: String(customer.name).trim(),
        email: String(customer.email || '').trim(),
        phone: String(customer.phone).trim(),
        address: String(customer.address).trim()
      },
      subtotal: Number(subtotal.toFixed(2)),
      discount: Number(discount.toFixed(2)),
      total: Number(total.toFixed(2)),
      status: 'Paid',
      userId: req.user ? req.user.id : null
    };

    orders.unshift(newOrder);

    await client.query(
      `UPDATE app_collections SET payload = $1::jsonb, updated_by = $2, updated_at = NOW() WHERE name = 'orders'`,
      [JSON.stringify(orders), req.user ? req.user.id : null]
    );
    await client.query(
      `UPDATE app_collections SET payload = $1::jsonb, updated_by = $2, updated_at = NOW() WHERE name = 'products'`,
      [JSON.stringify(products), req.user ? req.user.id : null]
    );
    await client.query(
      `INSERT INTO activity_log (user_id, action, metadata) VALUES ($1, $2, $3::jsonb)`,
      [req.user ? req.user.id : null, 'Placed order', JSON.stringify({ orderId: invoiceId, total })]
    );

    await client.query('COMMIT');
    res.status(201).json({ order: newOrder });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}));

app.use(['/server', '/.env', '/.env.example', '/package.json', '/package-lock.json'], (req, res) => {
  res.status(404).send('Not found');
});

app.use(express.static(ROOT_DIR));

app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API_NOT_FOUND' });
  }
  return next();
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'SERVER_ERROR' });
});

app.listen(PORT, () => {
  console.log(`GPU Trades server running on http://localhost:${PORT}`);
});
