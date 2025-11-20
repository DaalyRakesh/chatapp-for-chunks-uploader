# Complete Guide: User Connection Setup & File Transfer with Database

## Part 1: Setting Up Connection Between Users

### Step 1: User Authentication & Registration

**Frontend (client/chat.js):**
```javascript
// User registers or logs in
async function handleLogin() {
    const response = await fetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password })
    });
    currentUser = data.user; // Store current user info
}
```

**Backend (server/routes/auth.js):**
```javascript
// Validates credentials and returns user info
router.post('/login', async (req, res) => {
    // Check username/password in database
    // Return user object with userId, username, etc.
});
```

**Database:**
```sql
-- Users table stores all registered users
SELECT * FROM users WHERE username = ? AND password_hash = ?
```

### Step 2: WebSocket Connection Setup

**Frontend (client/chat.js):**
```javascript
function initializeSocket() {
    // Connect to Socket.IO server
    socket = io(); // Connects to http://localhost:3001
    
    socket.on('connect', () => {
        // Authenticate this socket connection with user ID
        socket.emit('authenticate', { 
            userId: currentUser.userId 
        });
    });
}
```

**Backend (server/server.js):**
```javascript
io.on('connection', (socket) => {
    // User connects via WebSocket
    
    socket.on('authenticate', async (data) => {
        const { userId } = data;
        
        // Map socket connection to user ID
        socketToUser.set(socket.id, userId);  // socketId → userId
        activeUsers.set(userId, socket.id);    // userId → socketId
        
        socket.emit('authenticated', { success: true });
    });
});
```

**What Happens:**
- Each user gets a unique Socket.IO connection
- Server maps: `userId ↔ socketId`
- Now server knows which socket belongs to which user

### Step 3: Finding Another User

**Frontend:**
```javascript
// Search for users
async function searchUsers(query) {
    const response = await fetch(`/api/auth/search?query=${query}`);
    // Returns list of users matching search
    // User clicks on a user to start conversation
}
```

**Backend:**
```javascript
router.get('/search', async (req, res) => {
    // Search users table
    SELECT user_id, username, display_name 
    FROM users 
    WHERE username LIKE ? OR email LIKE ?
});
```

### Step 4: Creating/Getting Conversation

**Frontend:**
```javascript
async function startConversation(userId, userName) {
    // Create conversation between current user and selected user
    const response = await fetch('/api/chat/conversation', {
        method: 'POST',
        body: JSON.stringify({
            user1Id: currentUser.userId,  // Current user
            user2Id: userId              // Other user
        })
    });
    
    const { conversationId } = await response.json();
    openConversation(conversationId, userId, userName);
}
```

**Backend (server/routes/chat.js):**
```javascript
router.post('/conversation', async (req, res) => {
    const { user1Id, user2Id } = req.body;
    
    // Check if conversation already exists
    SELECT conversation_id FROM conversations 
    WHERE (user1_id = ? AND user2_id = ?) 
       OR (user1_id = ? AND user2_id = ?)
    
    // If exists, return existing conversationId
    // If not, create new conversation
    INSERT INTO conversations (conversation_id, user1_id, user2_id)
    VALUES (?, ?, ?)
});
```

**Database:**
```sql
-- Conversations table links two users
INSERT INTO conversations (
    conversation_id,  -- Unique conversation ID
    user1_id,         -- First user
    user2_id          -- Second user
)
```

### Step 5: Joining Conversation Room

**Frontend:**
```javascript
function openConversation(conversationId, recipientId, recipientName) {
    currentConversationId = conversationId;
    currentRecipientId = recipientId;
    
    // Join Socket.IO room for this conversation
    socket.emit('join-conversation', conversationId);
}
```

**Backend:**
```javascript
socket.on('join-conversation', (conversationId) => {
    // Add socket to room
    socket.join(`conversation-${conversationId}`);
    // Now all messages to this room reach all users in conversation
});
```

**What This Does:**
- Creates a "room" for the conversation
- Both users join the same room
- Messages sent to this room reach both users instantly

---

