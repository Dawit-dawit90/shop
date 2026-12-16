# Shop Inventory Backend

Stage 1 provides the Express server and a database-independent liveness
endpoint. Stage 2 adds a PostgreSQL connection pool and a safe connection-check
command. The readiness endpoint separately checks database availability.

## Install

From this `backend` directory, install the Node.js dependencies:

```powershell
npm install
```

Node.js 20 or newer is required. Keep configuration in the uncommitted
`backend/.env`; `.gitignore` excludes it. If that file does not exist, copy
`.env.example` to create it. If it already exists, add any missing variables
without overwriting its current values. The example uses placeholders only.

## Start the server

```powershell
npm run dev
```

The server listens on port `3000` by default. Set `PORT` in a local,
uncommitted `backend/.env` file to use another port.
On `SIGINT` or `SIGTERM`, it stops accepting requests, waits up to 10 seconds
for active requests to finish, closes remaining HTTP connections if needed,
and then closes the PostgreSQL pool.

## Liveness and readiness endpoints

`GET /api/health` reports whether the API process is running. It does not
connect to PostgreSQL:

```powershell
Invoke-RestMethod http://localhost:3000/api/health
```

Expected JSON response:

```json
{
  "status": "ok"
}
```

`GET /api/ready` runs a lightweight `SELECT 1` through the PostgreSQL pool.
It returns `200` when the database is available and a sanitized `503` when it
is unavailable; database errors and connection details are not returned:

```powershell
Invoke-RestMethod http://localhost:3000/api/ready
```

Successful readiness response:

```json
{
  "status": "ready",
  "database": "connected"
}
```

An unavailable database returns:

```json
{
  "status": "not_ready",
  "database": "unavailable"
}
```

Run the automated tests with:

```powershell
npm test
```

## PostgreSQL transaction integration tests

The integration suite is opt-in and separate from `npm test`. It uses real
PostgreSQL connections and the purchase and sales API routes. Configure
`INTEGRATION_TEST_DATABASE_URL` to point to a dedicated, disposable PostgreSQL
database whose database name contains a distinct `test`, `testing`,
`integration`, or `ci` segment (for example, `shop_test`). Do not use the
production Neon database or copy its URL into this setting. For Neon, use the
direct endpoint hostname (without `-pooler`); the runner rejects Neon pooled
endpoints because the temporary schema search path requires session state. The
runner does not load `backend/.env`, requires this explicit setting, and refuses
a target that matches the configured `DATABASE_URL` or
`PRODUCTION_DATABASE_URL`, including when one URL uses the pooled hostname for
the same Neon endpoint.

The integration suite creates a uniquely named schema for each run, creates
only the tables needed by these tests in that schema, and drops only that
schema during cleanup. The disposable database must permit schema and table
creation. The test-only item constraints are used to induce a real PostgreSQL
item-insert failure and verify transaction rollback. No application or
production schema is changed.

Set the URL in the terminal environment without committing it, then run from
the `backend` directory:

```powershell
$env:INTEGRATION_TEST_DATABASE_URL = "postgresql://<test-user>:<password>@<direct-test-host>:5432/shop_test?sslmode=verify-full"
npm run test:integration
```

The runner reports that it used real PostgreSQL and never prints database
credentials. If no URL is configured, or the database name is not
test-marked, it stops before connecting.

## Test the PostgreSQL connection

With a valid Neon connection string in the uncommitted `backend/.env`, run:

```powershell
npm run db:test
```

The check runs only `SELECT 1`; it does not read or change application tables.
The pool enforces certificate verification (`sslmode=verify-full`). The
command prints a success message or a sanitized failure message, never the
connection string or password. `npm test` does not run this connection check.

## Authentication setup

Set `JWT_SECRET` in the uncommitted `backend/.env` file. Generate a value
locally with:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

The API requires at least 32 bytes for this secret. Do not commit or share it.
The server validates the secret before listening and will not start if it is
missing, empty, or shorter than 32 UTF-8 bytes. The `.env.example` value is an
intentionally invalid placeholder; replace it with a locally generated value.
No public registration endpoint is provided.

Create the first administrator from an interactive terminal:

```powershell
npm run admin:create
```

The username is entered normally; password and confirmation are read without
echoing. This command refuses to create another initial admin if one already
exists. Later user accounts are created by an authenticated administrator.

## Authentication endpoints

Log in with `POST /api/auth/login`:

