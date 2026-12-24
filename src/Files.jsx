import React, { useCallback, useEffect, useState } from 'react';

const BTN = 'rounded-md border border-zinc-700 px-3 py-1 text-sm hover:bg-zinc-800 disabled:opacity-40';

export default function Files({ token, onExpired }) {
  const [dir, setDir] = useState('');
  const [entries, setEntries] = useState([]);
  const [file, setFile] = useState(null);
  const [note, setNote] = useState('');

  const call = useCallback(async (body) => {
    setNote('Cargando…');
    try {
      const res = await fetch('/api/servers/mc/files', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      if (res.status === 401) return onExpired();
      const data = await res.json();
      setNote(data.error || '');
      return data.error ? null : data;
    } catch {
      setNote('Error de red.');
    }
  }, [token, onExpired]);

  const open = useCallback(async (path) => {
    const data = await call({ action: 'list', path });
    if (data) { setDir(path); setEntries(data.entries); setFile(null); }
  }, [call]);

  // Solo al entrar en la pestaña
  useEffect(() => { if (token) open(''); }, [token]);

  const join = (name) => (dir ? `${dir}/${name}` : name);

  const read = async (name) => {
    const data = await call({ action: 'read', path: join(name) });
    if (data) setFile({ path: join(name), content: data.content, saved: data.content, readOnly: data.readOnly });
  };

  const save = async () => {
    if (await call({ action: 'write', path: file.path, content: file.content })) {
      setFile({ ...file, saved: file.content });
      setNote('Guardado (copia anterior en .bak).');
    }
  };

  const close = () => {
    if (file.content === file.saved || window.confirm('¿Descartar los cambios?')) setFile(null);
  };

  if (!token) return <p className="text-sm text-zinc-400">Inicia sesión para ver los archivos.</p>;

  return (
    <div className="rounded-xl border border-zinc-800 p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {file ? (
          <>
            <button className={BTN} onClick={close}>← Volver</button>
            <button className={BTN} onClick={save} disabled={file.readOnly || file.content === file.saved}>Guardar</button>
          </>
        ) : (
          <>
            <button className={BTN} onClick={() => open(dir.split('/').slice(0, -1).join('/'))} disabled={!dir}>↑ Subir</button>
            <button className={BTN} onClick={() => open(dir)}>Actualizar</button>
          </>
        )}
        <span className="font-mono text-xs text-zinc-400 break-all">/{file ? file.path : dir}{file?.readOnly && ' (solo lectura)'}</span>
      </div>
      {note && <p className="text-sm text-amber-400">{note}</p>}
      {file ? (
        <textarea
          className="w-full h-[60vh] rounded-md border border-zinc-800 bg-black p-3 font-mono text-xs text-zinc-200"
          spellCheck={false}
          readOnly={file.readOnly}
          value={file.content}
          onChange={(e) => setFile({ ...file, content: e.target.value })}
        />
      ) : (
        <ul className="max-h-[60vh] overflow-auto">
          {entries.map((e) => (
            <li key={e.name}>
              <button className="w-full text-left px-2 py-1 text-sm rounded hover:bg-zinc-800" onClick={() => (e.dir ? open(join(e.name)) : read(e.name))}>
                {e.dir ? '📁' : '📄'} {e.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