## Part 2: Sending Files Between Users

### Step 1: User Selects File

**Frontend:**
```javascript
function handleFileSelect(event) {
    const files = Array.from(event.target.files);
    
    files.forEach(file => {
        // Start chunked upload
        chunkedUploader.uploadFile(
            file, 
            currentConversationId, 
            currentUser.userId, 
            currentRecipientId
        );
    });
}
```

### Step 2: File Chunking (Client-Side)

**Frontend (client/chat.js - ChunkedUploader class):**
```javascript
class ChunkedUploader {
    constructor() {
        this.chunkSize = 5 * 1024 * 1024; // 5MB per chunk
    }
    
    async uploadFile(file, conversationId, senderId, recipientId) {
        const totalChunks = Math.ceil(file.size / this.chunkSize);
        
        // Step 1: Initiate upload on server
        const response = await fetch('/api/upload/initiate', {
            method: 'POST',
            body: JSON.stringify({
                fileName: file.name,
                fileSize: file.size,
                chunkSize: this.chunkSize,
                totalChunks: totalChunks,
                senderId: senderId,
                conversationId: conversationId
            })
        });
        
        const { uploadId } = await response.json();
        
        // Step 2: Upload chunks in parallel
        await this.uploadChunks(uploadId, file, totalChunks);
        
        // Step 3: Complete upload
        await fetch('/api/upload/complete', {
            method: 'POST',
            body: JSON.stringify({ uploadId })
        });
    }
}
```

### Step 3: Upload Initiation (Server)

**Backend (server/routes/upload.js):**
```javascript
router.post('/initiate', async (req, res) => {
    const { fileName, fileSize, chunkSize, totalChunks, senderId, conversationId } = req.body;
    
    const uploadId = uuidv4(); // Generate unique upload session ID
    
    // Store upload session in database
    await db.execute(
        `INSERT INTO uploads (
            upload_id, conversation_id, sender_id, 
            file_name, file_size, chunk_size, total_chunks, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'uploading')`,
        [uploadId, conversationId, senderId, fileName, fileSize, chunkSize, totalChunks]
    );
    
    res.json({ uploadId });
});
```

**Database (uploads table):**
```sql
INSERT INTO uploads (
    upload_id,          -- 'abc-123-def-456'
    conversation_id,    -- Links to conversation
    sender_id,         -- User A's ID
    file_name,         -- 'video.mp4'
    file_size,          -- 50000000 (50MB)
    chunk_size,         -- 5242880 (5MB)
    total_chunks,       -- 10
    status             -- 'uploading'
)
```

### Step 4: Uploading Chunks (Parallel)

**Frontend:**
```javascript
async uploadChunks(uploadId, file, totalChunks) {
    // Upload multiple chunks simultaneously (up to 3 parallel)
    for (let i = 0; i < totalChunks; i++) {
        const start = i * this.chunkSize;
        const end = Math.min(file.size, start + this.chunkSize);
        const chunk = file.slice(start, end); // Extract chunk from file
        
        // Upload chunk
        const formData = new FormData();
        formData.append('uploadId', uploadId);
        formData.append('chunkIndex', i);
        formData.append('chunk', chunk);
        
        await fetch('/api/upload/chunk', {
            method: 'POST',
            body: formData
        });
    }
}
```

**Backend:**
```javascript
router.post('/chunk', upload.single('chunk'), async (req, res) => {
    const { uploadId, chunkIndex } = req.body;
    const chunkFile = req.file; // The uploaded chunk
    
    // Save chunk to temporary storage
    // File saved as: chunks/uploadId_chunk_0, uploadId_chunk_1, etc.
    
    // Store chunk info in database
    await db.execute(
        `INSERT INTO upload_chunks (
            chunk_id, upload_id, chunk_index, chunk_path, chunk_size
        ) VALUES (?, ?, ?, ?, ?)`,
        [uuidv4(), uploadId, chunkIndex, chunkFile.path, chunkFile.size]
    );
    
    // Update received_chunks in uploads table
    UPDATE uploads 
    SET received_chunks = CONCAT(IFNULL(received_chunks, ''), ',', chunkIndex)
    WHERE upload_id = ?
    
    res.json({ success: true, chunkIndex });
});
```

