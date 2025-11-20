// Global state
let socket = null;
let currentUser = null;
let currentConversationId = null;
let currentRecipientId = null;
let typingTimeout = null;
let chunkedUploader = null;
let attachMenuEl = null;
let attachBtnEl = null;
let defaultFileAccept = '';

const describeFileCategory = (file) => {
    if (!file) return 'file';
    if (file.type.startsWith('image/')) return 'photo';
    if (file.type.startsWith('video/')) return 'video';
    if (file.type === 'application/pdf') return 'PDF';
    if (file.type.includes('zip') || /\bzip\b/i.test(file.name)) return 'archive';
    if (/\.docx?$|\.pptx?$|\.xlsx?$|\.txt$/i.test(file.name)) return 'document';
    return 'file';
};

const confirmFileSend = (file) => {
    const recipientName = document.getElementById('chatUserName')?.textContent || 'this user';
    const category = describeFileCategory(file);
    const sizeText = formatFileSize(file.size);
    const message = `Send ${category} "${file.name}" (${sizeText}) to ${recipientName}?`;
    return window.confirm(message);
};

// Initialize chunked uploader
class ChunkedUploader {
    constructor() {
        this.chunkSize = 5 * 1024 * 1024; // 5MB chunks
        this.maxParallel = 3;
        this.retryAttempts = 3;
        this.activeUploads = new Map();
    }

    async uploadFile(file, conversationId, senderId, recipientId) {
        const fileId = this.generateUUID();
        if (!conversationId || !recipientId) {
            throw new Error('No conversation selected');
        }

        const totalChunks = Math.ceil(file.size / this.chunkSize);
        
        const session = {
            fileId,
            file,
            fileName: file.name,
            fileSize: file.size,
            totalChunks,
            uploadedChunks: 0,
            conversationId,
            senderId,
            recipientId
        };
        
        this.activeUploads.set(fileId, session);
        this.showUploadProgress(fileId, session);

        try {
            // Initiate upload - file will be stored in recipient's table (user1 or user2)
            const response = await fetch('/api/user-files/initiate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    fileName: file.name,
                    fileSize: file.size,
                    chunkSize: this.chunkSize,
                    totalChunks,
                    senderId,
                    recipientId
                })
            });

            if (!response.ok) {
                throw new Error('Failed to initiate upload');
            }

            const data = await response.json();
            session.fileId = data.fileId;
            session.recipientTable = data.recipientTable; // user1 or user2

            // Upload chunks in parallel
            await this.uploadChunks(session);

            // Complete upload
            const completeResponse = await fetch('/api/user-files/complete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    fileId: session.fileId,
                    recipientId: recipientId
                })
            });

            if (!completeResponse.ok) {
                throw new Error('Failed to complete upload');
            }

            const completeData = await completeResponse.json();
            
            // Notify via socket
            socket.emit('upload-complete', {
                conversationId,
                fileId: session.fileId,
                fileName: file.name,
                fileUrl: completeData.fileUrl,
                fileSize: file.size,
                senderId,
                recipientId
            });

            this.removeUploadProgress(fileId);
            this.activeUploads.delete(fileId);

        } catch (error) {
            console.error('Upload failed:', error);
            this.updateUploadProgress(fileId, 'error', 'Upload failed');
        }
    }

    async uploadChunks(session) {
        const indices = Array.from({ length: session.totalChunks }, (_, i) => i);
        let nextIndex = 0;
        const workers = [];

        const runWorker = async () => {
            while (nextIndex < indices.length) {
                const idx = nextIndex++;
                await this.uploadChunkWithRetry(session, idx);
            }
        };

        const workerCount = Math.min(this.maxParallel, indices.length);
        for (let i = 0; i < workerCount; i++) {
            workers.push(runWorker());
        }

        await Promise.all(workers);
    }

    async uploadChunkWithRetry(session, chunkIndex) {
        for (let attempt = 1; attempt <= this.retryAttempts; attempt++) {
            try {
                await this.uploadChunk(session, chunkIndex);
                session.uploadedChunks += 1;
                const progress = Math.round((session.uploadedChunks / session.totalChunks) * 100);
                this.updateUploadProgress(session.fileId, 'uploading', `${progress}%`);
                
                // Emit progress via socket
                socket.emit('upload-progress', {
                    conversationId: session.conversationId,
                    fileId: session.fileId,
                    progress,
                    fileName: session.fileName
                });
                return;
            } catch (error) {
                if (attempt === this.retryAttempts) {
                    throw error;
                }
                await this.delay(1000 * attempt);
            }
        }
    }

    async uploadChunk(session, chunkIndex) {
        const start = chunkIndex * this.chunkSize;
        const end = Math.min(session.file.size, start + this.chunkSize);
        const blob = session.file.slice(start, end);

        const formData = new FormData();
        formData.append('fileId', session.fileId);
        formData.append('chunkIndex', chunkIndex);
        formData.append('recipientId', session.recipientId);
        formData.append('chunk', blob);

        const response = await fetch('/api/user-files/chunk', {
            method: 'POST',
            body: formData
        });

        if (!response.ok) {
            throw new Error(`Chunk ${chunkIndex} upload failed`);
        }

        return response.json();
    }

    showUploadProgress(fileId, session) {
        const container = document.getElementById('uploadProgress');
        container.classList.add('show');
        
        const item = document.createElement('div');
        item.className = 'upload-item';
        item.id = `upload-${fileId}`;
        item.innerHTML = `
            <div class="upload-item-name">📎 ${session.fileName} → ${session.recipientTable || 'recipient'}</div>
            <div class="upload-progress-bar">
                <div class="upload-progress-fill" id="progress-fill-${fileId}" style="width: 0%"></div>
            </div>
            <div class="upload-progress-text" id="progress-text-${fileId}">0%</div>
        `;
        container.appendChild(item);
    }

    updateUploadProgress(fileId, status, text) {
        const fill = document.getElementById(`progress-fill-${fileId}`);
        const textEl = document.getElementById(`progress-text-${fileId}`);
        
        if (fill && textEl) {
            if (status === 'uploading') {
                const percent = parseInt(text) || 0;
                fill.style.width = `${percent}%`;
                textEl.textContent = `Uploading... ${percent}%`;
            } else if (status === 'error') {
                fill.style.background = '#e74c3c';
                textEl.textContent = text || 'Error';
            }
        }
    }

    removeUploadProgress(fileId) {
        const item = document.getElementById(`upload-${fileId}`);
        if (item) {
            item.remove();
        }
        
        const container = document.getElementById('uploadProgress');
        if (container.children.length === 0) {
            container.classList.remove('show');
        }
    }

    generateUUID() {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
            const r = Math.random() * 16 | 0;
            const v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        });
    }

    delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    chunkedUploader = new ChunkedUploader();
    setupAttachmentMenu();
    checkAuth();
});

