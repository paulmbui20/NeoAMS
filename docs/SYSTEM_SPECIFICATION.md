# NeoAMS System Specification and Finance/Tax Handoff

**Purpose:** Describe the current NeoAMS system for product, operations, and a
Kenyan tax professional. This is a source-based description, not tax or legal
advice. The tax professional must determine the rules applicable to each legal
entity and property before tax calculations, invoices, or filings are enabled.

**Scope reviewed:** Repository state on 21 November 2026. Tax functionality is
not configured in the current system.

## 1. Product overview

NeoAMS is a multi-property accommodation-management application for guesthouses,
bed-and-breakfasts, and small hotels. It provides staff and guest booking
workflows, room inventory, a payment ledger, operating-expense records, reports,
and an audit trail.

The system has two user-facing workflows:

- **Staff operations:** manage properties, inventory, guests, bookings, check-in
  and checkout, payments/refunds, expenses, staff access, and audit history.
- **Guest self-service:** check public availability, create a booking, look up a
  booking using its reference and phone number, submit payment proof, and cancel
  when the booking's state permits it.

## 2. Architecture and deployment

| Layer              | Current implementation                                                     |
| ------------------ | -------------------------------------------------------------------------- |
| Web                | SvelteKit 2, Svelte 5, TypeScript, Tailwind CSS 4                          |
| Charts             | LayerChart                                                                 |
| API                | Fastify 5, TypeScript, REST under `/api/v1`                                |
| Authentication     | Better Auth session cookies                                                |
| Request validation | Superstruct schemas shared by web and API                                  |
| Database           | SQLite through `bun:sqlite` and Drizzle ORM; migrations run at API startup |
| Runtime/tooling    | Bun; Node.js is used for the production web build                          |
| Production edge    | Docker Compose and Traefik; web and API share an origin                    |
| Persistent files   | SQLite database plus local image-upload directory                          |

The API is built in `apps/api`; the web client is in `apps/web`; domain types,
permissions, validation, and stay-pricing functions are in `packages/shared`.
The interactive API reference is served at `/reference`.

Operational requirements:

- Keep `BETTER_AUTH_SECRET` private and stable. Receipt QR signatures also use
  this secret; rotating it invalidates previously printed receipt QR codes.
- Back up the SQLite database and uploaded images together. The repository
  provides database-aware backup and restore scripts.
- Run one API process per configured port and one web dev server per web port.
- Configure the trusted proxy setting only when the deployment is behind a
  trusted reverse proxy.

## 3. Identity, access, and audit

There are global account roles (`admin`, `user`) and property-specific roles:
`owner`, `manager`, `receptionist`, `accountant`, and `staff`. Property routes
are scoped by `propertyId`; a signed-in user must have the needed permission for
that property. The navigation hides pages that the active role cannot use, and
the API enforces the same permission checks.

| Permission area                | Owner | Manager | Receptionist | Accountant | Staff |
| ------------------------------ | :---: | :-----: | :----------: | :--------: | :---: |
| Property/staff administration  |  Yes  |   No    |      No      |     No     |  No   |
| Catalog management             |  Yes  |   Yes   |      No      |     No     |  No   |
| Room-status changes            |  Yes  |   Yes   |     Yes      |     No     |  Yes  |
| Guest read/write               |  Yes  |   Yes   |     Yes      |    Read    |  No   |
| Booking read/write             |  Yes  |   Yes   |     Yes      |    Read    |  No   |
| Payment record/refund          |  Yes  |   Yes   |    Record    |    Yes     |  No   |
| Expense management and reports |  Yes  |   Yes   |      No      |    Yes     |  No   |
| Audit read                     |  Yes  |   No    |      No      |     No     |  No   |

The global administrator can administer accounts and properties. Password
changes are enforced for accounts issued a temporary password. Writes from an
unexpected web origin are rejected; sign-in and public booking endpoints are
rate-limited.

Audit records include the actor, action, entity and entity ID, old/new JSON
values where supplied, IP address, and creation time. The audit page supports
date, actor, and entity filters and a formatted detail view.

