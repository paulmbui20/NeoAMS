# NeoAMS (NEO - Accommodation Management System) API

A high-performance property management and booking engine for Bed & Breakfasts (BnBs), boutique hotels, and guesthouses. Built with **Bun**, **Fastify**, **Better Auth**, and **Drizzle ORM** (backed by SQLite with WAL mode).

---

## Features

- **Multi-Property & Staff Access Control**:
  - Global `admin` and `user` accounts with property-specific roles (`owner`, `manager`, `receptionist`, `accountant`, `staff`).
  - Property owners and staff can access only properties to which they are assigned. Global administrators retain system-wide access.
  - Owner assignments are managed by global administrators, and each property must retain at least one owner.
  - Property-scoped authorization and data access cover bookings, guests, rooms, finance, staff, and image records/uploads.
  - Granular permissions include `booking:read`, `booking:write`, `guest:read`, `guest:write`, `payment:write`, `payment:refund`, `expense:manage`, `report:read`, and `audit:read`.
- **Dynamic Availability Engine**:
  - Live, date-range availability calculations preventing overbooking without static room-count counters.
  - Automatic expiry handling for unpaid online holds (`BOOKING_HOLD_MINUTES` / `PROOF_HOLD_HOURS`).
- **Hospitality & Booking Lifecycle**:
  - Reservation state machine: `pending` → `confirmed` → `checked_in` → `checked_out` / `cancelled` / `no_show`.
  - Nightly and hourly rate resolution with stay-duration and capacity validations.
  - Support for walk-ins, phone reservations, and public online bookings.
- **Billing & Money Ledger**:
  - Multi-method payments (M-Pesa Till / Paybill, card, cash, bank transfer) and payment verification.
  - Payment proof uploads for manual / semi-automated reconciliation.
  - Standardized monetary values tracked strictly in minor units (`_cents`).
- **Property Images**:
  - Uploads, image records, and deletion are scoped to a property.
  - Image delivery remains public so property listing websites can use the image URLs.
- **Desk & Guest Management**:
  - Safe guest identity deduplication and profile retrieval.
  - Transaction-safe `findOrCreateOne` guest workflows.
- **Audit Logging**:
  - Structured audit trail capturing actor, entity, and state changes across billing and reservations.

---

## Architecture & Tech Stack

