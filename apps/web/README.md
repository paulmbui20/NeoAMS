# NeoAMS Web

The NeoAMS staff dashboard for bed and breakfasts, guesthouses, and boutique
hotels. Staff use it to manage property operations; the separate API also
supports public listing and booking websites.

## Features

- Property picker for users assigned to one or more properties and global
  administrators.
- Permission-aware navigation and property-specific workflows. The API remains
  the authority for access checks; hiding a page or menu item is not a security
  boundary.
- Desk operations for bookings, guests, rooms, room types, and receipt
  verification.
- Catalog management for services, amenities, and property images.
- Finance views for payments, expenses, expense categories, and payment
  methods.
- Staff roster management and audit history.
- Global-admin pages for properties, locations (counties and towns under the
  **Location** sidebar dropdown), and user accounts, including assigning,
  promoting, and removing property owners, with dependent county/town property
  pickers and filters.
- First-run setup, sign-in, required password changes, responsive navigation,
  and light/dark themes.

## Pages

| Path                                                                               | Purpose                                                              |
| :--------------------------------------------------------------------------------- | :------------------------------------------------------------------- |
| `/setup`, `/login`, `/change-password`                                             | Initial installation and account access.                             |
| `/`                                                                                | Today's arrivals, departures, in-house guests, and room attention.   |
| `/bookings`, `/receipts/verify`                                                    | Booking management and receipt verification.                         |
| `/guests`                                                                          | Property guest directory.                                            |
| `/rooms`, `/rooms/types`                                                           | Room inventory and room types.                                       |
| `/catalog/services`, `/catalog/amenities`, `/catalog/images`                       | Property catalog and image management.                               |
| `/finance`, `/finance/expenses`, `/finance/categories`, `/finance/payment-methods` | Payments, expenses, and finance settings.                            |
| `/logs`, `/staff`                                                                  | Audit history and the current property's staff roster.               |
| `/admin/properties`                                                                | Global-admin property management (with county/town filtering).       |
| `/staff?view=accounts`                                                             | Unified global-admin account management.                             |
| `/admin/locations/counties`, `/admin/locations/towns`                              | Global-admin county and town management under the Location dropdown. |

Navigation entries are filtered by the current user's global role or role at
the selected property. The API independently authorizes every protected
request.

## Development

### Prerequisites

- Bun 1.4 or newer.
- The NeoAMS API running locally; see [`../api/README.md`](../api/README.md).

Install dependencies once from the repository root:

```bash
bun install
```

For local development, create the API environment file as described in the
[API setup instructions](../api/README.md#getting-started). Then start both
workspaces from the repository root:

```bash
bun run dev
```

This runs the API on `http://localhost:3000` and the web app on
`http://localhost:5173`. The Vite development server proxies `/api` and
`/uploads` to the API, using `API_URL` when set and otherwise
`http://localhost:3000`.

To run the workspaces separately, use two terminals from the repository root:

```bash
bun run --filter neoams-api dev
bun run --filter neoams-web dev
```

`ALLOWED_HOSTS` may be set to a JSON array of development host names when the
Vite server must accept a host other than `localhost` or `127.0.0.1`. Do not
allow untrusted hosts.

## API and session behavior

The web client sends versioned API requests to `/api/v1` and Better Auth
requests to `/api/auth`. It includes the session cookie automatically; no
manually managed bearer token is needed. The API and web app are same-origin
behind the production reverse proxy. In development, Vite forwards the API and
image paths while preserving the browser's origin.

Images are uploaded through property-scoped API routes and image URLs remain
public for property listing pages. The dashboard does not make uploaded images
private.

## Installable app and offline behavior

The web app includes an installable-app manifest and a service worker that
caches only the app's built assets and static files. Page navigations use the
server while online and show a generic offline page when unavailable. API,
authentication, upload, and reference requests are never cached by the service
worker, so signing in and dashboard operations require a network connection.
Authenticated API responses and private dashboard data are not stored for
offline use.

On supported Chromium browsers, the **Install app** button opens the browser's
native install prompt. Safari and Firefox installations use their browser
menus; Firefox desktop does not currently provide native standalone PWA
installation. Installation requires HTTPS, except when developing on localhost.
The installed app opens in a dedicated window where supported.

## Scripts

Run these commands from the repository root:

| Command                               | Purpose                            |
| :------------------------------------ | :--------------------------------- |
| `bun run --filter neoams-web dev`     | Start the Vite development server. |
| `bun run --filter neoams-web check`   | Run Svelte and TypeScript checks.  |
| `bun run --filter neoams-web build`   | Create the production build.       |
| `bun run --filter neoams-web preview` | Preview a built app with Vite.     |

The production build uses SvelteKit's Node adapter. Serve it behind the
deployment's reverse proxy so web, API, authentication cookies, and public
image URLs share the expected origin.
