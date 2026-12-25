# AutoCare — Smart Vehicle Maintenance & Reminder System (Project 2)

A complete, zero-dependency full-stack implementation covering **all 15 lab experiments** with a single unified UI theme and live SQLite persistence.

## Quick Start

Requires **Node.js 22.5+** (verified on Node `v24.18.0`, uses built-in `node:sqlite` — no `npm install` needed).

```bash
node server.js
```

Open **http://localhost:3000** in your browser.

### Demo Credentials
- **Email:** `demo@autocare.local`
- **Password:** `AutoCare@2026`
- *(A second community user `priya@autocare.local` / `AutoCare@2026` is also seeded.)*

### Promo Codes (Experiment 9 — Cart & Payment)
- `AUTOCARE10` — 10% off
- `SMARTCARE15` — 15% off
- `FIRST200` — ₹200 flat off

## Experiment Map (1–15)

| Expt | Topic | Deliverable | File / URL |
|------|-------|-------------|------------|
| 1 | Static Pages – Home, Login, Registration, Profile | User & vehicle profile UI | `index.html`, `login.html`, `register.html`, `profile.html` |
| 2 | Static Pages – Catalogue & Details | 9 maintenance services | `catalogue.html`, `service_details.html` |
| 3 | JS Calculator – Sum, Product | Expense calculator | `calculator.html` |
| 4 | JS Calculator – Difference, Quotient | Budget & cost calculator | `budget.html` |
| 5 | XML – Vehicle Record | Well-formed XML records + live API | `records.xml`, `/api/xml/records` |
| 6 | XML + CSS with 3 Samples | Styled task schedules | `schedule.xml` + `schedule.css` |
| 7 | API Backend – GET and POST | REST APIs + tester UI | `server.js`, `api-docs.html` |
| 8 | Authentication System | scrypt hashing + HMAC sessions | `login.html`, `register.html`, `/api/auth/*` |
| 9 | Shopping Cart & Payment | Cart, coupons, simulated checkout | `cart.html`, `/api/cart`, `/api/orders` |
| 10 | React Responsive UI + Cart | React 18 dashboard + cart drawer | `dashboard.html`, `react/DashboardApp.js` |
| 11 | OTP Manager | 6-digit CSPRNG OTP + TTL + limit | `otp.html`, `/api/otp/*` |
| 12 | API Integration | Shared `fetch()` client | `js/api.js`, `js/nav.js` |
| 13 | Database Management | SQLite (`node:sqlite`) viewer & export | `db.js`, `database.html`, `/api/db/*` |
| 14 | Social Media App + Security | XSS-safe community + CSP + AuthZ | `community.html`, `/api/posts/*` |
| 15 | To-do List in React | Maintenance checklist & reminders | `checklist.html`, `react/ChecklistApp.js` |
