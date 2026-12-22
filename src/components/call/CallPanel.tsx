import { useEffect, useState, type RefObject } from 'react';
import {
  Check, Maximize2, MessageSquare, Mic, MicOff, Phone, PhoneOff,
  ScreenShare, ScreenShareOff, Video, VideoOff, Volume2,
} from 'lucide-react';
import './VideoCallPanel.css';
import './VoiceCallPanel.css';
import './CallPanel.css';

export interface CallPanelProps {
  contactName: string;
  status: 'outgoing' | 'incoming' | 'connecting' | 'connected' | 'error';
  error?: string;
  muted: boolean;
  cameraEnabled: boolean;
  remoteHasVideo: boolean;
  cameraWarning?: string;
  screenSharing: boolean;
  screenAudioEnabled: boolean;
  screenAudioVolume: number;
  screenAudioAvailable: boolean;
  screenAudioWarning: string;
  screenQualityLabel: string;
  remoteScreenAudioActive: boolean;
  remoteScreenVolume: number;
  onRemoteScreenVolumeChange: (volume: number) => void;
  remoteScreenAudioRef: RefObject<HTMLAudioElement | null>;
  chatOpen: boolean;
  unreadChatCount: number;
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
  onToggleChat: () => void;
  onEndCall: () => void;
}

export function formatCallDuration(seconds: number) {
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
}

/**
 * Unified call surface. There is no separate voice/video call mode anymore:
 * the call always starts with audio and the camera can be switched on or off
 * at any moment through the same dock.
 */