function setupAttachmentMenu() {
    const fileInputEl = document.getElementById('fileInput');
    attachBtnEl = document.getElementById('attachBtn');
    attachMenuEl = document.getElementById('attachMenu');

    if (!fileInputEl || !attachBtnEl || !attachMenuEl) return;
    defaultFileAccept = fileInputEl.getAttribute('accept') || '';

    attachBtnEl.addEventListener('click', (event) => {
        event.stopPropagation();
        attachMenuEl.classList.toggle('show');
    });

    attachMenuEl.querySelectorAll('button[data-accept]').forEach(btn => {
        btn.addEventListener('click', () => {
            const accept = btn.dataset.accept || defaultFileAccept;
            fileInputEl.setAttribute('accept', accept);
            attachMenuEl.classList.remove('show');
            fileInputEl.value = '';
            fileInputEl.click();
        });
    });

    document.addEventListener('click', (event) => {
        if (!attachMenuEl.classList.contains('show')) return;
        if (!attachMenuEl.contains(event.target) && event.target !== attachBtnEl) {
            attachMenuEl.classList.remove('show');
        }
    });
}

// Auth functions
async function handleLogin() {
    const username = document.getElementById('loginUsername').value;
    const password = document.getElementById('loginPassword').value;
    const errorEl = document.getElementById('loginError');

    try {
        const response = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });

        const data = await response.json();

        if (data.success) {
            currentUser = data.user;
            localStorage.setItem('currentUser', JSON.stringify(currentUser));
            initializeApp();
        } else {
            errorEl.textContent = data.error || 'Login failed';
            errorEl.classList.add('show');
        }
    } catch (error) {
        errorEl.textContent = 'Connection error. Please try again.';
        errorEl.classList.add('show');
    }
}

