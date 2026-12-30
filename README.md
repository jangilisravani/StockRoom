# StockRoom – Pharmacy Inventory Management System

StockRoom is a pharmacy inventory management application developed for Greenkettle Pharmacy Group by Team 7 as part of the LogicVeda Web Development Internship.

The application is designed to manage inventory across multiple pharmacy stores and warehouse locations. It supports item management, purchase order receiving, stock transfers, stock counts, inventory movement tracking, medicine expiry checking and real-time stock updates.

## Project Overview

StockRoom provides a centralized approach to pharmacy inventory management.

The system uses company-based data organization to manage sites, locations, items and inventory-related operations. It aims to improve stock visibility, inventory tracking and coordination between multiple locations.

## Features and Modules

### 1. Organization and Database Management
- Company and site management.
- Multiple inventory locations.
- Staff roles and company-related data structures.
- Item variants and company-specific item codes.
- Company-level data integrity and validation.

### 2. Item Management
- Item and medicine information management.
- Item details including name, generic name, manufacturer, form, strength, pack, HSN code and barcode.
- Item creation, editing and search functionality.
- Company-aware item operations.

### 3. Purchase Orders and Receiving
- Purchase order-related receiving operations.
- Receive inventory against purchase orders.
- Support for partial receipts.
- Validation of received quantities against ordered quantities.
- Prevention of over-receiving beyond permitted quantities.

### 4. Stock Transfers
- Transfer inventory between locations.
- Two-step dispatch and receive workflow.
- Draft, dispatched and received transfer statuses.
- Stock availability validation.
- Tracking of dispatched stock in transit.
- Stock movement recording.

### 5. Stock Counts
- Stock count workflow.
- Physical inventory count recording.
- Stock count approval workflow.

### 6. Stock Movement Ledger
- Stock movement API.
- Recording inventory movement activities.
- Tracking stock changes associated with inventory operations.

### 7. Live Stock Updates
- Socket.IO integration.
- Real-time stock update communication.
- Backend and frontend integration for stock notifications.

### 8. Medicine Expiry Checking
- Medicine expiry checking functionality.
- Expiry-related validation and tests.
- Support for monitoring medicine expiry information.

### 9. Client Data Import
- Excel file reading.
- Client data validation.
- BullMQ-based client data import infrastructure.

## Technology Stack

| Component | Technology |
|---|---|
| Frontend | React.js |
| Frontend tooling | Vite |
| Backend | Node.js, Express.js |
| Programming language | TypeScript |
| Database | PostgreSQL |
| ORM | Prisma |
| Real-time communication | Socket.IO |
| Background job infrastructure | Redis, BullMQ |
| Excel processing | XLSX |
| Containerization | Docker Compose |
| Version control | Git, GitHub |
| Continuous integration | GitHub Actions |

## Project Architecture

StockRoom uses a monorepo structure.

```text
StockRoom/
│
├── apps/
│   ├── api/
│   │   └── Express backend and API routes
│   │
│   └── web/
│       └── React frontend
│
├── packages/
│   └── database/
│       ├── Prisma schema
│       ├── Database client
│       └── Database migrations
│
├── docker-compose.yml
├── package.json
├── package-lock.json
├── README.md
└── .env.example
```

### Application Flow

1. Users interact with the React frontend.
2. The frontend communicates with the Express backend.
3. The backend processes API requests and inventory operations.
4. Prisma manages database access.
5. PostgreSQL stores application and inventory data.
6. Socket.IO supports real-time communication.
7. Redis and BullMQ provide background-job infrastructure.

## Installation and Local Setup

### Prerequisites

- Node.js 22.x
- npm
- Docker Desktop or Docker Engine with Docker Compose

### 1. Clone the repository

```bash
git clone https://github.com/jangilisravani/StockRoom.git
cd StockRoom
```

### 2. Configure environment variables

For Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

For macOS or Linux:

```bash
cp .env.example .env
```

Configure the local environment values in `.env`.

### 3. Install dependencies

```bash
npm install
```

### 4. Start PostgreSQL and Redis

```bash
docker compose up -d
```

### 5. Apply database migrations

```bash
npm run db:migrate
```

### 6. Start the application

```bash
npm run dev
```

### Local Development URLs

| Service | URL |
|---|---|
| Frontend | http://127.0.0.1:5173 |
| Backend API | http://127.0.0.1:3000 |
| API Health Check | http://127.0.0.1:3000/api/v1/health |

The Vite development server proxies `/api` requests to the backend API.

## Useful Development Commands

| Command | Description |
|---|---|
| `npm run dev` | Run frontend and backend |
| `npm run build` | Build all workspaces |
| `npm run typecheck` | Type-check project workspaces |
| `npm run lint` | Run lint checks |
| `npm run db:generate` | Generate Prisma client |
| `npm run db:migrate` | Apply database migrations |
| `npm run db:push` | Synchronize Prisma schema |
| `npm run db:studio` | Open Prisma Studio |
| `docker compose down` | Stop local database services |

## Stock Transfer Workflow

Stock transfers follow three stages:

```text
DRAFT → DISPATCHED → RECEIVED
```

### Create a Transfer

```http
POST /api/v1/stock-transfers
x-company-id: <authorized-company-id>
Content-Type: application/json
```

Example request:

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

### Dispatch a Transfer

```http
POST /api/v1/stock-transfers/<transfer-id>/dispatch
x-company-id: <authorized-company-id>
```

### Receive a Transfer

```http
POST /api/v1/stock-transfers/<transfer-id>/receive
x-company-id: <authorized-company-id>
```

### View In-Transit Stock

```http
GET /api/v1/stock-transfers/in-transit?itemId=<item-id>
x-company-id: <authorized-company-id>
```

The API validates transfer states and stock availability. Database constraints and triggers support data integrity.

## Team Contributions

StockRoom is a collaborative project developed by four team members.

The following contributions are identified from the repository's Git commit history.

| Team Member | Contributions |
|---|---|
| Jangili Sravani | Organization and database schema development, company-wise item integrity, medicine expiry checking and tests, purchase order receiving with partial receipt validation, Socket.IO live stock updates and API improvements. |
| Dharini | Client Excel reading and row validation, BullMQ client data import, common database seed, stock count and approval workflow, API dependency updates. |
| Kashish Agarwal | Initial project setup, stock movement ledger API, two-step stock transfer implementation and integration. |
| Oreva Ogboiti | Item management frontend and API development work, company stock isolation testing and deployment environment configuration. |

All team members contributed to the shared repository through Git commits, branches, pull requests and code integration.

## Development and Validation

The project uses TypeScript, ESLint and workspace build commands for development validation.

Run the following commands to validate the project:

```bash
npm run lint
npm run typecheck
npm run build
```

## Security and Configuration

- Do not commit actual `.env` files or credentials.
- Use `.env.example` as a template for local configuration.
- Company-aware API operations should validate company ownership and actor authorization.
- Development actor configuration is intended for local development and is not a replacement for production authentication.
- Production deployment requires appropriate authentication and authorization configuration.

## Repository

GitHub: https://github.com/jangilisravani/StockRoom

---

**StockRoom | Team 7**  
LogicVeda Web Development Internship