export function CallPanel({
  contactName, status, error, muted, cameraEnabled, remoteHasVideo, cameraWarning, screenSharing, screenAudioEnabled,
  screenAudioVolume, screenAudioAvailable, screenAudioWarning, screenQualityLabel, chatOpen, unreadChatCount,
  remoteScreenAudioActive, remoteScreenVolume, remoteAudioRef, remoteScreenAudioRef, remoteVideoRef, localVideoRef,
  onAccept, onReject, onToggleMute, onToggleCamera, onToggleScreenShare, onToggleChat,
  onScreenAudioEnabledChange, onScreenAudioVolumeChange, onRemoteScreenVolumeChange, onEndCall,
}: CallPanelProps) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (status !== 'connected') {
      setElapsed(0);
      return;
    }
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  const initials = contactName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase()).join('') || '?';
  const statusLabel = status === 'incoming' ? 'ВХОДЯЩИЙ ЗВОНОК'
    : status === 'outgoing' ? 'ВЫЗЫВАЕМ…'
      : status === 'connected' ? 'СОЕДИНЕНИЕ УСТАНОВЛЕНО'
        : status === 'error' ? 'ОШИБКА СОЕДИНЕНИЯ' : 'СОЕДИНЯЕМ…';
  const isPending = status === 'incoming' || status === 'outgoing' || status === 'connecting';
  const isVideoSurface = (status === 'connected' || status === 'error') && (remoteHasVideo || cameraEnabled || screenSharing);
  const selfTileVisible = cameraEnabled || screenSharing;

  return (
    <section className={`video-call-panel call-panel${isVideoSurface ? ' call-panel--video' : ' call-panel--audio'}${status === 'incoming' ? ' video-call-panel--incoming' : ''}${status === 'connected' ? ' video-call-panel--connected' : ''}${status === 'error' ? ' video-call-panel--error' : ''}`} aria-label="Звонок OpenCord">
      <audio ref={remoteAudioRef} autoPlay playsInline />
      {/* Separate playback path for captured system audio from the remote share. */}
      <audio ref={remoteScreenAudioRef} autoPlay playsInline />
      <div className="video-call-topline">
        <div className="video-call-participant-label">
          <span className="call-live-indicator"><i /> {statusLabel}</span>
          {status === 'connected' && <><span className="video-call-top-separator">·</span><strong className="video-call-duration">{formatCallDuration(elapsed)}</strong></>}
        </div>
        <span className="video-call-secure"><Check size={12} /> P2P · WebRTC</span>
      </div>

      <div className="video-call-scene">
        <div className="video-call-main-tile">
          {/* Audio is played only by the dedicated <audio> element so participant volume, sink and mute stay authoritative. */}
          <video ref={remoteVideoRef} className="video-call-remote-video" autoPlay playsInline muted />
          {isPending && <div className="video-call-placeholder">
            <div className="video-call-scene-glow" />
            <div className="video-call-placeholder-avatar">{initials}</div>
            <strong>{contactName}</strong>
            <span>{status === 'incoming' ? 'Входящий звонок' : status === 'outgoing' ? 'Ожидаем ответа собеседника' : 'Устанавливаем соединение…'}</span>
            <div className="video-call-pending-wave" aria-hidden="true">{Array.from({ length: 24 }, (_, index) => <i key={index} style={{ animationDelay: `${(index % 8) * -0.12}s` }} />)}</div>
          </div>}
          {status === 'error' && <div className="video-call-error-overlay"><strong>Не удалось подключиться</strong><span>{error || 'Проверьте соединение и попробуйте ещё раз.'}</span></div>}
          {status === 'connected' && !remoteHasVideo && <div className="video-call-placeholder call-panel-audio-stage">
            <div className="video-call-placeholder-avatar">{initials}</div>
            <strong>{contactName}</strong>
            <span>{screenSharing ? 'Вы демонстрируете экран' : cameraEnabled ? 'Ожидаем видео собеседника' : 'Аудиосвязь активна'}</span>
            <div className="video-call-pending-wave" aria-hidden="true">{Array.from({ length: 24 }, (_, index) => <i key={index} style={{ animationDelay: `${(index % 8) * -0.12}s` }} />)}</div>
            <div className="call-panel-audio-caption"><Mic size={13} /> {muted ? 'Ваш микрофон выключен' : 'Ваш микрофон активен'}</div>
          </div>}
          {status === 'connected' && <span className="video-call-name-tag">{contactName}{!remoteHasVideo && cameraEnabled ? ' · ваша камера включена' : ''}</span>}
          <div className="video-call-scene-status"><i />{screenSharing ? 'Демонстрация экрана активна' : status === 'connected' ? (remoteHasVideo ? 'Защищённое соединение' : 'Голосовая связь · камера по желанию') : 'P2P · WebRTC'}</div>
        </div>
        {selfTileVisible && <div className={`video-call-self-tile${!cameraEnabled && !screenSharing ? ' is-camera-off' : ''}`}>
          <video ref={localVideoRef} className="video-call-local-video" autoPlay muted playsInline />
          {!cameraEnabled && !screenSharing && <div className="video-call-self-avatar"><VideoOff size={20} /></div>}
          <div className="video-call-self-meta"><span>{screenSharing ? 'Ваш экран' : 'Вы'}</span>{muted && <MicOff size={12} />}</div>
        </div>}
        {remoteHasVideo && <button type="button" className="video-call-expand" aria-label="Развернуть видео" title="Развернуть видео" onClick={() => {
          const video = remoteVideoRef.current;
          if (video?.requestFullscreen) void video.requestFullscreen().catch(() => undefined);
        }}><Maximize2 size={16} /></button>}
      </div>

      <div className="video-call-bottom">
        <div className="video-call-bottom-meta"><span>{contactName}</span><span>{error || (screenSharing ? 'Вы демонстрируете экран' : status === 'connected' ? `На связи · ${formatCallDuration(elapsed)}` : status === 'incoming' ? 'Ожидает вашего ответа' : 'Ожидание соединения')}</span>{cameraWarning && <span className="call-panel-camera-warning" role="alert">{cameraWarning}</span>}</div>
        {status === 'incoming' ? <div className="video-call-dock video-call-dock--incoming" aria-label="Входящий звонок">
          <button type="button" className="call-control call-control--incoming-reject" aria-label="Отклонить звонок" onClick={onReject}><PhoneOff size={17} />Отклонить</button>
          <button type="button" className="call-control call-control--incoming-accept" aria-label="Принять звонок" onClick={onAccept}><Phone size={17} />Принять</button>
        </div> : <div className="video-call-dock-wrap">
          <div className="screen-share-audio-controls">
            <label className="screen-share-audio-toggle"><input type="checkbox" checked={screenAudioEnabled} disabled={screenSharing || status !== 'connected'} onChange={(event) => onScreenAudioEnabledChange(event.target.checked)} />Передавать системный звук</label>
            {screenSharing && screenAudioAvailable && <label className="screen-share-audio-volume"><span>Громкость вашего звука</span><input type="range" min="0" max="1" step="0.01" value={screenAudioVolume} onChange={(event) => onScreenAudioVolumeChange(Number(event.target.value))} /></label>}
            {remoteScreenAudioActive && <label className="screen-share-audio-volume screen-share-remote-volume" title="Громкость системного звука из демонстрации собеседника"><span><Volume2 size={12} /> Звук демонстрации</span><input type="range" min="0" max="1" step="0.01" value={remoteScreenVolume} aria-label="Громкость звука демонстрации экрана" onChange={(event) => onRemoteScreenVolumeChange(Number(event.target.value))} /><output>{Math.round(remoteScreenVolume * 100)}%</output></label>}
            {screenSharing && <span className="screen-share-quality">Качество: {screenQualityLabel}</span>}
            {screenSharing && screenAudioWarning && <span className="screen-share-audio-warning">{screenAudioWarning}</span>}
          </div>
          <div className="video-call-dock" aria-label="Управление звонком">
            <button type="button" className={`call-control${muted ? ' is-off' : ''}`} aria-pressed={!muted} aria-label={muted ? 'Включить микрофон' : 'Выключить микрофон'} title={muted ? 'Включить микрофон' : 'Выключить микрофон'} onClick={onToggleMute}>{muted ? <MicOff size={19} /> : <Mic size={19} />}</button>
            <button type="button" className={`call-control${cameraEnabled ? ' is-active' : ' is-off'}`} aria-pressed={cameraEnabled} aria-label={cameraEnabled ? 'Выключить камеру' : 'Включить камеру'} title={cameraEnabled ? 'Выключить камеру' : 'Включить камеру'} onClick={onToggleCamera}>{cameraEnabled ? <Video size={19} /> : <VideoOff size={19} />}</button>
            <button type="button" className={`call-control${screenSharing ? ' is-active' : ''}`} aria-pressed={screenSharing} aria-label={screenSharing ? 'Остановить демонстрацию экрана' : 'Начать демонстрацию экрана'} title={screenSharing ? 'Остановить демонстрацию' : 'Демонстрация экрана'} onClick={onToggleScreenShare} disabled={status !== 'connected'}>{screenSharing ? <ScreenShareOff size={19} /> : <ScreenShare size={19} />}</button>
            <button type="button" className={`call-control call-control--chat${chatOpen ? ' is-active' : ''}`} aria-pressed={chatOpen} aria-label={chatOpen ? 'Скрыть переписку' : 'Открыть переписку'} title={chatOpen ? 'Скрыть переписку' : 'Переписка во время звонка'} onClick={onToggleChat}>
              <MessageSquare size={19} />
              {!chatOpen && unreadChatCount > 0 && <span className="call-chat-badge" aria-label={`Новых сообщений: ${unreadChatCount}`}>{unreadChatCount > 99 ? '99+' : unreadChatCount}</span>}
            </button>
            <span className="call-dock-divider" />
            <button type="button" className="call-control call-control--hangup" aria-label="Завершить звонок" title="Завершить звонок" onClick={onEndCall}><PhoneOff size={19} /></button>
          </div>
        </div>}
        <span className="video-call-footnote">OpenCord · единая система звонков</span>
      </div>
    </section>
  );
}
