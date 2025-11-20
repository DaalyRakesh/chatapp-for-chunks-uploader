const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs-extra');
const { v4: uuidv4 } = require('uuid');
const db = require('../db');

const router = express.Router();

const chunksDir = path.join(__dirname, '../chunks');
const uploadsDir = path.join(__dirname, '../uploads');

// Ensure directories exist
fs.ensureDirSync(chunksDir);
fs.ensureDirSync(uploadsDir);

const buildFileUrl = (fileId, fileName) =>
  `/api/user-files/files/${fileId}/${encodeURIComponent(fileName)}`;

function ensureChunkDir(fileId) {
  const dir = path.join(chunksDir, fileId);
  fs.ensureDirSync(dir);
  return dir;
}

// Configure multer for chunk uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const fileId = req.body.fileId;
    if (!fileId) {
      return cb(new Error('Missing fileId for chunk upload'));
    }
    const dir = ensureChunkDir(fileId);
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const fileId = req.body.fileId;
    const chunkIndex = req.body.chunkIndex;
    cb(null, `chunk_${chunkIndex}`);
  }
});

const upload = multer({ storage });

// Helper function to get recipient table name
async function getRecipientTable(recipientId) {
  try {
    const [mappings] = await db.execute(
      'SELECT table_name FROM user_mapping WHERE user_id = ?',
      [recipientId]
    );
    
    if (mappings.length > 0) {
      return mappings[0].table_name; // 'user1' or 'user2'
    }
    
    // Auto-assign if not mapped yet
    const [allMappings] = await db.execute('SELECT table_name FROM user_mapping');
    const existingTables = allMappings.map(m => m.table_name);
    
    let tableName = 'user1';
    if (existingTables.includes('user1')) {
      tableName = 'user2';
    }
    
    // Create mapping
    await db.execute(
      'INSERT INTO user_mapping (user_id, table_name, username) VALUES (?, ?, ?)',
      [recipientId, tableName, 'user_' + recipientId.substring(0, 8)]
    );
    
    return tableName;
  } catch (error) {
    console.error('Error getting recipient table:', error);
    return 'user1'; // Default fallback
  }
}

// Initiate upload - determines which table to use based on recipient
router.post('/initiate', async (req, res) => {
  try {
    const { fileName, fileSize, chunkSize, totalChunks, senderId, recipientId } = req.body;
    
    if (!fileName || !fileSize || !chunkSize || !totalChunks || !senderId || !recipientId) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    
    const fileId = uuidv4();
    
    // Get recipient's table (user1 or user2)
    const recipientTable = await getRecipientTable(recipientId);
    
    const fileUrl = buildFileUrl(fileId, fileName);

    // Create file record in recipient's table
    await db.execute(
      `INSERT INTO ${recipientTable} (
        file_id, sender_id, file_name, file_size, file_url, storage_path,
        total_chunks, received_chunks, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'uploading')`,
      [
        fileId,
        senderId,
        fileName,
        fileSize,
        fileUrl,
        '', // Will be set on completion
        totalChunks
      ]
    );
    
    res.json({ 
      fileId,
      recipientTable, // Return which table is being used
      chunkSize: parseInt(chunkSize),
      totalChunks: parseInt(totalChunks)
    });
  } catch (error) {
    console.error('Error initiating upload:', error);
    res.status(500).json({ error: 'Failed to initiate upload' });
  }
});

// Upload chunk
router.post('/chunk', upload.single('chunk'), async (req, res) => {
  try {
    const { fileId, chunkIndex, recipientId } = req.body;
    
    if (!fileId || chunkIndex === undefined || !req.file || !recipientId) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    
    // Get recipient's table
    const recipientTable = await getRecipientTable(recipientId);
    
    // Verify file exists in recipient's table
    const [files] = await db.execute(
      `SELECT * FROM ${recipientTable} WHERE file_id = ? AND status = 'uploading'`,
      [fileId]
    );
    
    if (files.length === 0) {
      return res.status(404).json({ error: 'File upload not found or not in progress' });
    }
    
    const chunkDir = ensureChunkDir(fileId);
    const chunkFiles = fs.readdirSync(chunkDir).filter(name => name.startsWith('chunk_'));
    const receivedChunks = chunkFiles.length;

    await db.execute(
      `UPDATE ${recipientTable} 
       SET received_chunks = ? 
       WHERE file_id = ?`,
      [receivedChunks, fileId]
    );
    
    res.json({ success: true, chunkIndex: parseInt(chunkIndex, 10), receivedChunks });
  } catch (error) {
    console.error('Error uploading chunk:', error);
    res.status(500).json({ error: 'Failed to upload chunk' });
  }
});

