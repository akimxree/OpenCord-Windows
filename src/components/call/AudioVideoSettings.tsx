import { useEffect, useRef, useState } from 'react';
import { X, RefreshCw, Mic, Volume2, Video, ShieldCheck } from 'lucide-react';

type Device = { deviceId: string; label: string };
type Props = {
  devices: { audioInputs: Device[]; audioOutputs: Device[]; videoInputs: Device[] };
  audioInputId: string; audioOutputId: string; videoInputId: string; remoteVolume: number;
  callSoundsEnabled: boolean; callSoundsVolume: number;
  audioProcessing: { echoCancellation: boolean; noiseSuppression: boolean; autoGainControl: boolean };
  videoQuality: '480p' | '720p' | '1080p';
  onClose: () => void; onAudioInput: (id: string) => void; onAudioOutput: (id: string) => void; onCamera: (id: string) => void;
  onVolume: (v: number) => void; onCallSoundsEnabled: (v: boolean) => void; onCallSoundsVolume: (v: number) => void;
  onProcessing: (key: 'echoCancellation' | 'noiseSuppression' | 'autoGainControl', value: boolean) => void;
  onQuality: (v: '480p' | '720p' | '1080p') => void; onRefresh: () => void;
};
export function AudioVideoSettings(p: Props) {
  const [previewError, setPreviewError] = useState('');
  const [micLevel, setMicLevel] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);
  const audioContextRef = useRef<AudioContext | null>(null);
  const stopPreview = () => {
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    cancelAnimationFrame(rafRef.current);
    if (videoRef.current) videoRef.current.srcObject = null;
    if (audioContextRef.current) { const ctx = audioContextRef.current; audioContextRef.current = null; void ctx.close().catch(() => undefined); }
    setMicLevel(0);
  };
  const startPreview = async () => {
    stopPreview(); setPreviewError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(p.audioInputId ? { deviceId: { exact: p.audioInputId } } : {}), echoCancellation: p.audioProcessing.echoCancellation, noiseSuppression: p.audioProcessing.noiseSuppression, autoGainControl: p.audioProcessing.autoGainControl }, video: { ...(p.videoInputId ? { deviceId: { exact: p.videoInputId } } : {}), width: { ideal: 640 }, height: { ideal: 360 } } });
      streamRef.current = stream;
      if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play().catch(() => undefined); }
      const AudioContextCtor = window.AudioContext;
      if (AudioContextCtor) {
        const ctx = new AudioContextCtor(); const analyser = ctx.createAnalyser(); analyser.fftSize = 256;
        audioContextRef.current = ctx;
        ctx.createMediaStreamSource(stream).connect(analyser); const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => { analyser.getByteTimeDomainData(data); let sum = 0; for (const n of data) sum += (n - 128) ** 2; setMicLevel(Math.min(100, Math.sqrt(sum / data.length) * 2.2)); rafRef.current = requestAnimationFrame(tick); };
        tick(); stream.getTracks().forEach(t => t.addEventListener('ended', () => {
          if (audioContextRef.current === ctx) audioContextRef.current = null;
          void ctx.close().catch(() => undefined);
        }, { once: true }));
      }
    } catch (e) { stopPreview(); setPreviewError(e instanceof Error ? e.message : 'Не удалось получить доступ к устройствам.'); }
  };
  useEffect(() => { void p.onRefresh(); return stopPreview; }, []);
  const options = (items: Device[], fallback: string) => items.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `${fallback} ${i + 1}`}</option>);
  return <div className="av-settings-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) p.onClose(); }}>
    <section className="av-settings" role="dialog" aria-modal="true" aria-labelledby="av-settings-title">
      <header className="av-settings__header"><div><span className="av-settings__eyebrow">OPENCORD / PREFERENCES</span><h2 id="av-settings-title">Аудио и видео<span>.</span></h2><p>Настрой устройства перед звонком.</p></div><button className="av-settings__close" onClick={p.onClose} aria-label="Закрыть"><X size={19}/></button></header>
      <div className="av-settings__body"><div className="av-settings__column">
        <section className="av-settings__section"><h3><Mic size={16}/> Ввод звука</h3><label>Микрофон<select value={p.audioInputId} onChange={e=>void p.onAudioInput(e.target.value)}><option value="">Системное устройство по умолчанию</option>{options(p.devices.audioInputs,'Микрофон')}</select></label><div className="av-settings__meter"><span>Уровень микрофона</span><div><i style={{width:`${micLevel}%`}}/></div><b>{Math.round(micLevel)}%</b></div><div className="av-settings__checks">{([['echoCancellation','Эхоподавление'],['noiseSuppression','Шумоподавление'],['autoGainControl','Автоусиление']] as const).map(([key,label])=><label key={key}><input type="checkbox" checked={p.audioProcessing[key]} onChange={e=>void p.onProcessing(key,e.target.checked)}/>{label}</label>)}</div></section>
        <section className="av-settings__section"><h3><Volume2 size={16}/> Вывод звука</h3><label>Устройство вывода<select value={p.audioOutputId} onChange={e=>void p.onAudioOutput(e.target.value)}><option value="">Системное устройство по умолчанию</option>{options(p.devices.audioOutputs,'Динамик')}</select></label><label className="av-settings__range">Громкость собеседника <b>{Math.round(p.remoteVolume*100)}%</b><input type="range" min="0" max="1" step="0.01" value={p.remoteVolume} onChange={e=>p.onVolume(Number(e.target.value))}/></label><label className="av-settings__switch"><input type="checkbox" checked={p.callSoundsEnabled} onChange={e=>p.onCallSoundsEnabled(e.target.checked)}/> Звуки звонков</label><label className="av-settings__range">Громкость сигналов <b>{Math.round(p.callSoundsVolume*100)}%</b><input type="range" min="0" max="1" step="0.01" value={p.callSoundsVolume} disabled={!p.callSoundsEnabled} onChange={e=>p.onCallSoundsVolume(Number(e.target.value))}/></label></section>
      </div><div className="av-settings__column">
        <section className="av-settings__section"><h3><Video size={16}/> Видео</h3><div className="av-settings__preview"><video ref={videoRef} muted playsInline/><div className="av-settings__preview-empty"><Video size={24}/><span>Предпросмотр камеры</span></div></div><label>Камера<select value={p.videoInputId} onChange={e=>void p.onCamera(e.target.value)}><option value="">Системное устройство по умолчанию</option>{options(p.devices.videoInputs,'Камера')}</select></label><label>Качество видео<select value={p.videoQuality} onChange={e=>void p.onQuality(e.target.value as Props['videoQuality'])}><option value="480p">Экономное · 480p</option><option value="720p">Стандартное · 720p</option><option value="1080p">Высокое · 1080p</option></select></label>{previewError && <p className="av-settings__error">{previewError}</p>}<button className="av-settings__test" onClick={()=>streamRef.current ? stopPreview() : void startPreview()}>{streamRef.current ? 'Остановить тест' : 'Проверить микрофон и камеру'}</button></section>
        <div className="av-settings__privacy"><ShieldCheck size={17}/><span>Проверка использует локальный доступ к устройствам. Поток не отправляется собеседнику.</span></div>
      </div></div>
      <footer className="av-settings__footer"><button onClick={()=>void p.onRefresh()}><RefreshCw size={14}/> Обновить устройства</button><button className="av-settings__done" onClick={()=>{stopPreview();p.onClose();}}>Готово</button></footer>
    </section>
  </div>;
}