**Database (upload_chunks table):**
```sql
-- Each chunk stored separately
INSERT INTO upload_chunks (
    chunk_id,       -- Unique chunk ID
    upload_id,      -- Links to upload session
    chunk_index,    -- 0, 1, 2, 3... (sequence)
    chunk_path,     -- 'chunks/abc-123_chunk_0'
    chunk_size      -- Size of this chunk
)
```

**Database (uploads table - updated):**
```sql
-- Track which chunks received
UPDATE uploads 
SET received_chunks = '0,1,2,3,4,5,6,7,8,9'  -- Comma-separated list
WHERE upload_id = ?
```

### Step 5: Completing Upload (Merging Chunks)

**Frontend:**
```javascript
// After all chunks uploaded
const response = await fetch('/api/upload/complete', {
    method: 'POST',
    body: JSON.stringify({ uploadId })
});

const { fileUrl } = await response.json();
// fileUrl = '/api/upload/files/abc-123_video.mp4'
```

**Backend:**
```javascript
router.post('/complete', async (req, res) => {
    const { uploadId } = req.body;
    
    // 1. Get all chunks from database
    SELECT * FROM upload_chunks 
    WHERE upload_id = ? 
    ORDER BY chunk_index
    
    // 2. Read chunks in order and merge into final file
    const finalPath = path.join(uploadsDir, `${uploadId}_${fileName}`);
    const writeStream = fs.createWriteStream(finalPath);
    
    for (const chunk of chunks) {
        const chunkData = fs.readFileSync(chunk.chunk_path);
        writeStream.write(chunkData); // Append chunk to final file
    }
    
    writeStream.end();
    
    // 3. Update upload status
    UPDATE uploads 
    SET status = 'completed', 
        storage_path = ?,
        completed_at = NOW()
    WHERE upload_id = ?
    
    // 4. Delete temporary chunk files
    DELETE chunk files from chunks/ directory
    
    res.json({ fileUrl: `/api/upload/files/${finalFileName}` });
});
```

**Database (uploads table - final state):**
```sql
UPDATE uploads SET 
    status = 'completed',
    storage_path = '/uploads/abc-123_video.mp4',
    completed_at = '2025-11-19 10:30:00'
WHERE upload_id = 'abc-123'
```

### Step 6: Creating File Message

**Frontend:**
```javascript
// After upload completes, notify via Socket.IO
socket.emit('upload-complete', {
    conversationId: currentConversationId,
    uploadId: uploadId,
    fileName: file.name,
    fileUrl: fileUrl,
    fileSize: file.size,
    senderId: currentUser.userId,
    recipientId: currentRecipientId
});
```

**Backend (server/server.js):**
```javascript
socket.on('upload-complete', async (data) => {
    const { conversationId, uploadId, fileName, fileUrl, fileSize, senderId, recipientId } = data;
    
    // Create message record in database
    const messageId = uuidv4();
    await db.execute(
        `INSERT INTO messages (
            message_id, conversation_id, sender_id, recipient_id,
            message, message_type, file_url, file_name, file_size,
            delivery_status, created_at
        ) VALUES (?, ?, ?, ?, ?, 'file', ?, ?, ?, 'sent', NOW())`,
        [messageId, conversationId, senderId, recipientId, fileName, fileUrl, fileName, fileSize]
    );
    
    // Check if recipient is online
    const recipientSocketId = activeUsers.get(recipientId);
    
    if (recipientSocketId) {
        // Recipient is online - mark as delivered
        UPDATE messages 
        SET delivery_status = 'delivered', delivered_at = NOW()
        WHERE message_id = ?
    }
    
    // Broadcast to conversation room
    io.to(`conversation-${conversationId}`).emit('file-message', {
        messageId, conversationId, senderId, recipientId,
        fileName, fileUrl, fileSize, messageType: 'file',
        deliveryStatus: recipientSocketId ? 'delivered' : 'sent'
    });
});
```

