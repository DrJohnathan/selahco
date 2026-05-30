import 'dotenv/config';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';

// ── Paths & storage ──────────────────────────────────────
const DATA_DIR = path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(__dirname, 'public', 'uploads');
const PRODUCTS_FILE = path.join(DATA_DIR, 'products.json');
const ADMIN_FILE = path.join(DATA_DIR, 'admin.json');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');
for (const d of [DATA_DIR, UPLOAD_DIR]) fs.mkdirSync(d, { recursive: true });

const readJSON = (f, fallback) => {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; }
};
const writeJSON = (f, data) => fs.writeFileSync(f, JSON.stringify(data, null, 2));

if (!fs.existsSync(PRODUCTS_FILE)) writeJSON(PRODUCTS_FILE, seedProducts());
if (!fs.existsSync(ORDERS_FILE)) writeJSON(ORDERS_FILE, []);

// First-run admin account from .env
if (!fs.existsSync(ADMIN_FILE)) {
  const email = process.env.ADMIN_EMAIL || 'admin@selah.co';
  const pw = process.env.ADMIN_PASSWORD || 'changeme123';
  writeJSON(ADMIN_FILE, { email, passwordHash: bcrypt.hashSync(pw, 10) });
  console.log(`\n✓ Admin account created:  ${email}  (password from .env)\n`);
}

// ── Middleware ───────────────────────────────────────────
app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

function requireAuth(req, res, next) {
  const token = req.cookies?.token;
  if (!token) return res.status(401).json({ error: 'Not logged in' });
  try { req.admin = jwt.verify(token, JWT_SECRET); next(); }
  catch { res.status(401).json({ error: 'Session expired' }); }
}

// Image upload config
const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = /image\/(jpe?g|png|webp|avif|gif)/.test(file.mimetype);
    cb(ok ? null : new Error('Only image files are allowed'), ok);
  },
});

// ── Auth routes ──────────────────────────────────────────
app.post('/api/login', (req, res) => {
  const { email, password } = req.body || {};
  const admin = readJSON(ADMIN_FILE, null);
  if (!admin || email !== admin.email || !bcrypt.compareSync(password || '', admin.passwordHash)) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  const token = jwt.sign({ email }, JWT_SECRET, { expiresIn: '7d' });
  res.cookie('token', token, { httpOnly: true, sameSite: 'lax', maxAge: 7 * 864e5 });
  res.json({ ok: true, email });
});

app.post('/api/logout', (req, res) => { res.clearCookie('token'); res.json({ ok: true }); });
app.get('/api/me', requireAuth, (req, res) => res.json({ email: req.admin.email }));

// ── Product routes ───────────────────────────────────────
app.get('/api/products', (req, res) => res.json(readJSON(PRODUCTS_FILE, [])));

app.post('/api/products', requireAuth, upload.single('image'), (req, res) => {
  const products = readJSON(PRODUCTS_FILE, []);
  const { name, category, price, description, sizes } = req.body;
  if (!name || !price) return res.status(400).json({ error: 'Name and price are required' });
  const product = {
    id: crypto.randomUUID(),
    name,
    category: category || 'tees',
    price: Number(parseFloat(price).toFixed(2)),
    description: description || '',
    sizes: sizes ? sizes.split(',').map(s => s.trim()).filter(Boolean) : ['S', 'M', 'L', 'XL'],
    image: req.file ? `/uploads/${req.file.filename}` : '/assets/placeholder.svg',
    createdAt: Date.now(),
  };
  products.unshift(product);
  writeJSON(PRODUCTS_FILE, products);
  res.json(product);
});

app.delete('/api/products/:id', requireAuth, (req, res) => {
  let products = readJSON(PRODUCTS_FILE, []);
  const product = products.find(p => p.id === req.params.id);
  products = products.filter(p => p.id !== req.params.id);
  writeJSON(PRODUCTS_FILE, products);
  // best-effort image cleanup
  if (product?.image?.startsWith('/uploads/')) {
    fs.unlink(path.join(__dirname, 'public', product.image), () => {});
  }
  res.json({ ok: true });
});

// ── PayPal checkout ──────────────────────────────────────
const PP_BASE = (process.env.PAYPAL_ENV === 'live')
  ? 'https://api-m.paypal.com'
  : 'https://api-m.sandbox.paypal.com';
const CURRENCY = process.env.PAYPAL_CURRENCY || 'USD';

