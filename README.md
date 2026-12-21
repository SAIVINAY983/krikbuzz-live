# Krikbuzz Live

Real-time cricket match centre built as a TypeScript npm workspaces monorepo.

## Architecture

- `apps/web` (`@krikbuzz/web`): React + Vite + TypeScript + Tailwind CSS + Lucide icons.
- `apps/api` (`@krikbuzz/api`): Node.js + Express + TypeScript + Prisma + native WebSocket (`ws`).
- `packages/shared` (`@krikbuzz/shared`): Shared TypeScript types and Zod schemas.

## Prerequisites

- Node.js `v22+` and npm `10+`
- PostgreSQL `16+` (running locally or accessible via `DATABASE_URL`)

## Setup

1. Install dependencies from the repository root:

   ```bash
   npm install
   ```

2. Configure environment variables (never commit `.env` files):

   ```bash
   cp .env.example .env
   cp apps/api/.env.example apps/api/.env
   cp apps/web/.env.example apps/web/.env
   ```

   Update `DATABASE_URL` in `apps/api/.env` (or root `.env`) with your PostgreSQL credentials.

3. Generate the Prisma client and apply the schema:

   ```bash
   npm --workspace=@krikbuzz/api run prisma:generate
   npm --workspace=@krikbuzz/api run prisma:migrate
   ```

## Running the Application

Start both the backend API (`http://localhost:4000`) and frontend (`http://localhost:5173`) concurrently:

```bash
npm run dev
```

Or run them individually:

```bash
npm run dev:api
npm run dev:web
```

## Verification & Testing

- Health check endpoint: `GET http://localhost:4000/api/health` -> `{"status":"ok"}`
- Native WebSocket endpoint: `ws://localhost:4000/ws?matchId=demo&since=0`
- Typecheck all workspaces: `npm run typecheck`
- Build all workspaces: `npm run build`
- Run backend tests (Vitest + Supertest): `npm test`
