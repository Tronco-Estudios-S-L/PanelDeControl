import express from 'express';
import cors from 'cors';
import http from 'http';
import path from 'path';
import crypto from 'crypto';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { WebSocketServer } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 4000;
const PANEL_PASSWORD = process.env.PANEL_PASSWORD || '';
const AGENT_TOKEN = process.env.AGENT_TOKEN || '';
const SESSION_SECRET =
  process.env.SESSION_SECRET ||
  crypto.createHash('sha256').update(`${PANEL_PASSWORD || 'dev-only'}:gamepanel`).digest('hex');

if (!PANEL_PASSWORD) {
  console.warn('[AVISO] PANEL_PASSWORD no esta definida. Configurala en Render Environment.');
}
if (!AGENT_TOKEN) {
  console.warn('[AVISO] AGENT_TOKEN no esta definida. El agente de Oracle no podra autenticarse.');
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signSessionToken() {
  const exp = Date.now() + 24 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  if (!safeEqual(sig, expected)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof data.exp === 'number' && Date.now() < data.exp;
  } catch {
    return false;
  }
}

const app = express();
app.use(cors());
app.use(express.json());

// Estado en memoria del agente conectado y ultimos datos
let agentWs = null;
let agentInfo = {
  serverId: 'mc-survival',
  name: 'mc-survival',
  mode: 'desconocido',
  platform: 'linux',
  arch: '-',
  connectedAt: null,
};
let serverStatus = { running: false, status: 'offline' };
let logBuffer = [];
let statsBuffer = [];
let latestStats = {
  cpu: 0,
  ramMb: 0,
  ramLimitMb: 4096,
  diskUsedGb: 0,
  diskTotalGb: 0,
  timestamp: '--:--:--',
};

const clientWss = new WebSocketServer({ noServer: true });
const agentWss = new WebSocketServer({ noServer: true });

function broadcastClients(payload) {
  const raw = JSON.stringify(payload);
  for (const client of clientWss.clients) {
    if (client.readyState === 1) {
      client.send(raw);
    }
  }
}

function pushLog(text) {
  logBuffer.push(text);
  if (logBuffer.length > 300) {
    logBuffer = logBuffer.slice(-300);
  }
}

function pushStats(data) {
  latestStats = data;
  statsBuffer.push(data);
  if (statsBuffer.length > 30) {
    statsBuffer = statsBuffer.slice(-30);
  }
}

function sendToAgent(payload) {
  if (!agentWs || agentWs.readyState !== 1) return false;
  agentWs.send(JSON.stringify(payload));
  return true;
}

// Health check para Render (sin auth)
app.get('/healthz', (_req, res) => {
  res.json({ ok: true, agentConnected: Boolean(agentWs && agentWs.readyState === 1) });
});

// Login del panel
app.post('/api/login', (req, res) => {
  if (!PANEL_PASSWORD) {
    return res.status(500).json({ error: 'PANEL_PASSWORD no esta configurada en el servidor.' });
  }
  const { password } = req.body || {};
  if (!safeEqual(String(password || ''), PANEL_PASSWORD)) {
    return res.status(401).json({ error: 'Contrasena incorrecta.' });
  }
  res.json({ token: signSessionToken() });
});

// Middleware de autenticacion para /api/*
function requireAuth(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!verifySessionToken(token)) {
    return res.status(401).json({ error: 'Sesion invalida o expirada.' });
  }
  next();
}

app.get('/api/servers', requireAuth, (_req, res) => {
  const connected = Boolean(agentWs && agentWs.readyState === 1);
  res.json({
    servers: [
      {
        id: agentInfo.serverId,
        name: agentInfo.name,
        mode: agentInfo.mode,
        arch: agentInfo.arch,
        platform: agentInfo.platform,
        running: connected ? serverStatus.running : false,
        status: connected ? serverStatus.status : 'agent_offline',
        agentConnected: connected,
      },
    ],
  });
});

app.get('/api/servers/:id/status', requireAuth, (_req, res) => {
  const connected = Boolean(agentWs && agentWs.readyState === 1);
  res.json({
    id: agentInfo.serverId,
    name: agentInfo.name,
    status: connected ? serverStatus.status : 'agent_offline',
    running: connected ? serverStatus.running : false,
    agentConnected: connected,
    info: agentInfo,
    stats: latestStats,
  });
});

