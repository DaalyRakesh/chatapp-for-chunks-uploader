const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const path = require('path');
const multer = require('multer');
const fs = require('fs-extra');
const { v4: uuidv4 } = require('uuid');
require('dotenv').config();

const db = require('./db');
const authRoutes = require('./routes/auth');
const uploadRoutes = require('./routes/upload');
const chatRoutes = require('./routes/chat');
const userFileUploadRoutes = require('./routes/user-file-upload');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

const PORT = process.env.PORT || 3001;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '../client')));

// Create necessary directories
const uploadsDir = path.join(__dirname, 'uploads');
const chunksDir = path.join(__dirname, 'chunks');
fs.ensureDirSync(uploadsDir);
fs.ensureDirSync(chunksDir);

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/user-files', userFileUploadRoutes);

// Store active upload sessions
const uploadSessions = new Map();
// Store active users and their socket connections
const activeUsers = new Map(); // userId -> socketId
const socketToUser = new Map(); // socketId -> userId

// Socket.IO connection handling
io.on('connection', (socket) => {
  console.log('User connected:', socket.id);

  // User authentication via socket
  socket.on('authenticate', async (data) => {
    try {
      const { userId, token } = data;
      // In a real app, verify JWT token here
      socketToUser.set(socket.id, userId);
      activeUsers.set(userId, socket.id);
      
      socket.emit('authenticated', { success: true, userId });
      console.log(`User ${userId} authenticated on socket ${socket.id}`);
    } catch (error) {
      socket.emit('authenticated', { success: false, error: error.message });
    }
  });

  // Join conversation room
  socket.on('join-conversation', (conversationId) => {
    socket.join(`conversation-${conversationId}`);
    console.log(`Socket ${socket.id} joined conversation ${conversationId}`);
  });

  // Leave conversation room
  socket.on('leave-conversation', (conversationId) => {
    socket.leave(`conversation-${conversationId}`);
    console.log(`Socket ${socket.id} left conversation ${conversationId}`);
  });

  // Send message
  socket.on('send-message', async (data) => {
    try {
      const { conversationId, message, senderId, recipientId, messageType } = data;
      
      // Save message to database
      const messageId = uuidv4();
      await db.execute(
        `INSERT INTO messages (message_id, conversation_id, sender_id, recipient_id, message, message_type, created_at) 
         VALUES (?, ?, ?, ?, ?, ?, NOW())`,
        [messageId, conversationId, senderId, recipientId, message, messageType || 'text']
      );

      // Emit to conversation room
      io.to(`conversation-${conversationId}`).emit('new-message', {
        messageId,
        conversationId,
        senderId,
        recipientId,
        message,
        messageType: messageType || 'text',
        timestamp: new Date().toISOString()
      });

      // Notify recipient if online
      const recipientSocketId = activeUsers.get(recipientId);
      if (recipientSocketId) {
        io.to(recipientSocketId).emit('message-notification', {
          conversationId,
          senderId,
          message: message.substring(0, 50) + '...'
        });
      }
    } catch (error) {
      console.error('Error sending message:', error);
      socket.emit('message-error', { error: 'Failed to send message' });
    }
  });

  // Typing indicator
  socket.on('typing', (data) => {
    const { conversationId, userId, isTyping } = data;
    socket.to(`conversation-${conversationId}`).emit('user-typing', {
      userId,
      isTyping
    });
  });

  // File upload progress
  socket.on('upload-progress', (data) => {
    const { conversationId, uploadId, progress, fileName } = data;
    io.to(`conversation-${conversationId}`).emit('upload-progress-update', {
      uploadId,
      progress,
      fileName
    });
  });

  // File upload complete (using user1/user2 tables)
  socket.on('upload-complete', async (data) => {
    try {
      const { conversationId, fileId, fileName, fileUrl, fileSize, senderId, recipientId } = data;
      
      // File is already stored in recipient's table (user1 or user2)
      // Also persist a chat message record so history loads after refresh
      const recipientSocketId = activeUsers.get(recipientId);
      const deliveryStatus = recipientSocketId ? 'delivered' : 'sent';
      const deliveredAt = recipientSocketId ? new Date() : null;
      const messageId = uuidv4();
      const createdAt = new Date();

      await db.execute(
        `INSERT INTO messages (
            message_id, conversation_id, sender_id, recipient_id,
            message, message_type, file_url, file_name, file_size,
            delivery_status, delivered_at, created_at
         ) VALUES (?, ?, ?, ?, ?, 'file', ?, ?, ?, ?, ?, ?)` ,
        [
          messageId,
          conversationId,
          senderId,
          recipientId,
          fileName,
          fileUrl,
          fileName,
          fileSize,
          deliveryStatus,
          deliveredAt,
          createdAt
        ]
      );
      
      // Notify conversation participants
      io.to(`conversation-${conversationId}`).emit('file-message', {
        messageId,
        fileId,
        conversationId,
        senderId,
        recipientId,
        message: fileName,
        fileName,
        fileUrl,
        fileSize,
        messageType: 'file',
        deliveryStatus,
        deliveredAt,
        createdAt: createdAt.toISOString()
      });

      // If recipient is online, notify them
      if (recipientSocketId) {
        io.to(recipientSocketId).emit('file-received', {
          messageId,
          fileId,
          conversationId,
          fileName,
          fileUrl,
          fileSize,
          senderId
        });
      }
    } catch (error) {
      console.error('Error handling upload complete:', error);
    }
  });

  // File delivery confirmation (when recipient receives the message)
  socket.on('file-delivery-confirm', async (data) => {
    try {
      const { messageId, userId } = data;
      
      // Update delivery status to 'delivered' if not already
      const [messages] = await db.execute(
        'SELECT delivery_status FROM messages WHERE message_id = ? AND recipient_id = ?',
        [messageId, userId]
      );

      if (messages.length > 0 && messages[0].delivery_status === 'sent') {
        await db.execute(
          'UPDATE messages SET delivery_status = ?, delivered_at = NOW() WHERE message_id = ?',
          ['delivered', messageId]
        );

        // Notify sender
        const [msgData] = await db.execute(
          'SELECT sender_id, conversation_id FROM messages WHERE message_id = ?',
          [messageId]
        );

        if (msgData.length > 0) {
          const senderSocketId = activeUsers.get(msgData[0].sender_id);
          if (senderSocketId) {
            io.to(senderSocketId).emit('file-delivered', {
              messageId,
              conversationId: msgData[0].conversation_id,
              deliveredAt: new Date().toISOString()
            });
          }
        }
      }
    } catch (error) {
      console.error('Error confirming file delivery:', error);
    }
  });

  // File download/view tracking
  socket.on('file-downloaded', async (data) => {
    try {
      const { messageId, userId } = data;
      
      // Update downloaded_at timestamp
      await db.execute(
        'UPDATE messages SET downloaded_at = NOW(), delivery_status = CASE WHEN delivery_status = "delivered" THEN "received" ELSE delivery_status END WHERE message_id = ? AND recipient_id = ?',
        [messageId, userId]
      );

      // Notify sender
      const [msgData] = await db.execute(
        'SELECT sender_id, conversation_id FROM messages WHERE message_id = ?',
        [messageId]
      );

      if (msgData.length > 0) {
        const senderSocketId = activeUsers.get(msgData[0].sender_id);
        if (senderSocketId) {
          io.to(senderSocketId).emit('file-received', {
            messageId,
            conversationId: msgData[0].conversation_id,
            receivedAt: new Date().toISOString()
          });
        }
      }
    } catch (error) {
      console.error('Error tracking file download:', error);
    }
  });

  // Mark message as read
  socket.on('mark-read', async (data) => {
    try {
      const { messageId, userId } = data;
      
      // Update read status and delivery status to 'viewed'
      await db.execute(
        `UPDATE messages 
         SET read_at = NOW(), 
             delivery_status = CASE 
               WHEN message_type = 'file' AND downloaded_at IS NULL THEN 'viewed'
               WHEN message_type = 'file' THEN 'viewed'
               ELSE delivery_status
             END
         WHERE message_id = ? AND recipient_id = ?`,
        [messageId, userId]
      );
      
      // Notify sender that message was read
      const [msgData] = await db.execute(
        'SELECT sender_id, conversation_id FROM messages WHERE message_id = ?',
        [messageId]
      );

      if (msgData.length > 0) {
        const senderSocketId = activeUsers.get(msgData[0].sender_id);
        if (senderSocketId) {
          io.to(senderSocketId).emit('message-read', {
            messageId,
            conversationId: msgData[0].conversation_id,
            readAt: new Date().toISOString()
          });
        }
      }
      
      socket.emit('read-confirmed', { messageId });
    } catch (error) {
      console.error('Error marking message as read:', error);
    }
  });

  // Disconnect handling
  socket.on('disconnect', () => {
    const userId = socketToUser.get(socket.id);
    if (userId) {
      activeUsers.delete(userId);
      socketToUser.delete(socket.id);
      console.log(`User ${userId} disconnected`);
    }
    console.log('User disconnected:', socket.id);
  });
});

// Make uploadSessions available to routes
app.set('uploadSessions', uploadSessions);
app.set('io', io);

server.listen(PORT, () => {
  console.log(`🚀 Chat server running on port ${PORT}`);
  console.log(`📱 Frontend available at http://localhost:${PORT}`);
});


