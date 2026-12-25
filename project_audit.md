# 🥛 Dairy Management PWA — Complete Project Audit

> **Audit date**: June 20, 2026
> **Project root**: `G:\KAAM\Dairy_Management_PWA`

---

## 1. Project Overview

A **Progressive Web App** for managing a small dairy delivery business. Handles daily delivery routes, customer management (subscribers + ad-hoc khata), payment tracking, monthly billing, and product management. Designed as an **offline-first** mobile-friendly tool with multilingual support.

### Key Characteristics
- **Offline-first**: Delivery logs queue in IndexedDB when offline, auto-sync on reconnect
- **PWA**: Installable, works without internet via Service Worker (Workbox)
- **Multilingual**: English, Hindi, Marathi
- **Mobile-optimized**: Bottom tab navigation, touch-friendly UI, swipe-safe layout
- **Theme**: "Buttery Caramel" — warm golden-brown palette on cream background

---

## 2. Tech Stack

| Layer | Technology | Version | Notes |
|---|---|---|---|
| **Runtime** | Node.js | v25.9.0 | |
| **Backend** | Express.js | v5.2.1 | CommonJS modules |
| **Database** | MySQL | 8.0 | Connection pool via `mysql2/promise` |
| **Frontend** | React + TypeScript | React 19.2, TS 6.0 | Vite 8.x bundler |
| **PWA** | vite-plugin-pwa | v1.3.0 | Workbox, `autoUpdate` strategy |
| **Styling** | Inline styles + CSS vars + Tailwind v4 | | Mixed approach |
| **Font** | Fredoka (Google Fonts) | wght 300–700 | Preconnected |
| **i18n** | react-i18next / i18next | v17.0 / v26.3 | Bundled locale JSONs |
| **Offline Storage** | localforage | v1.10.0 | IndexedDB wrapper |
| **Routing** | react-router-dom | v7.16.0 | Data Router (createBrowserRouter) |
| **HTTP Client** | Axios | v1.16.1 | Relative `/api` baseURL |

### Notable Dependencies
- `cors` — cross-origin for dev server
- `dotenv` — environment configuration
- `@tailwindcss/vite` — Tailwind v4 Vite plugin
- `@vitejs/plugin-react` — React fast refresh

---

## 3. Architecture

```mermaid
graph TD
    subgraph Client["Frontend (React PWA)"]
        UI["8 Pages + AppLayout Shell"]
        SW["Service Worker (Workbox)"]
        IDB["IndexedDB (localforage)"]
        UI --> SW
        UI --> IDB
    end

    subgraph Server["Backend (Express.js)"]
        API["REST API (20 endpoints)"]
        Controllers["6 Controllers"]
        API --> Controllers
    end

    subgraph DB["MySQL 8.0"]
        Tables["6 Tables + 2 Views"]
    end

    UI -- "Axios /api/*" --> API
    Controllers --> Tables
    SW -- "Cache-first shell" --> UI
    IDB -- "Offline queue" --> UI
```

### Design Pattern
- **Backend**: MVC-ish (Routes → Controllers → DB pool). No middleware layer for validation.
- **Frontend**: Component-based React with inline CSS + CSS variable tokens. No state management library (local state only).
- **Offline**: Delivery logs are queued in IndexedDB with UUID `sync_id` keys. `window.online` event triggers flush. Backend deduplicates via `Idempotency_Keys` table.

---

## 4. Database Schema

**Database**: `dairy_management`

### Tables (6 + 1 system)

| Table | Key Columns | Purpose |
|---|---|---|
| `Products` | id, name, unit, current_price, is_active | Product catalog (soft-delete) |
| `Customers` | id, name, phone, is_subscriber, is_active | Customer registry (soft-delete) |
| `Subscriptions` | id, customer_id → Customers, product_id → Products, default_qty, shift | Recurring delivery subscriptions |
| `Daily_Logs` | id, customer_id, product_id, quantity, shift, recorded_price, total_charge, log_date | Immutable delivery ledger |
| `Payments` | id, customer_id, amount, method, notes, payment_date | Payment records |
| `Monthly_Summary` | id, customer_id, month, total_billed, total_paid | Rollup cache (optional) |
| `Idempotency_Keys` | sync_id (UNIQUE) | Prevents duplicate offline syncs |

