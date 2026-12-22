import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Server, Terminal, FolderOpen, Settings, HardDrive,
  Database, Clock, Play, Square, RotateCw, Cpu,
  MemoryStick, Skull, LogOut, Lock, Wifi, WifiOff,
  Trash2, FlaskConical, AlertCircle
} from 'lucide-react';
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer
} from 'recharts';

const TOKEN_KEY = 'gamepanel_token';

const NAV_ITEMS = [
  { id: 'servers', label: 'Servidores', icon: Server },
  { id: 'console', label: 'Consola', icon: Terminal },
  { id: 'files', label: 'Archivos', icon: FolderOpen },
  { id: 'config', label: 'Config', icon: Settings },
  { id: 'backups', label: 'Backups', icon: HardDrive },
  { id: 'databases', label: 'Bases de datos', icon: Database },
  { id: 'tasks', label: 'Tareas', icon: Clock },
];

const PLACEHOLDER_MODULES = {
  files: {
    title: 'Gestor de archivos',
    desc: 'Explora carpetas, edita server.properties, plugins y configs con validacion contra path traversal.',
    hint: 'Mensajes sugeridos en oracle-agent: files:list, files:read y files:write restringidos a SERVER_DIR.',
  },
  backups: {
    title: 'Backups automaticos',
    desc: 'Instantaneas comprimidas en .tar.zst con opcion de subida a OCI Object Storage o Cloudflare R2.',
    hint: 'Mensajes sugeridos en oracle-agent: backup:create y backup:restore ejecutando tar --zstd.',
  },
  databases: {
    title: 'Bases de datos',
    desc: 'Gestion de bases MariaDB/MySQL o PostgreSQL para plugins como LuckPerms, CoreProtect o Economy.',
    hint: 'Puedes usar un contenedor mariadb:lts en tu VM junto a Minecraft.',
  },
  tasks: {
    title: 'Tareas programadas',
    desc: 'Reinicios diarios, avisos por say en consola y copias automaticas mediante expresiones cron.',
    hint: 'Ejecuta el cron dentro de oracle-agent para que los reinicios corran localmente sin depender de la web.',
  },
};

