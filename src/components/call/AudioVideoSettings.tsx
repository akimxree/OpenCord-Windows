import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { RefreshCw, Mic, Volume2, Video, ShieldCheck, Film as FilmIcon } from 'lucide-react';
import { t, useLocale, getLocale, localizeError, localizeDeviceError } from '../../localization';
import { invoke } from '@tauri-apps/api/core';
import { Modal } from '../ui';
import type { PlaybackKind, PlaybackPreferences } from '../../features/chat/sequentialPlayback';

type Device = { deviceId: string; label: string };
type DeviceInfo = { id: string; name: string; createdAt: string; lastSeenAt: string; revokedAt?: string | null; current?: boolean; platform?: string | null; publicKey?: string | null };
type Props = {
  devices: { audioInputs: Device[]; audioOutputs: Device[]; videoInputs: Device[] };
  audioInputId: string; audioOutputId: string; videoInputId: string; remoteVolume: number;
  callSoundsEnabled: boolean; callSoundsVolume: number;
  playbackPreferences: PlaybackPreferences; onPlaybackPreference: (kind:PlaybackKind, enabled:boolean)=>void;
  audioProcessing: { echoCancellation: boolean; noiseSuppression: boolean; autoGainControl: boolean };
  videoQuality: '480p' | '720p' | '1080p';
  inCall?:boolean; activeMicTrack?:MediaStreamTrack|null;
  callMedia?:{connected:boolean;sharing:boolean;systemAudio:boolean;screenAudioAvailable:boolean;screenAudioVolume:number;remoteScreenAudioActive:boolean;remoteScreenVolume:number;qualityLabel:string;warning:string;onSystemAudio:(v:boolean)=>void;onScreenAudioVolume:(v:number)=>void;onRemoteScreenVolume:(v:number)=>void};
  onClose: () => void; onAudioInput: (id: string) => void; onAudioOutput: (id: string) => void; onCamera: (id: string) => void;
  onVolume: (v: number) => void; onCallSoundsEnabled: (v: boolean) => void; onCallSoundsVolume: (v: number) => void;
  onProcessing: (key: 'echoCancellation' | 'noiseSuppression' | 'autoGainControl', value: boolean) => void;
  onQuality: (v: '480p' | '720p' | '1080p') => void; onRefresh: () => void; onRecoverDevice?:()=>void;
};
export function AudioVideoSettings(p: Props) {
  useLocale();
  const [previewError, setPreviewError] = useState('');
  const [micError, setMicError] = useState('');
  const [micLevel, setMicLevel] = useState(0);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [deviceList, setDeviceList] = useState<DeviceInfo[]>([]);
  const [devicesError, setDevicesError] = useState('');
  const [deviceBusy, setDeviceBusy] = useState<string | null>(null);
  const [fingerprints, setFingerprints] = useState<Record<string, string>>({});
  const [confirmState, setConfirmState] = useState<{ message: string; action: () => Promise<void> } | null>(null);
  const [notice, setNotice] = useState('');
  const clearLocalCache = async () => {
    try { await invoke('local_cache_clear'); setNotice(t('settings.clearLocalDone')); } catch (error) { setDevicesError(localizeError(String(error))); }
  };
  const revokeAllOtherDevices = async () => {
    const others = deviceList.filter((device) => !device.current && !device.revokedAt);
    if (!others.length) { setNotice(t('settings.noOtherDevices')); return; }
    setDevicesError('');
    for (const device of others) {
      try { await invoke('device_revoke', { deviceId: device.id }); }
      catch (error) { setDevicesError(localizeError(String(error))); break; }
    }
    await loadDevices();
  };
  const loadDevices = async () => {
    try {
      setDevicesError('');
      const list = await invoke<DeviceInfo[]>('devices_list');
      setDeviceList(list);
      const map: Record<string, string> = {};
      await Promise.all(list.filter((device) => device.publicKey).map(async (device) => { map[device.id] = await formatFingerprint(device.publicKey as string); }));
      setFingerprints(map);
    } catch (error) {
      setDevicesError(`${t('settings.devicesLoadError')} ${localizeError(error instanceof Error ? error.message : String(error))}`);
    }
  };
    const formatFingerprint = async (publicKey: string) => {
    try {
      const raw = Uint8Array.from(atob(publicKey), (c) => c.charCodeAt(0));
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
      return Array.from(digest).map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase().match(/.{1,4}/g)?.join(' ') ?? '';
    } catch { return ''; }
  };
const revokeDevice = async (id: string) => {
    setDeviceBusy(id);
    try {
      await invoke('device_revoke', { deviceId: id });
      await loadDevices();
    } catch (error) {
      setDevicesError(localizeError(String(error)));
    } finally { setDeviceBusy(null); }
  };
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const ownsMicRef=useRef(false);
  const micRafRef = useRef<number>(0);
  const micContextRef = useRef<AudioContext | null>(null);
  const stopPreview = () => {
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setIsPreviewing(false);
  };
  const stopMeter = () => {
    cancelAnimationFrame(micRafRef.current);
    micRafRef.current = 0;
    if(ownsMicRef.current)micStreamRef.current?.getTracks().forEach(t => t.stop());
    ownsMicRef.current=false;
    micStreamRef.current = null;
    if (micContextRef.current) { const ctx = micContextRef.current; micContextRef.current = null; void ctx.close().catch(() => undefined); }
    setMicLevel(0);
  };
  const startPreview = async () => {
    stopPreview(); setPreviewError('');
    try {
      // The microphone level meter owns the audio capture.  The camera test
      // only opens video so a missing/busy camera can never stop the meter.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...(p.videoInputId ? { deviceId: { exact: p.videoInputId } } : {}), width: { ideal: 640 }, height: { ideal: 360 } } });
      streamRef.current = stream;
      setIsPreviewing(true);
      if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play().catch(() => undefined); }
      stream.getVideoTracks().forEach(t => t.addEventListener('ended', () => { if (streamRef.current === stream) stopPreview(); }, { once: true }));
    } catch (e) { stopPreview(); setPreviewError(e instanceof Error ? localizeDeviceError(e) : t('settings.deviceError')); }
  };
  const echoCancellation = p.audioProcessing.echoCancellation;
  const noiseSuppression = p.audioProcessing.noiseSuppression;
  const autoGainControl = p.audioProcessing.autoGainControl;
  useEffect(() => {
    let cancelled = false;
    stopMeter(); setMicError('');
    const startMeter = async () => {
      if(p.inCall&&!p.activeMicTrack){return;}
      if (!navigator.mediaDevices?.getUserMedia) { setMicError(t('settings.deviceError')); return; }
      try {
        const owns=!p.inCall;const stream=p.inCall&&p.activeMicTrack?new MediaStream([p.activeMicTrack]):await navigator.mediaDevices.getUserMedia({audio:{...(p.audioInputId?{deviceId:{exact:p.audioInputId}}:{}),echoCancellation,noiseSuppression,autoGainControl},video:false});
        if(cancelled){if(owns)stream.getTracks().forEach(t=>t.stop());return;}ownsMicRef.current=owns;
        micStreamRef.current = stream;
        const AudioContextCtor = window.AudioContext;
        if (!AudioContextCtor) return;
        const ctx = new AudioContextCtor();
        micContextRef.current = ctx;
        if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.55;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        let lastPaint = 0;
        const tick = (now: number) => {
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (const n of data) sum += (n - 128) ** 2;
          const rms = Math.sqrt(sum / data.length) / 128;
          if (now - lastPaint >= 70) {
            lastPaint = now;
            setMicLevel(Math.min(100, Math.round(rms * 320)));
          }
          micRafRef.current = requestAnimationFrame(tick);
        };
        micRafRef.current = requestAnimationFrame(tick);
      } catch (e) {
        if (!cancelled) { stopMeter(); setMicError(e instanceof Error ? localizeDeviceError(e) : t('settings.deviceError')); }
      }
    };
    void startMeter();
    const resumeAudio = () => { if (micContextRef.current?.state === 'suspended') void micContextRef.current.resume().catch(() => undefined); };
    window.addEventListener('pointerdown', resumeAudio, true);
    window.addEventListener('keydown', resumeAudio, true);
    return () => { cancelled = true; window.removeEventListener('pointerdown', resumeAudio, true); window.removeEventListener('keydown', resumeAudio, true); stopMeter(); };
  }, [p.audioInputId, echoCancellation, noiseSuppression, autoGainControl,p.inCall,p.activeMicTrack]);
  useEffect(() => { void p.onRefresh(); if(!p.inCall)void loadDevices(); return stopPreview; }, []);
  const options = (items: Device[], fallback: string) => items.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `${fallback} ${i + 1}`}</option>);
  return <Modal
    title={t(p.inCall?'call.mediaOptions':'settings.title')}
    eyebrow="OPENCORD / PREFERENCES"
    description={t(p.inCall?'settings.liveCallHint':'settings.subtitle')}
    closeLabel={t('settings.close')}
    onClose={() => { stopPreview(); p.onClose(); }}
    size="xl"
    className="oc-dialog--av"
    padded={false}
    bodyClassName="av-dialog__body-wrap"
    footer={<>
      <button type="button" className="oc-btn" onClick={()=>void p.onRefresh()}><RefreshCw size={14}/> {t('settings.refresh')}</button>
      <button type="button" className="oc-btn oc-btn--primary" onClick={()=>{stopPreview();p.onClose();}}>{t('settings.done')}</button>
    </>}
  >
      <div className="av-dialog__body"><div className="av-settings__column">
        <section className="av-settings__section"><h3><Mic size={16}/> {t('settings.audioInput')}</h3><label>{t('settings.microphone')}<select value={p.audioInputId} onChange={e=>void p.onAudioInput(e.target.value)}><option value="">{t('settings.defaultDevice')}</option>{options(p.devices.audioInputs, t('settings.microphone'))}</select></label><div className="av-settings__meter" data-testid="mic-level"><span>{t('settings.micLevel')}</span><div><i style={{width:`${micLevel}%`}}/></div><b>{Math.round(micLevel)}%</b></div>{micError && <p className="av-settings__error">{micError}</p>}<div className="av-settings__checks">{([['echoCancellation', t('settings.echo')], ['noiseSuppression', t('settings.noise')], ['autoGainControl', t('settings.gain')]] as const).map(([key,label])=><label key={key}><input type="checkbox" checked={p.audioProcessing[key]} onChange={e=>void p.onProcessing(key,e.target.checked)}/>{label}</label>)}</div></section>
        <section className="av-settings__section"><h3><Volume2 size={16}/> {t('settings.audioOutput')}</h3><label>{t('settings.outputDevice')}<select value={p.audioOutputId} onChange={e=>void p.onAudioOutput(e.target.value)}><option value="">{t('settings.defaultDevice')}</option>{options(p.devices.audioOutputs, t('settings.speaker'))}</select></label><label className="av-settings__range">{t('settings.remoteVolume')} <b>{Math.round(p.remoteVolume*100)}%</b><input type="range" min="0" max="1" step="0.01" value={p.remoteVolume} style={{'--oc-range-progress': String(p.remoteVolume * 100)+'%'} as CSSProperties} onChange={e=>p.onVolume(Number(e.target.value))}/></label><label className="av-settings__switch"><input type="checkbox" checked={p.callSoundsEnabled} onChange={e=>p.onCallSoundsEnabled(e.target.checked)}/> {t('settings.callSounds')}</label><label className="av-settings__range">{t('settings.signalVolume')} <b>{Math.round(p.callSoundsVolume*100)}%</b><input type="range" min="0" max="1" step="0.01" value={p.callSoundsVolume} style={{'--oc-range-progress': String(p.callSoundsVolume * 100)+'%'} as CSSProperties} disabled={!p.callSoundsEnabled} onChange={e=>p.onCallSoundsVolume(Number(e.target.value))}/></label></section>
        {!p.inCall&&<section className="av-settings__section"><h3><ShieldCheck size={16}/> {t('settings.devices')}</h3><div className="oc-device-list">{devicesError && <p className="av-settings__error">{devicesError}</p>}{!devicesError && deviceList.length === 0 && <p className="av-settings__hint">{t('settings.devicesEmpty')}</p>}{deviceList.map(device => <div key={device.id} className={`oc-device-row${device.revokedAt ? ' is-revoked' : ''}`}><div><strong>{device.name}</strong><small><span className={`oc-device-platform oc-device-platform--${device.platform || 'unknown'}`}>{device.platform === 'android' ? t('settings.devicePlatformPhone') : device.platform === 'windows' ? t('settings.devicePlatformDesktop') : t('settings.devicePlatformUnknown')}</span> · {device.current ? t('settings.deviceCurrent') : device.revokedAt ? t('settings.deviceRevoked') : new Intl.DateTimeFormat(getLocale() === 'ru' ? 'ru-RU' : 'en-US', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(device.lastSeenAt))}</small>{device.publicKey && <small className="oc-device-fingerprint" title={device.publicKey}>{t('settings.deviceKey')}: {fingerprints[device.id] || device.publicKey.slice(0, 16) + '…'}</small>}</div>{!device.current && !device.revokedAt && <button type="button" className="av-settings__test" disabled={deviceBusy === device.id} onClick={() => setConfirmState({ message: t('settings.deviceRevokeConfirm', { name: device.name }), action: () => revokeDevice(device.id) })}>{deviceBusy === device.id ? t('settings.deviceRevoking') : t('settings.deviceRevoke')}</button>}</div>)}{/* device list */}</div>{p.onRecoverDevice&&<button type="button" className="oc-btn" onClick={p.onRecoverDevice}>{t('deviceRecovery.action')}</button>}<button type="button" className="av-settings__test" disabled={deviceList.filter((device) => !device.current && !device.revokedAt).length === 0} onClick={() => setConfirmState({ message: t('settings.revokeOthersConfirm'), action: revokeAllOtherDevices })}>{t('settings.revokeOthers')}</button><button type="button" className="av-settings__test" onClick={() => setConfirmState({ message: t('settings.clearLocalConfirm'), action: clearLocalCache })}>{t('settings.clearLocal')}</button></section>}
      </div><div className="av-settings__column">
        <section className="av-settings__section"><h3><Video size={16}/> {t('settings.video')}</h3><div className={`av-settings__preview${isPreviewing ? ' is-active' : ''}`}><video ref={videoRef} autoPlay muted playsInline/>{!isPreviewing && <div className="av-settings__preview-empty"><Video size={24}/><span>{t('settings.cameraPreview')}</span></div>}</div><label>{t('settings.camera')}<select value={p.videoInputId} onChange={e=>void p.onCamera(e.target.value)}><option value="">{t('settings.defaultDevice')}</option>{options(p.devices.videoInputs, t('settings.camera'))}</select></label><label>{t('settings.videoQuality')}<select value={p.videoQuality} onChange={e=>void p.onQuality(e.target.value as Props['videoQuality'])}><option value="480p">{t('settings.qualityLow')}</option><option value="720p">{t('settings.qualityNormal')}</option><option value="1080p">{t('settings.qualityHigh')}</option></select></label>{previewError && <p className="av-settings__error">{previewError}</p>}{!p.inCall&&<button className="av-settings__test" type="button" onClick={()=>isPreviewing ? stopPreview() : void startPreview()}>{isPreviewing ? t('settings.testStop') : t('settings.testStart')}</button>}{p.inCall&&<p className="av-settings__hint">{t('settings.cameraCallHint')}</p>}</section>
        {p.callMedia&&<section className="av-settings__section"><h3><Volume2 size={16}/>{t('call.shareSystemAudio')}</h3><label className="av-settings__switch"><input type="checkbox" checked={p.callMedia.systemAudio} disabled={p.callMedia.sharing||!p.callMedia.connected} onChange={event=>p.callMedia?.onSystemAudio(event.target.checked)}/>{t('call.shareSystemAudio')}</label>{p.callMedia.sharing&&p.callMedia.screenAudioAvailable&&<label className="av-settings__range">{t('call.yourAudioVolume')}<b>{Math.round(p.callMedia.screenAudioVolume*100)}%</b><input type="range" min="0" max="1" step=".01" value={p.callMedia.screenAudioVolume} style={{'--oc-range-progress': String(p.callMedia.screenAudioVolume * 100)+'%'} as CSSProperties} onChange={event=>p.callMedia?.onScreenAudioVolume(Number(event.target.value))}/></label>}{p.callMedia.remoteScreenAudioActive&&<label className="av-settings__range">{t('call.remoteScreenAudio')}<b>{Math.round(p.callMedia.remoteScreenVolume*100)}%</b><input type="range" min="0" max="1" step=".01" value={p.callMedia.remoteScreenVolume} style={{'--oc-range-progress': String(p.callMedia.remoteScreenVolume * 100)+'%'} as CSSProperties} onChange={event=>p.callMedia?.onRemoteScreenVolume(Number(event.target.value))}/></label>}{p.callMedia.sharing&&<small>{t('call.screenQuality',{label:p.callMedia.qualityLabel})}</small>}{p.callMedia.warning&&<p role="status" className="av-settings__hint">{p.callMedia.warning}</p>}</section>}
        <section className="av-settings__section"><h3><FilmIcon size={16}/> {t('settings.messagePlayback')}</h3><p className="av-settings__hint">{t('settings.messagePlaybackHint')}</p><label className="av-settings__switch"><input type="checkbox" checked={p.playbackPreferences.audio} onChange={e=>p.onPlaybackPreference('audio',e.target.checked)}/> {t('settings.autoplayVoice')}</label><label className="av-settings__switch"><input type="checkbox" checked={p.playbackPreferences.video} onChange={e=>p.onPlaybackPreference('video',e.target.checked)}/> {t('settings.autoplayVideo')}</label></section>
        <div className="av-settings__privacy"><ShieldCheck size={17}/><span>{t('settings.privacy')}</span></div>
      </div></div>
      {notice && <div className="av-dialog__notice" role="status">{notice}<button type="button" className="oc-btn" onClick={() => setNotice('')}>{t('common.close')}</button></div>}
      {confirmState && <div className="oc-dialog-confirm" role="alertdialog" aria-modal="true" aria-label={confirmState.message}>
        <div className="oc-dialog-confirm__box">
          <p>{confirmState.message}</p>
          <div className="oc-btn-row">
            <button type="button" className="oc-btn" onClick={() => setConfirmState(null)}>{t('common.cancel')}</button>
            <button type="button" className="oc-btn oc-btn--danger" onClick={() => { const current = confirmState; setConfirmState(null); void current.action(); }}>{t('common.confirm')}</button>
          </div>
        </div>
      </div>}
  </Modal>;
}