## 4. Functional modules

### 4.1 Properties and staff

- Create and manage counties and towns (where each county has several towns and
  each town belongs to one county, each with an auto-generated unique slug,
  optional image, and description) by global administrators.
- Create and manage properties, contact details, dependent county/town location
  references, check-in/out times, and default deposit percentage.
- Assign staff members to properties with one of the property roles above.
- Properties contain rooms, room types, images, amenities, services, and
  property-specific payment instructions.
- The current property model has no tax registration, tax profile, legal-entity
  identifier, branch tax identifier, or currency setting.

### 4.2 Room and service catalog

- Room types have nightly and optional hourly prices, capacity, bed
  configuration, descriptive text, images, amenities, and active state.
- Rooms belong to a room type and property and have a room number, floor,
  physical status, and active state.
- Services have a price in cents. A service added to a booking stores a
  quantity, unit-price snapshot, and subtotal, preserving the sale price if the
  catalog price changes later.
- Images are uploaded to local storage, checked by file bytes, and limited by
  the configured upload-size limit.

### 4.3 Guests

Guest profiles store names, phone/email, country/nationality, optional identity
document fields, date of birth, gender, address, and internal notes. Walk-in
profiles may exist without a user account. Booking creation can use an existing
guest or create/find one from the supplied guest details.

### 4.4 Booking and stay management

- Public availability is searched by property slug and date range.
- Staff can create desk bookings and select walk-in, phone, website,
  social-media, or other sources.
- Bookings can use nightly or hourly rates; stay length and room capacity are
  validated.
- A room/date overlap check prevents double-booking. Online bookings use
  expiring holds; submitted payment proofs can extend the hold.
- Booking states are `pending`, `confirmed`, `checked_in`, `checked_out`,
  `cancelled`, and `no_show`. Transitions are validated centrally.
- Staff can edit party size, special requests, and deposit requirement; room
  and stay dates are not editable after creation.
- Additional guests and billable services can be attached to a booking.
- Staff can search by booking reference, guest name, or phone. The list is
  newest booking first.
- The dashboard shows today's arrivals, departures, in-house bookings, room
  conditions, pending proofs, occupancy, and a 14-day arrivals/departures chart.

### 4.5 Payments, refunds, and booking receipts

Payments are stored in one ledger. Values are positive integer cents; the
transaction type determines direction:

- `deposit` and `payment`: money in.
- `refund`: money out and linked to its original payment.

Each payment has a method, status (`pending`, `succeeded`, `failed`), payment
date, optional transaction reference and optional staff recorder. Supported
methods include cash, M-PESA, card, bank transfer, Airtel Money, and other
configured values. Guest-submitted proofs remain pending until reviewed by
staff.

The current booking balance logic:

```text
total charges = room charges + booking service-line subtotals
net paid      = successful deposits/payments - successful refunds
balance       = total charges - net paid
```

Successful payments cannot exceed the remaining balance. Refunds cannot exceed
the unrefunded amount of the original successful payment. Pending and failed
transactions do not count as collected money. Payment transaction references
are protected against reuse while the earlier transaction is not failed.

Staff can print a booking-level receipt on 58 mm or 80 mm thermal paper. It
lists the booking, stay, room, serving staff member, charges, payment history,
paid/refunded totals, and balance. The displayed staff member is the employee
who checked in the guest; before check-in it falls back to the employee who
created the desk booking, and shows “Not recorded” when neither is available.
Its QR contains a signed, opaque booking token rather than guest details. The
staff-only verifier checks the signature and property scope, then reports
whether the booking is currently checked in and before checkout time. The QR is
an operational authenticity/re-entry aid; it is not a tax invoice.

### 4.6 Expenses and finance reporting

Expense records contain a category, description, positive amount in cents,
optional payment method/reference/notes, an expense date, and recorder. Expense
categories are currently global records (they have no `propertyId`). Expenses
can be listed, created, and edited; categories can be listed, created, edited,
and deleted only when unused.

Finance reports accept an inclusive `from`/`to` range. The current definitions
are:

