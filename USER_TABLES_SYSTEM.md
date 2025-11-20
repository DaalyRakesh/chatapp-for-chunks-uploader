# User1/User2 Table System - File Transfer Architecture

## Overview

This system uses separate database tables (`user1` and `user2`) where each user receives files in their own dedicated table. When User1 sends a file, it's stored in the `user2` table. When User2 sends a file, it's stored in the `user1` table.

## Database Structure

### user1 Table
Stores files **sent TO user1** (received from user2 or other users)

```sql
CREATE TABLE user1 (
    file_id VARCHAR(36) PRIMARY KEY,
    sender_id VARCHAR(36) NOT NULL,        -- Who sent this file
    file_name VARCHAR(255) NOT NULL,       -- Original filename
    file_size BIGINT NOT NULL,             -- File size in bytes
    file_url VARCHAR(500) NOT NULL,        -- URL to download
    storage_path VARCHAR(500) NOT NULL,    -- Physical file path
    chunk_data TEXT,                        -- JSON of chunk info
    total_chunks INT DEFAULT 0,            -- Total chunks expected
    received_chunks INT DEFAULT 0,         -- Chunks received so far
    status VARCHAR(20) DEFAULT 'uploading', -- 'uploading', 'completed'
    uploaded_at TIMESTAMP,                 -- When upload started
    completed_at TIMESTAMP NULL,           -- When upload finished
    downloaded_at TIMESTAMP NULL,          -- When user1 downloaded
    viewed_at TIMESTAMP NULL               -- When user1 viewed
)
```

### user2 Table
Stores files **sent TO user2** (received from user1 or other users)

```sql
CREATE TABLE user2 (
    file_id VARCHAR(36) PRIMARY KEY,
    sender_id VARCHAR(36) NOT NULL,        -- Who sent this file
    file_name VARCHAR(255) NOT NULL,
    file_size BIGINT NOT NULL,
    file_url VARCHAR(500) NOT NULL,
    storage_path VARCHAR(500) NOT NULL,
    chunk_data TEXT,
    total_chunks INT DEFAULT 0,
    received_chunks INT DEFAULT 0,
    status VARCHAR(20) DEFAULT 'uploading',
    uploaded_at TIMESTAMP,
    completed_at TIMESTAMP NULL,
    downloaded_at TIMESTAMP NULL,          -- When user2 downloaded
    viewed_at TIMESTAMP NULL               -- When user2 viewed
)
```

### user_mapping Table
Maps user IDs to their table names

```sql
CREATE TABLE user_mapping (
    user_id VARCHAR(36) PRIMARY KEY,      -- User's ID
    table_name VARCHAR(10) NOT NULL,       -- 'user1' or 'user2'
    username VARCHAR(50) NOT NULL,
    created_at TIMESTAMP
)
```

## How It Works

### 1. User Registration & Table Assignment

When a user registers:
- System checks `user_mapping` table
- If `user1` table is free, assigns user to `user1`
- If `user1` is taken, assigns to `user2`
- Creates mapping: `user_id → table_name`

### 2. File Upload Flow

**When User1 sends file to User2:**

1. **Initiate Upload**
   ```javascript
   POST /api/user-files/initiate
   {
     fileName: "video.mp4",
     fileSize: 50000000,
     senderId: "user1-id",
     recipientId: "user2-id"  // File goes to user2's table
   }
   ```

2. **System Determines Recipient Table**
   ```javascript
   // Looks up user2-id in user_mapping
   // Finds: user2-id → 'user2'
   // Creates record in 'user2' table
   ```

3. **Upload Chunks**
   ```javascript
   POST /api/user-files/chunk
   {
     fileId: "file-123",
     chunkIndex: 0,
     recipientId: "user2-id"  // Chunks stored in user2 table
   }
   ```

4. **Complete Upload**
   ```javascript
   POST /api/user-files/complete
   {
     fileId: "file-123",
     recipientId: "user2-id"
   }
   // File merged and stored
   // Record in 'user2' table updated: status = 'completed'
   ```

**Result:** File is stored in `user2` table with `sender_id = user1-id`

### 3. File Retrieval

**User2 wants to see received files:**

```javascript
GET /api/user-files/user/{userId}/files
// System looks up user2-id → finds 'user2' table
// Returns all files from 'user2' table where sender_id != user2-id
```

**User1 wants to see received files:**

```javascript
GET /api/user-files/user/{userId}/files
// System looks up user1-id → finds 'user1' table
// Returns all files from 'user1' table where sender_id != user1-id
```

## Example Scenarios

### Scenario 1: User1 sends file to User2

```
1. User1 selects file "document.pdf"
2. System initiates upload → Creates record in 'user2' table
   - file_id: "file-abc"
   - sender_id: "user1-id"
   - recipient table: "user2"
   
3. Chunks uploaded → Stored in 'user2' table chunk_data field
4. Upload complete → File merged, stored in /uploads/
5. Record in 'user2' table: status = 'completed'

Result: File exists in 'user2' table, User2 can retrieve it
```

### Scenario 2: User2 sends file to User1

```
1. User2 selects file "video.mp4"
2. System initiates upload → Creates record in 'user1' table
   - file_id: "file-xyz"
   - sender_id: "user2-id"
   - recipient table: "user1"
   
3. Chunks uploaded → Stored in 'user1' table chunk_data field
4. Upload complete → File merged, stored in /uploads/
5. Record in 'user1' table: status = 'completed'

Result: File exists in 'user1' table, User1 can retrieve it
```

## Database Queries

### Get all files received by User1
```sql
SELECT * FROM user1 
WHERE sender_id != 'user1-id'
ORDER BY uploaded_at DESC
```

### Get all files received by User2
```sql
SELECT * FROM user2 
WHERE sender_id != 'user2-id'
ORDER BY uploaded_at DESC
```

### Check upload progress
```sql
SELECT 
    file_id,
    file_name,
    received_chunks,
    total_chunks,
    status,
    (received_chunks * 100 / total_chunks) as progress_percent
FROM user1  -- or user2
WHERE file_id = ?
```

### Mark file as downloaded
```sql
UPDATE user1  -- or user2
SET downloaded_at = NOW()
WHERE file_id = ?
```

### Mark file as viewed
```sql
UPDATE user1  -- or user2
SET viewed_at = NOW()
WHERE file_id = ?
```

## Benefits of This System

1. **Separation of Data**: Each user's received files are in their own table
2. **Easy Retrieval**: User only queries their own table
3. **No Conflicts**: Files don't mix between users
4. **Scalable**: Can add user3, user4 tables if needed
5. **Clear Ownership**: Easy to see which files belong to which user

## Setup Instructions

1. **Create the tables:**
   ```bash
   npm run setup-user-tables
   ```

2. **The system automatically:**
   - Assigns users to user1 or user2 table on first file transfer
   - Stores files in recipient's table
   - Tracks download/view status per user

3. **Chat application uses:**
   - `/api/user-files/*` endpoints instead of `/api/upload/*`
   - Files automatically go to correct table based on recipient

## Important Notes

- **Existing tables (messages, conversations, uploads) are NOT affected**
- This system works alongside the existing chat system
- Files are stored in recipient's table, not sender's
- Each user only sees files sent TO them in their table