async function handleRegister() {
    const username = document.getElementById('regUsername').value;
    const email = document.getElementById('regEmail').value;
    const displayName = document.getElementById('regDisplayName').value;
    const password = document.getElementById('regPassword').value;
    const errorEl = document.getElementById('registerError');

    try {
        const response = await fetch('/api/auth/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, email, password, displayName })
        });

        const data = await response.json();

        if (data.success) {
            currentUser = data.user;
            localStorage.setItem('currentUser', JSON.stringify(currentUser));
            initializeApp();
        } else {
            errorEl.textContent = data.error || 'Registration failed';
            errorEl.classList.add('show');
        }
    } catch (error) {
        errorEl.textContent = 'Connection error. Please try again.';
        errorEl.classList.add('show');
    }
}

function checkAuth() {
    const savedUser = localStorage.getItem('currentUser');
    if (savedUser) {
        currentUser = JSON.parse(savedUser);
        initializeApp();
    } else {
        document.getElementById('authModal').style.display = 'flex';
    }
}

function logout() {
    localStorage.removeItem('currentUser');
    currentUser = null;
    if (socket) {
        socket.disconnect();
        socket = null;
    }
    location.reload();
}

// Tab switching
document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.auth-form').forEach(f => f.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(`${tab}Form`).classList.add('active');
    });
});

// Initialize app
function initializeApp() {
    document.getElementById('authModal').style.display = 'none';
    document.getElementById('app').style.display = 'flex';
    document.getElementById('currentUsername').textContent = currentUser.displayName || currentUser.username;
    
    initializeSocket();
    loadConversations();
}

// Socket.IO
function initializeSocket() {
    socket = io();

    socket.on('connect', () => {
        socket.emit('authenticate', { userId: currentUser.userId });
    });

    socket.on('authenticated', (data) => {
        if (data.success) {
            console.log('Socket authenticated');
        }
    });

    socket.on('new-message', (data) => {
        if (data.conversationId === currentConversationId) {
            addMessageToUI(data);
        }
        loadConversations(); // Refresh to show new message
    });

    socket.on('file-message', (data) => {
        if (data.conversationId === currentConversationId) {
            addMessageToUI(data);
            // Confirm delivery if we're the recipient
            if (data.recipientId === currentUser.userId) {
                socket.emit('file-delivery-confirm', {
                    messageId: data.messageId,
                    userId: currentUser.userId
                });
            }
        }
        loadConversations();
    });

    socket.on('file-delivered', (data) => {
        // Update UI to show delivery status
        updateMessageDeliveryStatus(data.messageId, 'delivered');
    });

    socket.on('file-received', (data) => {
        // Update UI to show received status
        updateMessageDeliveryStatus(data.messageId, 'received');
    });

    socket.on('message-read', (data) => {
        // Update UI to show read status
        updateMessageDeliveryStatus(data.messageId, 'read');
    });

    socket.on('upload-progress-update', (data) => {
        // Handle upload progress updates
        console.log('Upload progress:', data);
    });

    socket.on('user-typing', (data) => {
        const typingEl = document.getElementById('typingIndicator');
        if (data.userId === currentRecipientId && data.isTyping) {
            typingEl.style.display = 'block';
        } else {
            typingEl.style.display = 'none';
        }
    });

    socket.on('message-notification', (data) => {
        // Show notification if not in current conversation
        if (data.conversationId !== currentConversationId) {
            console.log('New message notification:', data);
        }
    });
}

// User search
async function searchUsers(query) {
    const resultsEl = document.getElementById('searchResults');
    
    if (!query || query.length < 2) {
        resultsEl.classList.remove('show');
        return;
    }

    try {
        const response = await fetch(`/api/auth/search?query=${encodeURIComponent(query)}`);
        const data = await response.json();
        
        resultsEl.innerHTML = '';
        
        if (data.users && data.users.length > 0) {
            data.users.forEach(user => {
                if (user.user_id !== currentUser.userId) {
                    const item = document.createElement('div');
                    item.className = 'search-result-item';
                    item.innerHTML = `<strong>${user.display_name || user.username}</strong><br><small>${user.email}</small>`;
                    item.onclick = () => startConversation(user.user_id, user.display_name || user.username);
                    resultsEl.appendChild(item);
                }
            });
            resultsEl.classList.add('show');
        } else {
            resultsEl.classList.remove('show');
        }
    } catch (error) {
        console.error('Search error:', error);
    }
}