// Get upload status
router.get('/status/:fileId/:recipientId', async (req, res) => {
  try {
    const { fileId, recipientId } = req.params;
    
    const recipientTable = await getRecipientTable(recipientId);
    
    const [files] = await db.execute(
      `SELECT * FROM ${recipientTable} WHERE file_id = ?`,
      [fileId]
    );
    
    if (files.length === 0) {
      return res.status(404).json({ error: 'File not found' });
    }
    
    const file = files[0];
    const chunkDir = path.join(chunksDir, fileId);
    let receivedChunksList = [];
    if (fs.existsSync(chunkDir)) {
      receivedChunksList = fs
        .readdirSync(chunkDir)
        .filter(name => name.startsWith('chunk_'))
        .map(name => parseInt(name.replace('chunk_', ''), 10))
        .sort((a, b) => a - b);
    }
    
    res.json({
      fileId,
      totalChunks: file.total_chunks,
      receivedChunks: receivedChunksList,
      status: file.status,
      progress: Math.round((receivedChunksList.length / file.total_chunks) * 100)
    });
  } catch (error) {
    console.error('Error getting upload status:', error);
    res.status(500).json({ error: 'Failed to get upload status' });
  }
});

// Complete upload - merge chunks and store in recipient's table
router.post('/complete', async (req, res) => {
  try {
    const { fileId, recipientId } = req.body;
    
    if (!fileId || !recipientId) {
      return res.status(400).json({ error: 'Missing fileId or recipientId' });
    }
    
    const recipientTable = await getRecipientTable(recipientId);
    
    // Get file info from recipient's table
    const [files] = await db.execute(
      `SELECT * FROM ${recipientTable} WHERE file_id = ? AND status = 'uploading'`,
      [fileId]
    );
    
    if (files.length === 0) {
      return res.status(404).json({ error: 'File upload not found or already completed' });
    }
    
    const file = files[0];
    const chunkDir = path.join(chunksDir, fileId);
    if (!fs.existsSync(chunkDir)) {
      return res.status(400).json({ error: 'No chunks found for upload' });
    }

    const chunkFiles = fs
      .readdirSync(chunkDir)
      .filter(name => name.startsWith('chunk_'))
      .sort((a, b) => parseInt(a.replace('chunk_', ''), 10) - parseInt(b.replace('chunk_', ''), 10));

    if (chunkFiles.length !== file.total_chunks) {
      return res.status(400).json({
        error: 'Not all chunks uploaded',
        received: chunkFiles.length,
        expected: file.total_chunks
      });
    }

    const finalFileName = `${fileId}_${file.file_name}`;
    const finalPath = path.join(uploadsDir, finalFileName);

    await new Promise((resolve, reject) => {
      const writeStream = fs.createWriteStream(finalPath);

      const writeChunks = async () => {
        try {
          for (const chunkName of chunkFiles) {
            const chunkPath = path.join(chunkDir, chunkName);
            const chunkData = await fs.readFile(chunkPath);
            writeStream.write(chunkData);
          }
          writeStream.end();
        } catch (err) {
          writeStream.destroy(err);
        }
      };

      writeStream.on('finish', resolve);
      writeStream.on('error', reject);
      writeChunks();
    });

    // Clean up chunk directory
    fs.removeSync(chunkDir);

    // Update file record in recipient's table
    const fileUrl = buildFileUrl(fileId, file.file_name);

    await db.execute(
      `UPDATE ${recipientTable} 
       SET status = 'completed', 
           storage_path = ?,
           file_url = ?,
           completed_at = NOW() 
       WHERE file_id = ?`,
      [finalPath, fileUrl, fileId]
    );
    
    const [storedRows] = await db.execute(
      `SELECT file_id, sender_id, file_name, file_size, file_url, status, uploaded_at, completed_at 
       FROM ${recipientTable} 
       WHERE file_id = ?`,
      [fileId]
    );

    const storedFile = storedRows[0];
    if (!storedFile) {
      return res.status(500).json({ error: 'File not recorded in database after completion' });
    }
    
    res.json({
      success: true,
      fileId,
      fileName: file.file_name,
      fileSize: file.file_size,
      fileUrl,
      storagePath: finalPath,
      recipientTable,
      storedRecord: storedFile
    });
  } catch (error) {
    console.error('Error completing upload:', error);
    res.status(500).json({ error: 'Failed to complete upload' });
  }
});