async function paypalToken() {
  const id = process.env.PAYPAL_CLIENT_ID, secret = process.env.PAYPAL_CLIENT_SECRET;
  if (!id || !secret || id.startsWith('your-')) throw new Error('PayPal credentials not configured');
  const auth = Buffer.from(`${id}:${secret}`).toString('base64');
  const r = await fetch(`${PP_BASE}/v1/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  });
  if (!r.ok) throw new Error('PayPal auth failed');
  return (await r.json()).access_token;
}

// expose client id so the front-end SDK can load
app.get('/api/paypal/config', (req, res) =>
  res.json({ clientId: process.env.PAYPAL_CLIENT_ID || '', currency: CURRENCY }));

// server-side price calc — never trust client totals
function priceCart(items) {
  const products = readJSON(PRODUCTS_FILE, []);
  let total = 0;
  const lines = [];
  for (const it of items || []) {
    const p = products.find(x => x.id === it.id);
    if (!p) continue;
    const qty = Math.max(1, Math.min(99, parseInt(it.qty) || 1));
    total += p.price * qty;
    lines.push({ name: p.name, qty, price: p.price, size: it.size || '' });
  }
  return { total: Number(total.toFixed(2)), lines };
}

app.post('/api/paypal/create-order', async (req, res) => {
  try {
    const { total, lines } = priceCart(req.body.items);
    if (total <= 0) return res.status(400).json({ error: 'Cart is empty' });
    const token = await paypalToken();
    const r = await fetch(`${PP_BASE}/v2/checkout/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [{
          amount: { currency_code: CURRENCY, value: total.toFixed(2) },
          description: `Selah Co. — ${lines.reduce((n, l) => n + l.qty, 0)} item(s)`,
        }],
      }),
    });
    const data = await r.json();
    if (!r.ok) return res.status(502).json({ error: 'PayPal order failed', details: data });
    res.json({ id: data.id });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/paypal/capture-order', async (req, res) => {
  try {
    const token = await paypalToken();
    const r = await fetch(`${PP_BASE}/v2/checkout/orders/${req.body.orderID}/capture`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
    const data = await r.json();
    if (!r.ok) return res.status(502).json({ error: 'Capture failed', details: data });
    const orders = readJSON(ORDERS_FILE, []);
    orders.unshift({ id: data.id, status: data.status, capturedAt: Date.now(), raw: data });
    writeJSON(ORDERS_FILE, orders);
    res.json({ status: data.status, id: data.id });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// admin: list orders
app.get('/api/orders', requireAuth, (req, res) => res.json(readJSON(ORDERS_FILE, [])));

// friendly routes
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

app.listen(PORT, () => console.log(`\n  Selah Co. running →  http://localhost:${PORT}\n  Admin panel       →  http://localhost:${PORT}/admin\n`));

// ── Seed catalog (placeholder images until you upload your own) ──
function seedProducts() {
  const ph = '/assets/placeholder.svg';
  return [
    { id: crypto.randomUUID(), name: 'Selah Oversized Tee', category: 'tees', price: 34.0, description: 'Soft heavyweight cotton tee with a minimalist "Be Still" print.', sizes: ['S','M','L','XL'], image: ph, createdAt: Date.now() },
    { id: crypto.randomUUID(), name: 'Grace Crewneck Sweatshirt', category: 'sweatshirts', price: 58.0, description: 'Brushed fleece crewneck — cozy, modern, everyday faith.', sizes: ['S','M','L','XL'], image: ph, createdAt: Date.now() - 1 },
    { id: crypto.randomUUID(), name: 'Beloved Hoodie', category: 'hoodies', price: 68.0, description: 'Premium oversized hoodie with embroidered dove mark.', sizes: ['S','M','L','XL','2XL'], image: ph, createdAt: Date.now() - 2 },
    { id: crypto.randomUUID(), name: 'Psalm 46 Boxy Tee', category: 'tees', price: 36.0, description: 'Boxy cropped fit, scripture sleeve detail.', sizes: ['XS','S','M','L'], image: ph, createdAt: Date.now() - 3 },
    { id: crypto.randomUUID(), name: 'Stillness Sweatshirt', category: 'sweatshirts', price: 60.0, description: 'Relaxed fit, tonal "Selah" chest embroidery.', sizes: ['S','M','L','XL'], image: ph, createdAt: Date.now() - 4 },
    { id: crypto.randomUUID(), name: 'Daughter of the King Hoodie', category: 'hoodies', price: 72.0, description: 'Heavyweight hoodie, gold foil back print.', sizes: ['S','M','L','XL'], image: ph, createdAt: Date.now() - 5 },
  ];
}