### Views (2)

| View | Purpose |
|---|---|
| `v_customer_balance` | Aggregates total_billed, total_paid, pending_amount per customer |
| `v_monthly_bill` | Monthly breakdown: billed, paid, pending, delivery_count per customer |

> [!WARNING]
> MySQL `DECIMAL` columns are returned as **strings** by `mysql2`. Frontend must use `Number()` / `parseFloat()` before arithmetic.

---

## 5. API Surface (20+ endpoints)

### Customers (6 endpoints)
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/customers?is_subscriber=true` | List active customers |
| GET | `/api/customers/search?phone=` | Search inactive customers |
| POST | `/api/customers` | Create (subscriber or ad-hoc) |
| DELETE | `/api/customers/:id` | Soft-deactivate |
| PATCH | `/api/customers/:id/toggle` | Toggle subscriber status |
| PATCH | `/api/customers/:id/subscription` | Update subscription details |

### Products (4 endpoints)
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/products` | List active products |
| POST | `/api/products` | Create product |
| PUT | `/api/products/:id` | Update product |
| DELETE | `/api/products/:id` | Soft-deactivate |

### Route (1 endpoint)
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/route?shift=Morning` | Get delivery route for shift |

### Logs (3 endpoints)
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/logs` | Paginated log history |
| POST | `/api/logs/bulk` | Bulk submit with idempotency |
| PATCH | `/api/logs/:id` | Edit log entry |

### Payments (3 endpoints)
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/payments/balance/:customer_id` | Balance from view |
| GET | `/api/payments/:customer_id` | Payment history |
| POST | `/api/payments` | Record payment |

### Billing (2 endpoints)
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/billing/:month` | Monthly bill summary |
| GET | `/api/billing/customer/:id` | Full customer ledger |

### System (1 endpoint)
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | DB connectivity check |

---

## 6. Frontend Pages (8)

| Page | Route | Lines | Bytes | Key Features |
|---|---|---|---|---|
| **Dashboard** | `/` (index) | 555 | 19,295 | Greeting, 4 summary cards (2 carousel), quick actions, skeleton loading |
| **DailyRoute** | `/route` | 450 | 17,862 | Shift tabs, quantity steppers, offline queue, status banners |
| **PaymentsDashboard** | `/payments` | 588 | 19,532 | Customer selector, balance card, partial/full payment, history |
| **MonthlyBilling** | `/billing` | 464 | 14,771 | Month picker, per-customer breakdown, WhatsApp share |
| **ProductManagement** | `/products` | 666 | 20,795 | CRUD, price stepper, soft-delete toggle |
| **SubscriberManagement** | `/subscribers` | 622 | 20,082 | Tab toggle (subscribers/ad-hoc), edit subscription modal |
| **LogHistory** | `/logs` | 614 | 20,904 | Filters, pagination, inline edit, shift badges |
| **CustomerManagement** | `/customers` | 60 | 1,595 | Wrapper for CustomerToggleForm component |

### Components (2)

| Component | Lines | Bytes | Purpose |
|---|---|---|---|
| **AppLayout** | 422 | 15,495 | Shell: top bar + bottom tab bar + "More" sheet + Outlet |
| **CustomerToggleForm** | 669 | 26,768 | Customer registration/reactivation with inactive search |

### Navigation Structure

```
┌──────────────────────────────────────────────┐
│  🥛 Dairy Manager                 🟢 Online │  ← minimal top bar
├──────────────────────────────────────────────┤
│              Page Content (scrollable)       │
├──────────────────────────────────────────────┤
│   🏠       🥛       💰       🧾       ⋯    │  ← bottom tab bar
│  Home    Route   Payments  Billing   More   │
└──────────────────────────────────────────────┘
```