// Serve uploaded files
router.get('/files/:fileId/:fileName', (req, res) => {
  const { fileId, fileName } = req.params;
  const filePath = path.join(uploadsDir, `${fileId}_${fileName}`);
  
  if (fs.existsSync(filePath)) {
    res.sendFile(path.resolve(filePath));
  } else {
    res.status(404).json({ error: 'File not found' });
  }
});

// Legacy route support (old URLs missing /files prefix)
router.get('/:fileId/:fileName', (req, res, next) => {
  const { fileId, fileName } = req.params;

  // Avoid clashing with other routes such as /status, /file, /user, /files
  const legacyIdPattern = /^[0-9a-fA-F-]{36}$/;
  if (fileId === 'files' || fileId === 'status' || fileId === 'file' || fileId === 'user' || !legacyIdPattern.test(fileId)) {
    return next();
  }

  const filePath = path.join(uploadsDir, `${fileId}_${fileName}`);
  if (fs.existsSync(filePath)) {
    res.sendFile(path.resolve(filePath));
  } else {
    res.status(404).json({ error: 'File not found' });
  }
});

// Get all files for a user (from their table)
router.get('/user/:userId/files', async (req, res) => {
  try {
    const { userId } = req.params;
    
    const recipientTable = await getRecipientTable(userId);
    
    const [files] = await db.execute(
      `SELECT file_id, sender_id, file_name, file_size, file_url, 
              status, uploaded_at, completed_at, downloaded_at, viewed_at
       FROM ${recipientTable} 
       WHERE sender_id != ? 
       ORDER BY uploaded_at DESC`,
      [userId] // Files received by this user (sent by others)
    );
    
    res.json({ files, table: recipientTable });
  } catch (error) {
    console.error('Error getting user files:', error);
    res.status(500).json({ error: 'Failed to get user files' });
  }
});

// Mark file as downloaded
router.post('/file/:fileId/downloaded', async (req, res) => {
  try {
    const { fileId } = req.params;
    const { userId } = req.body;
    
    const recipientTable = await getRecipientTable(userId);
    
    await db.execute(
      `UPDATE ${recipientTable} 
       SET downloaded_at = NOW() 
       WHERE file_id = ?`,
      [fileId]
    );
    
    res.json({ success: true });
  } catch (error) {
    console.error('Error marking file as downloaded:', error);
    res.status(500).json({ error: 'Failed to mark file as downloaded' });
  }
});

// Mark file as viewed
router.post('/file/:fileId/viewed', async (req, res) => {
  try {
    const { fileId } = req.params;
    const { userId } = req.body;
    
    const recipientTable = await getRecipientTable(userId);
    
    await db.execute(
      `UPDATE ${recipientTable} 
       SET viewed_at = NOW() 
       WHERE file_id = ?`,
      [fileId]
    );
    
    res.json({ success: true });
  } catch (error) {
    console.error('Error marking file as viewed:', error);
    res.status(500).json({ error: 'Failed to mark file as viewed' });
  }
});

module.exports = router;

