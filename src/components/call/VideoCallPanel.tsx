import { useEffect, useState, type RefObject } from 'react';
import {
  Check, Maximize2, MessageSquare, Mic, MicOff, PhoneOff,
  ScreenShare, ScreenShareOff, Video, VideoOff,
} from 'lucide-react';
import './VideoCallPanel.css';

interface VideoCallPanelProps {
  contactName: string;
  status: 'outgoing' | 'incoming' | 'connecting' | 'connected' | 'error';
  error?: string;
  muted: boolean;
  cameraEnabled: boolean;
  screenSharing: boolean;
  screenAudioEnabled: boolean;
  screenAudioVolume: number;
  screenAudioAvailable: boolean;
  screenAudioWarning: string;
  screenQualityLabel: string;
  onScreenAudioEnabledChange: (enabled: boolean) => void;
  onScreenAudioVolumeChange: (volume: number) => void;
  remoteAudioRef: RefObject<HTMLAudioElement | null>;
  remoteVideoRef: RefObject<HTMLVideoElement | null>;
  localVideoRef: RefObject<HTMLVideoElement | null>;
  onAccept: () => void;
  onReject: () => void;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onToggleScreenShare: () => void;
  onEndCall: () => void;
}

function formatDuration(seconds: number) {
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
}

export function VideoCallPanel({
  contactName, status, error, muted, cameraEnabled, screenSharing, screenAudioEnabled, screenAudioVolume, screenAudioAvailable, screenAudioWarning, screenQualityLabel, remoteAudioRef, remoteVideoRef, localVideoRef,
  onAccept, onReject, onToggleMute, onToggleCamera, onToggleScreenShare, onScreenAudioEnabledChange, onScreenAudioVolumeChange, onEndCall,
}: VideoCallPanelProps) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (status !== 'connected') return;
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  const initials = contactName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase()).join('') || '?';
  const statusLabel = status === 'incoming' ? 'ВХОДЯЩИЙ ВИДЕОЗВОНОК'
    : status === 'outgoing' ? 'ВЫЗЫВАЕМ…'
      : status === 'connected' ? 'СОЕДИНЕНИЕ УСТАНОВЛЕНО'
        : status === 'error' ? 'ОШИБКА СОЕДИНЕНИЯ' : 'СОЕДИНЯЕМ…';
  const isPending = status === 'incoming' || status === 'outgoing' || status === 'connecting';

  return (
    <section className={`video-call-panel${status === 'incoming' ? ' video-call-panel--incoming' : ''}${status === 'connected' ? ' video-call-panel--connected' : ''}${status === 'error' ? ' video-call-panel--error' : ''}`} aria-label="Видеозвонок">
      <audio ref={remoteAudioRef} autoPlay playsInline />
      <div className="video-call-topline">
        <div className="video-call-participant-label">
          <span className="call-live-indicator"><i /> {statusLabel}</span>
          {status === 'connected' && <><span className="video-call-top-separator">·</span><strong className="video-call-duration">{formatDuration(elapsed)}</strong></>}
        </div>
        <span className="video-call-secure"><Check size={12} /> P2P · WebRTC</span>
      </div>

      <div className="video-call-scene">
        <div className="video-call-main-tile">
          <video ref={remoteVideoRef} className="video-call-remote-video" autoPlay playsInline />
          {isPending && <div className="video-call-placeholder">
            <div className="video-call-scene-glow" />
            <div className="video-call-placeholder-avatar">{initials}</div>
            <strong>{contactName}</strong>
            <span>{status === 'incoming' ? 'Входящий видеозвонок' : status === 'outgoing' ? 'Ожидаем ответа собеседника' : 'Устанавливаем соединение…'}</span>
            <div className="video-call-pending-wave" aria-hidden="true">{Array.from({ length: 24 }, (_, index) => <i key={index} style={{ animationDelay: `${(index % 8) * -0.12}s` }} />)}</div>
          </div>}
          {status === 'error' && <div className="video-call-error-overlay"><strong>Не удалось подключиться</strong><span>{error || 'Проверьте соединение и попробуйте ещё раз.'}</span></div>}
          {status === 'connected' && <span className="video-call-name-tag">{contactName}</span>}
          <div className="video-call-scene-status"><i />{screenSharing ? 'Демонстрация экрана активна' : status === 'connected' ? 'Защищённое соединение' : 'P2P · WebRTC'}</div>
        </div>
        <div className={`video-call-self-tile${!cameraEnabled ? ' is-camera-off' : ''}`}>
          <video ref={localVideoRef} className="video-call-local-video" autoPlay muted playsInline />
          {!cameraEnabled && <div className="video-call-self-avatar"><VideoOff size={20} /></div>}
          <div className="video-call-self-meta"><span>Вы</span>{muted && <MicOff size={12} />}</div>
        </div>
        <button type="button" className="video-call-expand" aria-label="Развернуть видео" title="Развернуть видео" onClick={() => {
          const video = remoteVideoRef.current;
          if (video?.requestFullscreen) void video.requestFullscreen().catch(() => undefined);
        }}><Maximize2 size={16} /></button>
      </div>

      <div className="video-call-bottom">
        <div className="video-call-bottom-meta"><span>{contactName}</span><span>{error || (screenSharing ? 'Вы демонстрируете экран' : status === 'connected' ? `На связи · ${formatDuration(elapsed)}` : status === 'incoming' ? 'Ожидает вашего ответа' : 'Ожидание соединения')}</span></div>
        {status === 'incoming' ? <div className="video-call-dock video-call-dock--incoming" aria-label="Входящий видеозвонок">
          <button type="button" className="call-control call-control--incoming-reject" aria-label="Отклонить звонок" onClick={onReject}><PhoneOff size={17} />Отклонить</button>
          <button type="button" className="call-control call-control--incoming-accept" aria-label="Принять звонок" onClick={onAccept}><Video size={17} />Принять</button>
        </div> : <div className="video-call-dock-wrap">
          <div className="screen-share-audio-controls">
            <label className="screen-share-audio-toggle"><input type="checkbox" checked={screenAudioEnabled} disabled={screenSharing || status !== 'connected'} onChange={(event) => onScreenAudioEnabledChange(event.target.checked)} />Передавать системный звук</label>
            {screenSharing && screenAudioAvailable && <label className="screen-share-audio-volume"><span>Громкость звука</span><input type="range" min="0" max="1" step="0.01" value={screenAudioVolume} onChange={(event) => onScreenAudioVolumeChange(Number(event.target.value))} /><output>{Math.round(screenAudioVolume * 100)}%</output></label>}
            {screenSharing && <span className="screen-share-quality">Качество: {screenQualityLabel}</span>}
            {screenSharing && screenAudioWarning && <span className="screen-share-audio-warning">{screenAudioWarning}</span>}
          </div>
          <div className="video-call-dock" aria-label="Управление видеозвонком">
          <button type="button" className={`call-control${muted ? ' is-off' : ''}`} aria-pressed={!muted} aria-label={muted ? 'Включить микрофон' : 'Выключить микрофон'} title={muted ? 'Включить микрофон' : 'Выключить микрофон'} onClick={onToggleMute}>{muted ? <MicOff size={19} /> : <Mic size={19} />}</button>
          <button type="button" className={`call-control${cameraEnabled ? '' : ' is-off'}`} aria-pressed={cameraEnabled} aria-label={cameraEnabled ? 'Выключить камеру' : 'Включить камеру'} title={cameraEnabled ? 'Выключить камеру' : 'Включить камеру'} onClick={onToggleCamera}>{cameraEnabled ? <Video size={19} /> : <VideoOff size={19} />}</button>
          <button type="button" className={`call-control${screenSharing ? ' is-active' : ''}`} aria-pressed={screenSharing} aria-label={screenSharing ? 'Остановить демонстрацию экрана' : 'Начать демонстрацию экрана'} title={screenSharing ? 'Остановить демонстрацию' : 'Демонстрация экрана'} onClick={onToggleScreenShare} disabled={status !== 'connected'}>{screenSharing ? <ScreenShareOff size={19} /> : <ScreenShare size={19} />}</button>
          <button type="button" className="call-control call-control--chat" aria-label="Вернуться к переписке и завершить звонок" title="Завершить и вернуться в чат" onClick={onEndCall}><MessageSquare size={19} /></button>
          <span className="call-dock-divider" />
          <button type="button" className="call-control call-control--hangup" aria-label="Завершить звонок" title="Завершить звонок" onClick={onEndCall}><PhoneOff size={19} /></button>
          </div>
        </div>}
        <span className="video-call-footnote">OpenCord · Личный видеозвонок</span>
      </div>
    </section>
  );
}
