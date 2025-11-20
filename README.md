# Chat Application with Fast Chunked File Uploader

A real-time 1-to-1 chat application that demonstrates fast file and video sharing using chunked upload technology. This application showcases how large files can be transferred quickly and efficiently between users.

## Features

- **Real-time Messaging**: WebSocket-based instant messaging between users
- **Fast File Sharing**: Chunked upload system for fast file/video transfer
- **User Authentication**: Register and login system
- **Conversation Management**: Create and manage 1-to-1 conversations
- **Typing Indicators**: See when the other person is typing
- **File Preview**: Preview images and videos directly in chat
- **Progress Tracking**: Real-time upload progress for files
- **Resumable Uploads**: Chunk-based system allows for resumable uploads

## Technology Stack

- **Backend**: Node.js, Express, Socket.IO
- **Frontend**: Vanilla JavaScript, HTML5, CSS3
- **Database**: MySQL
- **File Upload**: Multer with chunked upload system

## Installation

1. **Clone or navigate to the project directory**
   ```bash
   cd "application of file uploader"
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Set up environment variables**
   - Copy `.env.example` to `.env`
   - Update database credentials in `.env`:
     ```
     DB_HOST=localhost
     DB_USER=root
     DB_PASSWORD=your_password
     DB_NAME=chat_app
     PORT=3001
     ```

4. **Set up the database**
   ```bash
   npm run setup-db
   ```
   This will create all necessary tables in your MySQL database.

5. **Start the server**
   ```bash
   npm start
   ```
   Or for development with auto-reload:
   ```bash
   npm run dev
   ```

6. **Access the application**
   - Open your browser and go to `http://localhost:3001`
   - Register a new account or login
   - Start chatting!

## How It Works

### Chunked File Upload

1. **File Selection**: User selects a file/video to share
2. **Chunk Splitting**: File is divided into 5MB chunks on the client side
3. **Parallel Upload**: Multiple chunks are uploaded simultaneously (up to 3 parallel)
4. **Progress Tracking**: Real-time progress updates via WebSocket
5. **Chunk Assembly**: Server reassembles chunks into the complete file
6. **Delivery**: File is made available to the recipient immediately

### Database Tracking System

The application tracks file delivery through multiple stages:

1. **Upload Initiation** → Recorded in `uploads` table
   - Tracks upload session, sender, file info, chunk count
   
2. **Chunk Storage** → Recorded in `upload_chunks` table
   - Each chunk stored individually with sequence number
   
3. **Message Creation** → Recorded in `messages` table
   - Links file to conversation with initial status: `'sent'`
   
4. **Delivery Status** → Updated in `messages` table
   - `'sent'` → File uploaded, message created
   - `'delivered'` → File reached recipient's device (if online)
   - `'received'` → Recipient downloaded/accessed the file
   - `'viewed'` → Recipient opened the conversation/message

**Database Fields for Tracking:**
- `delivery_status`: Current delivery state
- `delivered_at`: When file was delivered to recipient
- `downloaded_at`: When recipient accessed the file
- `read_at`: When recipient viewed the message

See `DATABASE_TRACKING_EXPLANATION.md` for detailed flow documentation.

### Real-time Messaging

- Uses Socket.IO for WebSocket connections
- Messages are stored in MySQL database
- Real-time delivery to online users
- Offline message delivery when user comes online

## Project Structure

```
application of file uploader/
├── server/
│   ├── server.js          # Main server file with Socket.IO
│   ├── db.js              # Database connection
│   ├── setup-database.js  # Database schema setup
│   ├── routes/
│   │   ├── auth.js        # Authentication routes
│   │   ├── upload.js      # File upload routes
│   │   └── chat.js        # Chat/conversation routes
│   ├── uploads/           # Final uploaded files
│   └── chunks/            # Temporary chunk storage
├── client/
│   ├── index.html         # Main HTML file
│   ├── style.css          # Styling
│   └── chat.js            # Client-side JavaScript
├── package.json
└── README.md
```

## API Endpoints

### Authentication
- `POST /api/auth/register` - Register new user
- `POST /api/auth/login` - Login user
- `GET /api/auth/user/:userId` - Get user info
- `GET /api/auth/search?query=...` - Search users

### Chat
- `POST /api/chat/conversation` - Create/get conversation
- `GET /api/chat/conversations/:userId` - Get user conversations
- `GET /api/chat/messages/:conversationId` - Get messages
- `POST /api/chat/messages/read` - Mark messages as read

### File Upload
- `POST /api/upload/initiate` - Start chunked upload
- `POST /api/upload/chunk` - Upload a chunk
- `GET /api/upload/status/:uploadId` - Get upload status
- `POST /api/upload/complete` - Complete upload and merge chunks
- `GET /api/upload/files/:filename` - Download file

## Socket.IO Events

### Client → Server
- `authenticate` - Authenticate socket connection
- `join-conversation` - Join conversation room
- `send-message` - Send text message
- `typing` - Typing indicator
- `upload-progress` - Upload progress update
- `upload-complete` - File upload completed
- `mark-read` - Mark message as read

### Server → Client
- `authenticated` - Authentication result
- `new-message` - New text message received
- `file-message` - New file message received
- `user-typing` - User typing indicator
- `upload-progress-update` - Upload progress update
- `message-notification` - New message notification

## Database Schema

- **users**: User accounts
- **conversations**: 1-to-1 conversations
- **messages**: Chat messages (text and file)
- **uploads**: File upload sessions
- **upload_chunks**: Individual file chunks

## Demonstration Points

This application demonstrates:

1. **Fast File Transfer**: Chunked uploads allow for faster file transfer, especially for large videos
2. **Resumable Uploads**: If connection drops, only missing chunks need to be re-uploaded
3. **Parallel Processing**: Multiple chunks uploaded simultaneously for better performance
4. **Real-time Updates**: WebSocket provides instant message and progress updates
5. **Scalable Architecture**: Modular design allows for easy expansion

## Future Enhancements

- Group chats
- Message encryption
- Push notifications
- File compression
- Video transcoding
- Message search
- Media gallery
- Voice messages

## License

ISC
