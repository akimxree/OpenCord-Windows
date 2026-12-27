import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

type ServerConfig = { current: string; stored: string | null; defaultUrl: string; source: string };
type ServerProbe = { ok: boolean; status: number; ready: boolean; message: string };

/** Login-screen server selection: shows the current server, checks
 * /health/ready and stores the choice. Changing the server ends the session
 * and clears the local cache in the Rust layer. Hidden when the Tauri command
 * is unavailable (plain-browser UI tests). */
export function ServerPicker() {
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => invoke<ServerConfig>('server_config_get'))
      .then((value) => { if (!cancelled) { setConfig(value); setDraft(value.source === 'stored' && value.stored ? value.stored : value.current); } })
      .catch(() => { if (!cancelled) setHidden(true); });
    return () => { cancelled = true; };
  }, []);

  if (hidden || !config) return null;

  const check = async () => {
    setBusy(true); setError(''); setStatus('');
    try {
      const probe = await invoke<ServerProbe>('server_probe', { url: draft });
      if (probe.ready) setStatus(probe.message); else setError(probe.message);
    } catch (err) { setError(String(err)); } finally { setBusy(false); }
  };

  const save = async () => {
    setBusy(true); setError(''); setStatus('');
    try {
      const next = await invoke<ServerConfig>('server_config_set', { url: draft });
      setConfig(next); setOpen(false); setStatus('Адрес сервера сохранён. Войдите снова.');
    } catch (err) { setError(String(err)); } finally { setBusy(false); }
  };

  return (
    <div className="server-picker" data-testid="server-picker">
      <div className="server-picker-current">
        <span className="server-picker-label">Сервер</span>
        <span className="server-picker-url" data-testid="server-current" title={config.current}>{config.current}</span>
        <button type="button" className="server-picker-toggle" onClick={() => { setOpen(!open); setError(''); setStatus(''); }}>{open ? 'Скрыть' : 'Изменить'}</button>
      </div>
      {open && (
        <div className="server-picker-edit">
          <label className="auth-field"><span>Адрес сервера</span><input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="https://chat.example.com" spellCheck={false} autoComplete="off" inputMode="url" /></label>
          <div className="server-picker-actions">
            <button type="button" onClick={() => void check()} disabled={busy || !draft.trim()}>Проверить</button>
            <button type="button" onClick={() => void save()} disabled={busy || !draft.trim()}>Сохранить</button>
          </div>
          <p className="server-picker-hint">Нужен HTTPS (исключение — localhost). Смена сервера завершает сеанс и очищает локальный кэш.</p>
          {status && <div className="server-picker-ok" role="status">{status}</div>}
          {error && <div className="auth-error" role="alert">{error}</div>}
        </div>
      )}
    </div>
  );
}
