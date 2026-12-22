import { useEffect, useState } from 'react';
import { Settings2, RefreshCw } from 'lucide-react';

type Device = { deviceId: string; label: string };
type Props = {
  devices: { audioInputs: Device[]; audioOutputs: Device[]; videoInputs: Device[] };
  audioInputId: string; audioOutputId: string; videoInputId: string;
  remoteVolume: number; callSoundsEnabled: boolean; callSoundsVolume: number; audioProcessing: { echoCancellation: boolean; noiseSuppression: boolean; autoGainControl: boolean };
  videoQuality: '480p' | '720p' | '1080p';
  onAudioInput: (id: string) => void; onAudioOutput: (id: string) => void; onCamera: (id: string) => void;
  onVolume: (value: number) => void; onCallSoundsEnabled: (enabled: boolean) => void; onCallSoundsVolume: (value: number) => void; onProcessing: (key: 'echoCancellation' | 'noiseSuppression' | 'autoGainControl', value: boolean) => void;
  onQuality: (quality: '480p' | '720p' | '1080p') => void; onRefresh: () => void;
};
export function CallDeviceSettings(props: Props) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (open) void props.onRefresh(); }, [open]);
  const label = (device: Device, index: number, fallback: string) => device.label || `${fallback} ${index + 1}`;
  return <div className="call-device-settings">
    <button className="call-device-settings__toggle" type="button" aria-expanded={open} onClick={() => setOpen(v => !v)}><Settings2 size={15}/> Устройства и качество</button>
    {open && <div className="call-device-settings__panel">
      <label>Микрофон<select value={props.audioInputId} onChange={e => void props.onAudioInput(e.target.value)}><option value="">По умолчанию</option>{props.devices.audioInputs.map((d,i)=><option key={d.deviceId} value={d.deviceId}>{label(d,i,'Микрофон')}</option>)}</select></label>
      <label>Вывод звука<select value={props.audioOutputId} onChange={e => void props.onAudioOutput(e.target.value)}><option value="">По умолчанию</option>{props.devices.audioOutputs.map((d,i)=><option key={d.deviceId} value={d.deviceId}>{label(d,i,'Динамик')}</option>)}</select></label>
      <label>Камера<select value={props.videoInputId} onChange={e => void props.onCamera(e.target.value)}><option value="">По умолчанию</option>{props.devices.videoInputs.map((d,i)=><option key={d.deviceId} value={d.deviceId}>{label(d,i,'Камера')}</option>)}</select></label>
      <label className="call-device-settings__range">Громкость сигналов звонка <output>{Math.round(props.callSoundsVolume*100)}%</output><input type="range" min="0" max="1" step="0.01" value={props.callSoundsVolume} onChange={e=>props.onCallSoundsVolume(Number(e.target.value))} disabled={!props.callSoundsEnabled}/></label>
      <label className="call-device-settings__check"><input type="checkbox" checked={props.callSoundsEnabled} onChange={e=>props.onCallSoundsEnabled(e.target.checked)}/> Звуки входящих и исходящих звонков</label>
      <label className="call-device-settings__range">Громкость собеседника <output>{Math.round(props.remoteVolume*100)}%</output><input type="range" min="0" max="1" step="0.01" value={props.remoteVolume} onChange={e=>props.onVolume(Number(e.target.value))}/></label>
      <label>Качество видео<select value={props.videoQuality} onChange={e=>void props.onQuality(e.target.value as Props['videoQuality'])}><option value="480p">Экономное · 480p</option><option value="720p">Стандартное · 720p</option><option value="1080p">Высокое · 1080p</option></select></label>
      <div className="call-device-settings__checks">
        <label><input type="checkbox" checked={props.audioProcessing.echoCancellation} onChange={e=>void props.onProcessing('echoCancellation',e.target.checked)}/> Эхоподавление</label>
        <label><input type="checkbox" checked={props.audioProcessing.noiseSuppression} onChange={e=>void props.onProcessing('noiseSuppression',e.target.checked)}/> Шумоподавление</label>
        <label><input type="checkbox" checked={props.audioProcessing.autoGainControl} onChange={e=>void props.onProcessing('autoGainControl',e.target.checked)}/> Автоусиление микрофона</label>
      </div>
      <button type="button" className="call-device-settings__refresh" onClick={()=>void props.onRefresh()}><RefreshCw size={13}/> Обновить список устройств</button>
    </div>}
  </div>;
}
