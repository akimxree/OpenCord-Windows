import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { t, useLocale, localizeError, type MessageKey } from '../../localization';

type ServerConfig = { current: string; stored: string | null; defaultUrl: string; source: string };
type ServerProbe = { ok: boolean; status: number; ready: boolean; message: string };
type PickerError={key:MessageKey;code?:number}|{raw:string};

/** Login-screen server selection. Store status keys, not localized snapshots. */
export function ServerPicker() {
  useLocale();
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState<MessageKey|null>(null);
  const [error, setError] = useState<PickerError|null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => invoke<ServerConfig>('server_config_get'))
      .then(value => { if (!cancelled) { setConfig(value); setDraft(value.source === 'stored' && value.stored ? value.stored : value.current); } })
      .catch(() => { if (!cancelled) setHidden(true); });
    return () => { cancelled = true; };
  }, []);
  if (hidden || !config) return null;
  const check = async () => {
    setBusy(true); setError(null); setStatus(null);
    try {
      const probe = await invoke<ServerProbe>('server_probe', { url: draft });
      if(probe.ready)setStatus('server.ready');else setError(probe.status===0?{key:'server.unreachable'}:probe.status===200?{key:'server.notReady'}:{key:'server.http',code:probe.status});
    } catch (err) { setError({raw:String(err)}); } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setError(null); setStatus(null);
    try {
      const next = await invoke<ServerConfig>('server_config_set', { url: draft });
      setConfig(next); setOpen(false); setStatus('server.saved');
    } catch (err) { setError({raw:String(err)}); } finally { setBusy(false); }
  };
  return <div className="server-picker" data-testid="server-picker">
    <div className="server-picker-current">
      <span className="server-picker-label">{t('server.label')}</span>
      <span className="server-picker-url" data-testid="server-current" title={config.current}>{config.current}</span>
      <button type="button" className="server-picker-toggle" onClick={() => { setOpen(!open); setError(null); setStatus(null); }}>{t(open?'common.close':'server.edit')}</button>
    </div>
    {open && <div className="server-picker-edit">
      <label className="auth-field"><span>{t('server.address')}</span><input value={draft} onChange={event => setDraft(event.target.value)} placeholder="https://chat.example.com" spellCheck={false} autoComplete="off" inputMode="url" /></label>
      <div className="server-picker-actions">
        <button type="button" onClick={() => void check()} disabled={busy || !draft.trim()}>{t('server.check')}</button>
        <button type="button" onClick={() => void save()} disabled={busy || !draft.trim()}>{t('server.save')}</button>
      </div>
      <p className="server-picker-hint">{t('server.hint')}</p>
    </div>}
    {status && <div className="server-picker-ok" role="status">{t(status)}</div>}
    {error && <div className="auth-error" role="alert">{'raw' in error?localizeError(error.raw):t(error.key,error.code===undefined?undefined:{code:error.code})}</div>}
  </div>;
}
