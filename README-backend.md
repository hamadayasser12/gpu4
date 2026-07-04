# GPU Trades Backend

This project now includes a Node.js/Express backend with PostgreSQL-backed authentication.

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy the environment template:

   ```bash
   copy .env.example .env
   ```

3. Update `JWT_SECRET` in `.env`.

4. Start PostgreSQL. With Docker:

   ```bash
   docker compose up -d postgres
   ```

5. Run the database migration:

   ```bash
   npm run db:migrate
   ```

6. Create or reset the first Super Admin from `.env`:

   ```bash
   npm run seed:admin
   ```

7. Start the site and API:

   ```bash
   npm start
   ```

Open `http://localhost:3000/login.html`, sign in with the seeded admin account, and you will be redirected to `admin.html`.

## API Summary

- `POST /api/auth/register` creates a customer account.
- `POST /api/auth/login` signs in customers and staff from the normal login page.
- `GET /api/auth/me` returns the current cookie session.
- `POST /api/auth/logout` clears the server session cookie.
- `POST /api/admin/staff` creates staff accounts. Requires a Super Admin session.
- `GET /api/admin/users` lists users for the admin console. Requires a staff session.
- `GET /api/store/:collection` reads public store collections.
- `PUT /api/admin/store/:collection` updates store collections. Requires a staff session.
- `POST /api/orders` creates a customer order, atomically validating and deducting stock in Postgres. Works for guests and logged-in customers alike.

See `تشغيل_المشروع.md` for full setup steps in Arabic and a summary of recent fixes.