**"More" sheet** (slide-up): Customers, Products, Subscribers, Log History + Language switcher (EN/हि/म)

---

## 7. Design System — "Buttery Caramel"

> [!NOTE]
> The theme was recently updated from "Dark Cocoa" (`#6B3A1F`) to "Buttery Caramel" (`#D59D53` primary, `#B9803C` secondary). This was done by the Claude Sonnet 4.6 Frontend Agent after the architect's handoff.

### Color Tokens (index.css)

| Token | Value | Usage |
|---|---|---|
| `--buttery-caramel-bg` | `#FFFCF5` | Page background |
| `--buttery-caramel-primary` | `#D59D53` | Brand accent (golden) |
| `--buttery-caramel-secondary` | `#B9803C` | Brand darker accent |
| `--buttery-caramel-text` | `#563826` | Primary text (dark brown) |
| `--buttery-caramel-text-muted` | `#8F6A54` | Secondary/muted text |
| `--buttery-caramel-card-bg` | `#FFFFFF` | Card backgrounds |
| `--buttery-caramel-list-bg` | `#FFF9F0` | List/section backgrounds |
| `--buttery-caramel-list-hover` | `#FCECD2` | Hover states |

### Semantic Tokens

| Token | Value | Purpose |
|---|---|---|
| `--color-success` | `#10B981` | Success states |
| `--color-danger` | `#F24860` | Error/danger |
| `--color-warning` | `#B9803C` | Warnings (uses brand secondary) |
| `--color-info` | `#3B82F6` | Morning shift badge |
| `--color-on-brand` | `#FFFFFF` | Text on brand backgrounds |

### Animations

| Animation | Target | Duration |
|---|---|---|
| `pageEnter` | All pages (`.page-enter`) | 280ms slide-up + fade |
| `tabBounce` | Home tab icon | 400ms |
| `tabTipPour` | Route tab icon | 500ms |
| `tabShake` | Payments tab icon | 400ms |
| `tabSlideUp` | Billing tab icon | 400ms |
| `tabRotateDots` | More tab icon | 300ms |
| `milkPour` | Splash screen | 1.8s clip-path fill |
| `brandReveal` | Splash brand text | 0.8s scale + fade |
| `titleColorReveal` | Splash title | 0.8s white → brown |
| `splashFadeOut` | Splash dismissal | 0.5s opacity |
| `shimmer` | Skeleton loading | 1.4s gradient |

### Splash Screen
- **Session-gated**: Plays once per browser session (`sessionStorage`)
- **Dark brown** (`#563826`) background → cream (`#FFFCF5`) milk pours in → brand reveal → fade to app
- **Accessibility**: `prefers-reduced-motion: reduce` hides splash entirely

---

## 8. i18n Coverage

| Locale | File | Keys | Bytes |
|---|---|---|---|
| English | `en/translation_en.json` | 168 | 7,824 |
| Hindi | `hi/translation_hi.json` | 168 | 12,717 |
| Marathi | `mr/translation_mr.json` | 168 | 13,023 |

All 168 keys are consistent across all 3 languages. Covers: nav, dashboard, route, payments, products, subscribers, customers, logs, billing sections.

---

## 9. Complete File Inventory

### Backend (15 source files, 809 lines, ~27 KB)

| File | Lines | Bytes |
|---|---|---|
| `server.js` | 55 | 2,807 |
| `config/db.js` | 16 | 470 |
| `controllers/customerController.js` | 215 | 7,437 |
| `controllers/routeController.js` | 35 | 1,139 |
| `controllers/logController.js` | 139 | 4,666 |
| `controllers/paymentController.js` | 60 | 1,870 |
| `controllers/productController.js` | 97 | 2,663 |
| `controllers/billingController.js` | 82 | 2,498 |
| `routes/customers.js` | 17 | 673 |
| `routes/route.js` | 8 | 256 |
| `routes/logs.js` | 14 | 369 |
| `routes/payments.js` | 14 | 463 |
| `routes/products.js` | 10 | 379 |
| `routes/billing.js` | 12 | 494 |
| `utils/ist.js` | 9 | 336 |
| `schema.sql` | 201 | 8,509 |
| `package.json` | 21 | 503 |
| `.env.example` | 7 | 165 |

