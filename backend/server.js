import 'dotenv/config';
import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { google } from 'googleapis';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: process.env.APP_ORIGIN || true, methods: ['GET', 'POST'] }
});
const port = Number(process.env.PORT || 4000);
const upload = multer({ dest: path.join(__dirname, 'uploads') });
const dbPath = path.join(__dirname, 'data', 'meetings.json');
const publicDir = path.join(__dirname, '..');

app.use(cors({ origin: process.env.APP_ORIGIN || true }));
app.use(express.json());
app.use(express.static(publicDir));

function readDb() {
  try { return JSON.parse(fs.readFileSync(dbPath, 'utf8')); }
  catch { return []; }
}

function writeDb(data) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.writeFileSync(dbPath, JSON.stringify(data, null, 2));
}

function saveMeeting(record) {
  const meetings = readDb();
  const index = meetings.findIndex(item => item.id === record.id);
  if (index >= 0) meetings[index] = { ...meetings[index], ...record };
  else meetings.unshift(record);
  writeDb(meetings.slice(0, 500));
  return index >= 0 ? meetings[index] : record;
}

function getDriveClient() {
  const required = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN', 'GOOGLE_DRIVE_FOLDER_ID'];
  const missing = required.filter(key => !process.env[key]);
  if (missing.length) {
    throw new Error(`Missing Google Drive env variables: ${missing.join(', ')}`);
  }

  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
  oauth2Client.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN });
  return google.drive({ version: 'v3', auth: oauth2Client });
}

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'SAMORAY Meet Backend', socket: true });
});

app.get('/api/config', (req, res) => {
  const iceServers = [{ urls: process.env.STUN_URL || 'stun:stun.l.google.com:19302' }];
  if (process.env.TURN_URL && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
    iceServers.push({
      urls: process.env.TURN_URL,
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_CREDENTIAL
    });
  }
  res.json({ iceServers });
});

app.get('/api/meetings', (req, res) => {
  res.json(readDb());
});

app.post('/api/recordings/upload', upload.single('recording'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'recording file is required' });

  const roomId = req.body.roomId || 'SM-ROOM';
  const meetingId = req.body.meetingId || `${roomId}-${Date.now()}`;
  const originalName = req.file.originalname || `samoray-meet-${roomId}.webm`;
  const tempPath = req.file.path;

  try {
    const drive = getDriveClient();
    const response = await drive.files.create({
      requestBody: {
        name: originalName,
        parents: [process.env.GOOGLE_DRIVE_FOLDER_ID]
      },
      media: {
        mimeType: req.file.mimetype || 'video/webm',
        body: fs.createReadStream(tempPath)
      },
      fields: 'id, name, webViewLink, webContentLink'
    });

    const file = response.data;
    const record = saveMeeting({
      id: meetingId,
      roomId,
      createdAt: new Date().toISOString(),
      duration: req.body.duration || '00:00',
      participants: Number(req.body.participants || 1),
      recordingStatus: 'تم التسجيل',
      uploadStatus: 'تم الرفع إلى Google Drive',
      fileName: file.name,
      driveFileId: file.id,
      driveUrl: file.webViewLink,
      webContentLink: file.webContentLink
    });

    fs.rmSync(tempPath, { force: true });
    res.json({ ok: true, ...record, webViewLink: file.webViewLink });
  } catch (error) {
    fs.rmSync(tempPath, { force: true });
    res.status(500).json({ error: error.message });
  }
});


const liveRooms = new Map();

function getRoom(roomId) {
  if (!liveRooms.has(roomId)) liveRooms.set(roomId, new Map());
  return liveRooms.get(roomId);
}

io.on('connection', socket => {
  socket.on('join-room', payload => {
    const roomId = String(payload?.roomId || 'default-room');
    const name = String(payload?.name || 'مشارك');
    const room = getRoom(roomId);
    const peers = [...room.entries()].map(([id, info]) => ({ id, name: info.name }));

    socket.data.roomId = roomId;
    socket.data.name = name;
    socket.join(roomId);
    room.set(socket.id, { name, joinedAt: new Date().toISOString() });

    socket.emit('room-peers', peers);
    socket.to(roomId).emit('peer-joined', { id: socket.id, name });
  });

  socket.on('signal', payload => {
    if (!payload?.to || !payload?.data) return;
    io.to(payload.to).emit('signal', {
      from: socket.id,
      name: socket.data.name || 'مشارك',
      data: payload.data
    });
  });

  socket.on('room-event', payload => {
    const roomId = socket.data.roomId || payload?.roomId;
    if (!roomId) return;
    socket.to(roomId).emit('room-event', {
      from: socket.id,
      name: socket.data.name || payload?.name || 'مشارك',
      type: payload?.type,
      payload: payload?.payload || {}
    });
  });

  socket.on('disconnect', () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const room = liveRooms.get(roomId);
    if (!room) return;
    const info = room.get(socket.id) || { name: socket.data.name || 'مشارك' };
    room.delete(socket.id);
    socket.to(roomId).emit('peer-left', { id: socket.id, name: info.name });
    if (!room.size) liveRooms.delete(roomId);
  });
});

server.listen(port, () => {
  console.log(`SAMORAY Meet backend running on http://localhost:${port}`);
});

