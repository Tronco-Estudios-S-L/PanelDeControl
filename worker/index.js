const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', textEncoder.encode(a)),
    crypto.subtle.digest('SHA-256', textEncoder.encode(b)),
  ]);
  const bufA = new Uint8Array(hashA);
  const bufB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bufA.length; i++) {
    diff |= bufA[i] ^ bufB[i];
  }
  return diff === 0;
}

async function getSessionSecret(env) {
  if (env.SESSION_SECRET) return env.SESSION_SECRET;
  const digest = await crypto.subtle.digest(
    'SHA-256',
    textEncoder.encode(`${env.PANEL_PASSWORD || 'dev-only'}:gamepanel-cf`)
  );
  return bytesToBase64Url(new Uint8Array(digest));
}

async function hmacSignBase64Url(payload, secret) {
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(payload));
  return bytesToBase64Url(new Uint8Array(sig));
}

async function signSessionToken(secret) {
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = bytesToBase64Url(textEncoder.encode(JSON.stringify({ exp })));
  const sig = await hmacSignBase64Url(payload, secret);
  return `${payload}.${sig}`;
}

async function verifySessionToken(token, secret) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expected = await hmacSignBase64Url(payload, secret);
  if (!(await safeEqual(sig, expected))) return false;
  try {
    const data = JSON.parse(textDecoder.decode(base64UrlToBytes(payload)));
    return typeof data.exp === 'number' && Date.now() < data.exp;
  } catch {
    return false;
  }
}

function corsHeaders(env) {
  if (!env.ALLOWED_ORIGIN) return {};
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  };
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

function getHubStub(env) {
  const id = env.PANEL_HUB.idFromName('main');
  return env.PANEL_HUB.get(id);
}

export class GamePanelHub {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.loaded = false;
    this.lastStatsSave = 0;

    const defaultId = env.SERVER_ID || 'mc-survival';
    this.agentInfo = {
      serverId: defaultId,
      name: defaultId,
      mode: 'desconocido',
      platform: 'linux',
      arch: '-',
      connectedAt: null,
    };
    this.serverStatus = { running: false, status: 'offline' };
    this.logBuffer = [];
    this.statsBuffer = [];
    this.latestStats = {
      cpu: 0,
      ramMb: 0,
      ramLimitMb: 4096,
      diskUsedGb: 0,
      diskTotalGb: 0,
      timestamp: '--:--:--',
    };

