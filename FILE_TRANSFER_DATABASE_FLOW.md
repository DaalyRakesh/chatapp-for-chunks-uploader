# File Transfer Database Flow - How Files Are Tracked

## Current Database Flow When User Sends File to Another User

### Step 1: Upload Initiation
When User A selects a file to send to User B:

1. **Client splits file into chunks** (5MB each)
2. **POST `/api/upload/initiate`** is called
3. **Database Record Created in `uploads` table:**
   ```sql
   INSERT INTO uploads (
     upload_id,           -- Unique upload session ID
     conversation_id,    -- Links to conversation
     sender_id,          -- User A's ID
     file_name,          -- Original filename
     file_size,          -- Total file size
     chunk_size,         -- Size per chunk (5MB)
     total_chunks,       -- Total number of chunks
     status              -- 'uploading'
   )
   ```

### Step 2: Chunk Upload
Each chunk is uploaded individually:

1. **POST `/api/upload/chunk`** for each chunk
2. **Database Record Created in `upload_chunks` table:**
   ```sql
   INSERT INTO upload_chunks (
     chunk_id,           -- Unique chunk ID
     upload_id,          -- Links to upload session
     chunk_index,        -- Chunk sequence number (0, 1, 2...)
     chunk_path,         -- Temporary storage path
     chunk_size          -- Size of this chunk
   )
   ```
3. **`uploads.received_chunks`** is updated with comma-separated chunk indices

### Step 3: Upload Completion
When all chunks are uploaded:

1. **POST `/api/upload/complete`** merges all chunks
2. **File saved** to `server/uploads/` directory
3. **Database Updated:**
   ```sql
   UPDATE uploads SET 
     status = 'completed',
     storage_path = '/path/to/final/file',
     completed_at = NOW()
   ```

### Step 4: Message Creation
When upload completes, a message is created:

1. **Socket.IO event `upload-complete`** is emitted
2. **Database Record Created in `messages` table:**
   ```sql
   INSERT INTO messages (
     message_id,         -- Unique message ID
     conversation_id,   -- Links to conversation
     sender_id,         -- User A's ID
     recipient_id,      -- User B's ID
     message,           -- File name (as text)
     message_type,      -- 'file'
     file_url,          -- URL to download file
     file_name,         -- Original filename
     file_size,         -- File size in bytes
     read_at            -- NULL (not read yet)
   )
   ```

### Step 5: Recipient Notification
When User B receives the file:

1. **Socket.IO broadcasts** `file-message` event to conversation room
2. **If User B is online:** Receives real-time notification
3. **If User B is offline:** Message is stored, will be delivered when they come online

### Step 6: File Receipt Tracking (Current)
Currently tracked via `read_at` field:

- **`read_at = NULL`**: File not viewed yet
- **`read_at = TIMESTAMP`**: File has been viewed/read

**When User B opens the conversation:**
```sql
UPDATE messages SET read_at = NOW() 
WHERE conversation_id = ? AND recipient_id = ? AND read_at IS NULL
```

## Current Limitations

1. **No delivery confirmation**: We don't know if file was successfully delivered to recipient
2. **No download tracking**: We don't know if recipient actually downloaded/viewed the file
3. **No status progression**: Can't track sent → delivered → received → viewed states

## Enhanced Tracking (Recommended)

We should add:
- `delivery_status`: 'sent', 'delivered', 'received', 'viewed'
- `delivered_at`: When file was delivered to recipient's device
- `downloaded_at`: When recipient actually downloaded/accessed the file
- `viewed_at`: When recipient viewed/opened the file

This provides complete tracking similar to WhatsApp/Telegram.