function LoginScreen({ onLogin, onDemo, config }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'No se pudo iniciar sesion.');
        return;
      }
      localStorage.setItem(TOKEN_KEY, data.token);
      onLogin(data.token);
    } catch {
      setError('No se pudo conectar con el Worker.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-zinc-900/70 border border-zinc-800 rounded-2xl p-6 shadow-2xl space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center text-emerald-400 font-bold text-sm">
            GP
          </div>
          <div>
            <h1 className="font-semibold tracking-wide">GAMEPANEL</h1>
            <p className="text-xs text-zinc-500">Cloudflare Workers · Durable Objects</p>
          </div>
        </div>

        {config && !config.configured && (
          <div className="flex items-start gap-2 text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Falta configurar <code className="font-mono text-amber-200">PANEL_PASSWORD</code> y{' '}
              <code className="font-mono text-amber-200">AGENT_TOKEN</code> en Cloudflare (Variables and Secrets).
              Mientras tanto puedes entrar en Modo Demo.
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-xs text-zinc-400 block mb-1.5">Contrasena del panel</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="PANEL_PASSWORD"
                autoFocus
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg pl-9 pr-3 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-emerald-500/60"
              />
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading || !password}
            className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-medium text-sm py-2.5 rounded-lg transition"
          >
            {loading ? 'Verificando...' : 'Entrar al panel'}
          </button>
        </form>

        {(!config || config.demoEnabled !== false) && (
          <button
            type="button"
            onClick={onDemo}
            className="w-full flex items-center justify-center gap-2 bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 font-medium text-xs py-2.5 rounded-lg transition"
          >
            <FlaskConical className="w-3.5 h-3.5 text-amber-400" />
            Entrar en Modo Demo (sin Oracle)
          </button>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || '');
  const [config, setConfig] = useState(null);
  const [activeTab, setActiveTab] = useState('console');
  const [wsConnected, setWsConnected] = useState(false);
  const [agentConnected, setAgentConnected] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [serverInfo, setServerInfo] = useState({
    serverId: 'mc-survival',
    name: 'mc-survival',
    mode: '-',
    arch: '-',
    platform: 'linux',
  });
  const [status, setStatus] = useState('agent_offline');
  const [logs, setLogs] = useState([]);
  const [command, setCommand] = useState('');
  const [cmdHistory, setCmdHistory] = useState([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [metrics, setMetrics] = useState([]);
  const [latestStats, setLatestStats] = useState({
    cpu: 0,
    ramMb: 0,
    ramLimitMb: 4096,
    diskUsedGb: 0,
    diskTotalGb: 0,
  });
  const [powerError, setPowerError] = useState('');

  const wsRef = useRef(null);
  const consoleEndRef = useRef(null);

  useEffect(() => {
    fetch('/api/config')
      .then((res) => res.json())
      .then((data) => {
        setConfig(data);
        if (data.defaultServerId) {
          setServerInfo((prev) => ({ ...prev, serverId: data.defaultServerId, name: data.defaultServerId }));
        }
      })
      .catch(() => setConfig({ configured: false, demoEnabled: true }));
  }, []);

  const handleLogout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.close();
      wsRef.current = null;
    }
    setToken('');
    setWsConnected(false);
    setAgentConnected(false);
    setStatus('agent_offline');
    setLogs([]);
    setMetrics([]);
    setDemoMode(false);
  }, []);

  // Conexion WebSocket al Worker / Durable Object
  useEffect(() => {
    if (!token || demoMode) return;
    let intentionalClose = false;
    let retryTimer = null;
    let pingTimer = null;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        pingTimer = setInterval(() => {
          if (ws.readyState === 1) ws.send('ping');
        }, 25000);
      };

      ws.onmessage = (event) => {
        if (event.data === 'pong') return;
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'pong') return;
          if (msg.type === 'snapshot') {
            setAgentConnected(Boolean(msg.agentConnected));
            if (msg.info) setServerInfo(msg.info);
            setStatus(msg.agentConnected ? (msg.status?.running ? 'online' : 'offline') : 'agent_offline');
            if (Array.isArray(msg.logs)) setLogs(msg.logs);
            if (Array.isArray(msg.statsHistory)) setMetrics(msg.statsHistory);
            if (msg.latestStats) setLatestStats(msg.latestStats);
          } else if (msg.type === 'agent_state') {
            setAgentConnected(Boolean(msg.connected));
            if (msg.info) setServerInfo(msg.info);
            if (!msg.connected) setStatus('agent_offline');
          } else if (msg.type === 'status') {
            setStatus(msg.running ? 'online' : 'offline');
          } else if (msg.type === 'console') {
            setLogs((prev) => [...prev.slice(-300), msg.data]);
          } else if (msg.type === 'stats') {
            setLatestStats(msg.data);
            setMetrics((prev) => [...prev.slice(-30), msg.data]);
          }
        } catch (_) {}
      };

      ws.onclose = (evt) => {
        setWsConnected(false);
        if (pingTimer) clearInterval(pingTimer);
        if (evt.code === 1008 || evt.code === 4001) {
          handleLogout();
          return;
        }
        if (!intentionalClose) {
          // El navegador no informa del 401 del WebSocket: se comprueba la sesion por HTTP
          fetch('/api/servers', { headers: { Authorization: `Bearer ${token}` } })
            .then((res) => {
              if (intentionalClose) return;
              if (res.status === 401) handleLogout();
              else retryTimer = setTimeout(connect, 3000);
            })
            .catch(() => {
              if (!intentionalClose) retryTimer = setTimeout(connect, 3000);
            });
        }
      };
    };

    connect();

    return () => {
      intentionalClose = true;
      if (pingTimer) clearInterval(pingTimer);
      if (retryTimer) clearTimeout(retryTimer);
      if (wsRef.current) wsRef.current.close();
    };
  }, [token, demoMode, handleLogout]);

  // Simulacion en Modo Demo
  useEffect(() => {
    if (!demoMode) return;
    setStatus('online');
    setLogs([
      '[DEMO] [INFO] Starting minecraft server version 1.21.4 (PaperMC)\n',
      '[DEMO] [INFO] Loading properties\n',
      '[DEMO] [INFO] Default game type: SURVIVAL\n',
      '[DEMO] [INFO] Done (4.218s)! For help, type "help"\n',
    ]);
    const id = setInterval(() => {
      const point = {
        cpu: Number((12 + Math.random() * 28).toFixed(1)),
        ramMb: Math.round(2150 + Math.random() * 650),
        ramLimitMb: 6144,
        diskUsedGb: 14.2,
        diskTotalGb: 100,
        timestamp: new Date().toLocaleTimeString(),
      };
      setLatestStats(point);
      setMetrics((prev) => [...prev.slice(-30), point]);
    }, 1500);
    return () => clearInterval(id);
  }, [demoMode]);

  useEffect(() => {
    consoleEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  if (!token && !demoMode) {
    return (
      <LoginScreen
        config={config}
        onLogin={(newToken) => setToken(newToken)}
        onDemo={() => setDemoMode(true)}
      />
    );
  }

  const effectiveStatus = demoMode ? status : agentConnected ? status : 'agent_offline';
  const diskPercent =
    latestStats.diskTotalGb > 0
      ? Math.min(100, Number(((latestStats.diskUsedGb / latestStats.diskTotalGb) * 100).toFixed(1)))
      : 0;

  const toggleDemoMode = () => {
    setDemoMode((prev) => {
      const next = !prev;
      if (!next) {
        setLogs([]);
        setMetrics([]);
        setStatus(agentConnected ? 'online' : 'agent_offline');
      }
      return next;
    });
  };

  const handlePower = async (action) => {
    setPowerError('');
    if (demoMode) {
      if (action === 'start') {
        setStatus('online');
        setLogs((prev) => [...prev, '[DEMO] Servidor iniciado.\n']);
      } else if (action === 'stop' || action === 'kill') {
        setStatus('offline');
        setLogs((prev) => [...prev, `[DEMO] Servidor detenido (${action}).\n`]);
      } else if (action === 'restart') {
        setStatus('transitioning');
        setLogs((prev) => [...prev, '[DEMO] Reiniciando servidor...\n']);
        setTimeout(() => setStatus('online'), 1200);
      }
      return;
    }

    setStatus('transitioning');
    try {
      const res = await fetch(`/api/servers/${encodeURIComponent(serverInfo.serverId)}/power`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action }),
      });
      if (res.status === 401) {
        handleLogout();
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setPowerError(data.error || 'No se pudo ejecutar la accion.');
        setStatus(agentConnected ? 'offline' : 'agent_offline');
      }
    } catch {
      setPowerError('Error de red al contactar con el Worker.');
      setStatus(agentConnected ? 'offline' : 'agent_offline');
    }
  };

  const sendCommand = (e) => {
    e.preventDefault();
    const trimmed = command.trim();
    if (!trimmed) return;

    setCmdHistory((prev) => [trimmed, ...prev.slice(0, 49)]);
    setHistoryIndex(-1);
    setCommand('');

    if (demoMode) {
      setLogs((prev) => [
        ...prev.slice(-300),
        `> ${trimmed}\n`,
        `[DEMO] Comando recibido: "${trimmed}"\n`,
      ]);
      return;
    }

    if (wsRef.current && wsRef.current.readyState === 1) {
      wsRef.current.send(JSON.stringify({ type: 'command', data: trimmed }));
    }
  };

  const handleCommandKeyDown = (e) => {
    if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
      e.preventDefault();
      const next = Math.min(historyIndex + 1, cmdHistory.length - 1);
      setHistoryIndex(next);
      setCommand(cmdHistory[next]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIndex <= 0) {
        setHistoryIndex(-1);
        setCommand('');
      } else {
        const next = historyIndex - 1;
        setHistoryIndex(next);
        setCommand(cmdHistory[next]);
      }
    }
  };

  const statusBadge = {
    online: { dot: 'bg-emerald-500 shadow-[0_0_12px_#10b981]', label: 'Online', text: 'text-emerald-400' },
    transitioning: { dot: 'bg-amber-400 animate-pulse', label: 'Procesando...', text: 'text-amber-400' },
    offline: { dot: 'bg-rose-500', label: 'Offline', text: 'text-rose-400' },
    agent_offline: { dot: 'bg-zinc-500', label: 'Agente desconectado', text: 'text-zinc-400' },
  }[effectiveStatus] || { dot: 'bg-zinc-500', label: 'Offline', text: 'text-zinc-400' };

  return (
    <div className="flex h-screen bg-zinc-950 text-zinc-100 font-sans overflow-hidden">
      <aside className="w-60 shrink-0 border-r border-zinc-800/80 bg-zinc-900/50 flex flex-col">
        <div className="p-5 border-b border-zinc-800/80 flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 font-bold text-xs">
            GP
          </div>
          <div className="min-w-0">
            <h1 className="font-semibold text-sm tracking-wide truncate">GAMEPANEL</h1>
            <p className="text-[11px] text-zinc-500 truncate">
              Cloudflare · {serverInfo.arch !== '-' ? serverInfo.arch.toUpperCase() : 'EDGE'}
            </p>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors ${
                activeTab === id
                  ? 'bg-zinc-800 text-white font-medium'
                  : 'text-zinc-400 hover:bg-zinc-800/40 hover:text-zinc-200'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {label}
            </button>
          ))}
        </nav>

        <div className="p-3 border-t border-zinc-800/80 space-y-2">
          <button
            onClick={toggleDemoMode}
            className={`w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs border transition ${
              demoMode
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <FlaskConical className="w-3.5 h-3.5" />
            {demoMode ? 'Salir de Modo Demo' : 'Modo Demo (visual)'}
          </button>

          <button
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs text-zinc-400 hover:text-rose-400 hover:bg-zinc-800/40 transition"
          >
            <LogOut className="w-3.5 h-3.5" /> {token ? 'Cerrar sesion' : 'Volver al login'}
          </button>
        </div>
      </aside>

      <main className="flex-1 flex flex-col overflow-y-auto p-6 gap-5">
        <header className="flex flex-wrap items-center justify-between gap-4 bg-zinc-900/60 border border-zinc-800 rounded-xl p-5">
          <div className="flex items-center gap-4">
            <span className={`w-3 h-3 rounded-full ${statusBadge.dot}`} />
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-lg font-semibold">{serverInfo.name}</h2>
                <span className={`text-xs font-medium ${statusBadge.text}`}>{statusBadge.label}</span>
                {demoMode && (
                  <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    Demo
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-400 mt-0.5 flex items-center gap-2">
                {demoMode ? (
                  <span className="inline-flex items-center gap-1 text-amber-300">
                    <FlaskConical className="w-3 h-3" /> Simulacion local
                  </span>
                ) : wsConnected ? (
                  <span className="inline-flex items-center gap-1 text-emerald-400">
                    <Wifi className="w-3 h-3" /> Worker WS
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-rose-400">
                    <WifiOff className="w-3 h-3" /> Reconectando WS
                  </span>
                )}
                <span>·</span>
                <span>Modo: <span className="text-zinc-300 font-mono">{serverInfo.mode}</span></span>
                <span>·</span>
                <span>ID: <span className="text-zinc-300 font-mono">{serverInfo.serverId}</span></span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => handlePower('start')}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium transition"
            >
              <Play className="w-3.5 h-3.5" /> Start
            </button>
            <button
              onClick={() => handlePower('restart')}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-medium transition"
            >
              <RotateCw className="w-3.5 h-3.5" /> Restart
            </button>
            <button
              onClick={() => handlePower('stop')}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-xs font-medium transition"
            >
              <Square className="w-3.5 h-3.5" /> Stop
            </button>
            <button
              onClick={() => handlePower('kill')}
              title="Forzar cierre"
              className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-zinc-900 hover:bg-rose-950/60 border border-zinc-800 hover:border-rose-500/40 text-zinc-400 hover:text-rose-400 text-xs transition"
            >
              <Skull className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        {powerError && (
          <div className="flex items-center gap-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-4 py-2.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{powerError}</span>
          </div>
        )}

        {activeTab === 'console' && (
          <>
            <section className="flex flex-col bg-zinc-950 border border-zinc-800 rounded-xl overflow-hidden flex-1 min-h-[340px]">
              <div className="px-4 py-2.5 bg-zinc-900/80 border-b border-zinc-800 flex items-center justify-between text-xs text-zinc-400">
                <span className="flex items-center gap-2 font-mono">
                  <Terminal className="w-3.5 h-3.5 text-emerald-400" /> console://{serverInfo.serverId}
                </span>
                <button
                  onClick={() => setLogs([])}
                  className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-200 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Limpiar
                </button>
              </div>

              <div className="flex-1 p-4 font-mono text-xs text-zinc-300 overflow-y-auto space-y-0.5 leading-relaxed">
                {logs.length === 0 && (
                  <p className="text-zinc-600">
                    {agentConnected || demoMode
                      ? 'Esperando salida de consola...'
                      : 'Agente de Oracle sin conectar. Configura oracle-agent/.env en tu VM o revisa la pestana Config.'}
                  </p>
                )}
                {logs.map((line, i) => (
                  <div key={i} className="whitespace-pre-wrap break-all">{line}</div>
                ))}
                <div ref={consoleEndRef} />
              </div>

              <form onSubmit={sendCommand} className="border-t border-zinc-800 bg-zinc-900/60 flex items-center px-3">
                <span className="text-emerald-400 font-mono text-sm mr-2">&gt;</span>
                <input
                  type="text"
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  onKeyDown={handleCommandKeyDown}
                  placeholder="Escribe un comando (ej: say Hola, list, whitelist add...) · Flechas arriba/abajo para historial"
                  className="w-full bg-transparent py-3 text-sm font-mono text-zinc-100 placeholder-zinc-600 focus:outline-none"
                />
              </form>
            </section>

            <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs text-zinc-400 flex items-center gap-1.5">
                    <Cpu className="w-4 h-4 text-indigo-400" /> CPU
                  </span>
                  <span className="text-sm font-mono font-semibold">{latestStats.cpu}%</span>
                </div>
                <div className="h-32">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={metrics}>
                      <XAxis dataKey="timestamp" hide />
                      <YAxis domain={[0, 100]} hide />
                      <Tooltip contentStyle={{ backgroundColor: '#18181b', border: '1px solid #27272a', fontSize: 12 }} />
                      <Area type="monotone" dataKey="cpu" stroke="#818cf8" fill="#818cf8" fillOpacity={0.18} isAnimationActive={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs text-zinc-400 flex items-center gap-1.5">
                    <MemoryStick className="w-4 h-4 text-emerald-400" /> Memoria RAM
                  </span>
                  <span className="text-sm font-mono font-semibold">
                    {latestStats.ramMb} / {latestStats.ramLimitMb} MB
                  </span>
                </div>
                <div className="h-32">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={metrics}>
                      <XAxis dataKey="timestamp" hide />
                      <YAxis domain={[0, Math.max(latestStats.ramLimitMb, 1)]} hide />
                      <Tooltip contentStyle={{ backgroundColor: '#18181b', border: '1px solid #27272a', fontSize: 12 }} />
                      <Area type="monotone" dataKey="ramMb" stroke="#34d399" fill="#34d399" fillOpacity={0.18} isAnimationActive={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-zinc-400 flex items-center gap-1.5">
                    <HardDrive className="w-4 h-4 text-amber-400" /> Almacenamiento
                  </span>
                  <span className="text-sm font-mono font-semibold">
                    {latestStats.diskUsedGb} / {latestStats.diskTotalGb || '-'} GB
                  </span>
                </div>
                <div className="my-auto pt-4">
                  <div className="w-full h-3 bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-amber-400 rounded-full transition-all duration-500"
                      style={{ width: `${diskPercent}%` }}
                    />
                  </div>
                  <p className="text-xs text-zinc-500 mt-3">
                    Uso reportado por el agente ({diskPercent}% ocupado). Plataforma: <span className="text-zinc-300 font-mono">{serverInfo.platform}</span>.
                  </p>
                </div>
              </div>
            </section>
          </>
        )}

        {activeTab === 'servers' && (
          <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            <div
              onClick={() => setActiveTab('console')}
              className="cursor-pointer bg-zinc-900/60 hover:bg-zinc-900 border border-zinc-800 hover:border-emerald-500/40 rounded-xl p-5 transition space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className={`w-2.5 h-2.5 rounded-full ${statusBadge.dot}`} />
                  <h3 className="font-semibold text-sm">{serverInfo.name}</h3>
                </div>
                <span className="text-[11px] font-mono text-zinc-400">{serverInfo.mode}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs text-zinc-400 pt-2 border-t border-zinc-800/80">
                <div>CPU: <span className="text-zinc-200 font-mono">{latestStats.cpu}%</span></div>
                <div>RAM: <span className="text-zinc-200 font-mono">{latestStats.ramMb} MB</span></div>
                <div>Arch: <span className="text-zinc-200 font-mono">{serverInfo.arch}</span></div>
                <div>Estado: <span className={statusBadge.text}>{statusBadge.label}</span></div>
              </div>
            </div>
          </section>
        )}

        {activeTab === 'config' && (
          <section className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-5 max-w-3xl">
            <div>
              <h3 className="font-semibold text-base">Conectar oracle-agent/.env a este Worker</h3>
              <p className="text-xs text-zinc-400 mt-1">
                Crea el archivo <code className="text-zinc-200">oracle-agent/.env</code> en tu VM de Oracle con estos valores y ejecuta <code className="text-zinc-200">node agent.js</code>.
              </p>
            </div>
            <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-4 font-mono text-xs text-emerald-300 overflow-x-auto whitespace-pre">{`PANEL_URL=${window.location.origin}
AGENT_TOKEN=PEGA_AQUI_EL_MISMO_TOKEN_DE_CLOUDFLARE
MODE=java
SERVER_ID=mc-survival
SERVER_NAME=mc-survival
SERVER_DIR=/home/ubuntu/minecraft
JAR_FILE=server.jar
JAVA_MEM_MAX=4G
JAVA_MEM_MIN=1G
# Si usas Docker, cambia MODE=docker y define:
# CONTAINER_NAME=mc-survival`}</div>
            <p className="text-xs text-zinc-500">
              En Cloudflare (Dashboard → tu Worker → Settings → Variables and Secrets) define los secretos <code className="text-zinc-300">PANEL_PASSWORD</code>, <code className="text-zinc-300">AGENT_TOKEN</code> y <code className="text-zinc-300">SESSION_SECRET</code>.
            </p>
          </section>
        )}

        {PLACEHOLDER_MODULES[activeTab] && (
          <section className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 max-w-2xl space-y-3">
            <h3 className="font-semibold text-base">{PLACEHOLDER_MODULES[activeTab].title}</h3>
            <p className="text-sm text-zinc-300">{PLACEHOLDER_MODULES[activeTab].desc}</p>
            <p className="text-xs text-zinc-500 bg-zinc-950 border border-zinc-800 rounded-lg p-3 font-mono">
              {PLACEHOLDER_MODULES[activeTab].hint}
            </p>
          </section>
        )}
      </main>
    </div>
  );
}