**Database (messages table):**
```sql
INSERT INTO messages (
    message_id,         -- 'msg-123'
    conversation_id,    -- Links to conversation
    sender_id,         -- User A
    recipient_id,      -- User B
    message,           -- 'video.mp4' (filename as text)
    message_type,      -- 'file'
    file_url,          -- '/api/upload/files/abc-123_video.mp4'
    file_name,         -- 'video.mp4'
    file_size,         -- 50000000
    delivery_status,   -- 'sent' or 'delivered'
    delivered_at,      -- NULL or timestamp
    downloaded_at,     -- NULL (will be set when recipient downloads)
    read_at            -- NULL (will be set when recipient views)
)
```

---

## Part 3: How Database Handles Data Receiving

### Database Tables Involved

#### 1. **uploads Table** - Tracks Upload Session
```sql
CREATE TABLE uploads (
    upload_id VARCHAR(36) PRIMARY KEY,      -- Upload session ID
    conversation_id VARCHAR(36),            -- Which conversation
    sender_id VARCHAR(36) NOT NULL,        -- Who is sending
    file_name VARCHAR(255) NOT NULL,        -- Original filename
    file_size BIGINT NOT NULL,              -- Total file size
    chunk_size INT NOT NULL,                -- Size per chunk
    total_chunks INT NOT NULL,              -- How many chunks
    received_chunks TEXT,                   -- '0,1,2,3,4' (which chunks received)
    status VARCHAR(20) DEFAULT 'uploading', -- 'uploading', 'completed'
    storage_path VARCHAR(500),             -- Final file location
    created_at TIMESTAMP,                   -- When upload started
    completed_at TIMESTAMP                  -- When upload finished
)
```

**What It Tracks:**
- Upload progress (how many chunks received)
- File metadata (name, size)
- Upload status (uploading → completed)
- Where final file is stored

#### 2. **upload_chunks Table** - Individual Chunks
```sql
CREATE TABLE upload_chunks (
    chunk_id VARCHAR(36) PRIMARY KEY,      -- Unique chunk ID
    upload_id VARCHAR(36) NOT NULL,        -- Links to upload session
    chunk_index INT NOT NULL,              -- Sequence number (0, 1, 2...)
    chunk_path VARCHAR(500) NOT NULL,      -- Where chunk is stored
    chunk_size BIGINT NOT NULL,            -- Size of this chunk
    uploaded_at TIMESTAMP                   -- When chunk was uploaded
)
```

**What It Tracks:**
- Each chunk individually
- Chunk sequence (to reassemble in correct order)
- Temporary storage location
- Upload timestamp for each chunk

#### 3. **messages Table** - File Message Record
```sql
CREATE TABLE messages (
    message_id VARCHAR(36) PRIMARY KEY,     -- Unique message ID
    conversation_id VARCHAR(36) NOT NULL,  -- Which conversation
    sender_id VARCHAR(36) NOT NULL,        -- User A
    recipient_id VARCHAR(36) NOT NULL,     -- User B
    message TEXT,                           -- File name or text
    message_type VARCHAR(20) DEFAULT 'text', -- 'text' or 'file'
    file_url VARCHAR(500),                  -- URL to download file
    file_name VARCHAR(255),                -- Original filename
    file_size BIGINT,                       -- File size
    delivery_status VARCHAR(20) DEFAULT 'sent', -- 'sent', 'delivered', 'received', 'viewed'
    delivered_at TIMESTAMP NULL,            -- When reached recipient
    downloaded_at TIMESTAMP NULL,           -- When recipient downloaded
    read_at TIMESTAMP NULL,                 -- When recipient viewed
    created_at TIMESTAMP                    -- When message created
)
```

**What It Tracks:**
- Message exists in conversation
- File link and metadata
- Delivery status progression
- When recipient received/downloaded/viewed

### Database Flow: Receiving File

