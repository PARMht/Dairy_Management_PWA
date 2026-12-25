#!/usr/bin/env node
/**
 * Dairy Management PWA — Testing / Demo Database Seed Tool
 *
 * Manages an isolated testing database (default: `dairy_management_test`)
 * without touching the main `dairy_management` database.
 *
 * Usage:
 *   node seed.js reset    [--db=<name>] [--force]   Create schema (if needed), clear all data, and seed full demo dataset
 *   node seed.js clear    [--db=<name>] [--force]   Delete all rows (FK-safe order) & reset AUTO_INCREMENT (keeps schema)
 *   node seed.js append   [--db=<name>] [--count=N] Append N fresh non-colliding demo customers, logs & payments
 *   node seed.js status   [--db=<name>]             Show table row counts & customer balance summary
 *
 * Safety guard:
 *   `reset` and `clear` refuse to run on a database whose name does not
 *   contain "test" or "demo" unless `--force` is explicitly passed.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mysql = require('mysql2/promise');

require('dotenv').config({
  path: path.resolve(__dirname, '.env'),
  quiet: true,
});

// ── CLI argument parsing ────────────────────────────────────────────────────

const VALID_COMMANDS = new Set(['reset', 'clear', 'append', 'status']);
const command = process.argv[2];
const args = process.argv.slice(3);

function getFlagValue(prefix) {
  const match = args.find((a) => a.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

const targetDb =
  getFlagValue('--db=') || process.env.TEST_DB_NAME || 'dairy_management_test';
const force = args.includes('--force');
const appendCountRaw = getFlagValue('--count=');
const appendCount = appendCountRaw ? parseInt(appendCountRaw, 10) : 3;

if (!command || !VALID_COMMANDS.has(command)) {
  console.log(`
Dairy Management PWA — Seed Tool

Commands:
  node seed.js reset   [--db=<name>] [--force]   Create schema, wipe rows, insert full demo dataset
  node seed.js clear   [--db=<name>] [--force]   Wipe all rows & reset AUTO_INCREMENT (keeps schema)
  node seed.js append  [--db=<name>] [--count=N] Append N unique demo customers + logs + payments
  node seed.js status  [--db=<name>]             Show row counts & pending balance summary

Default target database: dairy_management_test (or TEST_DB_NAME env var)
`);
  process.exit(command ? 1 : 0);
}

if (!/^[a-zA-Z0-9_]+$/.test(targetDb)) {
  console.error(`Invalid database name: "${targetDb}". Use only letters, numbers, and underscores.`);
  process.exit(1);
}

if (command === 'append' && (!Number.isInteger(appendCount) || appendCount < 1 || appendCount > 200)) {
  console.error(`Invalid --count value "${appendCountRaw}". Expected an integer between 1 and 200.`);
  process.exit(1);
}

const isSafeDbName = /(test|demo)/i.test(targetDb);
if ((command === 'reset' || command === 'clear') && !isSafeDbName && !force) {
  console.error(
    `Refusing to run "${command}" on "${targetDb}" because its name does not contain "test" or "demo".\n` +
      `Use a test database (e.g. dairy_management_test) or pass --force if you really mean it.`
  );
  process.exit(1);
}

if (!process.env.DB_PASSWORD) {
  console.error('DB_PASSWORD is required in backend/.env');
  process.exit(1);
}

const baseConfig = {
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD,
  port: parseInt(process.env.DB_PORT, 10) || 3306,
  timezone: '+05:30',
};

// ── Date helpers (IST-safe, YYYY-MM-DD) ─────────────────────────────────────

function getISTTodayParts() {
  const iso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
}

function formatDate(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Shift (year, month) by `deltaMonths` and clamp day to month length. */
function shiftedMonthDate(base, deltaMonths, preferredDay) {
  const totalMonths = base.y * 12 + (base.m - 1) + deltaMonths;
  const year = Math.floor(totalMonths / 12);
  const month = (totalMonths % 12) + 1;
  const day = Math.min(preferredDay, daysInMonth(year, month));
  return formatDate(year, month, day);
}

