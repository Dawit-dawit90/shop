# Stage 17 Backend Audit Report

## Final status: READY WITH LIMITATIONS

The backend has no identified critical- or high-severity findings. The Stage 16
real PostgreSQL verification is now reported complete, resolving the principal
verification gap in the previous Stage 17 assessment. The application is
functionally suitable for a controlled deployment, but production readiness
remains conditional on configuring and validating the hosting environment,
especially trusted-proxy handling and HTTPS.

This is a read-only audit. No application code, database schema, database
records, or deployment configuration was changed. The integration result below
was supplied by the user; integration tests were not rerun during this audit.

## Findings by severity

| Severity | Finding | Assessment |
|---|---|---|
| Critical | None identified | No critical finding identified in the reviewed backend. |
| High | None identified | No high finding identified in the reviewed backend. |
| Medium | Reverse-proxy and distributed login rate-limit behavior must be validated before production | The limiter uses the remote IP Express determines and an in-memory store per process. Express proxy trust is not configured in the application. Behind a reverse proxy, requests may be grouped under the proxy IP; multiple instances also do not share counters. Configure only known proxy hops/networks and use shared rate-limit storage if required by the deployment topology. |
| Low | No refresh-token revocation | Access tokens expire after 15 minutes; logout/revocation is not implemented. |
| Low | Profit report is an estimate | Purchase costs are not linked to sold inventory and operating expenses are absent; the response and README disclose this. |
| Low | Obsolete `.env.example` comment | It still describes the initial stage as not connecting to PostgreSQL, although the backend now does. It is documentation-only. |
| Conditional | CORS is not configured | CORS is unnecessary for the current native C++ HTTP client. Add a restrictive allowlist only if a browser client is introduced. |

No finding indicates a demonstrated authorization bypass, SQL injection,
plaintext-password storage, or transaction-integrity failure.

## Security and application controls reviewed

- Passwords are bcrypt-hashed with 12 rounds. New passwords are constrained to
  12-72 UTF-8 bytes, and hashes are excluded from public user responses.
- JWTs use HS256 with an explicit algorithm, issuer, audience, subject, role,
  and 15-minute expiration. The server validates that `JWT_SECRET` is present
  and at least 32 UTF-8 bytes before listening; verification checks the
  algorithm, issuer, audience, subject, and allowed role.
- Admin-only routes enforce the administrator role. Cashier permissions are
  limited to the documented read and sale operations.
- SQL values are parameterized. Request fields and identifiers are validated;
  dynamic SQL fragments are formed from fixed allowlists.
- Database connections require certificate verification. Purchase and sale
  transactions lock products, validate stock, commit atomically, roll back on
  failure, and release pool clients. Sale stock updates prevent negative stock.
- Unexpected API errors return sanitized responses and log error codes rather
  than SQL details. Readiness failures return a sanitized 503. Health and
  readiness are separate checks.
- User bootstrap uses a transaction and an advisory lock to prevent concurrent
  initial administrator creation.
- Login limiting is enabled by default at five failed attempts per 15 minutes.
  Its proxy and multi-instance limitations are recorded above.

## Database and transaction evidence

The previous Stage 17 report recorded a read-only comparison against the
existing PostgreSQL schema. This audit made no database connection. The Stage
16 integration suite creates its own uniquely named temporary schema in the
dedicated test database, exercises the API with real PostgreSQL transactions,
and removes that schema during cleanup.

Per the user-provided test results, the real integration run against the
dedicated Neon `practice` branch and `shop_test` database passed all seven
cases:

1. Successful purchase persists its header/items and increases stock.
2. Failed purchase item rolls back header, items, and stock changes.
3. Successful sale persists its header/items and decreases stock.
4. Insufficient stock is rejected without adding sale records or changing
   stock.
5. Failed sale item rolls back header, items, and stock changes.
6. Concurrent sales do not oversell.
7. Concurrent purchases serialize inventory increases correctly.

These are user-reported results, not a run performed during this audit.
Production databases and schemas were not accessed or modified during this
audit.

## API and authorization summary

| Area | Routes | Access |
|---|---|---|
| Health/readiness | `GET /api/health`, `GET /api/ready` | Public |
| Authentication | `POST /api/auth/login` | Public; login rate-limited |
| Users | `POST /api/users` | Admin |
| Categories | `GET /api/categories`, `GET /api/categories/:id`, `POST /api/categories`, `PUT /api/categories/:id`, `DELETE /api/categories/:id` | Reads: admin/cashier; writes: admin |
| Products | `GET /api/products`, `GET /api/products/:id`, `POST /api/products`, `PUT /api/products/:id`, `DELETE /api/products/:id` | Reads: admin/cashier; writes: admin |
| Suppliers | `GET /api/suppliers`, `GET /api/suppliers/:id`, `POST /api/suppliers`, `PUT /api/suppliers/:id`, `DELETE /api/suppliers/:id` | Reads: admin/cashier; writes: admin |
| Purchases | `GET /api/purchases`, `GET /api/purchases/:id`, `POST /api/purchases` | Reads: admin/cashier; create: admin |
| Sales | `GET /api/sales`, `GET /api/sales/:id`, `POST /api/sales` | Admin/cashier |
| Reports | `GET /api/reports/sales`, `/purchases`, `/inventory`, `/low-stock`, `/profit` | Sales/inventory/low-stock: admin/cashier; purchases/profit: admin |

List and array-report endpoints use validated pagination with a maximum page
size of 100 and stable ordering. Purchase and sale history is not exposed to
update/delete routes.

## Test evidence

| Test | Result | Source |
|---|---|---|
| `npm test` | 86 passed, 0 failed | Independently run during this audit |
| `npm run test:integration` | 7 passed, 0 failed | User-reported run against dedicated Neon `practice` / `shop_test` |

The integration suite was not rerun during this read-only audit to avoid
creating/dropping a test schema. The audit does not claim an independent
integration execution.

## Secrets and repository status

- `backend/.env` is ignored by Git, is not tracked, and does not appear in the
  available Git history. Its contents were deliberately not read or included
  in this report.
- No production database URL, credential, or JWT signing secret was found in
  the reviewed production source or tracked files. `.env.example` contains
  placeholders only.
- The integration test contains a fixed, explicitly test-only JWT signing
  value. It is not a production secret and must not be reused by a deployed
  instance.
- Scans of C++ source found no database URL, Neon endpoint, JWT secret, or
  private-key marker.
- The current worktree reports `backend/` as untracked. Confirm intended source
  files and this report are included in the eventual reviewed commit; the
  current Git status is not evidence that these files have been committed.

## Deployment readiness and remaining limitations

The application can be deployed to a controlled environment after the operator
has:

1. Supplied `DATABASE_URL` and a randomly generated `JWT_SECRET` through the
   hosting provider's secret manager; never package them in the C++ client.
2. Terminated HTTPS at the hosting platform or trusted reverse proxy.
3. Configured and verified trusted proxy hops/networks. Do not trust arbitrary
   forwarded headers. Use a shared rate-limit store if deploying multiple
   application instances.
4. Configured `PORT`, production logging/monitoring, and health/readiness
   probes, and verified graceful `SIGTERM` handling on the selected platform.
5. Kept the API on HTTP/JSON for the native C++ client; no CORS policy is
   required for that client.

No hosting platform, production environment variables, proxy topology, TLS
termination, or centralized logging configuration was available for
verification. Therefore the application is **ready with limitations**, not
unconditionally production-ready. No deployment was performed.