    try {
      if (typeof this.ctx.setWebSocketAutoResponse === 'function' && typeof WebSocketRequestResponsePair !== 'undefined') {
        this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
      }
    } catch (_) {}
  }

  async ensureLoaded() {
    if (this.loaded) return;
    const stored = await this.ctx.storage.get(['agentInfo', 'serverStatus', 'latestStats', 'statsBuffer']);
    if (stored.get('agentInfo')) this.agentInfo = stored.get('agentInfo');
    if (stored.get('serverStatus')) this.serverStatus = stored.get('serverStatus');
    if (stored.get('latestStats')) this.latestStats = stored.get('latestStats');
    if (Array.isArray(stored.get('statsBuffer'))) this.statsBuffer = stored.get('statsBuffer');
    this.loaded = true;
  }

  getAgentSockets() {
    return this.ctx.getWebSockets('agent');
  }

  getClientSockets() {
    return this.ctx.getWebSockets('client');
  }

  isAgentConnected(excludeSocket = null) {
    return this.getAgentSockets().some((ws) => ws !== excludeSocket && ws.readyState === 1);
  }

  broadcastClients(payload) {
    const raw = JSON.stringify(payload);
    for (const ws of this.getClientSockets()) {
      try {
        if (ws.readyState === 1) ws.send(raw);
      } catch (_) {}
    }
  }

  sendToAgent(payload) {
    const raw = JSON.stringify(payload);
    const sockets = this.getAgentSockets();
    let sent = false;
    for (const ws of sockets) {
      try {
        if (ws.readyState === 1) {
          ws.send(raw);
          sent = true;
        }
      } catch (_) {}
    }
    return sent;
  }

  async fetch(request) {
    await this.ensureLoaded();
    const url = new URL(request.url);
    const { pathname } = url;

    // Solo lo llama el propio Worker: no hay ruta publica hacia /login-guard
    if (pathname === '/login-guard') {
      const key = `login:${url.searchParams.get('ip')}`;
      if (url.searchParams.get('op') === 'reset') {
        await this.ctx.storage.delete(key);
        return jsonResponse({});
      }
      const MAX = 5;
      const BLOCK_MS = 10 * 60 * 1000;
      const now = Date.now();
      let data = await this.ctx.storage.get(key);
      if (!data || now - data.last >= BLOCK_MS) data = { count: 0, last: now };
      if (data.count >= MAX) return jsonResponse({ wait: Math.ceil((data.last + BLOCK_MS - now) / 1000) });
      await this.ctx.storage.put(key, { count: data.count + 1, last: now });
      return jsonResponse({});
    }

    if (pathname === '/healthz') {
      return jsonResponse(
        {
          ok: true,
          runtime: 'cloudflare-workers',
          agentConnected: this.isAgentConnected(),
        },
        200,
        corsHeaders(this.env)
      );
    }

    if (pathname === '/api/servers' && request.method === 'GET') {
      const connected = this.isAgentConnected();
      return jsonResponse(
        {
          servers: [
            {
              id: this.agentInfo.serverId,
              name: this.agentInfo.name,
              mode: this.agentInfo.mode,
              arch: this.agentInfo.arch,
              platform: this.agentInfo.platform,
              running: connected ? this.serverStatus.running : false,
              status: connected ? this.serverStatus.status : 'agent_offline',
              agentConnected: connected,
            },
          ],
        },
        200,
        corsHeaders(this.env)
      );
    }

    if (/^\/api\/servers\/[^/]+\/status$/.test(pathname) && request.method === 'GET') {
      const connected = this.isAgentConnected();
      return jsonResponse(
        {
          id: this.agentInfo.serverId,
          name: this.agentInfo.name,
          status: connected ? this.serverStatus.status : 'agent_offline',
          running: connected ? this.serverStatus.running : false,
          agentConnected: connected,
          info: this.agentInfo,
          stats: this.latestStats,
        },
        200,
        corsHeaders(this.env)
      );
    }

    if (/^\/api\/servers\/[^/]+\/power$/.test(pathname) && request.method === 'POST') {
      let body = {};
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'JSON invalido.' }, 400, corsHeaders(this.env));
      }
      const { action } = body || {};
      if (!['start', 'stop', 'restart', 'kill'].includes(action)) {
        return jsonResponse({ error: 'Accion invalida.' }, 400, corsHeaders(this.env));
      }
      const sent = this.sendToAgent({ type: 'power', action });
      if (!sent) {
        return jsonResponse(
          { error: 'El agente de Oracle no esta conectado.' },
          503,
          corsHeaders(this.env)
        );
      }
      return jsonResponse({ ok: true, action }, 200, corsHeaders(this.env));
    }

    if (/\/files$/.test(pathname) && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      const reply = (data, status = 200) => jsonResponse(data, status, corsHeaders(this.env));
      if (!body || !['list', 'read', 'write'].includes(body.action)) return reply({ error: 'Peticion invalida.' }, 400);
      if (String(body.content || '').length > 400000) return reply({ error: 'Archivo demasiado grande.' }, 413);
      const id = crypto.randomUUID();
      this.pending ||= new Map();
      const result = new Promise((resolve) => {
        this.pending.set(id, resolve);
        setTimeout(() => resolve({ error: 'El agente no responde. Actualiza agent.js y reinicialo.' }), 8000);
      });
      const { action, path, content } = body;
      if (!this.sendToAgent({ type: 'files', id, action, path, content })) {
        this.pending.delete(id);
        return reply({ error: 'El agente no esta conectado.' }, 503);
      }
      const data = await result;
      this.pending.delete(id);
      return reply(data, data.error ? 400 : 200);
    }

    if (pathname === '/ws') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, ['client']);
      const connected = this.isAgentConnected();
      try {
        server.send(
          JSON.stringify({
            type: 'snapshot',
            agentConnected: connected,
            info: this.agentInfo,
            status: connected ? this.serverStatus : { running: false, status: 'agent_offline' },
            logs: this.logBuffer,
            statsHistory: this.statsBuffer,
            latestStats: this.latestStats,
          })
        );
      } catch (_) {}
      return new Response(null, { status: 101, webSocket: client });
    }

    if (pathname === '/agent') {
      for (const old of this.getAgentSockets()) {
        try {
          old.close(1000, 'Reemplazado por nueva conexion del agente');
        } catch (_) {}
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, ['agent']);
      this.agentInfo.connectedAt = new Date().toISOString();
      await this.ctx.storage.put('agentInfo', this.agentInfo);
      this.broadcastClients({ type: 'agent_state', connected: true, info: this.agentInfo });
      return new Response(null, { status: 101, webSocket: client });
    }

    return jsonResponse({ error: 'Ruta no encontrada en el Hub.' }, 404, corsHeaders(this.env));
  }

  async webSocketMessage(ws, rawMessage) {
    await this.ensureLoaded();
    const text = typeof rawMessage === 'string' ? rawMessage : textDecoder.decode(rawMessage);
    if (text === 'ping') {
      try {
        ws.send('pong');
      } catch (_) {}
      return;
    }

    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ping') {
      try {
        ws.send(JSON.stringify({ type: 'pong' }));
      } catch (_) {}
      return;
    }

    const tags = this.ctx.getTags(ws);
    const isAgent = tags.includes('agent');

    if (isAgent) {
      if (msg.type === 'files:result') {
        this.pending?.get(msg.id)?.(msg);
        return;
      }
      if (msg.type === 'hello') {
        const defaultId = this.env.SERVER_ID || 'mc-survival';
        this.agentInfo = {
          serverId: msg.serverId || defaultId,
          name: msg.name || msg.serverId || defaultId,
          mode: msg.mode || 'java',
          platform: msg.platform || 'linux',
          arch: msg.arch || '-',
          connectedAt: this.agentInfo.connectedAt || new Date().toISOString(),
        };
        await this.ctx.storage.put('agentInfo', this.agentInfo);
        this.broadcastClients({ type: 'agent_state', connected: true, info: this.agentInfo });
      } else if (msg.type === 'status') {
        this.serverStatus = {
          running: Boolean(msg.running),
          status: msg.status || 'offline',
        };
        await this.ctx.storage.put('serverStatus', this.serverStatus);
        this.broadcastClients({ type: 'status', ...this.serverStatus });
      } else if (msg.type === 'console' && typeof msg.data === 'string') {
        this.logBuffer.push(msg.data);
        if (this.logBuffer.length > 300) {
          this.logBuffer = this.logBuffer.slice(-300);
        }
        this.broadcastClients({ type: 'console', data: msg.data });
      } else if (msg.type === 'stats' && msg.data) {
        this.latestStats = msg.data;
        this.statsBuffer.push(msg.data);
        if (this.statsBuffer.length > 30) {
          this.statsBuffer = this.statsBuffer.slice(-30);
        }
        const now = Date.now();
        if (now - this.lastStatsSave > 30000) {
          this.lastStatsSave = now;
          await this.ctx.storage.put({
            latestStats: this.latestStats,
            statsBuffer: this.statsBuffer,
          });
        }
        this.broadcastClients({ type: 'stats', data: msg.data });
      }
      return;
    }

    // Mensaje desde el navegador
    if (msg.type === 'command' && typeof msg.data === 'string') {
      const sent = this.sendToAgent({ type: 'command', data: msg.data });
      if (!sent) {
        try {
          ws.send(
            JSON.stringify({
              type: 'console',
              data: '[Panel] Agente de Oracle desconectado. No se pudo enviar el comando.\n',
            })
          );
        } catch (_) {}
      }
    }
  }

  async webSocketClose(ws, code, reason) {
    await this.ensureLoaded();
    const tags = this.ctx.getTags(ws);
    if (tags.includes('agent') && !this.isAgentConnected(ws)) {
      this.serverStatus = { running: false, status: 'agent_offline' };
      await this.ctx.storage.put('serverStatus', this.serverStatus);
      this.broadcastClients({ type: 'agent_state', connected: false, info: this.agentInfo });
    }
    try {
      ws.close(code || 1000, reason || 'Closed');
    } catch (_) {}
  }

  async webSocketError(ws) {
    await this.ensureLoaded();
    const tags = this.ctx.getTags(ws);
    if (tags.includes('agent') && !this.isAgentConnected(ws)) {
      this.serverStatus = { running: false, status: 'agent_offline' };
      await this.ctx.storage.put('serverStatus', this.serverStatus);
      this.broadcastClients({ type: 'agent_state', connected: false, info: this.agentInfo });
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const extraCors = corsHeaders(env);

    if (request.method === 'OPTIONS' && pathname.startsWith('/api/')) {
      return new Response(null, { status: 204, headers: extraCors });
    }

    if (pathname === '/healthz') {
      return getHubStub(env).fetch(request);
    }

    if (pathname === '/api/config' && request.method === 'GET') {
      return jsonResponse(
        {
          configured: Boolean(env.PANEL_PASSWORD),
          demoEnabled: env.ALLOW_DEMO !== 'false',
          defaultServerId: env.SERVER_ID || 'mc-survival',
        },
        200,
        extraCors
      );
    }

    if (pathname === '/api/login' && request.method === 'POST') {
      if (!env.PANEL_PASSWORD) {
        return jsonResponse(
          { error: 'Falta configurar PANEL_PASSWORD en Cloudflare (Variables and Secrets).' },
          500,
          extraCors
        );
      }
      let body = {};
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'JSON invalido.' }, 400, extraCors);
      }
      // Limite de intentos por IP, contado antes de comprobar la contrasena
      const ip = request.headers.get('CF-Connecting-IP') || 'local';
      const guard = (op) => getHubStub(env).fetch(`https://hub/login-guard?op=${op}&ip=${encodeURIComponent(ip)}`);
      const attempt = await (await guard('attempt')).json();
      if (attempt.wait) {
        return jsonResponse({ error: `Demasiados intentos. Espera ${Math.ceil(attempt.wait / 60)} min.` }, 429, extraCors);
      }
      const password = String(body?.password || '');
      if (!(await safeEqual(password, env.PANEL_PASSWORD))) {
        return jsonResponse({ error: 'Contrasena incorrecta.' }, 401, extraCors);
      }
      await guard('reset');
      const secret = await getSessionSecret(env);
      const token = await signSessionToken(secret);
      return jsonResponse({ token }, 200, extraCors);
    }

    if (pathname.startsWith('/api/')) {
      const auth = request.headers.get('Authorization') || '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      const secret = await getSessionSecret(env);
      if (!(await verifySessionToken(token, secret))) {
        return jsonResponse({ error: 'Sesion invalida o expirada.' }, 401, extraCors);
      }
      if (
        pathname === '/api/servers' ||
        /^\/api\/servers\/[^/]+\/(status|power|files)$/.test(pathname)
      ) {
        return getHubStub(env).fetch(request);
      }
      return jsonResponse({ error: 'Endpoint no encontrado.' }, 404, extraCors);
    }

    if (pathname === '/ws') {
      if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
        return new Response('Se requiere Upgrade: websocket', { status: 426 });
      }
      const token = url.searchParams.get('token') || '';
      const secret = await getSessionSecret(env);
      if (!(await verifySessionToken(token, secret))) {
        return new Response('Unauthorized', { status: 401 });
      }
      return getHubStub(env).fetch(request);
    }

    if (pathname === '/agent') {
      if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
        return new Response('Se requiere Upgrade: websocket', { status: 426 });
      }
      if (!env.AGENT_TOKEN) {
        return new Response('AGENT_TOKEN no configurado en Cloudflare.', { status: 503 });
      }
      const auth = request.headers.get('Authorization') || '';
      const headerToken = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      const token = headerToken || url.searchParams.get('token') || '';
      if (!(await safeEqual(token, env.AGENT_TOKEN))) {
        return new Response('Unauthorized', { status: 401 });
      }
      return getHubStub(env).fetch(request);
    }

    if (env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      if (assetRes.status !== 404 || pathname.includes('.')) {
        return assetRes;
      }
      return env.ASSETS.fetch(new Request(new URL('/index.html', url.origin)));
    }

    return new Response('Assets no encontrados. Ejecuta npm run build antes de desplegar.', { status: 404 });
  },
};