- **Runtime**: [Bun](https://bun.sh)
- **HTTP Server**: [Fastify 5](https://fastify.dev) with CORS and Rate Limiting
- **Authentication**: [Better Auth](https://www.better-auth.com) with Drizzle adapter
- **Database / ORM**: SQLite (`bun:sqlite` with WAL mode & PRAGMA foreign keys) managed by [Drizzle ORM](https://orm.drizzle.team)
- **Validation**: [Superstruct](https://docs.superstructjs.org) for runtime schema and request validation

---

## Directory Structure

```bash
src/
├── app.ts                 # Fastify app factory, CORS, hooks & route registration
├── auth.ts                # Better Auth configuration & adapter setup
├── container.ts           # Dependency injection container & service initialization
├── env.ts                 # Environment validation (Superstruct)
├── server.ts              # Entrypoint & background housekeeping intervals
├── core/                  # Pure domain logic (actors, clock, errors, permissions, stay pricing)
├── db/
│   ├── index.ts           # Database connection & Conn/Tx typings
│   ├── enums.ts           # Domain enums (roles, booking statuses, payment methods)
│   ├── relations.ts       # Drizzle relational mappings
│   ├── schema/            # Domain-driven modular schema tables
│   └── seed.ts            # Database seeder (admin, property, room types, rooms, payment options)
├── http/                  # HTTP guards, error handlers, and route dependencies
├── routes/
│   ├── auth.ts            # Better Auth catch-all endpoint (/api/auth/*)
│   ├── me.ts              # Current session, profile, and guest history (/api/v1/me)
│   ├── public/            # Public guest booking & availability endpoints (/api/v1/public/*)
│   └── staff/             # Property-scoped staff routes (/api/v1/properties/:propertyId/*)
├── services/              # Transaction-safe business services (booking, billing, guest, availability)
└── validation/            # Superstruct schemas for request payloads and query params
```

---

## Getting Started

### Prerequisites

- [Bun](https://bun.sh) v1.4+ installed.

### 1. Environment Setup

From the repository root, copy the example environment file into the API workspace and configure it:

```bash
cp .env.example apps/api/.env
```

Example `.env`:

```env
DB_FILE_NAME=neoams.sqlite
BETTER_AUTH_SECRET=replace-with-at-least-32-random-characters
BETTER_AUTH_URL=http://localhost:3000
FRONTEND_URL=http://localhost:5173
PORT=3000
TRUST_PROXY=false
BOOKING_HOLD_MINUTES=120
PROOF_HOLD_HOURS=24
SETUP_TOKEN=
UPLOAD_DIR=./uploads
MAX_UPLOAD_BYTES=5242880
RATE_LIMIT_ENABLED=true
RATE_LIMIT_SIGN_IN_MAX=10
# Optional SMTP delivery for password recovery
# For local Mailpit, SMTP_HOST=localhost and SMTP_PORT=1025 (no auth).
SMTP_HOST=
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM=
# Defaults to a queue database next to DB_FILE_NAME
# BUNQUEUE_DATA_PATH=./data/password-reset-queue.sqlite
```

`DB_FILE_NAME` is relative to the API process working directory unless an absolute path is used. Ensure its parent directory exists and is writable. Set `UPLOAD_DIR` to a persistent writable directory if uploaded images must survive restarts or deployments.

### Password reset email delivery

The login page's **Forgot your password?** link uses Better Auth's native request and reset endpoints. Configure `SMTP_HOST` and `SMTP_FROM` to enable delivery. SMTP submission requires STARTTLS by default; port `465` uses implicit TLS automatically, or set `SMTP_SECURE=true` for implicit TLS on another port. The unauthenticated loopback Mailpit setup (`localhost:1025`) is exempt so local testing works without TLS. Set both `SMTP_USER` and `SMTP_PASSWORD` when the SMTP server requires authentication. Leave all SMTP values empty to disable password reset delivery.

Reset messages are added durably to a Bunqueue SQLite queue and sent asynchronously by a worker running **inside the API process**. There is no separate worker command or Celery-style process to start. The worker starts with the API, retries transient send failures up to five times with exponential backoff, and resumes persisted jobs after an API restart. Permanent SMTP 5xx rejections are not retried. `BUNQUEUE_DATA_PATH` can point to a writable persistent file; by default the queue database is created beside `DB_FILE_NAME`. In Docker, the default path is on the API's persistent `/data` volume. Queue payloads encrypt the recipient and reset link with a key derived from `BETTER_AUTH_SECRET`; keep that secret stable while jobs may still be queued.

The request endpoint keeps Better Auth's generic response for unknown email addresses. If an account exists but SMTP is not configured or credentials are incomplete, the request returns an error instead of claiming that an email was queued. Mail is delivered at least once: if the SMTP server accepts a message but the worker stops before recording completion, a retry can send the same reset link again. The link is single-use.

Generate a secret for local or production use with:

```bash
openssl rand -hex 32
```

Never use the example secret or seeded passwords in production. Keep `.env` files and database/upload storage out of version control.

### 2. Install Dependencies

Run workspace commands from the repository root:

```bash
bun install
```

### 3. Database Migrations & Seeding

The server applies pending migrations at startup. To generate or apply migrations manually:

```bash
cd apps/api
bun run db:generate
bun run db:migrate
bun src/db/seed.ts
```

The seed creates a demo property, rooms, payment options, and local development accounts:

> **Development accounts only**
>
> - Admin: `admin@neoams.com` / `Admin1234#`
> - Manager: `manager@safarihaven.co.ke` / `Manager1234#`
>   These credentials are for local development only. Do not seed them in a production environment.

### 4. Running the Server

Start in development mode with auto-reload:

```bash
bun run --filter neoams-api dev
```

Or start in production mode:

```bash
bun run --filter neoams-api start
```

---

## API Documentation

Interactive API documentation powered by **Scalar** is available at:

```
http://localhost:3000/reference
```

---

## Access and Property Isolation

The API uses a global `admin` role and property-specific staff roles. A global administrator can manage the whole installation and work across properties. Every other staff request must be authorized for the `:propertyId` in the URL; an owner's access is limited to properties where that user has an owner assignment.

Property-scoped services keep records such as bookings, guests, payments, expenses, catalog items, staff, and image metadata associated with their property. The API also scopes image upload and delete operations by property. `GET /api/v1/uploads/:filename` is intentionally public for listing websites; it serves images, not private files.

The unauthenticated public API is deliberately limited to public listing availability and guest booking workflows. It is not a way to browse staff or financial data. Public booking endpoints use rate limits; public image delivery does not require a session.

Active properties are listed for public sites; inactive properties return the same not-found response as unknown slugs. Public detail responses contain general location (country, county, and town), active room types, property and room-type images, amenities, and active services. They do not expose direct contact details, exact address/coordinates, staff, finance records, physical room numbers, or room operational status. Listing responses are paginated and cached briefly for public web delivery.

### Public listing quick start

```bash
curl 'http://localhost:3000/api/v1/public/properties?limit=20&offset=0&county=Nairobi'
curl 'http://localhost:3000/api/v1/public/properties/safari-haven-residence'
```

The list accepts `limit` (1–50), `offset`, an exact-match `country` filter, and `county`, `town`, or `city` (alias for `town`) filters matching county/town name or slug. `/api/v1/public/counties` and `/api/v1/public/towns` expose the available counties and towns for public filtering. It returns card fields and a primary/fallback cover image. The detail response includes general location, check-in/out times, galleries, amenities, active services, and active **room types** with pricing and per-type images/amenities. For privacy, it omits direct contact details, exact street address, and precise coordinates. It never includes physical room numbers or room status. Prices are integer KES cents; use the existing `/api/v1/public/properties/:slug/availability` endpoint for date- and party-specific availability and quotes.

## API Overview

The complete, interactive OpenAPI reference is available at [`/reference`](http://localhost:3000/reference). The routes below summarize the main API surface; request and response schemas are documented there.

| Route                                                                                                  | Methods                                 | Purpose and access                                                                                                                                |
| :----------------------------------------------------------------------------------------------------- | :-------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/api/v1/setup/status`, `/api/v1/setup`                                                                | `GET`, `POST`                           | Check whether first-run setup is needed and create the initial administrator; setup is available only before installation.                        |
| `/api/auth/*`                                                                                          | `GET`, `POST`                           | Better Auth sign-in, sign-out, session, and password-reset endpoints.                                                                             |
| `/api/v1/me`                                                                                           | `GET`                                   | Current signed-in user, accessible properties, and guest profile.                                                                                 |
| `/api/v1/me/password`                                                                                  | `POST`                                  | Change the current user's password.                                                                                                               |
| `/api/v1/me/guest`                                                                                     | `GET`, `PUT`                            | Read or update the signed-in guest profile.                                                                                                       |
| `/api/v1/me/bookings...`                                                                               | `GET`, `POST`                           | Signed-in user's booking history, booking details, cancellation, and payment proof.                                                               |
| `/api/v1/admin/properties...`                                                                          | `GET`, `POST`, `PATCH`                  | Global-admin property directory (supports `countyId`, `townId`, and `q` filters) and property management.                                         |
| `/api/v1/admin/counties...`, `/api/v1/admin/towns...`                                                  | `GET`, `POST`, `PATCH`, `DELETE`        | Global-admin location management for counties and towns with auto-generated unique slugs.                                                         |
| `/api/v1/admin/uploads`                                                                                | `POST`                                  | Global-admin image upload for admin-managed entities (counties, towns).                                                                           |
| `/api/v1/admin/users...`                                                                               | `GET`, `POST`, `PATCH`                  | Global-admin account management, including role changes, bans, password resets, and session revocation.                                           |
| `/api/v1/admin/legacy-desk-guests`                                                                     | `GET`                                   | List unassigned legacy desk guests without booking links; global admin only.                                                                      |
| `/api/v1/admin/legacy-desk-guests/:id/assign`                                                          | `POST`                                  | Explicitly assign an unresolved legacy desk guest to a property; global admin only.                                                               |
| `/api/v1/public/counties`, `/api/v1/public/towns`                                                      | `GET`                                   | Public location directories for filtering properties by county and town.                                                                          |
| `/api/v1/public/properties`                                                                            | `GET`                                   | Paginated active property cards; supports `limit`, `offset`, an exact `country` filter, and `county`, `town`, or `city` name-or-slug filters.     |
| `/api/v1/public/properties/:slug`                                                                      | `GET`                                   | Active property details with general location, images, amenities, services, and bookable room types.                                              |
| `/api/v1/public/properties/:slug/availability`                                                         | `GET`                                   | Public property availability and pricing lookup.                                                                                                  |
| `/api/v1/public/properties/:slug/bookings`                                                             | `POST`                                  | Create an online booking with an unpaid hold.                                                                                                     |
| `/api/v1/public/bookings/lookup`                                                                       | `POST`                                  | Look up a booking using its reference and guest phone number.                                                                                     |
| `/api/v1/public/bookings/:reference/payments`                                                          | `POST`                                  | Submit guest payment proof.                                                                                                                       |
| `/api/v1/public/bookings/:reference/cancel`                                                            | `POST`                                  | Request guest self-service cancellation.                                                                                                          |
| `/api/v1/properties/:propertyId/bookings...`                                                           | `GET`, `POST`, `PATCH`, `DELETE`        | Property-scoped availability, desk bookings, booking edits, guest/service lines, and lifecycle actions. Requires the relevant booking permission. |
| `/api/v1/properties/:propertyId/guests...`                                                             | `GET`, `POST`, `PATCH`                  | Search, create, and update property-scoped guest records. Requires the relevant guest permission.                                                 |
| `/api/v1/properties/:propertyId/rooms...`, `/room-types...`, `/services...`, `/amenities...`           | `GET`, `POST`, `PATCH`, `DELETE`, `PUT` | Property catalog and room management; access depends on the operation and catalog permissions.                                                    |
| `/api/v1/properties/:propertyId`                                                                       | `GET`, `PATCH`                          | Read property settings or update settings with `property:manage`.                                                                                 |
| `/api/v1/properties/:propertyId/staff...`                                                              | `GET`, `POST`, `PATCH`, `DELETE`        | Manage a property's roster. Global admins alone may assign, promote, or remove owners; the last owner cannot be removed.                          |
| `/api/v1/properties/:propertyId/payments...`, `/payment-options...`                                    | `GET`, `POST`, `PATCH`, `DELETE`        | Property payments, payment review/refunds, and payment destination settings. Requires the relevant payment/property permission.                   |
| `/api/v1/properties/:propertyId/expenses...`, `/reports/summary`, `/today`, `/activity`, `/audit-logs` | `GET`, `POST`, `PATCH`, `DELETE`        | Property-scoped finance, reports, front-desk overview, and audit history. Requires the relevant permission.                                       |
| `/api/v1/properties/:propertyId/uploads`                                                               | `GET`, `POST`                           | List owned uploads (including pending recovery entries) or upload a validated image; requires `catalog:manage`.                                   |
| `/api/v1/properties/:propertyId/uploads/:filename`                                                     | `DELETE`                                | Delete an unused upload owned by that property; requires `catalog:manage`.                                                                        |
| `/api/v1/uploads/:filename`                                                                            | `GET`                                   | Serve a public listing image.                                                                                                                     |

The `...` suffix groups related subroutes; it is descriptive, not a literal endpoint. The OpenAPI reference lists each method and schema.

Password recovery is provided by Better Auth under `/api/auth/*`: `POST /api/auth/request-password-reset` queues a reset email when SMTP is configured; the email link returns to the frontend reset page, which submits `POST /api/auth/reset-password` with the token and new password. Successful resets revoke existing sessions.

---

## Scripts

- `bun run --filter neoams-api dev`: Runs the API with watch mode.
- `bun run --filter neoams-api start`: Starts the API.
- `bun run --filter neoams-api test`: Runs the API test suite.
- `bun run --filter neoams-api check`: Typechecks the API.
- `bun run --filter neoams-api db:generate`: Generates Drizzle migrations from schema changes.
- `bun run --filter neoams-api db:migrate`: Applies pending Drizzle migrations.
- `bun run --filter neoams-api db:studio`: Opens Drizzle Studio.
