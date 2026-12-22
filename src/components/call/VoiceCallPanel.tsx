import { useEffect, useState, type RefObject } from 'react';
import {
  AudioLines,
  Check,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import './VoiceCallPanel.css';

interface VoiceCallPanelProps {
  contactName: string;
  status: 'outgoing' | 'incoming' | 'connecting' | 'connected' | 'error';
  error?: string;
  muted: boolean;
  speakerEnabled: boolean;
  remoteAudioRef: RefObject<HTMLAudioElement | null>;
  onAccept: () => void;
  onReject: () => void;
  onToggleMute: () => void;
  onToggleSpeaker: () => void;
  onEndCall: () => void;
}

function formatDuration(seconds: number) {
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
}

export function VoiceCallPanel({
  contactName, status, error, muted, speakerEnabled, remoteAudioRef,
  onAccept, onReject, onToggleMute, onToggleSpeaker, onEndCall,
}: VoiceCallPanelProps) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (status !== 'connected') return;
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  const initials = contactName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase()).join('') || '?';
  const statusLabel = status === 'incoming' ? 'ВХОДЯЩИЙ ЗВОНОК'
    : status === 'outgoing' ? 'ВЫЗЫВАЕМ…'
      : status === 'connected' ? 'СОЕДИНЕНИЕ УСТАНОВЛЕНО'
        : status === 'error' ? 'ОШИБКА СОЕДИНЕНИЯ' : 'СОЕДИНЯЕМ…';

  return (
    <section className={`voice-call-panel${status === 'incoming' ? ' voice-call-panel--incoming' : ''}${status === 'connected' ? ' voice-call-panel--connected' : ''}`} aria-label="Голосовой звонок">
      <audio ref={remoteAudioRef} autoPlay playsInline />
      <div className="voice-call-ambient" aria-hidden="true" />
      <div className="voice-call-topline">
        <span className="call-live-indicator"><i /> {statusLabel}</span>
        <span className="voice-call-encryption"><Check size={12} /> P2P · WebRTC{status === 'connected' ? <b className="voice-call-duration">{formatDuration(elapsed)}</b> : null}</span>
      </div>

      <div className="voice-call-center">
        <div className="voice-call-orbit" aria-hidden="true"><span /><span /><span /></div>
        <div className="voice-call-avatar-wrap">
          <div className="voice-call-avatar">
            {initials}
            <span className="voice-call-avatar-presence" />
          </div>
        </div>
        <h2>{contactName}</h2>
        <p className="voice-call-status">
          {status === 'incoming' ? 'Входящий голосовой звонок'
            : status === 'outgoing' ? 'Ожидаем ответа собеседника'
              : status === 'connected' ? `На связи · ${formatDuration(elapsed)}`
                : status === 'error' ? 'Не удалось установить звонок' : 'Устанавливаем соединение…'}
        </p>
        <div className="voice-call-waveform" aria-label="Индикатор аудио">
          {Array.from({ length: 30 }, (_, index) => <span key={index} style={{ animationDelay: `${(index % 9) * -0.13}s` }} />)}
        </div>
        <span className="voice-call-caption">{error || (status === 'connected' ? 'Защищённое соединение активно' : status === 'incoming' ? 'Ожидает вашего ответа' : 'Ожидание P2P-соединения')}</span>
      </div>

      <div className="voice-call-bottom">
        <div className="voice-call-device-hint"><AudioLines size={14} /> {status === 'connected' ? (muted ? 'Микрофон выключен' : 'Микрофон активен') : 'Микрофон · шумоподавление · эхоподавление'}</div>
        {status === 'incoming' ? (
          <div className="voice-call-dock" aria-label="Входящий звонок">
            <button type="button" className="call-control call-control--incoming-reject" aria-label="Отклонить звонок" onClick={onReject}><PhoneOff size={17} />Отклонить</button>
            <button type="button" className="call-control call-control--incoming-accept" aria-label="Принять звонок" onClick={onAccept}><Phone size={17} />Принять</button>
          </div>
        ) : (
          <div className="voice-call-dock" aria-label="Управление голосовым звонком">
            <button type="button" className={muted ? 'call-control is-off' : 'call-control'} aria-pressed={!muted} aria-label={muted ? 'Включить микрофон' : 'Выключить микрофон'} title={muted ? 'Включить микрофон' : 'Выключить микрофон'} onClick={onToggleMute}>
              {muted ? <MicOff size={19} /> : <Mic size={19} />}
            </button>
            <button type="button" className={speakerEnabled ? 'call-control' : 'call-control is-off'} aria-pressed={speakerEnabled} aria-label="Переключить звук" title="Звук" onClick={onToggleSpeaker}>
              {speakerEnabled ? <Volume2 size={19} /> : <VolumeX size={19} />}
            </button>
            <button type="button" className="call-control call-control--chat" aria-label="Вернуться к переписке" title="Переписка" onClick={onEndCall}><MessageSquare size={19} /></button>
            <span className="call-dock-divider" />
            <button type="button" className="call-control call-control--hangup" aria-label="Завершить звонок" title="Завершить звонок" onClick={onEndCall}><PhoneOff size={19} /></button>
          </div>
        )}
        <span className="voice-call-footnote">OpenCord · Личный голосовой звонок</span>
      </div>
    </section>
  );
}