| Displayed measure | Current calculation                                                                    |
| ----------------- | -------------------------------------------------------------------------------------- |
| Room revenue      | Sum of `bookings.totalCostCents` for `checked_out` bookings, bucketed by checkout date |
| Completed stays   | Count of those checked-out bookings in the checkout-date range                         |
| Collected cash    | Successful deposits and payments minus successful refunds, bucketed by payment date    |
| Expenses          | Sum of expense amounts, bucketed by expense date                                       |
| Net cash flow     | Collected cash minus expenses                                                          |

Room revenue is room-only: the report does not currently include service-line
charges in its revenue total. Collected cash includes successful ledger
transactions attached to bookings, including service payments, but is not
allocated to room/service/tax components. Net cash flow is a cash-flow measure,
not taxable income or accounting profit. It does not include tax payable,
accruals, receivables, payables, depreciation, or other accounting adjustments.

Daily and monthly charts combine room revenue, collections, and expenses.
Dates are bucketed using Africa/Nairobi (`UTC+03:00`). Payment and expense
tables are date-filtered and paginated.

### 4.7 Audit, overview, and administration

- Audit logs record sensitive operational changes and can be filtered by
  date, actor, and entity.
- Global administration manages properties and user accounts, and can explicitly
  assign booking-less legacy desk guests to a property after operator review.
- Staff management assigns roles and temporary passwords.
- Payment methods/instructions are property-specific and owner-managed.
- The dashboard and finance pages include reactive charts.

## 5. Data and monetary conventions

- Monetary database fields ending in `Cents` are integer minor units. User
  inputs are displayed in shillings and converted to cents before API writes.
- Payment currency defaults to `KES`. The application has no property-level
  currency or foreign-exchange model.
- Booking dates are stored as millisecond timestamps. Finance and daily
  overview buckets use the Nairobi calendar day.
- Expenses store a `YYYY-MM-DD` date.
- Booking room cost and deposit requirement are stored on the booking;
  service-line prices are separately snapshotted; payments and refunds are
  ledger entries.
- There is no generalized invoice, tax-line, tax-rate, tax-account, tax-return,
  or tax-period data model at this time.

## 6. Tax-professional handoff

### 6.1 Current tax status and limitations

NeoAMS does **not** presently calculate or record VAT or other taxes. It has no
tax registration settings, taxable-supply classifications, tax-inclusive/
exclusive pricing flag, effective-dated rate table, tax amount on booking or
service lines, tax amount on expenses, eTIMS connection, fiscal invoice
sequence, credit-note model, or tax-return report.

The printed document is explicitly labelled **“Booking/payment receipt only.
Not a tax invoice.”** Existing finance reports must not be treated as tax
returns or as proof of VAT payable/input tax. No assumption is made here about
registration thresholds, rates, exemptions, levies, or filing deadlines.

### 6.2 Questions for the Kenyan tax expert

Please advise on the current law and the property's actual registrations before
designing or enabling tax features:

1. **Legal entity and registrations**
   - Which entity supplies accommodation and other services?
   - Does each property operate under the same entity, PIN, VAT registration,
     branch, and eTIMS setup?
   - Which registration obligations apply, and from what effective dates?
2. **Tax treatment by supply**
   - How should lodging, hourly stays, food/drink, laundry, transport, room
     service, amenities, and other add-ons be classified?
   - Which supplies, if any, are exempt, zero-rated, standard-rated, or subject
     to another levy? What evidence and customer conditions are required?
   - Are deposits, advances, retained cancellation fees, no-shows, and service
     charges taxable, and at what tax point?
3. **Prices and rounding**
   - Should room and service prices be entered tax-inclusive or tax-exclusive?
   - How should per-line and invoice-level rounding be performed and displayed?
   - What effective-dated rates and historical treatment are required?
4. **Fiscal documents and eTIMS**
   - Which sales require an eTIMS fiscal document, and which details must appear
     on invoices/receipts?
   - What invoice numbering, buyer/PIN capture, branch identifiers, QR/UUID,
     submission, retry, cancellation, and credit-note rules apply?
   - Is a separate operational booking/payment receipt appropriate alongside
     the fiscal invoice?
