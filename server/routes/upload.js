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

// Configure multer for chunk uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, chunksDir);
  },
  filename: (req, file, cb) => {
    const uploadId = req.body.uploadId;
    const chunkIndex = req.body.chunkIndex;
    cb(null, `${uploadId}_chunk_${chunkIndex}`);
  }
});

const upload = multer({ storage });

// Initiate upload
router.post('/initiate', async (req, res) => {
  try {
    const { fileName, fileSize, chunkSize, totalChunks, senderId, conversationId } = req.body;
    
    if (!fileName || !fileSize || !chunkSize || !totalChunks || !senderId) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    
    const uploadId = uuidv4();
    
    // Create upload record
    await db.execute(
      `INSERT INTO uploads (upload_id, conversation_id, sender_id, file_name, file_size, chunk_size, total_chunks, status) 
       VALUES (?, ?, ?, ?, ?, ?, ?, 'uploading')`,
      [uploadId, conversationId || null, senderId, fileName, fileSize, chunkSize, totalChunks]
    );
    
    res.json({ 
      uploadId, 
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
    const { uploadId, chunkIndex } = req.body;
    
    if (!uploadId || chunkIndex === undefined || !req.file) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    
    // Verify upload exists
    const [uploads] = await db.execute(
      'SELECT * FROM uploads WHERE upload_id = ? AND status = "uploading"',
      [uploadId]
    );
    
    if (uploads.length === 0) {
      return res.status(404).json({ error: 'Upload not found or not in progress' });
    }
    
    const chunkId = uuidv4();
    const chunkPath = req.file.path;
    
    // Save chunk info
    await db.execute(
      `INSERT INTO upload_chunks (chunk_id, upload_id, chunk_index, chunk_path, chunk_size) 
       VALUES (?, ?, ?, ?, ?)`,
      [chunkId, uploadId, chunkIndex, chunkPath, req.file.size]
    );
    
    // Update received chunks in uploads table
    const [upload] = uploads;
    const receivedChunks = upload.received_chunks 
      ? upload.received_chunks.split(',').map(Number)
      : [];
    receivedChunks.push(parseInt(chunkIndex));
    receivedChunks.sort((a, b) => a - b);
    
    await db.execute(
      'UPDATE uploads SET received_chunks = ? WHERE upload_id = ?',
      [receivedChunks.join(','), uploadId]
    );
    
    res.json({ success: true, chunkIndex: parseInt(chunkIndex) });
  } catch (error) {
    console.error('Error uploading chunk:', error);
    res.status(500).json({ error: 'Failed to upload chunk' });
  }
});

// Get upload status
router.get('/status/:uploadId', async (req, res) => {
  try {
    const { uploadId } = req.params;
    
    const [uploads] = await db.execute(
      'SELECT * FROM uploads WHERE upload_id = ?',
      [uploadId]
    );
    
    if (uploads.length === 0) {
      return res.status(404).json({ error: 'Upload not found' });
    }
    
    const upload = uploads[0];
    const receivedChunks = upload.received_chunks 
      ? upload.received_chunks.split(',').map(Number)
      : [];
    
    res.json({
      uploadId,
      totalChunks: upload.total_chunks,
      receivedChunks,
      status: upload.status,
      progress: Math.round((receivedChunks.length / upload.total_chunks) * 100)
    });
  } catch (error) {
    console.error('Error getting upload status:', error);
    res.status(500).json({ error: 'Failed to get upload status' });
  }
});

// Complete upload - merge chunks
router.post('/complete', async (req, res) => {
  try {
    const { uploadId } = req.body;
    
    if (!uploadId) {
      return res.status(400).json({ error: 'Missing uploadId' });
    }
    
    // Get upload info
    const [uploads] = await db.execute(
      'SELECT * FROM uploads WHERE upload_id = ? AND status = "uploading"',
      [uploadId]
    );
    
    if (uploads.length === 0) {
      return res.status(404).json({ error: 'Upload not found or already completed' });
    }
    
    const upload = uploads[0];
    
    // Get all chunks
    const [chunks] = await db.execute(
      'SELECT * FROM upload_chunks WHERE upload_id = ? ORDER BY chunk_index',
      [uploadId]
    );
    
    if (chunks.length !== upload.total_chunks) {
      return res.status(400).json({ 
        error: 'Not all chunks uploaded', 
        received: chunks.length, 
        expected: upload.total_chunks 
      });
    }
    
    // Merge chunks into final file
    const finalFileName = `${uploadId}_${upload.file_name}`;
    const finalPath = path.join(uploadsDir, finalFileName);
    const writeStream = fs.createWriteStream(finalPath);
    
    for (const chunk of chunks) {
      if (fs.existsSync(chunk.chunk_path)) {
        const chunkData = fs.readFileSync(chunk.chunk_path);
        writeStream.write(chunkData);
      }
    }
    
    writeStream.end();
    
    // Wait for write to complete
    await new Promise((resolve, reject) => {
      writeStream.on('finish', resolve);
      writeStream.on('error', reject);
    });
    
    // Clean up chunk files
    for (const chunk of chunks) {
      if (fs.existsSync(chunk.chunk_path)) {
        fs.unlinkSync(chunk.chunk_path);
      }
    }
    
    // Update upload status
    await db.execute(
      'UPDATE uploads SET status = "completed", storage_path = ?, completed_at = NOW() WHERE upload_id = ?',
      [finalPath, uploadId]
    );
    
    // Generate file URL (relative to server)
    const fileUrl = `/api/files/${finalFileName}`;
    
    res.json({
      success: true,
      uploadId,
      fileName: upload.file_name,
      fileSize: upload.file_size,
      fileUrl,
      storagePath: finalPath
    });
  } catch (error) {
    console.error('Error completing upload:', error);
    res.status(500).json({ error: 'Failed to complete upload' });
  }
});

// Serve uploaded files
router.get('/files/:filename', (req, res) => {
  const filename = req.params.filename;
  const filePath = path.join(uploadsDir, filename);
  
  if (fs.existsSync(filePath)) {
    res.sendFile(filePath);
  } else {
    res.status(404).json({ error: 'File not found' });
  }
});

module.exports = router;