### Frontend (24 source files, ~4,800 lines, ~215 KB)

| File | Lines | Bytes |
|---|---|---|
| `index.html` | 115 | 4,024 |
| `vite.config.ts` | 99 | 3,342 |
| `src/main.tsx` | 51 | 1,778 |
| `src/App.tsx` | 74 | 2,823 |
| `src/App.css` | 3 | 108 |
| `src/index.css` | 172 | 5,562 |
| `src/i18n.ts` | 32 | 1,095 |
| `src/types/index.ts` | 258 | 9,252 |
| `src/services/api.ts` | 183 | 7,506 |
| `src/components/AppLayout.tsx` | 422 | 15,495 |
| `src/components/CustomerToggleForm.tsx` | 669 | 26,768 |
| `src/pages/Dashboard.tsx` | 555 | 19,295 |
| `src/pages/DailyRoute.tsx` | 450 | 17,862 |
| `src/pages/PaymentsDashboard.tsx` | 588 | 19,532 |
| `src/pages/MonthlyBilling.tsx` | 464 | 14,771 |
| `src/pages/ProductManagement.tsx` | 666 | 20,795 |
| `src/pages/SubscriberManagement.tsx` | 622 | 20,082 |
| `src/pages/LogHistory.tsx` | 614 | 20,904 |
| `src/pages/CustomerManagement.tsx` | 60 | 1,595 |
| `src/locales/en/translation_en.json` | 168 | 7,824 |
| `src/locales/hi/translation_hi.json` | 168 | 12,717 |
| `src/locales/mr/translation_mr.json` | 168 | 13,023 |
| `package.json` | 37 | 907 |
| `eslint.config.js` | 21 | 568 |

### Misc Project Files

| File | Purpose |
|---|---|
| `spec.md` (76 lines) | Original v1 spec |
| `spec(v2.0).md` (20 lines) | v2 spec additions |
| `UI_color_combo.png` | Color palette reference |
| `Screenshot 2026-05-25 192633.png` | UI screenshot reference |
| `liquid_filling_dynamics_reference.mp4` | Splash animation reference |

### Grand Totals

| Metric | Count |
|---|---|
| **Total source files** | ~39 (excl. lock files, node_modules) |
| **Total source lines** | ~5,600 |
| **Backend lines** | ~810 |
| **Frontend lines** | ~4,790 |
| **Build output (JS)** | 513 KB raw / 154 KB gzipped |
| **Build output (CSS)** | 23 KB raw / 5.2 KB gzipped |
| **PWA precache** | 533 KB (7 entries) |

---

## 10. Development Timeline

| Phase | Description | Owner | Status |
|---|---|---|---|
| **Phase 1** | Infrastructure: schema, dotenv, utils | Opus + Flash + Gemini 3.1 | ✅ |
| **Phase 2** | Payments API + Product CRUD | Gemini 3.1 Pro | ✅ |
| **Phase 3** | Subscription Mgmt + Log History API | Gemini 3.1 Pro | ✅ |
| **Phase 4** | Monthly Billing SQL View + Endpoints | Opus + Gemini 3.1 Pro | ✅ |
| **Phase 5A** | Frontend: DailyRoute, CustomerMgmt | Sonnet | ✅ |
| **Phase 5B** | Frontend: Payments, Products, Subscribers, History, Billing | Sonnet | ✅ |
| **Bugfixes** | DECIMAL strings, ngrok header, SW config, catch-all | Opus | ✅ |
| **UI Redesign A** | Light theme tokens, Fredoka font, mobile swipe fix, branding | Opus | ✅ |
| **UI Redesign B** | Bottom tab bar, Dashboard home, carousel cards, i18n | Sonnet | ✅ |
| **UI Redesign C** | All 7 pages dark→light migration + QA fixes | Sonnet + Opus | ✅ |
| **UI Redesign D** | Splash screen, tab animations, page transitions | Sonnet + Opus | ✅ |
| **Bug Fixes** | Splash color fix, carousel reflow fix, tab-icon class fix | Sonnet 4.6 | ✅ |
| **Theme Update** | Dark Cocoa → Buttery Caramel palette | Sonnet 4.6 | ✅ |
| **Color Tokenization** | Replace 16 hardcoded colors with CSS vars, extract WhatsApp color | Opus 4.6 | ✅ |