```json
{
  "username": "YOUR_ADMIN_USERNAME",
  "password": "YOUR_PASSWORD"
}
```

The response contains a short-lived `accessToken`. Send it as a bearer token
when creating accounts with `POST /api/users`:

```http
Authorization: Bearer YOUR_ACCESS_TOKEN
```

```json
{
  "username": "new_cashier",
  "password": "A-Long-Unique-Password",
  "role": "cashier"
}
```

Only an authenticated administrator can create users. User passwords must be
12-72 UTF-8 bytes for new accounts, usernames must be 3-64 ASCII letters,
numbers, periods, underscores, or hyphens, and roles must be `admin` or
`cashier`. Password hashes are never returned by the API.

Login requests are limited per client IP to 5 failed attempts per 15 minutes
by default. Successful logins do not count toward the limit. Configure the
maximum with `LOGIN_RATE_LIMIT_MAX` and the window in milliseconds with
`LOGIN_RATE_LIMIT_WINDOW_MS`. A limited request receives `429 Too Many
Requests`; the limiter applies only to `POST /api/auth/login` and uses an
in-memory store per server process. If running behind a proxy, configure
Express to trust only the known proxy so client IPs are identified safely.

### Test login and administrator-only account creation

Start the API with `npm run dev`, then use PowerShell. Read passwords without
echoing them or placing them in command history:

```powershell
function Read-PlainTextSecret($Prompt) {
  $secure = Read-Host -Prompt $Prompt -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try {
    [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
  }
}

$adminUsername = Read-Host "Administrator username"
$adminPassword = Read-PlainTextSecret "Administrator password"
$loginBody = @{ username = $adminUsername; password = $adminPassword } | ConvertTo-Json
$login = Invoke-RestMethod -Method Post `
  -Uri "http://localhost:3000/api/auth/login" `
  -ContentType "application/json" -Body $loginBody
$token = $login.accessToken

$newPassword = Read-PlainTextSecret "New cashier password"
$newUserBody = @{
  username = "new_cashier"
  password = $newPassword
  role = "cashier"
} | ConvertTo-Json
$createdUser = Invoke-RestMethod -Method Post `
  -Uri "http://localhost:3000/api/users" `
  -Headers @{ Authorization = "Bearer $token" } `
  -ContentType "application/json" -Body $newUserBody
$createdUser.user | Select-Object user_id, username, role

