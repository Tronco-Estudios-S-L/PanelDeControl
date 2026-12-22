import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { PassThrough } from 'stream';
import WebSocket from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Cargador ligero de .env (sin dependencias extra)
function loadEnvFile(envPath = path.join(__dirname, '.env')) {
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvFile();

const PANEL_URL = normalizeWsUrl(process.env.PANEL_URL || '');
const AGENT_TOKEN = process.env.AGENT_TOKEN || '';
const MODE = (process.env.MODE || 'java').toLowerCase(); // 'java' | 'docker'
const SERVER_ID = process.env.SERVER_ID || process.env.CONTAINER_NAME || 'mc-survival';
const SERVER_NAME = process.env.SERVER_NAME || SERVER_ID;
const SERVER_DIR = path.resolve(process.env.SERVER_DIR || '.');
const JAR_FILE = process.env.JAR_FILE || 'server.jar';
const JAVA_MEM_MAX = process.env.JAVA_MEM_MAX || '4G';
const JAVA_MEM_MIN = process.env.JAVA_MEM_MIN || '1G';
const CONTAINER_NAME = process.env.CONTAINER_NAME || SERVER_ID;

if (!process.env.PANEL_URL || !AGENT_TOKEN) {
  console.error('Faltan variables obligatorias: PANEL_URL y AGENT_TOKEN (configuralas en oracle-agent/.env).');
  process.exit(1);
}

function normalizeWsUrl(rawUrl) {
  let u = (rawUrl || '').trim().replace(/\/+$/, '');
  if (u.startsWith('https://')) u = 'wss://' + u.slice(8);
  else if (u.startsWith('http://')) u = 'ws://' + u.slice(7);
  else if (!u.startsWith('wss://') && !u.startsWith('ws://')) u = 'wss://' + u;
  if (!u.endsWith('/agent')) u += '/agent';
  return u;
}

let ws = null;
let reconnectDelay = 3000;
let reconnectTimer = null;
let pingTimer = null;

// Estado Java local
let mcProcess = null;
let restartRequested = false;

// Estado Docker
let docker = null;
let dockerStream = null;
let dockerRunning = false;
let dockerAttaching = false;

let prevCpus = os.cpus();
function getHostCpuPercent() {
  const currCpus = os.cpus();
  let idleDelta = 0;
  let totalDelta = 0;
  for (let i = 0; i < currCpus.length; i++) {
    const prev = prevCpus[i]?.times;
    const curr = currCpus[i]?.times;
    if (!prev || !curr) continue;
    const prevTotal = prev.user + prev.nice + prev.sys + prev.idle + prev.irq;
    const currTotal = curr.user + curr.nice + curr.sys + curr.idle + curr.irq;
    idleDelta += curr.idle - prev.idle;
    totalDelta += currTotal - prevTotal;
  }
  prevCpus = currCpus;
  if (totalDelta <= 0) return 0;
  return Number(((1 - idleDelta / totalDelta) * 100).toFixed(1));
}

function getDiskStats(targetPath) {
  try {
    const st = fs.statfsSync(targetPath);
    const totalBytes = Number(st.bsize) * Number(st.blocks);
    const availBytes = Number(st.bsize) * Number(st.bavail);
    const usedBytes = Math.max(0, totalBytes - availBytes);
    return {
      diskUsedGb: Number((usedBytes / 1024 / 1024 / 1024).toFixed(1)),
      diskTotalGb: Number((totalBytes / 1024 / 1024 / 1024).toFixed(1)),
    };
  } catch {
    return { diskUsedGb: 0, diskTotalGb: 0 };
  }
}

function send(payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function logConsole(text) {
  process.stdout.write(text);
  send({ type: 'console', data: text });
}

function sendStatus(running, status) {
  send({ type: 'status', running, status });
}

function startJavaServer() {
  if (mcProcess) {
    logConsole('[Agente] El servidor ya esta en ejecucion.\n');
    return;
  }
  const jarPath = path.join(SERVER_DIR, JAR_FILE);
  if (!fs.existsSync(jarPath)) {
    logConsole(`[Agente] Error: no existe ${jarPath}\n`);
    sendStatus(false, 'offline');
    return;
  }

  logConsole(`[Agente] Iniciando Java en ${SERVER_DIR}...\n`);
  mcProcess = spawn('java', [`-Xmx${JAVA_MEM_MAX}`, `-Xms${JAVA_MEM_MIN}`, '-jar', JAR_FILE, 'nogui'], {
    cwd: SERVER_DIR,
  });
  sendStatus(true, 'online');

  // Si java no existe o no se puede ejecutar, avisar sin tumbar el agente
  mcProcess.on('error', (err) => {
    logConsole(`[Agente] No se pudo iniciar Java: ${err.message}\n`);
  });

  mcProcess.stdout.on('data', (chunk) => logConsole(chunk.toString('utf8')));
  mcProcess.stderr.on('data', (chunk) => logConsole(chunk.toString('utf8')));

  mcProcess.on('close', (code) => {
    mcProcess = null;
    logConsole(`\n[Agente] Proceso Java detenido (codigo ${code}).\n`);
    sendStatus(false, 'offline');
    if (restartRequested) {
      restartRequested = false;
      setTimeout(startJavaServer, 800);
    }
  });
}

function handleJavaPower(action) {
  if (action === 'start') {
    startJavaServer();
  } else if (action === 'stop') {
    restartRequested = false;
    if (mcProcess) mcProcess.stdin.write('stop\n');
    else sendStatus(false, 'offline');
  } else if (action === 'restart') {
    if (mcProcess) {
      restartRequested = true;
      mcProcess.stdin.write('stop\n');
    } else {
      startJavaServer();
    }
  } else if (action === 'kill') {
    restartRequested = false;
    if (mcProcess) mcProcess.kill('SIGKILL');
  }
}

function decodeDockerLogs(buf, isTty) {
  if (isTty) return buf.toString('utf8');
  const chunks = [];
  let offset = 0;
  while (offset + 8 <= buf.length) {
    const size = buf.readUInt32BE(offset + 4);
    offset += 8;
    if (offset + size > buf.length) break;
    chunks.push(buf.subarray(offset, offset + size));
    offset += size;
  }
  return chunks.length ? Buffer.concat(chunks).toString('utf8') : buf.toString('utf8');
}

async function initDocker() {
  try {
    const { default: Docker } = await import('dockerode');
    docker = new Docker({ socketPath: '/var/run/docker.sock' });
    await refreshDockerAttachment();
  } catch (err) {
    console.error(`[Agente Docker] No se pudo cargar dockerode: ${err.message}. Instala con: npm install dockerode`);
    process.exit(1);
  }
}

async function refreshDockerAttachment() {
  if (!docker) return;
  try {
    const container = docker.getContainer(CONTAINER_NAME);
    const info = await container.inspect();
    dockerRunning = Boolean(info.State.Running);
    sendStatus(dockerRunning, info.State.Status || (dockerRunning ? 'online' : 'offline'));

    if (dockerRunning && !dockerStream && !dockerAttaching) {
      dockerAttaching = true;
      const isTty = Boolean(info.Config?.Tty);
      try {
        const recent = await container.logs({ stdout: true, stderr: true, tail: 80 });
        if (recent && recent.length) {
          send({ type: 'console', data: decodeDockerLogs(Buffer.from(recent), isTty) });
        }
      } catch (_) {}

      const raw = await container.attach({
        stream: true,
        stdin: true,
        stdout: true,
        stderr: true,
        logs: false,
        hijack: true, // necesario para poder escribir en stdin
      });
      dockerStream = raw;

      if (isTty) {
        raw.on('data', (chunk) => send({ type: 'console', data: chunk.toString('utf8') }));
      } else {
        const outPass = new PassThrough();
        const errPass = new PassThrough();
        container.modem.demuxStream(raw, outPass, errPass);
        outPass.on('data', (chunk) => send({ type: 'console', data: chunk.toString('utf8') }));
        errPass.on('data', (chunk) => send({ type: 'console', data: chunk.toString('utf8') }));
      }

      raw.on('end', () => {
        if (dockerStream === raw) dockerStream = null;
      });
      raw.on('close', () => {
        if (dockerStream === raw) dockerStream = null;
      });
    }
  } catch (err) {
    dockerRunning = false;
    sendStatus(false, 'offline');
    logConsole(`[Agente Docker] ${err.message}\n`);
  } finally {
    dockerAttaching = false;
  }
}

async function handleDockerPower(action) {
  if (!docker) return;
  const container = docker.getContainer(CONTAINER_NAME);
  try {
    if (action === 'start') await container.start();
    else if (action === 'stop') await container.stop({ t: 15 });
    else if (action === 'restart') await container.restart({ t: 15 });
    else if (action === 'kill') await container.kill();
    setTimeout(refreshDockerAttachment, 1000);
  } catch (err) {
    logConsole(`[Agente Docker] Error en ${action}: ${err.message}\n`);
    await refreshDockerAttachment();
  }
}

async function collectAndSendStats() {
  const disk = getDiskStats(SERVER_DIR);
  const timestamp = new Date().toLocaleTimeString();

  if (MODE === 'docker' && docker) {
    try {
      const container = docker.getContainer(CONTAINER_NAME);
      const info = await container.inspect();
      dockerRunning = Boolean(info.State.Running);
      sendStatus(dockerRunning, info.State.Status || (dockerRunning ? 'online' : 'offline'));

      if (dockerRunning) {
        if (!dockerStream) await refreshDockerAttachment();
        const stats = await container.stats({ stream: false });
        const cpuDelta =
          (stats.cpu_stats?.cpu_usage?.total_usage || 0) -
          (stats.precpu_stats?.cpu_usage?.total_usage || 0);
        const sysDelta =
          (stats.cpu_stats?.system_cpu_usage || 0) -
          (stats.precpu_stats?.system_cpu_usage || 0);
        const cpus = stats.cpu_stats?.online_cpus || 1;
        const cpu = sysDelta > 0 && cpuDelta > 0 ? Number(((cpuDelta / sysDelta) * cpus * 100).toFixed(1)) : 0;
        const memUsage = (stats.memory_stats?.usage || 0) - (stats.memory_stats?.stats?.cache || 0);
        const memLimit = stats.memory_stats?.limit || 1;

        send({
          type: 'stats',
          data: {
            cpu,
            ramMb: Math.max(0, Math.round(memUsage / 1024 / 1024)),
            ramLimitMb: Math.round(memLimit / 1024 / 1024),
            ...disk,
            timestamp,
          },
        });
        return;
      }
    } catch (_) {}

    send({
      type: 'stats',
      data: {
        cpu: 0,
        ramMb: 0,
        ramLimitMb: Math.round(os.totalmem() / 1024 / 1024),
        ...disk,
        timestamp,
      },
    });
    return;
  }

  const totalMem = Math.round(os.totalmem() / 1024 / 1024);
  const usedMem = Math.round((os.totalmem() - os.freemem()) / 1024 / 1024);
  send({
    type: 'stats',
    data: {
      cpu: getHostCpuPercent(),
      ramMb: usedMem,
      ramLimitMb: totalMem,
      ...disk,
      timestamp,
    },
  });
}

function connectPanel() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }

  console.log(`[Agente] Conectando a ${PANEL_URL} ...`);
  ws = new WebSocket(PANEL_URL, {
    headers: { Authorization: `Bearer ${AGENT_TOKEN}` },
  });

  ws.on('open', () => {
    reconnectDelay = 3000;
    console.log('[Agente] Conectado al Worker en Cloudflare.');
    send({
      type: 'hello',
      serverId: SERVER_ID,
      name: SERVER_NAME,
      mode: MODE,
      platform: os.platform(),
      arch: os.arch(),
    });
    if (MODE === 'docker') refreshDockerAttachment();
    else sendStatus(Boolean(mcProcess), mcProcess ? 'online' : 'offline');
    collectAndSendStats();

    pingTimer = setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send('ping');
      }
    }, 25000);
  });

  ws.on('message', (raw) => {
    const text = raw.toString();
    if (text === 'pong') return;
    try {
      const msg = JSON.parse(text);
      if (msg.type === 'pong') return;
      if (msg.type === 'power') {
        if (MODE === 'docker') handleDockerPower(msg.action);
        else handleJavaPower(msg.action);
      } else if (msg.type === 'command' && typeof msg.data === 'string') {
        if (MODE === 'docker') {
          if (dockerStream && dockerRunning) {
            dockerStream.write(`${msg.data}\n`);
          } else {
            logConsole('[Agente Docker] Contenedor apagado o sin stdin abierto.\n');
          }
        } else {
          if (mcProcess) mcProcess.stdin.write(`${msg.data}\n`);
          else logConsole('[Agente] El servidor Java esta apagado.\n');
        }
      }
    } catch (_) {}
  });

  ws.on('close', (code) => {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    console.log(`[Agente] Conexion cerrada (codigo ${code}). Reintentando en ${reconnectDelay / 1000}s...`);
    reconnectTimer = setTimeout(connectPanel, reconnectDelay);
    reconnectDelay = Math.min(30000, reconnectDelay * 1.5);
  });

  ws.on('error', (err) => {
    console.error(`[Agente] Error WS: ${err.message}`);
  });
}

(async () => {
  if (MODE === 'docker') {
    await initDocker();
  }
  connectPanel();
  setInterval(collectAndSendStats, 2500);
})();