/** Shift today's IST date by `deltaDays` (negative for past days). */
function addDaysToISTToday(deltaDays) {
  const { y, m, d } = getISTTodayParts();
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return formatDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/** Generate up to `count` distinct dates in the current month up to today. */
function currentMonthDatesUpToToday(preferredDays) {
  const today = getISTTodayParts();
  const validDays = preferredDays.filter((d) => d <= today.d);
  if (validDays.length === 0) {
    return [formatDate(today.y, today.m, today.d)];
  }
  const unique = new Set(validDays);
  unique.add(today.d); // Always include today so LogHistory defaults show data
  return [...unique].sort((a, b) => a - b).map((d) => formatDate(today.y, today.m, d));
}

// ── Schema bootstrap (single source of truth: backend/schema.sql) ───────────

async function ensureSchema(dbName) {
  const schemaPath = path.resolve(__dirname, 'schema.sql');
  const rawSql = fs.readFileSync(schemaPath, 'utf8');

  // Remove single-line SQL comments before splitting statements cleanly
  const withoutComments = rawSql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

  const statements = withoutComments
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);

  const serverConn = await mysql.createConnection(baseConfig);
  try {
    await serverConn.query(
      `CREATE DATABASE IF NOT EXISTS ${mysql.escapeId(dbName)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await serverConn.query(`USE ${mysql.escapeId(dbName)}`);

    for (const stmt of statements) {
      // Skip original DB creation/USE and hardcoded product INSERT (seed handles data)
      if (/^CREATE\s+DATABASE\b/i.test(stmt)) continue;
      if (/^USE\s+/i.test(stmt)) continue;
      if (/^INSERT\s+INTO\s+Products\b/i.test(stmt)) continue;

      try {
        await serverConn.query(stmt);
      } catch (err) {
        // MySQL lacks CREATE INDEX IF NOT EXISTS — ignore already-existing index
        if (err.code === 'ER_DUP_KEYNAME' && /^CREATE\s+INDEX\b/i.test(stmt)) {
          continue;
        }
        throw err;
      }
    }
  } finally {
    await serverConn.end();
  }
}

async function openTargetConnection(dbName) {
  return mysql.createConnection({ ...baseConfig, database: dbName });
}

// ── Clear helper (FK-safe order respecting ON DELETE RESTRICT) ──────────────

const CLEAR_ORDER = [
  'Idempotency_Keys',
  'Payments',
  'Daily_Logs',
  'Subscriptions',
  'Customers',
  'Products',
];

const AUTO_INC_TABLES = [
  'Payments',
  'Daily_Logs',
  'Subscriptions',
  'Customers',
  'Products',
];

async function clearAllData(conn) {
  await conn.beginTransaction();
  try {
    for (const table of CLEAR_ORDER) {
      await conn.query(`DELETE FROM ${mysql.escapeId(table)}`);
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  }

  // ALTER TABLE triggers an implicit commit in MySQL, so run outside transaction
  for (const table of AUTO_INC_TABLES) {
    await conn.query(`ALTER TABLE ${mysql.escapeId(table)} AUTO_INCREMENT = 1`);
  }
}

// ── Base seed catalog ───────────────────────────────────────────────────────

const BASE_PRODUCTS = [
  { name: 'Full-Cream Milk', unit: 'litre', current_price: 70.0, is_active: true },
  { name: 'Toned Milk', unit: 'litre', current_price: 55.0, is_active: true },
  { name: 'Cow Milk', unit: 'litre', current_price: 62.0, is_active: true },
  { name: 'Paneer', unit: 'kg', current_price: 350.0, is_active: true },
  { name: 'Curd', unit: 'kg', current_price: 60.0, is_active: true },
  { name: 'Ghee (Discontinued)', unit: 'packet', current_price: 600.0, is_active: false },
];

const EXTRA_FIRST_NAMES = [
  'Aarav', 'Aditi', 'Ajay', 'Akash', 'Alka', 'Amit', 'Ananya', 'Anjali',
  'Arjun', 'Ashish', 'Bhavna', 'Chetan', 'Deepak', 'Devika', 'Dinesh', 'Divya',
  'Gaurav', 'Geeta', 'Harsh', 'Isha', 'Jayesh', 'Jyoti', 'Karan', 'Komal',
  'Mahesh',
];

const EXTRA_LAST_NAMES = [
  'Agarwal', 'Bhatt', 'Bhosale', 'Chavan', 'Choudhary', 'Desai', 'Gaikwad', 'Gokhale',
  'Jadhav', 'Jain', 'Kale', 'Kamble', 'Malhotra', 'More', 'Patel', 'Pawar',
  'Rane', 'Rao', 'Sawant', 'Shinde',
];

const EXTRA_ACTIVE_PRODUCTS = [
  'Full-Cream Milk',
  'Toned Milk',
  'Cow Milk',
  'Paneer',
  'Curd',
];

// ── Full demo dataset (used by `reset`) ─────────────────────────────────────

async function seedFullDataset(conn) {
  const today = getISTTodayParts();
  const thisMonthDays = currentMonthDatesUpToToday([1, 4, 8, 12, 16]);
  const todayStr = formatDate(today.y, today.m, today.d);
  const lastMonthDate = shiftedMonthDate(today, -1, 15);
  const twoMonthsAgoDate = shiftedMonthDate(today, -2, 12);

  await conn.beginTransaction();
  try {
    // 1. Products (5 active across litre/kg/packet + 1 inactive with historical logs)
    const productIds = {};
    for (const p of BASE_PRODUCTS) {
      const [res] = await conn.query(
        'INSERT INTO Products (name, unit, current_price, is_active) VALUES (?, ?, ?, ?)',
        [p.name, p.unit, p.current_price, p.is_active]
      );
      productIds[p.name] = res.insertId;
    }

    // 2. Customers — 10 hand-crafted edge-case customers + 100 generated = 110 total (100 active, 10 inactive)
    const customersDef = [
      { key: 'ramesh', name: 'Ramesh Sharma', phone: '9876543210', is_subscriber: true, is_active: true },
      { key: 'priya', name: 'Priya Deshmukh', phone: '9876543211', is_subscriber: true, is_active: true },
      { key: 'anil', name: 'Anil Kulkarni', phone: '9876543212', is_subscriber: true, is_active: true },
      { key: 'sunita', name: 'Sunita Patil', phone: '9876543213', is_subscriber: true, is_active: true },
      { key: 'vikram', name: 'Vikram Joshi', phone: '9876543214', is_subscriber: true, is_active: true },
      { key: 'meera', name: 'Meera Nair', phone: '9876543215', is_subscriber: false, is_active: true },
      { key: 'suresh', name: 'Suresh Gupta', phone: '9876543216', is_subscriber: false, is_active: true },
      { key: 'kavita', name: 'Kavita Iyer', phone: '9876543217', is_subscriber: false, is_active: true },
      // Inactive customers for /api/customers/search & reactivation upsert testing
      { key: 'rajesh', name: 'Rajesh Verma', phone: '9876500001', is_subscriber: false, is_active: false },
      { key: 'neha', name: 'Neha Kapoor', phone: '9876500002', is_subscriber: false, is_active: false },
    ];

    const customerIds = {};
    for (const c of customersDef) {
      const [res] = await conn.query(
        'INSERT INTO Customers (name, phone, is_subscriber, is_active) VALUES (?, ?, ?, ?)',
        [c.name, c.phone, c.is_subscriber, c.is_active]
      );
      customerIds[c.key] = res.insertId;
    }

    // 3. Subscriptions (Morning, Afternoon, Evening)
    const subscriptionsDef = [
      { cust: 'ramesh', prod: 'Full-Cream Milk', shift: 'Morning', qty: 1.5 },
      { cust: 'priya', prod: 'Toned Milk', shift: 'Morning', qty: 2.0 },
      { cust: 'anil', prod: 'Cow Milk', shift: 'Morning', qty: 1.0 },
      { cust: 'sunita', prod: 'Full-Cream Milk', shift: 'Afternoon', qty: 1.0 },
      { cust: 'vikram', prod: 'Toned Milk', shift: 'Evening', qty: 1.5 },
    ];

    for (const s of subscriptionsDef) {
      await conn.query(
        'INSERT INTO Subscriptions (customer_id, product_id, shift, default_qty) VALUES (?, ?, ?, ?)',
        [customerIds[s.cust], productIds[s.prod], s.shift, s.qty]
      );
    }

    // 4. Daily_Logs spanning 2 months ago, last month, and current month up to today
    const logs = [];
    const addLog = (custKey, prodName, qty, shift, price, logDate) => {
      const total = Number((qty * price).toFixed(2));
      logs.push([customerIds[custKey], productIds[prodName], qty, shift, price, total, logDate]);
    };

    // 2 months ago — includes historical price snapshots (lower than current_price)
    for (const day of [2, 10, 18, 25]) {
      const d = shiftedMonthDate(today, -2, day);
      addLog('ramesh', 'Full-Cream Milk', 1.5, 'Morning', 66.0, d); // old price ₹66 vs ₹70
      addLog('priya', 'Toned Milk', 2.0, 'Morning', 52.0, d);      // old price ₹52 vs ₹55
      addLog('rajesh', 'Full-Cream Milk', 1.0, 'Morning', 66.0, d); // inactive customer ledger
    }
    addLog('neha', 'Ghee (Discontinued)', 1.0, null, 580.0, shiftedMonthDate(today, -2, 14));

    // Last month — all subscribers + ad-hoc + Kavita's only delivery month
    for (const day of [1, 7, 14, 21, 27]) {
      const d = shiftedMonthDate(today, -1, day);
      addLog('ramesh', 'Full-Cream Milk', 1.5, 'Morning', 70.0, d);
      addLog('priya', 'Toned Milk', 2.0, 'Morning', 55.0, d);
      addLog('anil', 'Cow Milk', 1.0, 'Morning', 62.0, d);
      addLog('sunita', 'Full-Cream Milk', 1.0, 'Afternoon', 70.0, d);
      addLog('vikram', 'Toned Milk', 1.5, 'Evening', 55.0, d);
    }
    addLog('meera', 'Paneer', 0.5, null, 350.0, shiftedMonthDate(today, -1, 10));
    addLog('suresh', 'Curd', 2.0, null, 60.0, shiftedMonthDate(today, -1, 15));
    addLog('kavita', 'Paneer', 1.0, null, 350.0, shiftedMonthDate(today, -1, 20)); // delivery in prev month only

    // Current month up to today (always includes todayStr)
    for (const d of thisMonthDays) {
      addLog('ramesh', 'Full-Cream Milk', 1.5, 'Morning', 70.0, d);
      addLog('priya', 'Toned Milk', 2.0, 'Morning', 55.0, d);
      addLog('anil', 'Cow Milk', 1.0, 'Morning', 62.0, d);
      addLog('sunita', 'Full-Cream Milk', 1.0, 'Afternoon', 70.0, d);
      addLog('vikram', 'Toned Milk', 1.5, 'Evening', 55.0, d);
    }
    // Ad-hoc sales today & earlier this month
    addLog('vikram', 'Paneer', 0.5, null, 350.0, todayStr);
    addLog('meera', 'Curd', 1.0, null, 60.0, todayStr);
    addLog('suresh', 'Paneer', 1.0, null, 350.0, thisMonthDays[0]);

    // 5. Payments covering every balance state (partial, full, unpaid, advance, payment-only month)
    const priyaTotal =
      4 * (2.0 * 52.0) + // 2 months ago
      5 * (2.0 * 55.0) + // last month
      thisMonthDays.length * (2.0 * 55.0); // current month

    const sunitaTotal =
      5 * (1.0 * 70.0) + // last month
      thisMonthDays.length * (1.0 * 70.0); // current month

    const payments = [
      // Ramesh — partially paid
      [customerIds.ramesh, 400.0, 'Cash', '2 months ago partial payment', shiftedMonthDate(today, -2, 28)],
      [customerIds.ramesh, 400.0, 'UPI', 'Last month UPI settlement', shiftedMonthDate(today, -1, 28)],
      [customerIds.ramesh, 100.0, 'Cash', 'Token advance this month', todayStr],

      // Priya — fully paid (pending = 0)
      [customerIds.priya, 416.0, 'UPI', 'Settled 2 months ago', shiftedMonthDate(today, -2, 28)],
      [customerIds.priya, priyaTotal - 416.0, 'UPI', 'Cleared full balance', todayStr],

      // Anil — intentionally unpaid (0 payments)

      // Sunita — overpaid / advance credit (pending = -200)
      [customerIds.sunita, sunitaTotal + 200.0, 'Cash', 'Paid extra ₹200 advance', todayStr],

      // Vikram — partially paid
      [customerIds.vikram, 300.0, 'Cash', 'Last month partial', shiftedMonthDate(today, -1, 25)],

      // Suresh — paid ad-hoc via UPI
      [customerIds.suresh, 470.0, 'UPI', 'Paid Paneer + Curd', todayStr],

      // Kavita — payment in current month with NO deliveries this month (tests v_monthly_bill)
      [customerIds.kavita, 350.0, 'UPI', 'Cleared last month Paneer bill', todayStr],

      // Rajesh (inactive) — historical payment
      [customerIds.rajesh, 264.0, 'Cash', 'Final settlement before moving out', shiftedMonthDate(today, -2, 28)],
    ];

    // 6. Generate 100 additional customers (92 active + 8 inactive) for pagination/scale testing
    //    Total: 110 customers (100 active, 10 inactive)
    const priceByName = Object.fromEntries(BASE_PRODUCTS.map((p) => [p.name, p.current_price]));
    const extraCustomers = [];
    const extraMeta = [];

    for (let i = 0; i < 100; i++) {
      const first = EXTRA_FIRST_NAMES[i % EXTRA_FIRST_NAMES.length];
      const last = EXTRA_LAST_NAMES[(Math.floor(i / EXTRA_FIRST_NAMES.length) * 3 + i) % EXTRA_LAST_NAMES.length];
      const name = `${first} ${last}`;
      const phone = `98100${String(i + 1).padStart(5, '0')}`; // unique 10-digit phones
      const isActive = i < 92; // 92 active + 8 existing active = 100 active total
      const isSubscriber = isActive && i % 10 < 7; // ~65 active subscribers, ~27 active ad-hoc

      extraCustomers.push([name, phone, isSubscriber, isActive]);
      extraMeta.push({ i, isActive, isSubscriber });
    }

    const [extraCustRes] = await conn.query(
      'INSERT INTO Customers (name, phone, is_subscriber, is_active) VALUES ?',
      [extraCustomers]
    );
    const firstExtraId = extraCustRes.insertId;

    const extraSubscriptions = [];
    const qtyPool = [0.5, 1.0, 1.5, 2.0, 2.5];
    const methods = ['Cash', 'UPI', 'Other'];

    for (const meta of extraMeta) {
      const custId = firstExtraId + meta.i;
      const shift = SHIFTS[meta.i % SHIFTS.length];
      const milkProducts = EXTRA_ACTIVE_PRODUCTS.slice(0, 3);
      const prodName = meta.isSubscriber
        ? milkProducts[meta.i % milkProducts.length]
        : EXTRA_ACTIVE_PRODUCTS[meta.i % EXTRA_ACTIVE_PRODUCTS.length];
      const prodId = productIds[prodName];
      const price = priceByName[prodName];
      const qty = meta.isSubscriber ? qtyPool[meta.i % qtyPool.length] : (meta.i % 2 === 0 ? 0.5 : 1.0);
      const logShift = meta.isSubscriber ? shift : null;

      if (meta.isSubscriber) {
        extraSubscriptions.push([custId, prodId, shift, qty]);
      }

      // Logs: inactive customers only have older logs; active customers have recent + current month logs
      let billed = 0;
      const unitTotal = Number((qty * price).toFixed(2));
      if (!meta.isActive) {
        logs.push([custId, prodId, qty, null, price, unitTotal, twoMonthsAgoDate]);
        billed += unitTotal;
      } else {
        logs.push([custId, prodId, qty, logShift, price, unitTotal, lastMonthDate]);
        billed += unitTotal;
        if (meta.isSubscriber) {
          const midDate = thisMonthDays[0];
          logs.push([custId, prodId, qty, logShift, price, unitTotal, midDate]);
          billed += unitTotal;
          if (todayStr !== midDate) {
            logs.push([custId, prodId, qty, logShift, price, unitTotal, todayStr]);
            billed += unitTotal;
          }
        } else if (meta.i % 2 === 0) {
          logs.push([custId, prodId, qty, null, price, unitTotal, todayStr]);
          billed += unitTotal;
        }
      }

      // Payments: mix of unpaid, partial, full, and occasional small advance
      const method = methods[meta.i % (meta.i % 9 === 0 ? 3 : 2)];
      const payBucket = meta.i % 5;
      if (payBucket === 0) {
        // Fully paid
        payments.push([custId, Number(billed.toFixed(2)), method, 'Full settlement', todayStr]);
      } else if (payBucket === 1 || payBucket === 2) {
        // Partially paid (~50%)
        const partial = Number((billed * 0.5).toFixed(2));
        payments.push([custId, partial, method, 'Partial payment', meta.isActive ? todayStr : lastMonthDate]);
      } else if (payBucket === 3 && meta.isActive && meta.i % 15 === 3) {
        // Advance payment (+₹50 credit)
        payments.push([custId, Number((billed + 50).toFixed(2)), method, 'Advance balance', todayStr]);
      }
      // payBucket === 4 intentionally left unpaid
    }

    if (extraSubscriptions.length > 0) {
      await conn.query(
        'INSERT INTO Subscriptions (customer_id, product_id, shift, default_qty) VALUES ?',
        [extraSubscriptions]
      );
    }

    await conn.query(
      'INSERT INTO Daily_Logs (customer_id, product_id, quantity, shift, recorded_price, total_charge, log_date) VALUES ?',
      [logs]
    );

    await conn.query(
      'INSERT INTO Payments (customer_id, amount, method, notes, payment_date) VALUES ?',
      [payments]
    );

    // 7. Idempotency keys for offline-sync deduplication testing
    await conn.query('INSERT INTO Idempotency_Keys (sync_id) VALUES ?', [
      [
        ['demo-sync-0001-0000-0000-000000000001'],
        ['demo-sync-0002-0000-0000-000000000002'],
      ],
    ]);

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  }
}

// ── Append mode (non-destructive, safe to run repeatedly) ───────────────────

const APPEND_FIRST_NAMES = [
  'Aarav', 'Bhavna', 'Chetan', 'Deepa', 'Eshan', 'Farah', 'Gaurav', 'Hema',
  'Ishan', 'Jaya', 'Kiran', 'Lata', 'Manoj', 'Nisha', 'Omkar', 'Pooja',
];
const APPEND_LAST_NAMES = [
  'Mehta', 'Rao', 'Jain', 'More', 'Sawant', 'Bhosale', 'Chavan', 'Pawar',
];
const SHIFTS = ['Morning', 'Afternoon', 'Evening'];

async function appendDemoBatch(conn, count) {
  const todayStr = addDaysToISTToday(0);
  const yesterdayStr = addDaysToISTToday(-1);
  const stamp = String(Date.now()).slice(-6); // unique 6-digit suffix for phones

  await conn.beginTransaction();
  try {
    // Ensure active products exist so append also works on a freshly cleared DB
    let [activeProducts] = await conn.query(
      'SELECT id, name, current_price FROM Products WHERE is_active = TRUE ORDER BY id'
    );

    if (activeProducts.length === 0) {
      for (const p of BASE_PRODUCTS.filter((item) => item.is_active)) {
        await conn.query(
          'INSERT INTO Products (name, unit, current_price, is_active) VALUES (?, ?, ?, TRUE)',
          [p.name, p.unit, p.current_price]
        );
      }
      [activeProducts] = await conn.query(
        'SELECT id, name, current_price FROM Products WHERE is_active = TRUE ORDER BY id'
      );
      console.log(`Initialized ${activeProducts.length} base active products (DB had none).`);
    }

    const createdCustomers = [];
    let logsAdded = 0;
    let paymentsAdded = 0;

    for (let i = 0; i < count; i++) {
      const idxSeed = parseInt(stamp, 10) + i;
      const first = APPEND_FIRST_NAMES[idxSeed % APPEND_FIRST_NAMES.length];
      const last = APPEND_LAST_NAMES[(idxSeed + i * 3) % APPEND_LAST_NAMES.length];
      const name = `${first} ${last} (Demo)`;
      const phone = `99${stamp}${String(i).padStart(2, '0')}`; // 10 digits, unique per batch
      const isSubscriber = i % 3 !== 2; // 2 subscribers : 1 ad-hoc ratio
      const shift = SHIFTS[i % SHIFTS.length];
      const product = activeProducts[i % activeProducts.length];
      const qty = isSubscriber ? Number((0.5 + (i % 3) * 0.5).toFixed(2)) : 1.0;

      const [custRes] = await conn.query(
        'INSERT INTO Customers (name, phone, is_subscriber, is_active) VALUES (?, ?, ?, TRUE)',
        [name, phone, isSubscriber]
      );
      const customerId = custRes.insertId;
      createdCustomers.push({ id: customerId, name, phone, isSubscriber, shift });

      if (isSubscriber) {
        await conn.query(
          'INSERT INTO Subscriptions (customer_id, product_id, shift, default_qty) VALUES (?, ?, ?, ?)',
          [customerId, product.id, shift, qty]
        );
      }

      const price = parseFloat(product.current_price);
      const total = Number((qty * price).toFixed(2));
      const logShift = isSubscriber ? shift : null;

      await conn.query(
        'INSERT INTO Daily_Logs (customer_id, product_id, quantity, shift, recorded_price, total_charge, log_date) VALUES ?',
        [
          [
            [customerId, product.id, qty, logShift, price, total, yesterdayStr],
            [customerId, product.id, qty, logShift, price, total, todayStr],
          ],
        ]
      );
      logsAdded += 2;

      if (i % 2 === 0) {
        const payAmount = Number((total * 0.5).toFixed(2));
        await conn.query(
          'INSERT INTO Payments (customer_id, amount, method, notes, payment_date) VALUES (?, ?, ?, ?, ?)',
          [customerId, payAmount, i % 4 === 0 ? 'UPI' : 'Cash', `Appended demo payment (${stamp})`, todayStr]
        );
        paymentsAdded += 1;
      }
    }

    const syncId = crypto.randomUUID();
    await conn.query('INSERT INTO Idempotency_Keys (sync_id) VALUES (?)', [syncId]);

    await conn.commit();
    console.log(
      `Appended ${createdCustomers.length} customer(s), ${logsAdded} log(s), ${paymentsAdded} payment(s), 1 idempotency key (${syncId}).`
    );
  } catch (err) {
    await conn.rollback();
    throw err;
  }
}

// ── Status printer ──────────────────────────────────────────────────────────

async function printStatus(conn, dbName) {
  console.log(`\nDatabase: ${dbName}`);
  const tables = ['Products', 'Customers', 'Subscriptions', 'Daily_Logs', 'Payments', 'Idempotency_Keys'];
  const counts = {};
  for (const t of tables) {
    const [[row]] = await conn.query(`SELECT COUNT(*) AS cnt FROM ${mysql.escapeId(t)}`);
    counts[t] = row.cnt;
  }
  console.table(counts);

  const [balances] = await conn.query(
    'SELECT customer_id, customer_name, total_billed, total_paid, pending_amount FROM v_customer_balance ORDER BY customer_id LIMIT 15'
  );
  if (balances.length > 0) {
    console.log('Active Customer Balances (v_customer_balance, up to 15):');
    console.table(balances);
  }
}

// ── Main entry point ────────────────────────────────────────────────────────

async function main() {
  let conn;
  try {
    if (command === 'reset') {
      await ensureSchema(targetDb);
      conn = await openTargetConnection(targetDb);
      await clearAllData(conn);
      await seedFullDataset(conn);
      console.log(`Reset & seeded "${targetDb}" successfully.`);
      await printStatus(conn, targetDb);
    } else if (command === 'clear') {
      await ensureSchema(targetDb);
      conn = await openTargetConnection(targetDb);
      await clearAllData(conn);
      console.log(`Cleared all rows from "${targetDb}" (schema preserved).`);
      await printStatus(conn, targetDb);
    } else if (command === 'append') {
      await ensureSchema(targetDb);
      conn = await openTargetConnection(targetDb);
      await appendDemoBatch(conn, appendCount);
      await printStatus(conn, targetDb);
    } else if (command === 'status') {
      conn = await openTargetConnection(targetDb);
      await printStatus(conn, targetDb);
    }
  } catch (err) {
    console.error(`Seed command "${command}" failed on "${targetDb}":`, err.message);
    process.exitCode = 1;
  } finally {
    if (conn) await conn.end();
  }
}

main();
