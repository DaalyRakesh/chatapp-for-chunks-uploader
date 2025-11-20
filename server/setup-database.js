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

async function setupDatabase() {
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
    
    // Create users table
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS users (
        user_id VARCHAR(36) PRIMARY KEY,
        username VARCHAR(50) UNIQUE NOT NULL,
        email VARCHAR(100) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        display_name VARCHAR(100),
        avatar_url VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);
    console.log('✅ Users table created');
    
    // Create conversations table
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS conversations (
        conversation_id VARCHAR(36) PRIMARY KEY,
        user1_id VARCHAR(36) NOT NULL,
        user2_id VARCHAR(36) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (user1_id) REFERENCES users(user_id) ON DELETE CASCADE,
        FOREIGN KEY (user2_id) REFERENCES users(user_id) ON DELETE CASCADE,
        UNIQUE KEY unique_conversation (user1_id, user2_id)
      )
    `);
    console.log('✅ Conversations table created');
    
    // Create messages table
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS messages (
        message_id VARCHAR(36) PRIMARY KEY,
        conversation_id VARCHAR(36) NOT NULL,
        sender_id VARCHAR(36) NOT NULL,
        recipient_id VARCHAR(36) NOT NULL,
        message TEXT,
        message_type VARCHAR(20) DEFAULT 'text',
        file_url VARCHAR(500),
        file_name VARCHAR(255),
        file_size BIGINT,
        delivery_status VARCHAR(20) DEFAULT 'sent',
        delivered_at TIMESTAMP NULL,
        downloaded_at TIMESTAMP NULL,
        read_at TIMESTAMP NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (conversation_id) REFERENCES conversations(conversation_id) ON DELETE CASCADE,
        FOREIGN KEY (sender_id) REFERENCES users(user_id) ON DELETE CASCADE,
        FOREIGN KEY (recipient_id) REFERENCES users(user_id) ON DELETE CASCADE,
        INDEX idx_conversation (conversation_id),
        INDEX idx_sender (sender_id),
        INDEX idx_recipient (recipient_id),
        INDEX idx_delivery_status (delivery_status)
      )
    `);
    console.log('✅ Messages table created');
    
    // Add new columns to existing messages table if they don't exist (for migrations)
    try {
      await connection.execute(`
        ALTER TABLE messages 
        ADD COLUMN IF NOT EXISTS delivery_status VARCHAR(20) DEFAULT 'sent'
      `);
      await connection.execute(`
        ALTER TABLE messages 
        ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMP NULL
      `);
      await connection.execute(`
        ALTER TABLE messages 
        ADD COLUMN IF NOT EXISTS downloaded_at TIMESTAMP NULL
      `);
      console.log('✅ Messages table enhanced with delivery tracking');
    } catch (error) {
      // Columns might already exist, ignore error
      console.log('ℹ️  Delivery tracking columns already exist or migration not needed');
    }
    
    // Create uploads table (for chunked uploads)
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS uploads (
        upload_id VARCHAR(36) PRIMARY KEY,
        conversation_id VARCHAR(36),
        sender_id VARCHAR(36) NOT NULL,
        file_name VARCHAR(255) NOT NULL,
        file_size BIGINT NOT NULL,
        chunk_size INT NOT NULL,
        total_chunks INT NOT NULL,
        received_chunks TEXT,
        status VARCHAR(20) DEFAULT 'uploading',
        storage_path VARCHAR(500),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        completed_at TIMESTAMP NULL,
        FOREIGN KEY (conversation_id) REFERENCES conversations(conversation_id) ON DELETE SET NULL,
        FOREIGN KEY (sender_id) REFERENCES users(user_id) ON DELETE CASCADE
      )
    `);
    console.log('✅ Uploads table created');
    
    // Create upload_chunks table
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS upload_chunks (
        chunk_id VARCHAR(36) PRIMARY KEY,
        upload_id VARCHAR(36) NOT NULL,
        chunk_index INT NOT NULL,
        chunk_path VARCHAR(500) NOT NULL,
        chunk_size BIGINT NOT NULL,
        uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (upload_id) REFERENCES uploads(upload_id) ON DELETE CASCADE,
        UNIQUE KEY unique_chunk (upload_id, chunk_index)
      )
    `);
    console.log('✅ Upload chunks table created');
    
    console.log('\n🎉 Database setup completed successfully!');
    
  } catch (error) {
    console.error('❌ Database setup error:', error);
    process.exit(1);
  } finally {
    if (connection) {
      await connection.end();
    }
  }
}

setupDatabase();