$adminPassword = $null
$newPassword = $null
```

The login request returns an access token; the user-creation request must
include that token. A cashier token receives `403 Forbidden`.

## Pagination

The list endpoints for categories, products, suppliers, purchases, and sales
accept `page` and `limit`. Defaults are `page=1` and `limit=20`; `limit` cannot
exceed 100. Both values must be positive integers. Invalid values return
`400 Bad Request`. List responses use a consistent `data` array and
`pagination` metadata object:

```http
GET /api/products?page=2&limit=5
```

```json
{
  "data": [],
  "pagination": {
    "current_page": 2,
    "page_size": 5,
    "total_records": 12,
    "total_pages": 3
  }
}
```

Sales, purchases, inventory, and low-stock report arrays accept the same
`page` and `limit` parameters and include `pagination` metadata. Report
summary counts and monetary totals continue to describe the full filtered
report, not just the current page. The scalar profit report is not paginated.

## Categories API

All category routes require a bearer token. Administrators and cashiers may
view categories; only administrators may create, update, or delete them.

| Method | Path | Access |
| --- | --- | --- |
| `GET` | `/api/categories` | Admin or cashier |
| `GET` | `/api/categories/:id` | Admin or cashier |
| `POST` | `/api/categories` | Admin |
| `PUT` | `/api/categories/:id` | Admin |
| `DELETE` | `/api/categories/:id` | Admin |

Create or update JSON uses `{"category_name":"Beverages"}`. Individual-record
responses use a `category` property; the list endpoint returns the shared
paginated response described above. A duplicate name or deleting a category
used by products returns `409 Conflict`.

## Products API

All product routes require a bearer token. Administrators and cashiers may
view products; only administrators may create, update, or delete them.

| Method | Path | Access |
| --- | --- | --- |
| `GET` | `/api/products` | Admin or cashier |
| `GET` | `/api/products/:id` | Admin or cashier |
| `POST` | `/api/products` | Admin |
| `PUT` | `/api/products/:id` | Admin |
| `DELETE` | `/api/products/:id` | Admin |

Create and update JSON use `product_name`, `category_id`, `unit`,
`selling_price`, `stock_quantity`, and `reorder_level`. Product name is
required; selling price is required on creation. An omitted category is
stored as `null`. On creation, omitted unit, stock quantity, and reorder
level use the database defaults (`piece`, `0`, and `5`). Updates require a
product name and change only the other fields included in the request; each
supplied field is validated. Set `category_id` to `null` to remove a category
association. Individual-record responses use a `product` property; the list
endpoint returns the shared paginated response described above. A nonexistent
category returns `400 Bad Request`; a product referenced by existing records
cannot be deleted and returns `409 Conflict`.

## Suppliers API

All supplier routes require a bearer token. Administrators and cashiers may
view suppliers; only administrators may create, update, or delete them.

| Method | Path | Access |
| --- | --- | --- |
| `GET` | `/api/suppliers` | Admin or cashier |
| `GET` | `/api/suppliers/:id` | Admin or cashier |
| `POST` | `/api/suppliers` | Admin |
| `PUT` | `/api/suppliers/:id` | Admin |
| `DELETE` | `/api/suppliers/:id` | Admin |

Create and update JSON use `supplier_name`, `phone`, and `address`. Supplier
name is required. Phone and address are optional or may be `null`; omitted
values on creation are stored as `null`. Updates require a supplier name and
change only phone or address fields included in the request. Individual-record
responses use a `supplier` property; the list endpoint returns the shared
paginated response described above. A supplier referenced by existing
purchase records cannot be deleted and returns `409 Conflict`.

## Sales API

All sales routes require a bearer token. Administrators and cashiers may view
and create sales. Sales are historical: this API does not provide update or
delete endpoints.

| Method | Path | Access |
| --- | --- | --- |
| `GET` | `/api/sales` | Admin or cashier |
| `GET` | `/api/sales/:id` | Admin or cashier |
| `POST` | `/api/sales` | Admin or cashier |

Create a sale with a non-empty `items` array. Each item requires a positive
integer `product_id` and `quantity`. The current product selling price is
stored as the sale item's `unit_price`, and the authenticated user's ID is
recorded on the sale. Sale creation locks products and stores the sale, its
items, and stock reductions in one transaction. Individual sale responses
include the item details and a calculated `total`; the list endpoint returns
the shared paginated response described above.

## Purchases API

All purchase routes require a bearer token. Administrators and cashiers may
view purchases; only administrators may create them. Purchase records are
historical: this API does not provide update or delete endpoints.

| Method | Path | Access |
| --- | --- | --- |
| `GET` | `/api/purchases` | Admin or cashier |
| `GET` | `/api/purchases/:id` | Admin or cashier |
| `POST` | `/api/purchases` | Admin |

Create a purchase with `supplier_id` and a non-empty `items` array. Each item
requires `product_id`, a positive integer `quantity`, and a non-negative
numeric `unit_cost`. The authenticated user's ID is recorded on the purchase.
Purchase creation stores the purchase, its items, and stock increases in one
transaction; any failure rolls back the transaction. Individual purchase
responses include purchase header information and an `items` array; the list
endpoint returns the shared paginated response described above.

## Reports API

All report routes require a bearer token. Administrators and cashiers may view
sales, inventory, and low-stock reports. Only administrators may view purchase
and profit reports. Report endpoints are read-only.

| Method | Path | Access |
| --- | --- | --- |
| `GET` | `/api/reports/sales` | Admin or cashier |
| `GET` | `/api/reports/purchases` | Admin |
| `GET` | `/api/reports/inventory` | Admin or cashier |
| `GET` | `/api/reports/low-stock` | Admin or cashier |
| `GET` | `/api/reports/profit` | Admin |

Sales and purchase reports accept optional `start_date` and `end_date` query
parameters in `YYYY-MM-DD` format. Both endpoints include per-record totals
and report-wide counts and monetary totals. These result arrays are paginated,
but report-wide totals are not page-limited. Inventory includes each product's
selling value (`stock_quantity * selling_price`) and the total inventory
selling value; low-stock includes products at or below their reorder level.
Both inventory and low-stock arrays are paginated.

Profit is an estimate calculated as recorded sales revenue
(`sale_items.quantity * sale_items.unit_price`) minus recorded purchase cost
(`purchase_items.quantity * purchase_items.unit_cost`). Purchase batches are
not linked to sold items, so purchase cost is not matched cost of goods sold;
the estimate may differ from accounting gross profit. Operating expenses are
not recorded, so this report does not represent net profit.
