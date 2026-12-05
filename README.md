# My Life OS — Phase 1

A responsive personal dashboard for authentication, tasks, goals, habits, and daily planning.

## Stack

- React 19 + Vite + TypeScript + Tailwind CSS
- Express + SQLite (`better-sqlite3`)
- JWT stored in an HTTP-only cookie
- bcrypt password hashing, Zod validation, Helmet, CORS, and auth rate limiting

## Run locally

1. Copy `.env.example` to `.env`.
2. Set a strong `JWT_SECRET`.
3. Install dependencies: `npm install`
4. Start both apps: `npm run dev`
5. Open `http://localhost:5173`

The API runs on `http://localhost:4000`; Vite proxies `/api` requests during development.

## Data model

SQLite tables are created automatically by `server/index.ts`:

- `users` — account identity and password hash
- `tasks` — dated and optional scheduled tasks
- `goals` — short/long-term goals and progress
- `habits` — habit completion by date
- `notes` — reserved for later phases
- `milestones` — reserved for later goal roadmap features

The database file defaults to `life-os.sqlite` and contains only the current user's server-side records.

## Scripts

- `npm run dev` — frontend and backend together
- `npm run dev:client` — frontend only
- `npm run dev:server` — backend only
- `npm run build` — production frontend build
- `npm run lint` — lint source

## Deployment

### Frontend (Vercel or Netlify)

1. Set `VITE_API_URL` to the public backend URL.
2. Build command: `npm run build`
3. Publish directory: `dist`

### Backend (Render or Railway)

1. Set `PORT`, `JWT_SECRET`, `CLIENT_URL`, `SQLITE_PATH`, and `NODE_ENV=production`.
2. Start command: `npx tsx server/index.ts`
3. Add persistent disk storage and point `SQLITE_PATH` to a file on that disk.
4. Serve the frontend origin in `CLIENT_URL`.

For secure cross-origin cookies, the backend uses `SameSite=None` and `Secure` in production. Use HTTPS for both deployments.

## Security

- API keys are server-only and not referenced by the frontend.
- Passwords are bcrypt-hashed.
- Sessions use HTTP-only JWT cookies.
- API routes verify ownership of every task and goal.
- Inputs are validated and auth endpoints are rate-limited.

## Phase status

Phase 1 includes authentication, dashboard, goals, habits, and daily planning. AI chat, study tracking, equipment, PWA, and later extras are intentionally not included until the next phase begins.
