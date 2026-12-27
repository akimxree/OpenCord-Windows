import { useEffect, useState, type RefObject } from 'react';
import {
  Check, Maximize2, MessageSquare, Mic, MicOff, Phone, PhoneOff,
  ScreenShare, ScreenShareOff, Video, VideoOff, Volume2,
} from 'lucide-react';
import './VideoCallPanel.css';
import './VoiceCallPanel.css';
import './CallPanel.css';
import { t, useLocale, localizeCallError } from '../../localization';

export interface CallPanelProps {
  contactName: string;
  avatarUrl?: string | null;
  isAndroidRuntime?: boolean;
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
  stickers?: { id: string; emoji: string; x: number; y: number; size: number }[];
  incomingStickersAllowed: boolean;
  onIncomingStickersChange: (allowed: boolean) => void;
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
  contactName, avatarUrl, isAndroidRuntime = false, status, error, muted, cameraEnabled, remoteHasVideo, cameraWarning, screenSharing, screenAudioEnabled,
  screenAudioVolume, screenAudioAvailable, screenAudioWarning, screenQualityLabel, chatOpen, unreadChatCount,
  remoteScreenAudioActive, remoteScreenVolume, remoteAudioRef, remoteScreenAudioRef, remoteVideoRef, localVideoRef, stickers, incomingStickersAllowed, onIncomingStickersChange,
  onAccept, onReject, onToggleMute, onToggleCamera, onToggleScreenShare, onToggleChat,
  onScreenAudioEnabledChange, onScreenAudioVolumeChange, onRemoteScreenVolumeChange, onEndCall,
}: CallPanelProps) {
  useLocale();
  const [elapsed, setElapsed] = useState(0);
  const [shareExpanded, setShareExpanded] = useState(false);

  useEffect(() => {
    if (!shareExpanded) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setShareExpanded(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shareExpanded]);

  useEffect(() => {
    document.body.classList.toggle('oc-call-expanded', shareExpanded);
    return () => document.body.classList.remove('oc-call-expanded');
  }, [shareExpanded]);

  useEffect(() => {
    if (!screenSharing && !remoteHasVideo) setShareExpanded(false);
  }, [screenSharing, remoteHasVideo]);
  useEffect(() => {
    if (status !== 'connected') {
      setElapsed(0);
      return;
    }
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  const initials = contactName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase()).join('') || '?';
  const statusLabel = status === 'incoming' ? t('call.incomingRing')
    : status === 'outgoing' ? t('call.calling')
      : status === 'connected' ? t('call.connectedCaps')
        : status === 'error' ? t('call.errorCaps') : t('call.connectingCaps');
  const isPending = status === 'incoming' || status === 'outgoing' || status === 'connecting';
  const isVideoSurface = (status === 'connected' || status === 'error') && (remoteHasVideo || cameraEnabled || screenSharing);
  const selfTileVisible = cameraEnabled || screenSharing;

  return (
    <section className={`video-call-panel call-panel${shareExpanded ? ' video-call-panel--expanded' : ''}${isVideoSurface ? ' call-panel--video' : ' call-panel--audio'}${status === 'incoming' ? ' video-call-panel--incoming' : ''}${status === 'connected' ? ' video-call-panel--connected' : ''}${status === 'error' ? ' video-call-panel--error' : ''}`} aria-label={t('call.aria')}>
      <audio ref={remoteAudioRef} autoPlay playsInline />
      {/* Separate playback path for captured system audio from the remote share. */}
      <audio ref={remoteScreenAudioRef} autoPlay playsInline />
      <div className="video-call-topline">
        <div className="video-call-participant-label">
          <span className="call-live-indicator"><i /> {statusLabel}</span>
          {status === 'connected' && <><span className="video-call-top-separator">·</span><strong className="video-call-duration">{formatCallDuration(elapsed)}</strong></>}
        </div>
        {status === 'connected' && <span className="video-call-secure"><Check size={12} /> P2P · WebRTC</span>}
      </div>

      <div className="video-call-scene">
        <div className="video-call-main-tile">
          {/* Audio is played only by the dedicated <audio> element so participant volume, sink and mute stay authoritative. */}
          <video ref={remoteVideoRef} className="video-call-remote-video" autoPlay playsInline muted />
          <div className="sticker-overlay" aria-hidden="true">{stickers?.map((sticker) => <span key={sticker.id} className="sticker-overlay-item" style={{ left: `${sticker.x * 100}%`, top: `${sticker.y * 100}%`, fontSize: `${sticker.size}px` }}>{sticker.emoji}</span>)}</div>
          {isPending && <div className="video-call-placeholder">
            <div className="video-call-scene-glow" />
            <div className="video-call-placeholder-avatar">{avatarUrl ? <img src={avatarUrl} alt="" /> : initials}</div>
            <strong>{contactName}</strong>
            <span>{status === 'incoming' ? t('call.incoming') : status === 'outgoing' ? t('call.waitingPeer') : t('call.connecting')}</span>
            <div className="video-call-pending-wave" aria-hidden="true">{Array.from({ length: 24 }, (_, index) => <i key={index} style={{ animationDelay: `${(index % 8) * -0.12}s` }} />)}</div>
          </div>}
          {status === 'error' && <div className="video-call-error-overlay"><strong>{t('call.connectErrorTitle')}</strong><span>{(error && localizeCallError(error)) || t('call.connectErrorBody')}</span></div>}
          {status === 'connected' && !remoteHasVideo && <div className="video-call-placeholder call-panel-audio-stage">
            <div className="video-call-placeholder-avatar">{avatarUrl ? <img src={avatarUrl} alt="" /> : initials}</div>
            <strong>{contactName}</strong>
            <span>{screenSharing ? t('call.youSharing') : cameraEnabled ? t('call.waitingVideo') : t('call.audioActive')}</span>
            <div className="video-call-pending-wave" aria-hidden="true">{Array.from({ length: 24 }, (_, index) => <i key={index} style={{ animationDelay: `${(index % 8) * -0.12}s` }} />)}</div>
            <div className="call-panel-audio-caption"><Mic size={13} /> {muted ? t('call.micOff') : t('call.micOn')}</div>
          </div>}
          {status === 'connected' && <span className="video-call-name-tag">{contactName}{!remoteHasVideo && cameraEnabled ? t('call.cameraOnSuffix') : ''}</span>}
          <div className="video-call-scene-status"><i />{screenSharing ? t('call.screenSharingActive') : status === 'connected' ? (remoteHasVideo ? t('call.secureConnection') : t('call.voiceOptionalCamera')) : status === 'error' ? t('call.errorCaps') : t('call.connectingCaps')}</div>
        </div>
        {selfTileVisible && <div className={`video-call-self-tile${!cameraEnabled && !screenSharing ? ' is-camera-off' : ''}`}>
          <video ref={localVideoRef} className="video-call-local-video" autoPlay muted playsInline />
          {!cameraEnabled && !screenSharing && <div className="video-call-self-avatar"><VideoOff size={20} /></div>}
          <div className="video-call-self-meta"><span>{screenSharing ? t('call.yourScreen') : t('call.you')}</span>{muted && <MicOff size={12} />}</div>
        </div>}
        {(remoteHasVideo || screenSharing) && <button type="button" className="video-call-expand" aria-label={shareExpanded ? 'Свернуть демонстрацию' : t('call.expandVideo')} title={shareExpanded ? 'Свернуть демонстрацию' : t('call.expandVideo')} onClick={() => setShareExpanded((value) => !value)}><Maximize2 size={16} /></button>}
      </div>

      <div className="video-call-bottom">
        <div className="video-call-bottom-meta"><span>{contactName}</span><span>{(error && localizeCallError(error)) || (screenSharing ? t('call.youSharing') : status === 'connected' ? t('call.onCall', { duration: formatCallDuration(elapsed) }) : status === 'incoming' ? t('call.awaitingYou') : t('call.waitingConnection'))}</span>{cameraWarning && <span className="call-panel-camera-warning" role="alert">{localizeCallError(cameraWarning)}</span>}</div>
        {status === 'incoming' ? <div className="video-call-dock video-call-dock--incoming" aria-label={t('call.incoming')}>
          <button type="button" className="call-control call-control--incoming-reject" aria-label={t('call.decline')} onClick={onReject}><PhoneOff size={17} />{t('call.declineShort')}</button>
          <button type="button" className="call-control call-control--incoming-accept" aria-label={t('call.accept')} onClick={onAccept}><Phone size={17} />{t('call.acceptShort')}</button>
        </div> : <div className="video-call-dock-wrap">
          {!isAndroidRuntime && <div className="screen-share-audio-controls">
            <label className="screen-share-audio-toggle"><input type="checkbox" checked={screenAudioEnabled} disabled={screenSharing || status !== 'connected'} onChange={(event) => onScreenAudioEnabledChange(event.target.checked)} />{t('call.shareSystemAudio')}</label>
            <label className="screen-share-audio-toggle"><input type="checkbox" checked={incomingStickersAllowed} onChange={(event) => onIncomingStickersChange(event.target.checked)} />{t('stickers.allowIncoming')}</label>
            {screenSharing && screenAudioAvailable && <label className="screen-share-audio-volume"><span>{t('call.yourAudioVolume')}</span><input type="range" min="0" max="1" step="0.01" value={screenAudioVolume} onChange={(event) => onScreenAudioVolumeChange(Number(event.target.value))} /></label>}
            {remoteScreenAudioActive && <label className="screen-share-audio-volume screen-share-remote-volume" title={t('call.remoteScreenVolumeTitle')}><span><Volume2 size={12} /> {t('call.remoteScreenAudio')}</span><input type="range" min="0" max="1" step="0.01" value={remoteScreenVolume} aria-label={t('call.remoteScreenVolumeAria')} onChange={(event) => onRemoteScreenVolumeChange(Number(event.target.value))} /><output>{Math.round(remoteScreenVolume * 100)}%</output></label>}
            {screenSharing && <span className="screen-share-quality">{t('call.screenQuality', { label: screenQualityLabel })}</span>}
            {screenSharing && screenAudioWarning && <span className="screen-share-audio-warning">{localizeCallError(screenAudioWarning)}</span>}
          </div>}
          <div className="video-call-dock" aria-label={t('call.controls')}>
            <button type="button" className={`call-control${muted ? ' is-off' : ''}`} aria-pressed={!muted} aria-label={muted ? t('call.unmute') : t('call.mute')} title={muted ? t('call.unmute') : t('call.mute')} onClick={onToggleMute}>{muted ? <MicOff size={19} /> : <Mic size={19} />}</button>
            <button type="button" className={`call-control${cameraEnabled ? ' is-active' : ' is-off'}`} aria-pressed={cameraEnabled} aria-label={cameraEnabled ? t('call.cameraOff') : t('call.cameraOn')} title={cameraEnabled ? t('call.cameraOff') : t('call.cameraOn')} onClick={onToggleCamera}>{cameraEnabled ? <Video size={19} /> : <VideoOff size={19} />}</button>
            {!isAndroidRuntime && <button type="button" className={`call-control${screenSharing ? ' is-active' : ''}`} aria-pressed={screenSharing} aria-label={screenSharing ? t('call.stopShare') : t('call.startShare')} title={screenSharing ? t('call.stopShareTitle') : t('call.shareTitle')} onClick={onToggleScreenShare} disabled={status !== 'connected'}>{screenSharing ? <ScreenShareOff size={19} /> : <ScreenShare size={19} />}</button>}
            <button type="button" className={`call-control call-control--chat${chatOpen ? ' is-active' : ''}`} aria-pressed={chatOpen} aria-label={chatOpen ? t('call.hideChat') : t('call.showChat')} title={chatOpen ? t('call.hideChat') : t('call.chatTitle')} onClick={onToggleChat}>
              <MessageSquare size={19} />
              {!chatOpen && unreadChatCount > 0 && <span className="call-chat-badge" aria-label={t('call.newMessages', { count: unreadChatCount })}>{unreadChatCount > 99 ? '99+' : unreadChatCount}</span>}
            </button>
            <span className="call-dock-divider" />
            <button type="button" className="call-control call-control--hangup" aria-label={t('call.end')} title={t('call.end')} onClick={onEndCall}><PhoneOff size={19} /></button>
          </div>
        </div>}
        <span className="video-call-footnote">{t('call.footnote')}</span>
      </div>
    </section>
  );
}

