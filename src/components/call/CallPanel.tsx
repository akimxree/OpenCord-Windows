import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import {
  Activity, Maximize2, MessageSquare, Mic, MicOff, Minimize2, Phone, PhoneOff,
  ScreenShare, ScreenShareOff, Settings2, ShieldCheck, Video, VideoOff, Volume2,
} from 'lucide-react';
import { t, useLocale, localizeCallError } from '../../localization';
import {
  RemoteAssistStrip, RemoteConsentDialog,
  type RemoteIncoming, type RemotePermissionKey, type RemotePermissions, type RemotePhase,
} from './RemoteAssist';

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
  pingMs: number | null;
  remoteScreenActive: boolean;
  remoteScreenAudioActive: boolean;
  remoteScreenVolume: number;
  remoteVolume: number;
  onRemoteVolumeChange: (volume:number) => void;
  remoteScreenAudioRef: RefObject<HTMLAudioElement | null>;
  chatOpen: boolean;
  unreadChatCount: number;
  remotePhase: RemotePhase;
  remoteGranted: RemotePermissions | null;
  remoteIncoming: RemoteIncoming;
  remoteSelection: RemotePermissions;
  remoteFileBusy: boolean;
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
  onScreenAudioEnabledChange: (enabled: boolean) => void;
  onScreenAudioVolumeChange: (volume: number) => void;
  onRemoteScreenVolumeChange: (volume: number) => void;
  onRemoteRequest: () => void;
  onRemoteStop: () => void;
  onRemoteSelectionChange: (key: RemotePermissionKey, enabled: boolean) => void;
  onRemoteAllow: () => void;
  onRemoteDeny: () => void;
  onRemoteSendFile: () => void;
  onRemoteInput: (action: Record<string, unknown>) => void;
}

const KEY_TO_VK: Record<string, number> = {
  Escape: 0x1B, Backspace: 0x08, Tab: 0x09, Enter: 0x0D, Space: 0x20,
  ArrowLeft: 0x25, ArrowUp: 0x26, ArrowRight: 0x27, ArrowDown: 0x28, Delete: 0x2E,
  Home: 0x24, End: 0x23, PageUp: 0x21, PageDown: 0x22,
  ShiftLeft: 0xA0, ShiftRight: 0xA1, ControlLeft: 0xA2, ControlRight: 0xA3,
  AltLeft: 0xA4, AltRight: 0xA5, MetaLeft: 0x5B, MetaRight: 0x5C,
  CapsLock: 0x14, Minus: 0xBD, Equal: 0xBB, BracketLeft: 0xDB, BracketRight: 0xDD,
  Backslash: 0xDC, Semicolon: 0xBA, Quote: 0xDE, Backquote: 0xC0,
  Comma: 0xBC, Period: 0xBE, Slash: 0xBF,
};

function keyToVk(code: string): number | null {
  if (KEY_TO_VK[code] !== undefined) return KEY_TO_VK[code];
  if (/^Key[A-Z]$/.test(code)) return code.charCodeAt(3);
  if (/^Digit[0-9]$/.test(code)) return 0x30 + Number(code.slice(5));
  return null;
}

export function formatCallDuration(seconds: number) {
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
}