### AI Team

| Model | Role |
|---|---|
| **Claude Opus 4.6** | System Architect + DB Lead (this agent — Antigravity) |
| **Claude Sonnet 4.6** | Frontend Agent + Bug Fixes + Theme Refinement (Antigravity subagent) |
| **Gemini 3.5 Flash** | Scaffolding / Grunt Agent (Antigravity subagent) |
| **Gemini 3.1 Pro (Extended)** | Code Review + Large-scale Refactoring + Documentation (External — browser) |

---

## 11. Current State & Known Issues

### ✅ What's Working
- All 20+ API endpoints functional
- All 8 frontend pages rendered with light "Buttery Caramel" theme
- Offline delivery logging with auto-sync
- Session-gated milk pour splash animation (dark → cream fill)
- Bottom tab bar with 5 micro-animations
- Page entry transitions on all pages
- 3-language support (EN/HI/MR) with localStorage persistence
- PWA installable with Service Worker caching
- WhatsApp bill sharing (Monthly Billing page)

### ⚠️ Known Issues / Tech Debt

| # | Issue | Severity | Details |
|---|---|---|---|
| 1 | **No authentication** | 🔴 High | App is completely open — anyone with the URL can access all data |
| 2 | **No input validation** | 🟡 Medium | Controllers do basic checks but no schema validation (Joi/Zod) |
| 3 | **No error boundaries** | 🟡 Medium | React crashes show white screen instead of friendly error |
| 4 | **JS bundle >500KB** | 🟢 Low | 513KB raw (154KB gzipped). Consider `React.lazy()` code splitting |
| 5 | **Mixed styling approach** | 🟢 Low | DailyRoute + CustomerToggleForm use Tailwind; rest use inline styles |
| 6 | **Hardcoded `#ffffff`** | 🟢 Low | Some buttons use literal white instead of `var(--color-on-brand)` |
| 7 | **SW caching staleness** | 🟢 Low | Users may need hard-refresh after rebuilds |
| 8 | **No automated tests** | 🟡 Medium | Zero unit/integration tests |
| 9 | **No `.env` file** | 🟡 Medium | Only `.env.example` exists; DB password is hardcoded as fallback in db.js |
| 10 | **`database/` dir missing** | 🟢 Low | `schema.sql` is in `backend/`, not `database/` as documented |

### 🔮 Recommended Next Steps (Priority Order)

1. **Authentication** — Add JWT/session auth before any production deployment
2. **Input validation** — Add Zod schemas for all API request bodies
3. **Error boundaries** — Wrap page routes in React error boundaries
4. **Create `.env`** — Copy `.env.example` and configure; remove fallback password from `db.js`
5. **Code splitting** — Lazy-load routes to reduce initial bundle
6. **Testing** — Add at least controller-level unit tests for billing/payment logic
7. **Deployment** — Plan production hosting (VPS/Cloud) to replace ngrok

---

## 12. How to Run

```powershell
# Backend (Terminal 1)
cd G:\KAAM\Dairy_Management_PWA\backend
node server.js                    # → http://localhost:5000

# Frontend dev mode (Terminal 2)
cd G:\KAAM\Dairy_Management_PWA\frontend
npm run dev                       # → http://localhost:5173

# Production build + sharing
cd G:\KAAM\Dairy_Management_PWA\frontend
npm run build
cd ..\backend
node server.js                    # serves API + frontend on :5000
ngrok http 5000                   # public tunnel
```
