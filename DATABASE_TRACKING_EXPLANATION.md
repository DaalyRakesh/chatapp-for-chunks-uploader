# Database Tracking: How File Delivery is Monitored

## Complete File Transfer Flow with Database Tracking

### 1. **File Upload Initiation** → `uploads` Table
```sql
INSERT INTO uploads (
  upload_id,          -- Unique session ID
  conversation_id,   -- Links to chat
  sender_id,          -- User A
  file_name,         -- "video.mp4"
  file_size,         -- 50MB
  chunk_size,        -- 5MB
  total_chunks,      -- 10 chunks
  status             -- 'uploading'
)
```

**Database knows:**
- Who is sending (sender_id)
- What file (file_name, file_size)
- Which conversation (conversation_id)
- Upload progress (status)

### 2. **Chunk Upload** → `upload_chunks` Table
```sql
INSERT INTO upload_chunks (
  chunk_id,          -- Unique chunk ID
  upload_id,         -- Links to upload session
  chunk_index,       -- 0, 1, 2, 3... (sequence)
  chunk_path,        -- Temporary storage
  chunk_size         -- Size of this chunk
)
```

**Database tracks:**
- Each chunk individually
- Upload sequence (chunk_index)
- Total chunks received vs. expected

### 3. **Upload Completion** → `uploads` Table Updated
```sql
UPDATE uploads SET 
  status = 'completed',
  storage_path = '/uploads/video.mp4',
  completed_at = NOW()
WHERE upload_id = ?
```

**Database knows:**
- File is ready
- Where it's stored
- When it was completed

### 4. **Message Creation** → `messages` Table
```sql
INSERT INTO messages (
  message_id,         -- Unique message ID
  conversation_id,    -- Links to conversation
  sender_id,          -- User A
  recipient_id,       -- User B
  message,            -- "video.mp4" (filename)
  message_type,       -- 'file'
  file_url,           -- '/api/upload/files/video.mp4'
  file_name,          -- "video.mp4"
  file_size,          -- 50MB
  delivery_status,    -- 'sent' (initial status)
  delivered_at,       -- NULL (not delivered yet)
  downloaded_at,      -- NULL (not downloaded yet)
  read_at             -- NULL (not read yet)
)
```

**Database tracks:**
- Message exists
- File is linked to message
- Initial status: 'sent'

### 5. **Delivery Tracking** → `messages` Table Updated

#### A. **If Recipient is Online:**
```sql
UPDATE messages SET 
  delivery_status = 'delivered',
  delivered_at = NOW()
WHERE message_id = ?
```
**Status:** 'sent' → 'delivered'
**Database knows:** File reached recipient's device

#### B. **If Recipient is Offline:**
- Status remains 'sent'
- `delivered_at` stays NULL
- When recipient comes online, status updates to 'delivered'

### 6. **File Download/View** → `messages` Table Updated
When User B clicks/downloads the file:
```sql
UPDATE messages SET 
  downloaded_at = NOW(),
  delivery_status = 'received'
WHERE message_id = ? AND recipient_id = ?
```
**Status:** 'delivered' → 'received'
**Database knows:** Recipient accessed the file

### 7. **Message Read** → `messages` Table Updated
When User B opens the conversation:
```sql
UPDATE messages SET 
  read_at = NOW(),
  delivery_status = 'viewed'
WHERE message_id = ? AND recipient_id = ?
```
**Status:** 'received' → 'viewed'
**Database knows:** Recipient saw the message

## Delivery Status Progression

```
'sent' → 'delivered' → 'received' → 'viewed'
  ↓         ↓            ↓           ↓
File    Reached      User B      User B
sent    recipient's  downloaded   opened
        device       the file     message
```

## How to Query File Delivery Status

### Check if file was delivered:
```sql
SELECT delivery_status, delivered_at 
FROM messages 
WHERE message_id = ? AND message_type = 'file'
```

### Check if file was downloaded:
```sql
SELECT downloaded_at, delivery_status 
FROM messages 
WHERE message_id = ? AND message_type = 'file'
```

### Check if file was viewed:
```sql
SELECT read_at, delivery_status 
FROM messages 
WHERE message_id = ? AND message_type = 'file'
```

### Get all file messages with full status:
```sql
SELECT 
  message_id,
  file_name,
  file_size,
  delivery_status,
  delivered_at,
  downloaded_at,
  read_at,
  created_at
FROM messages 
WHERE conversation_id = ? 
  AND message_type = 'file'
ORDER BY created_at DESC
```

## Real-time Status Updates via Socket.IO

1. **Sender uploads file** → Status: 'sent'
2. **Recipient receives notification** → Status: 'delivered' (if online)
3. **Recipient downloads file** → Status: 'received'
4. **Recipient opens conversation** → Status: 'viewed'

Each status change is:
- Saved to database
- Broadcasted to sender via Socket.IO
- Displayed in UI (✓ = sent, ✓✓ = delivered, ✓✓ blue = read)

## Benefits of This Tracking System

1. **Sender knows delivery status** - Can see if file reached recipient
2. **Download confirmation** - Knows if recipient actually accessed file
3. **Read receipts** - Knows if recipient viewed the message
4. **Offline support** - Tracks delivery when recipient comes online
5. **Analytics** - Can analyze file transfer success rates
6. **User experience** - Similar to WhatsApp/Telegram delivery indicators

