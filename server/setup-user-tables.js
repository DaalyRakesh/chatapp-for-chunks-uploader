const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const dbConfig = {
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'chat_app'
};

async function setupUserTables() {
  let connection;
  
  try {
    // Connect without database first to create it
    const tempConfig = { ...dbConfig };
    delete tempConfig.database;
    connection = await mysql.createConnection(tempConfig);
    
    // Create database if it doesn't exist
    await connection.execute(`CREATE DATABASE IF NOT EXISTS ${dbConfig.database}`);
    console.log(`✅ Database '${dbConfig.database}' ready`);
    
    await connection.end();
    
    // Connect to the database
    connection = await mysql.createConnection(dbConfig);
    
    // Create user1 table - stores files sent TO user1 (from user2)
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS user1 (
        file_id VARCHAR(36) PRIMARY KEY,
        sender_id VARCHAR(36) NOT NULL,
        file_name VARCHAR(255) NOT NULL,
        file_size BIGINT NOT NULL,
        file_url VARCHAR(500) NOT NULL,
        storage_path VARCHAR(500) NOT NULL,
        chunk_data TEXT,
        total_chunks INT DEFAULT 0,
        received_chunks INT DEFAULT 0,
        status VARCHAR(20) DEFAULT 'uploading',
        uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        completed_at TIMESTAMP NULL,
        downloaded_at TIMESTAMP NULL,
        viewed_at TIMESTAMP NULL,
        INDEX idx_sender (sender_id),
        INDEX idx_status (status),
        INDEX idx_uploaded (uploaded_at)
      )
    `);
    console.log('✅ User1 table created (receives files from user2)');
    
    // Create user2 table - stores files sent TO user2 (from user1)
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS user2 (
        file_id VARCHAR(36) PRIMARY KEY,
        sender_id VARCHAR(36) NOT NULL,
        file_name VARCHAR(255) NOT NULL,
        file_size BIGINT NOT NULL,
        file_url VARCHAR(500) NOT NULL,
        storage_path VARCHAR(500) NOT NULL,
        chunk_data TEXT,
        total_chunks INT DEFAULT 0,
        received_chunks INT DEFAULT 0,
        status VARCHAR(20) DEFAULT 'uploading',
        uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        completed_at TIMESTAMP NULL,
        downloaded_at TIMESTAMP NULL,
        viewed_at TIMESTAMP NULL,
        INDEX idx_sender (sender_id),
        INDEX idx_status (status),
        INDEX idx_uploaded (uploaded_at)
      )
    `);
    console.log('✅ User2 table created (receives files from user1)');
    
    // Create user mapping table to track which user is user1 and which is user2
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS user_mapping (
        user_id VARCHAR(36) PRIMARY KEY,
        table_name VARCHAR(10) NOT NULL,
        username VARCHAR(50) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY unique_table (table_name)
      )
    `);
    console.log('✅ User mapping table created');
    
    console.log('\n🎉 User tables setup completed successfully!');
    console.log('\n📝 How it works:');
    console.log('   - Files sent TO user1 are stored in "user1" table');
    console.log('   - Files sent TO user2 are stored in "user2" table');
    console.log('   - Each user receives files in their respective table');
    
  } catch (error) {
    console.error('❌ Database setup error:', error);
    process.exit(1);
  } finally {
    if (connection) {
      await connection.end();
    }
  }
}

setupUserTables();

