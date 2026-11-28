require('dotenv').config();
const { Pool } = require('pg');

const isProduction = Boolean(process.env.DATABASE_URL);
const pool = new Pool(
    isProduction
        ? {
              connectionString: process.env.DATABASE_URL,
              ssl: { rejectUnauthorized: false }
          }
        : {
              user: process.env.DB_USER || 'postgres',
              host: process.env.DB_HOST || 'localhost',
              database: process.env.DB_NAME || 'footcraft',
              password: process.env.DB_PASSWORD,
              port: process.env.DB_PORT || 5432
          }
);

module.exports = {
    query: (text, params) => pool.query(text, params),
    pool
};