5. **Refunds and corrections**
   - Which original tax lines must a refund reverse?
   - When are credit notes or other correction documents required?
   - How should partial refunds, failed payments, chargebacks, and booking
     changes be represented?
6. **Purchases and expenses**
   - Which supplier and invoice fields are needed to support input-tax
     substantiation and deductibility?
   - Which expenses are recoverable, blocked, exempt, or apportioned?
   - What document retention, supplier PIN, and validation rules are required?
7. **Other obligations**
   - Identify any applicable tourism, county, withholding, turnover, payroll,
     income, or other obligations for this business. This list is a prompt for
     review, not a statement that any particular tax applies.
8. **Reporting and records**
   - Which tax periods, filing bases, exports, reconciliation totals, and
     supporting records are required?
   - What retention period, audit evidence, and correction history should be
     preserved?

### 6.3 Candidate design requirements after professional advice

Do not implement these until the expert approves the treatment:

- Property/legal-entity tax profile with PIN, registrations, branch/eTIMS
  identifiers, effective dates, and currency.
- Tax codes and effective-dated rules linked to products/services and expense
  categories.
- Immutable tax-code, rate, inclusive/exclusive mode, taxable base, and tax
  amount snapshots on each sale/expense line, so historical reports do not
  change when rates or classifications change.
- A separate fiscal-document lifecycle and numbering/UUID model, with
  eTIMS submission status and durable request/response references.
- Credit notes/voids linked to original documents and tax components.
- Reconciliation reports for taxable sales, output tax, input tax,
  adjustments, refunds, document submissions, and filing periods.
- Permission controls and audit events for tax setup, document correction,
  export, and filing actions.
- Decimal/rounding test cases, effective-date tests, duplicate-submission
  protection, retry behavior, and backups/retention review.

The tax professional should approve the requirements and sample receipts,
invoices, credit notes, and reports before implementation or production use.

## 7. API surface summary

All staff routes are property-scoped under
`/api/v1/properties/:propertyId`. Major route groups are:

| Route group                                               | Main capabilities                                                        |
| --------------------------------------------------------- | ------------------------------------------------------------------------ |
| `/api/auth/*`, `/api/v1/me/*`                             | Sign-in/session, current user, guest profile/history                     |
| `/api/v1/setup/*`, `/api/v1/admin/*`                      | First-run setup, global users and properties, legacy desk guest recovery |
| `/api/v1/public/*`                                        | Public availability, bookings, lookup, proof, cancellation               |
| `.../bookings`, `.../availability`                        | Staff booking list/detail/create/edit, transitions, guests/services      |
| `.../payments`, `.../payment-options`                     | Record/review/refund payments and manage payment instructions            |
| `.../expenses`, `.../expense-categories`, `.../reports/*` | Expense CRUD, categories, summary and trends                             |
| `.../bookings/:id/receipt`, `.../receipts/verify`         | Staff receipt issue data and signed QR verification                      |
| `.../today`, `.../activity`, `.../audit-logs`             | Dashboard data and oversight                                             |
| `/api/v1/uploads/*` and staff image routes                | Image upload, association, and cleanup                                   |

Request schemas are shared in `packages/shared`; API authorization and business
rules are enforced server-side and must not be replaced by client-only checks.

## 8. Source map

- API composition and route registration: `apps/api/src/app.ts`
- Dependency wiring: `apps/api/src/container.ts`
- Database tables: `apps/api/src/db/schema/`
- Shared validation, enums, permissions, and stay pricing:
  `packages/shared/src/`
- Booking and payment business rules:
  `apps/api/src/services/booking.ts` and
  `apps/api/src/services/billing.ts`
- Finance calculations: `apps/api/src/services/finance.ts`
- Receipt signature and verification:
  `apps/api/src/services/receipt.ts`
- Web routes: `apps/web/src/routes/`
- Installation, backups, and restore: `docs/INSTALL.md` and `scripts/`
