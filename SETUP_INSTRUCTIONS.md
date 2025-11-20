# Setup Instructions for User1/User2 Table System

## Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Create Database Tables
```bash
npm run setup-user-tables
```

This creates:
- `user1` table - stores files sent TO user1
- `user2` table - stores files sent TO user2  
- `user_mapping` table - maps user IDs to their table names

### 3. Start the Server
```bash
npm start
```

### 4. Access the Application
Open browser: **http://localhost:3001**

## How the System Works

### File Transfer Flow

**When User1 sends file to User2:**
1. File is split into chunks
2. Upload initiated → Record created in **`user2` table**
3. Chunks uploaded → Stored in `user2` table's `chunk_data` field
4. Upload complete → File merged and stored
5. **Result:** File exists in `user2` table, User2 can retrieve it

**When User2 sends file to User1:**
1. File is split into chunks
2. Upload initiated → Record created in **`user1` table**
3. Chunks uploaded → Stored in `user1` table's `chunk_data` field
4. Upload complete → File merged and stored
5. **Result:** File exists in `user1` table, User1 can retrieve it

### Key Points

- ✅ Files are stored in **recipient's table**, not sender's
- ✅ User1 receives files in `user1` table
- ✅ User2 receives files in `user2` table
- ✅ System automatically assigns users to user1 or user2 on first file transfer
- ✅ Existing tables (messages, conversations, uploads) are NOT affected

## API Endpoints

### File Upload
- `POST /api/user-files/initiate` - Start upload (creates record in recipient's table)
- `POST /api/user-files/chunk` - Upload a chunk
- `GET /api/user-files/status/:fileId/:recipientId` - Get upload status
- `POST /api/user-files/complete` - Complete upload and merge chunks

### File Retrieval
- `GET /api/user-files/user/:userId/files` - Get all files received by user
- `GET /api/user-files/files/:fileId/:fileName` - Download file
- `POST /api/user-files/file/:fileId/downloaded` - Mark as downloaded
- `POST /api/user-files/file/:fileId/viewed` - Mark as viewed

## Database Queries

### View files in user1 table
```sql
SELECT * FROM user1 ORDER BY uploaded_at DESC;
```

### View files in user2 table
```sql
SELECT * FROM user2 ORDER BY uploaded_at DESC;
```

### Check user mapping
```sql
SELECT * FROM user_mapping;
```

## Testing

1. Register two users (User1 and User2)
2. Start a conversation between them
3. User1 sends a file → Check `user2` table
4. User2 sends a file → Check `user1` table
5. Each user can retrieve their received files from their respective table

## Troubleshooting

**If tables don't exist:**
```bash
npm run setup-user-tables
```

**If upload fails:**
- Check MySQL is running
- Check database `chat_app` exists
- Check `.env` file has correct database credentials

**If file not found:**
- Check `server/uploads/` directory exists
- Check file record exists in correct table (user1 or user2)
- Verify `storage_path` in database matches actual file location

