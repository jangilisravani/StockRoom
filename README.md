# StockRoom

StockRoom project

## Project overview

StockRoom is being scaffolded as a monorepo with a React frontend, an Express
API, PostgreSQL through Prisma, and Redis/BullMQ background-job infrastructure.
The application features and job processors are not implemented yet.

## Requirements

- Node.js 22.x (the root package requires `>=22 <23`) and npm
- Docker Desktop or Docker Engine with the Compose plugin

## Local setup

1. Copy `.env.example` to `.env`:

   ```powershell
   Copy-Item .env.example .env
   ```

   On macOS or Linux, use `cp .env.example .env`.
2. Install dependencies:

   ```sh
   npm install
   ```

3. Start PostgreSQL and Redis:

   ```sh
   docker compose up -d
   ```

4. Apply the checked-in database migrations (this also generates the Prisma client):

   ```sh
   npm run db:migrate
   ```

5. Start the frontend and API:

   ```sh
   npm run dev
   ```

The frontend is available at <http://127.0.0.1:5173>. The API listens at
<http://127.0.0.1:3000>; check its health at
<http://127.0.0.1:3000/api/v1/health>.

The Vite development server proxies `/api` requests to the API. PostgreSQL and
Redis are bound to `127.0.0.1` and use host ports 5432 and 6379 by default.
Set `PORT` in `.env` to change the API port; Vite reads the same root file and
updates its API proxy target.
The API and Prisma commands load the repository-root `.env` by path. They derive
`DATABASE_URL` and `REDIS_URL` from `POSTGRES_USER`, `POSTGRES_PASSWORD`,
`POSTGRES_DB`, `POSTGRES_PORT`, and `REDIS_PORT`, so change the port values in
`.env` to keep the application connections in sync with Docker Compose.

For example, if the default PostgreSQL port is already in use, set
`POSTGRES_PORT=55432` in `.env`; to change Redis too, set
`REDIS_PORT=56379`. Then run `docker compose up -d` again. The database and
Redis ports are only exposed on the local machine. The sample password is a
local-development placeholder and must not be used as a production credential.
Use `db:migrate` to install checked-in SQL triggers; `db:push` only synchronizes
the Prisma schema and does not apply custom migration SQL.

## Useful commands

| Command | Description |
| --- | --- |
| `npm run dev` | Run the web app and API in development mode |
| `npm run build` | Build the database package, API, and web app |
| `npm run typecheck` | Generate the Prisma client and type-check all workspaces |
| `npm run lint` | Lint the workspace source |
| `npm run db:generate` | Generate the Prisma client |
| `npm run db:migrate` | Apply checked-in Prisma migrations, including custom SQL constraints and triggers |
| `npm run db:push` | Synchronize the Prisma schema with the local database |
| `npm run db:studio` | Open Prisma Studio |
| `npm run test:stock-transfers --workspace @stockroom/api` | Run isolated transfer workflow integration tests |
| `docker compose down` | Stop the local PostgreSQL and Redis services |

## Stock transfers

Transfers use a draft → dispatched → received workflow. Requests require
`x-company-id` and an authenticated company-aware actor resolver; the API
currently fails closed when that resolver is not configured. Do not send actor
or company identity in the request body.

Database triggers keep transfer lines editable only while their parent is a
draft, reject truncating transfer lines, validate location ownership when a
transfer is written, and prevent site or location reassignment that would
invalidate existing transfers. Ownership-changing statements are serialized
through a database guard row. New transfers must be drafts; dispatch requires
at least one line, and receipt timestamps cannot precede dispatch timestamps.
Deferred database checks verify the matching ledger movement for every line
before a status transition can commit, so the API can write status and ledger
entries in one transaction. Use the API for authorization and actor
attribution; database triggers validate integrity, not user identity.

Create a draft transfer with one or more lines:

```http
POST /api/v1/stock-transfers
x-company-id: <authorized-company-id>
Content-Type: application/json
```

```json
{
  "sourceLocationId": "<source-location-id>",
  "destinationLocationId": "<destination-location-id>",
  "lines": [
    {
      "itemId": "<item-id>",
      "quantity": "12.000",
      "batchNumber": "LOT-123",
      "expiryDate": "2027-12-31",
      "unitCost": "2.5000"
    }
  ]
}
```

Dispatch the created transfer to deduct source stock and make its lines visible
in transit:

```http
POST /api/v1/stock-transfers/<transfer-id>/dispatch
x-company-id: <authorized-company-id>
```

Receive it to add stock at the destination:

```http
POST /api/v1/stock-transfers/<transfer-id>/receive
x-company-id: <authorized-company-id>
```

List dispatched, not-yet-received lines (supports `itemId`, `limit` and
`cursor` query parameters):

```http
GET /api/v1/stock-transfers/in-transit?itemId=<item-id>
x-company-id: <authorized-company-id>
```

Dispatch and receive return the updated transfer, including its status and
lines. The in-transit response contains `items` with line quantities and
transfer source/destination locations, plus `nextCursor`. Duplicate or invalid
state transitions and insufficient stock return `409 Conflict`; company-owned
resource validation errors return `404`.

Example dispatch response:

```json
{
  "id": "<transfer-id>",
  "status": "DISPATCHED",
  "sourceLocationId": "<source-location-id>",
  "destinationLocationId": "<destination-location-id>",
  "dispatchedByRef": "<authenticated-actor-reference>",
  "dispatchedAt": "<database timestamp>",
  "lines": [
    { "itemId": "<item-id>", "quantity": "12", "batchNumber": "LOT-123" }
  ]
}
```

An in-transit result includes the dispatched line and its route:

```json
{
  "items": [
    {
      "itemId": "<item-id>",
      "quantity": "12",
      "transfer": {
        "id": "<transfer-id>",
        "sourceLocationId": "<source-location-id>",
        "destinationLocationId": "<destination-location-id>"
      }
    }
  ],
  "nextCursor": null
}
```

## Repository layout

```text
apps/
  api/          Express API
  web/          React + Vite frontend
packages/
  database/     Prisma schema and database client
```

The API includes a BullMQ `stockroom` queue for future background jobs. No
workers or job processors are configured yet.

The `StockRoom Project.docx` file contains client clarification notes. Some
requirements remain to be confirmed, including the complete Night Store
response and the Marathi-language response.