#### Step 1: Upload Session Created
```sql
-- When sender initiates upload
INSERT INTO uploads VALUES (
    'upload-123', 'conv-456', 'user-A', 'video.mp4', 
    50000000, 5242880, 10, NULL, 'uploading', NULL, NOW(), NULL
);
```

#### Step 2: Chunks Being Received
```sql
-- As each chunk arrives
INSERT INTO upload_chunks VALUES 
    ('chunk-1', 'upload-123', 0, 'chunks/upload-123_chunk_0', 5242880, NOW()),
    ('chunk-2', 'upload-123', 1, 'chunks/upload-123_chunk_1', 5242880, NOW()),
    ('chunk-3', 'upload-123', 2, 'chunks/upload-123_chunk_2', 5242880, NOW());
    -- ... continues for all chunks

-- Update upload progress
UPDATE uploads 
SET received_chunks = '0,1,2,3,4,5,6,7,8,9'
WHERE upload_id = 'upload-123';
```

#### Step 3: Upload Completed
```sql
-- When all chunks received and merged
UPDATE uploads 
SET status = 'completed',
    storage_path = '/uploads/upload-123_video.mp4',
    completed_at = NOW()
WHERE upload_id = 'upload-123';
```

#### Step 4: Message Created
```sql
-- File message created in conversation
INSERT INTO messages VALUES (
    'msg-789', 'conv-456', 'user-A', 'user-B',
    'video.mp4', 'file', '/api/upload/files/upload-123_video.mp4',
    'video.mp4', 50000000, 'sent', NULL, NULL, NULL, NOW()
);
```

#### Step 5: Delivery Tracking
```sql
-- If recipient is online
UPDATE messages 
SET delivery_status = 'delivered',
    delivered_at = NOW()
WHERE message_id = 'msg-789';

-- When recipient downloads file
UPDATE messages 
SET downloaded_at = NOW(),
    delivery_status = 'received'
WHERE message_id = 'msg-789' AND recipient_id = 'user-B';

-- When recipient views message
UPDATE messages 
SET read_at = NOW(),
    delivery_status = 'viewed'
WHERE message_id = 'msg-789' AND recipient_id = 'user-B';
```

### Querying File Status

#### Check Upload Progress
```sql
SELECT 
    upload_id,
    file_name,
    total_chunks,
    received_chunks,
    status,
    (LENGTH(received_chunks) - LENGTH(REPLACE(received_chunks, ',', '')) + 1) as chunks_received
FROM uploads 
WHERE upload_id = ?
```

#### Check File Delivery Status
```sql
SELECT 
    message_id,
    file_name,
    file_size,
    delivery_status,
    delivered_at,
    downloaded_at,
    read_at
FROM messages 
WHERE message_id = ? AND message_type = 'file'
```

#### Get All Files in Conversation
```sql
SELECT 
    m.message_id,
    m.file_name,
    m.file_size,
    m.file_url,
    m.delivery_status,
    m.created_at,
    u.username as sender_name
FROM messages m
JOIN users u ON m.sender_id = u.user_id
WHERE m.conversation_id = ? 
  AND m.message_type = 'file'
ORDER BY m.created_at DESC
```

---

## Summary: Complete Flow

1. **Connection Setup:**
   - User A logs in → WebSocket connects → Authenticated
   - User A searches for User B → Finds User B
   - Create/get conversation → Both users join conversation room

2. **File Upload:**
   - User A selects file → Split into chunks
   - Initiate upload → Database creates upload session
   - Upload chunks in parallel → Each chunk stored in database
   - Complete upload → Merge chunks → Final file stored
   - Create message → Database records file message

3. **File Delivery:**
   - If User B online → Status: 'delivered' immediately
   - If User B offline → Status: 'sent', updates when online
   - User B downloads → Status: 'received'
   - User B views → Status: 'viewed'

4. **Database Tracking:**
   - `uploads` table: Upload session progress
   - `upload_chunks` table: Individual chunk storage
   - `messages` table: File message with delivery status
   - Real-time updates via Socket.IO

This system provides complete tracking from upload initiation to file viewing, similar to WhatsApp/Telegram!