export function CallPanel({
  contactName, avatarUrl, isAndroidRuntime = false, status, error, muted, cameraEnabled,
  remoteHasVideo, cameraWarning, screenSharing, screenAudioEnabled, screenAudioVolume,
  screenAudioAvailable, screenAudioWarning, screenQualityLabel, pingMs, remoteScreenActive, remoteScreenAudioActive,
  remoteScreenVolume, remoteVolume, onRemoteVolumeChange, remoteAudioRef, remoteScreenAudioRef, remoteVideoRef, localVideoRef,
  chatOpen, unreadChatCount, remotePhase, remoteGranted,
  remoteIncoming, remoteSelection, remoteFileBusy, onAccept, onReject, onToggleMute,
  onToggleCamera, onToggleScreenShare, onToggleChat, onEndCall, onScreenAudioEnabledChange,
  onScreenAudioVolumeChange, onRemoteScreenVolumeChange,
  onRemoteRequest, onRemoteStop, onRemoteSelectionChange, onRemoteAllow, onRemoteDeny,
  onRemoteSendFile, onRemoteInput,
}: CallPanelProps) {
  useLocale();
  const [elapsed, setElapsed] = useState(0);
  const [shareExpanded, setShareExpanded] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [canShareScreen] = useState(() => typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function');
  const lastRemotePointRef = useRef<{ x: number; y: number } | null>(null);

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
    if (status !== 'connected') setShowOptions(false);
  }, [status]);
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
  const remoteInputActive = remotePhase === 'active-controller' && Boolean(remoteGranted?.mouse || remoteGranted?.keyboard);

  const remotePoint = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const video = remoteVideoRef.current;
    const videoWidth = video?.videoWidth || 0;
    const videoHeight = video?.videoHeight || 0;
    let contentLeft = rect.left;
    let contentTop = rect.top;
    let contentWidth = rect.width;
    let contentHeight = rect.height;
    if (videoWidth > 0 && videoHeight > 0 && rect.width > 0 && rect.height > 0) {
      const scale = Math.min(rect.width / videoWidth, rect.height / videoHeight);
      contentWidth = videoWidth * scale;
      contentHeight = videoHeight * scale;
      contentLeft += (rect.width - contentWidth) / 2;
      contentTop += (rect.height - contentHeight) / 2;
    }
    if (contentWidth <= 0 || contentHeight <= 0) return null;
    const clamp = (value: number) => Math.min(1, Math.max(0, value));
    return {
      x: Math.round(clamp((event.clientX - contentLeft) / contentWidth) * 65535),
      y: Math.round(clamp((event.clientY - contentTop) / contentHeight) * 65535),
    };
  };

  return <section className={`video-call-panel call-panel${shareExpanded ? ' video-call-panel--expanded' : ''}${isVideoSurface ? ' call-panel--video' : ' call-panel--audio'}${isAndroidRuntime ? ' call-panel--android' : ''}${status === 'incoming' ? ' video-call-panel--incoming' : ''}${status === 'connected' ? ' video-call-panel--connected' : ''}${status === 'error' ? ' video-call-panel--error' : ''}`} aria-label={t('call.aria')}>
    <audio ref={remoteAudioRef} autoPlay playsInline />
    <audio ref={remoteScreenAudioRef} autoPlay playsInline />

    <header className="video-call-topline">
      <div className="video-call-participant-label">
        <span className="call-live-indicator"><i />{statusLabel}</span>
        {status === 'connected' && <><span className="video-call-top-separator">·</span><strong className="video-call-duration">{formatCallDuration(elapsed)}</strong></>}
      </div>
      <div className="call-header-meta">
        {screenSharing && <span className="call-mode-badge"><ScreenShare size={13} />{t('call.screenSharingActive')}</span>}
        {status === 'connected' && <span className={`video-call-ping${pingMs !== null && pingMs > 250 ? ' is-high' : ''}`} data-testid="call-ping" title={t('call.pingTitle')}><Activity size={13} />{pingMs === null ? t('call.pingMeasuring') : t('call.pingLatency', { value: pingMs })}</span>}
        {status === 'connected' && <span className="video-call-secure"><ShieldCheck size={13} />P2P · WebRTC</span>}
      </div>
    </header>

    {(status === 'connected' || status === 'connecting') && <RemoteAssistStrip phase={remotePhase} granted={remoteGranted} incoming={remoteIncoming} uploading={remoteFileBusy} canRequest={remoteScreenActive} onRequest={onRemoteRequest} onStop={onRemoteStop} onSendFile={onRemoteSendFile} />}

    <div className="video-call-scene">
      <div className="video-call-main-tile">
        <video ref={remoteVideoRef} className="video-call-remote-video" autoPlay playsInline muted />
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
          <div className="call-panel-audio-caption"><Mic size={13} /> {muted ? t('call.micOff') : t('call.micOn')}</div>
        </div>}
        {status === 'connected' && <span className="video-call-name-tag">{contactName}{!remoteHasVideo && cameraEnabled ? t('call.cameraOnSuffix') : ''}</span>}
        <div className="video-call-scene-status"><i />{screenSharing ? t('call.screenSharingActive') : status === 'connected' ? (remoteHasVideo ? t('call.secureConnection') : t('call.voiceOptionalCamera')) : status === 'error' ? t('call.errorCaps') : t('call.connectingCaps')}</div>

        {remoteInputActive && <div className="remote-input-surface" tabIndex={0} aria-label={t('remote.inputSurface')}
          onContextMenu={(event) => event.preventDefault()}
          onPointerMove={(event) => { const point = remotePoint(event); if (point) onRemoteInput({ kind: 'mouseMove', ...point }); }}
          onPointerDown={(event) => { event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); const point = remotePoint(event); if (point) { lastRemotePointRef.current = point; onRemoteInput({ kind: 'mouseButton', left: event.button !== 2, down: true, ...point }); } }}
          onPointerUp={(event) => { const point = remotePoint(event); if (point) { lastRemotePointRef.current = point; onRemoteInput({ kind: 'mouseButton', left: event.button !== 2, down: false, ...point }); } }}
          onPointerCancel={() => { const point = lastRemotePointRef.current; if (point) onRemoteInput({ kind: 'mouseButton', left: true, down: false, ...point }); }}
          onWheel={(event) => { event.preventDefault(); onRemoteInput({ kind: 'mouseWheel', delta: event.deltaY > 0 ? -120 : 120 }); }}
          onKeyDown={(event) => { if (event.code === 'Delete' || event.key === 'Delete') { event.preventDefault(); event.stopPropagation(); onRemoteStop(); return; } const vk = keyToVk(event.code); if (vk !== null) { event.preventDefault(); onRemoteInput({ kind: 'key', vk, up: false }); } }}
          onKeyUp={(event) => { if (event.code === 'Delete' || event.key === 'Delete') { event.preventDefault(); event.stopPropagation(); return; } const vk = keyToVk(event.code); if (vk !== null) { event.preventDefault(); onRemoteInput({ kind: 'key', vk, up: true }); } }} />}
      </div>

      {selfTileVisible && <div className={`video-call-self-tile${!cameraEnabled && !screenSharing ? ' is-camera-off' : ''}`}>
        <video ref={localVideoRef} className="video-call-local-video" autoPlay muted playsInline />
        {!cameraEnabled && !screenSharing && <div className="video-call-self-avatar"><VideoOff size={20} /></div>}
        <div className="video-call-self-meta"><span>{screenSharing ? t('call.yourScreen') : t('call.you')}</span>{muted && <MicOff size={12} />}</div>
      </div>}
      {(remoteHasVideo || screenSharing) && <button type="button" className="video-call-expand" aria-label={shareExpanded ? t('call.collapseVideo') : t('call.expandVideo')} title={shareExpanded ? t('call.collapseVideo') : t('call.expandVideo')} onClick={() => setShareExpanded((value) => !value)}>{shareExpanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button>}
    </div>

    <footer className="video-call-bottom">
      <div className="video-call-bottom-meta"><span>{contactName}</span><span>{(error && localizeCallError(error)) || (screenSharing ? t('call.youSharing') : status === 'connected' ? t('call.onCall', { duration: formatCallDuration(elapsed) }) : status === 'incoming' ? t('call.awaitingYou') : t('call.waitingConnection'))}</span>{cameraWarning && <span className="call-panel-camera-warning" role="alert">{localizeCallError(cameraWarning)}</span>}</div>
      {status === 'incoming' ? <div className="video-call-dock video-call-dock--incoming" aria-label={t('call.incoming')}>
        <button type="button" className="call-control call-control--incoming-reject" aria-label={t('call.decline')} onClick={onReject}><PhoneOff size={18} />{t('call.declineShort')}</button>
        <button type="button" className="call-control call-control--incoming-accept" aria-label={t('call.accept')} onClick={onAccept}><Phone size={18} />{t('call.acceptShort')}</button>
      </div> : <div className="video-call-dock-wrap">
        {showOptions && status === 'connected' && <div className="call-options-popover" role="dialog" aria-label={t('call.mediaOptions')}>
          <div className="call-options-heading"><span><Settings2 size={15} />{t('call.mediaOptions')}</span><button type="button" className="call-options-close" aria-label={t('common.close')} onClick={() => setShowOptions(false)}>×</button></div>
          <label className="call-option-range"><span><Volume2 size={12}/> {t('call.peerVolume')}</span><input type="range" min="0" max="1" step="0.01" aria-label={t('call.peerVolume')} value={remoteVolume} onChange={(event) => onRemoteVolumeChange(Number(event.target.value))}/><output>{Math.round(remoteVolume * 100)}%</output></label>
          <label className="call-option-toggle"><input type="checkbox" checked={screenAudioEnabled} disabled={screenSharing || status !== 'connected'} onChange={(event) => onScreenAudioEnabledChange(event.target.checked)} /><span>{t('call.shareSystemAudio')}</span></label>
          {screenSharing && screenAudioAvailable && <label className="call-option-range"><span>{t('call.yourAudioVolume')}</span><input type="range" min="0" max="1" step="0.01" value={screenAudioVolume} onChange={(event) => onScreenAudioVolumeChange(Number(event.target.value))} /></label>}
          {remoteScreenAudioActive && <label className="call-option-range"><span><Volume2 size={12} /> {t('call.remoteScreenAudio')}</span><input type="range" min="0" max="1" step="0.01" value={remoteScreenVolume} aria-label={t('call.remoteScreenAudio')} onChange={(event) => onRemoteScreenVolumeChange(Number(event.target.value))} /><output>{Math.round(remoteScreenVolume * 100)}%</output></label>}
          {screenSharing && <div className="call-option-quality"><i />{t('call.screenQuality', { label: screenQualityLabel })}</div>}
          {screenSharing && screenAudioWarning && <div className="call-option-warning" role="status">{localizeCallError(screenAudioWarning)}</div>}
        </div>}
        <div className="video-call-dock" aria-label={t('call.controls')}>
          <button type="button" className={`call-control${muted ? ' is-off' : ''}`} aria-pressed={!muted} aria-label={muted ? t('call.unmute') : t('call.mute')} title={muted ? t('call.unmute') : t('call.mute')} onClick={onToggleMute}>{muted ? <MicOff size={19} /> : <Mic size={19} />}</button>
          <button type="button" className={`call-control${cameraEnabled ? ' is-active' : ' is-off'}`} aria-pressed={cameraEnabled} aria-label={cameraEnabled ? t('call.cameraOff') : t('call.cameraOn')} title={cameraEnabled ? t('call.cameraOff') : t('call.cameraOn')} onClick={onToggleCamera}>{cameraEnabled ? <Video size={19} /> : <VideoOff size={19} />}</button>
          <button type="button" className={`call-control${screenSharing ? ' is-active' : ''}`} aria-pressed={screenSharing} aria-label={screenSharing ? t('call.stopShare') : t('call.startShare')} title={screenSharing ? t('call.stopShareTitle') : canShareScreen ? t('call.shareTitle') : t('call.shareUnavailable')} onClick={onToggleScreenShare} disabled={status !== 'connected' || (!screenSharing && !canShareScreen)}>{screenSharing ? <ScreenShareOff size={19} /> : <ScreenShare size={19} />}</button>
          <button type="button" className={`call-control call-control--chat${chatOpen ? ' is-active' : ''}`} aria-pressed={chatOpen} aria-label={chatOpen ? t('call.hideChat') : t('call.showChat')} title={chatOpen ? t('call.hideChat') : t('call.chatTitle')} onClick={onToggleChat}><MessageSquare size={19} />{!chatOpen && unreadChatCount > 0 && <span className="call-chat-badge" aria-label={t('call.newMessages', { count: unreadChatCount })}>{unreadChatCount > 99 ? '99+' : unreadChatCount}</span>}</button>
          <button type="button" className={`call-control call-control--options${showOptions ? ' is-active' : ''}`} aria-pressed={showOptions} aria-label={t('call.mediaOptions')} title={t('call.mediaOptions')} onClick={() => setShowOptions((value) => !value)}><Settings2 size={19} /></button>
          <span className="call-dock-divider" />
          <button type="button" className="call-control call-control--hangup" aria-label={t('call.end')} title={t('call.end')} onClick={onEndCall}><PhoneOff size={20} /></button>
        </div>
      </div>}
      <span className="video-call-footnote">{t('call.footnote')}</span>
    </footer>

    <RemoteConsentDialog incoming={remoteIncoming} selection={remoteSelection} onToggle={onRemoteSelectionChange} onAllow={onRemoteAllow} onDeny={onRemoteDeny} />
  </section>;
}