// Conversations
async function loadConversations() {
    try {
        const response = await fetch(`/api/chat/conversations/${currentUser.userId}`);
        const data = await response.json();
        
        const listEl = document.getElementById('conversationsList');
        listEl.innerHTML = '';
        
        if (data.conversations && data.conversations.length > 0) {
            data.conversations.forEach(conv => {
                const item = document.createElement('div');
                item.className = 'conversation-item';
                if (conv.conversation_id === currentConversationId) {
                    item.classList.add('active');
                }
                
                const unreadBadge = conv.unread_count > 0 
                    ? `<span class="unread-badge">${conv.unread_count}</span>` 
                    : '';
                
                item.innerHTML = `
                    <h4>${conv.other_display_name || conv.other_username}${unreadBadge}</h4>
                    <p>${conv.last_message || 'No messages yet'}</p>
                `;
                item.onclick = () => openConversation(conv.conversation_id, conv.other_user_id, conv.other_display_name || conv.other_username);
                listEl.appendChild(item);
            });
        } else {
            listEl.innerHTML = '<p style="color: #999; padding: 1rem;">No conversations yet</p>';
        }
    } catch (error) {
        console.error('Error loading conversations:', error);
    }
}

async function startConversation(userId, userName) {
    try {
        const response = await fetch('/api/chat/conversation', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                user1Id: currentUser.userId,
                user2Id: userId
            })
        });

        const data = await response.json();
        openConversation(data.conversationId, userId, userName);
        document.getElementById('userSearch').value = '';
        document.getElementById('searchResults').classList.remove('show');
    } catch (error) {
        console.error('Error starting conversation:', error);
    }
}

async function openConversation(conversationId, recipientId, recipientName) {
    currentConversationId = conversationId;
    currentRecipientId = recipientId;
    
    // Join socket room
    socket.emit('join-conversation', conversationId);
    
    // Update UI
    document.getElementById('noChatSelected').style.display = 'none';
    document.getElementById('chatContainer').style.display = 'flex';
    document.getElementById('chatUserName').textContent = recipientName;
    
    // Mark as read
    await fetch('/api/chat/messages/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId, userId: currentUser.userId })
    });
    
    loadMessages(conversationId);
    loadConversations();
}

async function loadMessages(conversationId) {
    try {
        const response = await fetch(`/api/chat/messages/${conversationId}`);
        const data = await response.json();
        
        const container = document.getElementById('messagesContainer');
        container.innerHTML = '';
        
        if (data.messages && data.messages.length > 0) {
            data.messages.forEach(msg => {
                addMessageToUI(msg);
            });
        }
        
        scrollToBottom();
    } catch (error) {
        console.error('Error loading messages:', error);
    }
}

