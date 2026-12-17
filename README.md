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
| `docker compose down` | Stop the local PostgreSQL and Redis services |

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
