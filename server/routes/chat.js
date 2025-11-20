const express = require('express');
const { v4: uuidv4 } = require('uuid');
const db = require('../db');

const router = express.Router();

function normalizeFileUrl(fileUrl) {
  if (!fileUrl) return fileUrl;
  if (fileUrl.includes('/api/user-files/files/')) {
    return fileUrl;
  }
  const parts = fileUrl.split('/').filter(Boolean);
  // expect structure api/user-files/<fileId>/<fileName...>
  const idx = parts.findIndex(part => part === 'user-files');
  if (idx !== -1 && parts[idx + 1]) {
    const fileId = parts[idx + 1];
    const fileName = parts.slice(idx + 2).join('/');
    if (fileId && fileName) {
      return `/api/user-files/files/${fileId}/${fileName}`;
    }
  }
  return fileUrl;
}

// Create or get conversation
router.post('/conversation', async (req, res) => {
  try {
    const { user1Id, user2Id } = req.body;
    
    if (!user1Id || !user2Id) {
      return res.status(400).json({ error: 'Both user IDs are required' });
    }
    
    // Check if conversation exists
    const [existing] = await db.execute(
      `SELECT conversation_id FROM conversations 
       WHERE (user1_id = ? AND user2_id = ?) OR (user1_id = ? AND user2_id = ?)`,
      [user1Id, user2Id, user2Id, user1Id]
    );
    
    if (existing.length > 0) {
      return res.json({ conversationId: existing[0].conversation_id });
    }
    
    // Create new conversation
    const conversationId = uuidv4();
    await db.execute(
      'INSERT INTO conversations (conversation_id, user1_id, user2_id) VALUES (?, ?, ?)',
      [conversationId, user1Id, user2Id]
    );
    
    res.json({ conversationId });
  } catch (error) {
    console.error('Error creating conversation:', error);
    res.status(500).json({ error: 'Failed to create conversation' });
  }
});

// Get user conversations
router.get('/conversations/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    
    const [conversations] = await db.execute(
      `SELECT c.conversation_id, c.user1_id, c.user2_id, c.updated_at,
              u1.user_id as other_user_id, u1.username as other_username, 
              u1.display_name as other_display_name, u1.avatar_url as other_avatar,
              (SELECT message FROM messages WHERE conversation_id = c.conversation_id ORDER BY created_at DESC LIMIT 1) as last_message,
              (SELECT message_type FROM messages WHERE conversation_id = c.conversation_id ORDER BY created_at DESC LIMIT 1) as last_message_type,
              (SELECT created_at FROM messages WHERE conversation_id = c.conversation_id ORDER BY created_at DESC LIMIT 1) as last_message_time,
              (SELECT COUNT(*) FROM messages WHERE conversation_id = c.conversation_id AND recipient_id = ? AND read_at IS NULL) as unread_count
       FROM conversations c
       LEFT JOIN users u1 ON (c.user1_id = ? AND c.user2_id = u1.user_id) OR (c.user2_id = ? AND c.user1_id = u1.user_id)
       WHERE c.user1_id = ? OR c.user2_id = ?
       ORDER BY c.updated_at DESC`,
      [userId, userId, userId, userId, userId]
    );
    
    res.json({ conversations });
  } catch (error) {
    console.error('Error getting conversations:', error);
    res.status(500).json({ error: 'Failed to get conversations' });
  }
});

// Get messages for a conversation
router.get('/messages/:conversationId', async (req, res) => {
  try {
    const { conversationId } = req.params;
    const limitRaw = req.query.limit;
    const offsetRaw = req.query.offset;

    const pageSize = Number.isFinite(Number(limitRaw)) ? parseInt(limitRaw, 10) : 50;
    const pageOffset = Number.isFinite(Number(offsetRaw)) ? parseInt(offsetRaw, 10) : 0;
    
    const [messages] = await db.execute(
      `SELECT message_id, conversation_id, sender_id, recipient_id, message, 
              message_type, file_url, file_name, file_size, 
              delivery_status, delivered_at, downloaded_at, read_at, created_at
       FROM messages 
       WHERE conversation_id = ?
       ORDER BY created_at DESC
       LIMIT ? OFFSET ?`,
      [conversationId, pageSize, pageOffset]
    );

    const fixPromises = [];
    messages.forEach(msg => {
      if (msg.message_type === 'file' && msg.file_url) {
        const normalized = normalizeFileUrl(msg.file_url);
        if (normalized !== msg.file_url) {
          msg.file_url = normalized;
          fixPromises.push(
            db.execute('UPDATE messages SET file_url = ? WHERE message_id = ?', [
              normalized,
              msg.message_id
            ])
          );
        }
      }
    });
    if (fixPromises.length) {
      Promise.allSettled(fixPromises).catch(() => {});
    }
    
    // Reverse to get chronological order
    messages.reverse();
    
    res.json({ messages });
  } catch (error) {
    console.error('Error getting messages:', error);
    res.status(500).json({ error: 'Failed to get messages' });
  }
});

// Mark messages as read
router.post('/messages/read', async (req, res) => {
  try {
    const { conversationId, userId } = req.body;
    
    if (!conversationId || !userId) {
      return res.status(400).json({ error: 'Conversation ID and user ID are required' });
    }
    
    await db.execute(
      'UPDATE messages SET read_at = NOW() WHERE conversation_id = ? AND recipient_id = ? AND read_at IS NULL',
      [conversationId, userId]
    );
    
    res.json({ success: true });
  } catch (error) {
    console.error('Error marking messages as read:', error);
    res.status(500).json({ error: 'Failed to mark messages as read' });
  }
});

module.exports = router;


