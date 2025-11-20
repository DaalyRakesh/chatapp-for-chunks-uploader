const mysql = require('mysql2/promise');
require('dotenv').config();

// Database configuration
const dbConfig = {
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'chat_app',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
};

// Create connection pool
const pool = mysql.createPool(dbConfig);

// Test connection
pool.getConnection()
  .then(connection => {
    console.log('✅ Database connected successfully');
    connection.release();
  })
  .catch(error => {
    console.error('❌ Database connection error:', error.message);
    console.log('💡 Make sure MySQL is running and database is created');
  });

// Export execute function
module.exports = {
  execute: async (query, params) => {
    try {
      const [results] = await pool.execute(query, params);
      return [results];
    } catch (error) {
      console.error('Database query error:', error);
      throw error;
    }
  },
  pool
};


