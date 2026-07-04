const fs = require('fs');
const path = require('path');
const { pool } = require('./db');

async function migrate() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  await pool.query(sql);
  console.log('Database migration completed.');
}

migrate()
  .catch((err) => {
    console.error('Database migration failed.');
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