app.post('/api/servers/:id/power', requireAuth, (req, res) => {
  const { action } = req.body || {};
  if (!['start', 'stop', 'restart', 'kill'].includes(action)) {
    return res.status(400).json({ error: 'Accion invalida.' });
  }
  const sent = sendToAgent({ type: 'power', action });
  if (!sent) {
    return res.status(503).json({ error: 'El agente de Oracle no esta conectado.' });
  }
  res.json({ ok: true, action });
});

// 404 JSON para rutas API inexistentes
app.use('/api/*', (_req, res) => {
  res.status(404).json({ error: 'Endpoint no encontrado.' });
});

// Servir frontend compilado
const distDir = path.resolve(__dirname, '..', 'frontend', 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res.send('Frontend no compilado. Ejecuta: npm run build');
  });
}

const server = http.createServer(app);

// Enrutamiento WebSocket seguro (noServer para evitar conflictos entre /ws y /agent)
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/ws') {
    const token = url.searchParams.get('token') || '';
    if (!verifySessionToken(token)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    clientWss.handleUpgrade(req, socket, head, (ws) => {
      clientWss.emit('connection', ws, req);
    });
  } else if (url.pathname === '/agent') {
    const auth = req.headers.authorization || '';
    const headerToken = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const token = headerToken || url.searchParams.get('token') || '';
    if (!AGENT_TOKEN || !safeEqual(token, AGENT_TOKEN)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    agentWss.handleUpgrade(req, socket, head, (ws) => {
      agentWss.emit('connection', ws, req);
    });
  } else {
    socket.destroy();
  }
});

// Conexiones del navegador
clientWss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  const connected = Boolean(agentWs && agentWs.readyState === 1);
  ws.send(
    JSON.stringify({
      type: 'snapshot',
      agentConnected: connected,
      info: agentInfo,
      status: connected ? serverStatus : { running: false, status: 'agent_offline' },
      logs: logBuffer,
      statsHistory: statsBuffer,
      latestStats,
    })
  );

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'command' && typeof msg.data === 'string') {
        const sent = sendToAgent({ type: 'command', data: msg.data });
        if (!sent) {
          ws.send(
            JSON.stringify({
              type: 'console',
              data: '[Panel] Agente de Oracle desconectado. No se pudo enviar el comando.\n',
            })
          );
        }
      }
    } catch (_) {}
  });
});

// Conexion del agente en Oracle Cloud
agentWss.on('connection', (ws) => {
  if (agentWs && agentWs !== ws) {
    try {
      agentWs.close(1000, 'Reemplazado por nueva conexion del agente');
    } catch (_) {}
  }

  agentWs = ws;
  ws.isAlive = true;
  agentInfo.connectedAt = new Date().toISOString();
  console.log('[Agente] Conectado desde Oracle Cloud.');
  broadcastClients({ type: 'agent_state', connected: true, info: agentInfo });

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'hello') {
        agentInfo = {
          serverId: msg.serverId || 'mc-survival',
          name: msg.name || msg.serverId || 'mc-survival',
          mode: msg.mode || 'java',
          platform: msg.platform || 'linux',
          arch: msg.arch || '-',
          connectedAt: agentInfo.connectedAt,
        };
        broadcastClients({ type: 'agent_state', connected: true, info: agentInfo });
      } else if (msg.type === 'status') {
        serverStatus = { running: Boolean(msg.running), status: msg.status || 'offline' };
        broadcastClients({ type: 'status', ...serverStatus });
      } else if (msg.type === 'console' && typeof msg.data === 'string') {
        pushLog(msg.data);
        broadcastClients({ type: 'console', data: msg.data });
      } else if (msg.type === 'stats' && msg.data) {
        pushStats(msg.data);
        broadcastClients({ type: 'stats', data: msg.data });
      }
    } catch (_) {}
  });

  ws.on('close', () => {
    if (agentWs === ws) {
      agentWs = null;
      serverStatus = { running: false, status: 'agent_offline' };
      console.log('[Agente] Desconectado.');
      broadcastClients({ type: 'agent_state', connected: false, info: agentInfo });
    }
  });
});

// Keepalive ping/pong cada 25s para proxies como Render
const heartbeat = setInterval(() => {
  for (const ws of [...clientWss.clients, ...agentWss.clients]) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 25000);

server.on('close', () => clearInterval(heartbeat));

server.listen(PORT, '0.0.0.0', () => {
  console.log(`GamePanel escuchando en http://0.0.0.0:${PORT}`);
});
