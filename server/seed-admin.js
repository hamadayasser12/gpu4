require('dotenv').config();
const { pool } = require('./db');
const { hashPassword } = require('./auth');

async function seedAdmin() {
  const name = String(process.env.ADMIN_NAME || 'Super Admin').trim();
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = String(process.env.ADMIN_PASSWORD || '');

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('ADMIN_EMAIL must be a valid email address.');
  }
  if (password.length < 8) {
    throw new Error('ADMIN_PASSWORD must be at least 8 characters.');
  }

  const passwordHash = await hashPassword(password);

  const existing = await pool.query(
    'SELECT id FROM users WHERE LOWER(email) = LOWER($1)',
    [email]
  );

  const { rows } = existing.rows[0]
    ? await pool.query(
        `UPDATE users
         SET name = $1, password_hash = $2, role = 'Super Admin', active = TRUE
         WHERE id = $3
         RETURNING id, email, role`,
        [name, passwordHash, existing.rows[0].id]
      )
    : await pool.query(
        `INSERT INTO users (name, email, password_hash, role)
         VALUES ($1, $2, $3, 'Super Admin')
         RETURNING id, email, role`,
        [name, email, passwordHash]
      );

  console.log(`Super Admin ready: ${rows[0].email} (${rows[0].role})`);
}

seedAdmin()
  .catch((err) => {
    console.error('Admin seed failed.');
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
