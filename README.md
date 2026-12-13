# Alive Water Business Management API

Node.js + Express + PostgreSQL REST API starter based on the Alive Water requirements and mobile screen flows.

## Requirements
- Node.js 20+
- PostgreSQL 14+

## Setup
1. Create a PostgreSQL database named `alive_water`.
2. Copy `.env.example` to `.env` and update `DATABASE_URL` and `JWT_SECRET`.
3. Run `npm install`.
4. Run `npm run migrate`.
5. Run `npm run dev`.

The API listens on `http://localhost:4000`. Health check: `GET /health`.

## Important: create the first management user
For security, public registration is intentionally disabled. Create the first manager from a trusted server shell after configuring `.env`:

```bash
node -e "require('dotenv').config(); const bcrypt=require('bcryptjs'); const {query,pool}=require('./src/db'); (async()=>{const hash=await bcrypt.hash('ChangeThisPassword123!',12); await query(\"INSERT INTO users(full_name,email,password_hash,role) VALUES($1,$2,$3,'MANAGEMENT')\",['Alive Water Admin','admin@alivewater.local',hash]); await pool.end();})().catch(e=>{console.error(e);process.exit(1)})"
```
Change the password immediately after first login. Never use the sample credentials in production.

## Roles
- `MANAGEMENT`: business-wide access, configuration, expenses, loans, reports and users (user-management endpoints are a next implementation step).
- `SALES_SUPERVISOR`: sales entry, deposits and sales reconciliation.
- `PRODUCTION_SUPERVISOR`: production entries and raw-material stock operations allowed by the API.

## API routes
Base URL: `/api/v1`

### Authentication
- `POST /auth/login` `{ "email": "...", "password": "..." }`
- `GET /auth/me` (Bearer token)

### Products and sales
- `GET /products`
- `POST /products` (Management)
- `PATCH /products/:id/prices` (Management)
- `POST /sales` (Management, Sales Supervisor)
- `GET /sales?from=YYYY-MM-DD&to=YYYY-MM-DD`
- `POST /deposits`
- `GET /sales/:id/reconciliation`

### Production and inventory
- `GET /materials`
- `POST /materials` (Management)
- `POST /stock/movements` (Management, Production Supervisor)
- `POST /production` (Management, Production Supervisor)
- `GET /production`

Production wage calculation currently treats partial 100-bag batches proportionally. Confirm this rule with Alive Water before production use.

### Expenses and loans
- `POST /expenses` (Management)
- `GET /expenses` (Management)
- `POST /loans` (Management)
- `GET /loans` (Management)
- `POST /loans/:id/repayments` (Management)
- `GET /loans/:id/repayments` (Management)

Loan principal repayment reduces outstanding principal and available cash, but is excluded from profit. Interest paid is included as a finance cost in the summary calculation. The current report summary is a simplified operational calculation, not a statutory accounting statement.

### Reports
- `GET /reports/summary?from=YYYY-MM-DD&to=YYYY-MM-DD` (Management)

## Example: record a loan repayment
```json
{
  "payment_date": "2026-12-13",
  "principal_paid": 450,
  "interest_paid": 50,
  "payment_method": "Bank transfer",
  "transaction_reference": "TXN-123456",
  "remarks": "Monthly loan instalment"
}
```

## Example: record production
```json
{
  "production_date": "2026-12-13",
  "bags_produced": 2400,
  "wage_rate_per_100": 10,
  "materials_used": [
    { "material_id": "MATERIAL_UUID", "quantity": 12 },
    { "material_id": "PACKAGING_UUID", "quantity": 2400 }
  ]
}
```

## Before production deployment
This is a working API foundation, not yet a production-certified system. Add and test file storage for receipts, refresh-token/session revocation, password reset, audit logs, user administration endpoints, pagination, stricter validation, backups, automated tests, and deployment secrets. Confirm loan interest rules, partial production wage treatment, product catalogue, inventory units, and final permissions with Alive Water. Bank deposits are user-entered records and are not independently verified by this API.