function addMessageToUI(msg) {
    if (!msg) return;

    // Normalize payload shape (DB responses use snake_case, socket events camelCase)
    const normalized = {
        messageId: msg.message_id || msg.messageId,
        conversationId: msg.conversation_id || msg.conversationId || currentConversationId,
        senderId: msg.sender_id || msg.senderId,
        recipientId: msg.recipient_id || msg.recipientId,
        message: msg.message || '',
        messageType: msg.message_type || msg.messageType || 'text',
        fileUrl: msg.file_url || msg.fileUrl || '',
        fileName: msg.file_name || msg.fileName || '',
        fileSize: msg.file_size || msg.fileSize || 0,
        deliveryStatus: msg.delivery_status || msg.deliveryStatus || 'sent',
        readAt: msg.read_at || msg.readAt || null,
        createdAt: msg.created_at || msg.createdAt || msg.timestamp || new Date().toISOString()
    };

    const container = document.getElementById('messagesContainer');
    const messageEl = document.createElement('div');
    messageEl.className = `message ${normalized.senderId === currentUser.userId ? 'sent' : 'received'}`;
    if (normalized.messageId) {
        messageEl.id = `msg-${normalized.messageId}`;
    }
    
    let content = '';
    if (normalized.messageType === 'file') {
        const isVideo = normalized.fileName.match(/\.(mp4|avi|mov|webm)$/i);
        const isImage = normalized.fileName.match(/\.(jpg|jpeg|png|gif|webp)$/i);
        
        // Track download when file is accessed
        const fileLink = normalized.fileUrl + (normalized.fileUrl.includes('?') ? '&' : '?') + 'track=true';
        
        content = `
            <div class="file-message">
                <div class="file-info">
                    <span>📎</span>
                    <a href="${fileLink}" target="_blank" class="file-link" 
                       onclick="trackFileDownload('${normalized.messageId}')">${normalized.fileName}</a>
                    <span style="font-size: 0.75rem; color: #999;">${formatFileSize(normalized.fileSize)}</span>
                </div>
                ${isVideo ? `<video controls class="video-preview" src="${normalized.fileUrl}" onplay="trackFileDownload('${normalized.messageId}')"></video>` : ''}
                ${isImage ? `<img class="image-preview" src="${normalized.fileUrl}" alt="${normalized.fileName}" onclick="trackFileDownload('${normalized.messageId}')">` : ''}
            </div>
        `;
    } else {
        content = `<div>${escapeHtml(normalized.message)}</div>`;
    }
    
    const time = new Date(normalized.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    
    // Delivery status indicator (only for sent messages)
    let statusIndicator = '';
    if (normalized.senderId === currentUser.userId) {
        const status = normalized.deliveryStatus || 'sent';
        if (status === 'delivered' || status === 'received' || status === 'viewed') {
            statusIndicator = '<span class="delivery-status">✓✓</span>';
        } else {
            statusIndicator = '<span class="delivery-status">✓</span>';
        }
        if (normalized.readAt) {
            statusIndicator = '<span class="delivery-status read">✓✓</span>';
        }
    }
    
    messageEl.innerHTML = `
        <div class="message-content">
            ${content}
            <div class="message-time">
                ${time}
                ${statusIndicator}
            </div>
        </div>
    `;
    
    container.appendChild(messageEl);
    scrollToBottom();
}

function updateMessageDeliveryStatus(messageId, status) {
    const messageEl = document.getElementById(`msg-${messageId}`);
    if (!messageEl) return;
    
    const timeEl = messageEl.querySelector('.message-time');
    if (timeEl) {
        const existingStatus = timeEl.querySelector('.delivery-status');
        if (existingStatus) {
            if (status === 'delivered' || status === 'received') {
                existingStatus.textContent = '✓✓';
            } else if (status === 'read') {
                existingStatus.textContent = '✓✓';
                existingStatus.classList.add('read');
            }
        }
    }
}

function trackFileDownload(messageId) {
    if (socket && currentUser) {
        socket.emit('file-downloaded', {
            messageId,
            userId: currentUser.userId
        });
    }
}

function scrollToBottom() {
    const container = document.getElementById('messagesContainer');
    container.scrollTop = container.scrollHeight;
}

// Send message
async function sendMessage() {
    const input = document.getElementById('messageInput');
    const message = input.value.trim();
    
    if (!message || !currentConversationId) return;
    
    socket.emit('send-message', {
        conversationId: currentConversationId,
        message,
        senderId: currentUser.userId,
        recipientId: currentRecipientId,
        messageType: 'text'
    });
    
    input.value = '';
    stopTyping();
}

function handleKeyPress(event) {
    if (event.key === 'Enter') {
        sendMessage();
    }
}

function handleTyping() {
    if (!currentConversationId) return;
    
    socket.emit('typing', {
        conversationId: currentConversationId,
        userId: currentUser.userId,
        isTyping: true
    });
    
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => {
        stopTyping();
    }, 1000);
}

function stopTyping() {
    if (!currentConversationId) return;
    
    socket.emit('typing', {
        conversationId: currentConversationId,
        userId: currentUser.userId,
        isTyping: false
    });
}

// File handling
function handleFileSelect(event) {
    const files = Array.from(event.target.files);
    
    if (!currentConversationId || !currentRecipientId) {
        alert('Select a conversation before sharing files.');
        event.target.value = '';
        return;
    }

    files.forEach(file => {
        if (!chunkedUploader) return;
        if (!confirmFileSend(file)) return;
        chunkedUploader.uploadFile(file, currentConversationId, currentUser.userId, currentRecipientId)
            .catch(err => console.error('Upload error:', err));
    });
    
    // Reset input
    event.target.value = '';
}

function formatFileSize(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}




