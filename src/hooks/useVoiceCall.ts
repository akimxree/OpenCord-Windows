import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { t } from '../localization';
import { disposeCallAudio, playCallTone, startCallLoop, stopCallLoop, unlockCallAudio } from './callSounds';

type CallSignalType = 'invite' | 'accept' | 'reject' | 'end' | 'offer' | 'answer' | 'ice' | 'screen_state';
type CallMedia = 'audio' | 'video';
type CallSignalEvent = {
  event: 'call.signal';
  callId: string;
  conversationId: string;
  fromUserId: string;
  signalType: CallSignalType;
  payload: Record<string, unknown>;
};
type CallStatus = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'connected' | 'error';
type CallState = {
  callId: string; status: CallStatus; error: string; media: CallMedia;
  // The conversation and peer this call belongs to. The call stays pinned to
  // them: opening another chat while a call is active (or changing audio
  // settings) must not send `end` to the peer or tear the call down.
  conversationId: string; peerId: string;
};
const IDLE_CALL: CallState = { callId: '', status: 'idle', error: '', media: 'audio', conversationId: '', peerId: '' };

type Options = { peerId: string | undefined; conversationId: string | null; accountId: string | undefined };
type DeviceChoices = { audioInputs: MediaDeviceInfo[]; audioOutputs: MediaDeviceInfo[]; videoInputs: MediaDeviceInfo[] };
type AudioProcessing = { echoCancellation: boolean; noiseSuppression: boolean; autoGainControl: boolean };
type VideoQuality = '720p' | '1080p' | '480p';

const SETTINGS_KEY = 'opencord.call.settings.v1';
type PersistedCallSettings = {
  audioInputId: string; audioOutputId: string; videoInputId: string;
  remoteVolume: number; audioProcessing: AudioProcessing; videoQuality: VideoQuality;
  callSoundsEnabled: boolean; callSoundsVolume: number; remoteScreenVolume: number;
};
const DEFAULT_CALL_SETTINGS: PersistedCallSettings = {
  audioInputId: '', audioOutputId: '', videoInputId: '', remoteVolume: 1,
  audioProcessing: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  videoQuality: '720p', callSoundsEnabled: true, callSoundsVolume: 0.75, remoteScreenVolume: 0.8,
};
function loadCallSettings(): PersistedCallSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_CALL_SETTINGS;
    const value = JSON.parse(raw) as Partial<PersistedCallSettings>;
    return {
      audioInputId: typeof value.audioInputId === 'string' ? value.audioInputId : '',
      audioOutputId: typeof value.audioOutputId === 'string' ? value.audioOutputId : '',
      videoInputId: typeof value.videoInputId === 'string' ? value.videoInputId : '',
      remoteVolume: typeof value.remoteVolume === 'number' && Number.isFinite(value.remoteVolume) ? Math.max(0, Math.min(1, value.remoteVolume)) : 1,
      audioProcessing: {
        echoCancellation: value.audioProcessing?.echoCancellation ?? true,
        noiseSuppression: value.audioProcessing?.noiseSuppression ?? true,
        autoGainControl: value.audioProcessing?.autoGainControl ?? true,
      },
      videoQuality: value.videoQuality === '480p' || value.videoQuality === '1080p' ? value.videoQuality : '720p',
      callSoundsEnabled: value.callSoundsEnabled !== false,
      callSoundsVolume: typeof value.callSoundsVolume === 'number' && Number.isFinite(value.callSoundsVolume) ? Math.max(0, Math.min(1, value.callSoundsVolume)) : 0.75,
      remoteScreenVolume: typeof value.remoteScreenVolume === 'number' && Number.isFinite(value.remoteScreenVolume) ? Math.max(0, Math.min(1, value.remoteScreenVolume)) : 0.8,
    };
  } catch { return DEFAULT_CALL_SETTINGS; }
}

const FALLBACK_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

// Screen sharing is optimised for legible text and UI.  Unlike a camera,
// a static desktop legitimately produces very few frames, so frame rate must
// never be used as the sole reason to downscale it.
const SCREEN_SHARE_DEFAULT_LABEL = '1080p · 30 FPS';
const SCREEN_SHARE_CAPTURE = { width: 2560, height: 1440, fps: 30 } as const;
// Under an encoder/CPU limit the lower tiers shed frame rate as well as
// pixels: a loaded machine spends most of its budget encoding frames, so
// halving the frame rate at the bottom tier is what actually recovers both
// the share and the voice link. The top tier stays at the full 30 FPS.
const SCREEN_SHARE_TIERS = [
  { maxLongSide: 2560, fps: 30, bitrate: 12_000_000 },
  { maxLongSide: 1920, fps: 24, bitrate: 8_000_000 },
  { maxLongSide: 1600, fps: 20, bitrate: 5_500_000 },
  { maxLongSide: 1280, fps: 15, bitrate: 3_500_000 },
] as const;

function screenShareTier(level: number, sourceWidth: number, sourceHeight: number) {
  const tier = SCREEN_SHARE_TIERS[Math.max(0, Math.min(SCREEN_SHARE_TIERS.length - 1, level))];
  const longSide = Math.max(1, sourceWidth, sourceHeight);
  const scaleResolutionDownBy = Math.max(1, longSide / tier.maxLongSide);
  const width = Math.max(1, Math.round(sourceWidth / scaleResolutionDownBy));
  const height = Math.max(1, Math.round(sourceHeight / scaleResolutionDownBy));
  const resolution = height >= 2160 ? '4K' : height >= 1440 ? '1440p' : height >= 1080 ? '1080p' : height >= 900 ? '900p' : height >= 720 ? '720p' : height >= 540 ? '540p' : `${height}p`;
  return { ...tier, scaleResolutionDownBy, width, height, label: `${resolution} · ${tier.fps} FPS` };
}

// WebRTC transactionId is valid only for the most recent getParameters().
// Preserve the current negotiated/read-only encoding shape when restoring.
async function restoreVideoSenderParameters(sender: RTCRtpSender, saved: RTCRtpSendParameters) {
  const fresh = sender.getParameters();
  for (let i = 0; i < fresh.encodings.length; i++) {
    const current = fresh.encodings[i];
    const previous = saved.encodings[i];
    if (!previous) continue;
    for (const key of ['maxBitrate', 'maxFramerate', 'scaleResolutionDownBy'] as const) {
      if (previous[key] === undefined) delete current[key];
      else current[key] = previous[key];
    }
  }
  type Extended = RTCRtpSendParameters & { degradationPreference?: 'maintain-framerate' | 'maintain-resolution' | 'balanced' };
  const preference = (saved as Extended).degradationPreference;
  if (preference === undefined) delete (fresh as Extended).degradationPreference;
  else (fresh as Extended).degradationPreference = preference;
  await sender.setParameters(fresh);
}

// On the answering side, transceivers created before the remote offer are not
// always the ones Chrome associates with the negotiated m-lines. Rebind the
// reserved video/system-audio senders after applying remote SDP, otherwise a
// later replaceTrack() updates a detached sender and produces no RTP.
function bindNegotiatedMediaSenders(
  connection: RTCPeerConnection,
  cameraSenderRef: { current: RTCRtpSender | null },
  screenAudioSenderRef: { current: RTCRtpSender | null },
  makeTwoWay: boolean,
) {
  const negotiated = connection.getTransceivers().filter((transceiver) => transceiver.mid !== null);
  if (makeTwoWay) {
    negotiated.forEach((transceiver) => {
      if (transceiver.direction === 'recvonly') transceiver.direction = 'sendrecv';
    });
  }
  const video = negotiated.find((transceiver) => transceiver.receiver.track.kind === 'video');
  if (video) cameraSenderRef.current = video.sender;
  const audio = negotiated.filter((transceiver) => transceiver.receiver.track.kind === 'audio');
  if (audio.length > 1) screenAudioSenderRef.current = audio[audio.length - 1].sender;
}

type IceConfigResponse = { iceServers?: RTCIceServer[]; expiresAt?: number; turnConfigured?: boolean };
async function loadIceServers(): Promise<RTCIceServer[]> {
  try {
    const config = await invoke<IceConfigResponse>('call_ice_config');
    if (Array.isArray(config.iceServers) && config.iceServers.length > 0) return config.iceServers;
  } catch (error) {
    console.warn('OpenCord ICE config unavailable; using public STUN fallback.', error);
  }
  return FALLBACK_ICE_SERVERS;
}

export function useVoiceCall({ peerId, conversationId, accountId }: Options) {
  const [call, setCall] = useState<CallState>(IDLE_CALL);
  const [busyInvite, setBusyInvite] = useState<{ peerId: string; conversationId: string; callId:string } | null>(null);
  const [muted, setMuted] = useState(false);
  const [speakerEnabled, setSpeakerEnabled] = useState(true);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [remoteHasVideo, setRemoteHasVideo] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [screenSharing, setScreenSharing] = useState(false);
  const [screenAudioEnabled, setScreenAudioEnabled] = useState(true);
  const [screenAudioVolume, setScreenAudioVolume] = useState(0.8);
  const [screenAudioAvailable, setScreenAudioAvailable] = useState(false);
  const [screenAudioWarning, setScreenAudioWarning] = useState('');
  const [screenQualityLabel, setScreenQualityLabel] = useState(SCREEN_SHARE_DEFAULT_LABEL);
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [devices, setDevices] = useState<DeviceChoices>({ audioInputs: [], audioOutputs: [], videoInputs: [] });
  const [initialSettings] = useState(loadCallSettings);
  const [audioInputId, setAudioInputId] = useState(initialSettings.audioInputId);
  const [audioOutputId, setAudioOutputId] = useState(initialSettings.audioOutputId);
  const [videoInputId, setVideoInputId] = useState(initialSettings.videoInputId);
  const [remoteVolume, setRemoteVolume] = useState(initialSettings.remoteVolume);
  const peerVolumeRef = useRef<Record<string, number>>({});
  const volumePeer = call.peerId || peerId;
  useEffect(() => { if (!volumePeer) return; try { const raw = localStorage.getItem('opencord.call.peerVolumes.v1'); const all = JSON.parse(raw || '{}') as Record<string,number>; peerVolumeRef.current = all && typeof all === 'object' && !Array.isArray(all) ? all : {}; } catch { peerVolumeRef.current = {}; } const saved = peerVolumeRef.current[volumePeer]; setRemoteVolume(typeof saved === 'number' && Number.isFinite(saved) ? Math.min(1,Math.max(0,saved)) : initialSettings.remoteVolume); }, [volumePeer, initialSettings.remoteVolume]);
  const [remoteScreenVolume, setRemoteScreenVolume] = useState(initialSettings.remoteScreenVolume);
  const [remoteScreenAudioActive, setRemoteScreenAudioActive] = useState(false);
  const [audioProcessing, setAudioProcessing] = useState<AudioProcessing>(initialSettings.audioProcessing);
  const [videoQuality, setVideoQuality] = useState<VideoQuality>(initialSettings.videoQuality);
  const [callSoundsEnabled, setCallSoundsEnabled] = useState(initialSettings.callSoundsEnabled);
  const [callSoundsVolume, setCallSoundsVolume] = useState(initialSettings.callSoundsVolume);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [remoteScreenAudioStream, setRemoteScreenAudioStream] = useState<MediaStream | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const remoteScreenAudioRef = useRef<HTMLAudioElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenStartBusy = useRef(false);
  const screenStopBusy = useRef(false);
  const screenStatsTimerRef = useRef<number | null>(null);
  const screenSenderParametersRef = useRef<RTCRtpSendParameters | null>(null);
  const screenStatsPreviousRef = useRef<{ timestamp: number; bytesSent: number } | null>(null);
  const screenDebugLoggedAtRef = useRef(0);
  const screenAudioSenderRef = useRef<RTCRtpSender | null>(null);
  const cameraVideoSenderRef = useRef<RTCRtpSender | null>(null);
  const screenAudioContextRef = useRef<AudioContext | null>(null);
  const screenAudioOutputTrackRef=useRef<MediaStreamTrack|null>(null);
  const screenAudioGainRef = useRef<GainNode | null>(null);
  const screenQualityLevelRef = useRef(0);
  const screenBadSamplesRef = useRef(0);
  const screenGoodSamplesRef = useRef(0);
  const screenAdaptationBusyRef = useRef(false);
  const remoteCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  // A sender that stops its stream can leave the negotiated receiver track
  // live and unmuted in Chromium. Keep an explicit stop authoritative until
  // the next real frame (or a newer state signal) proves video is active.
  const remoteVideoStopGuardRef = useRef<number | null>(null);
  const remoteVisualIntentRef=useRef(false);
  const callRef = useRef(call);
  const accountRef=useRef(accountId);const accountEpochRef=useRef(0);if(accountRef.current!==accountId){accountRef.current=accountId;accountEpochRef.current++;}
  const callOwnerRef=useRef<string|undefined>(undefined);
  const callEpochRef=useRef(0);
  const mediaPendingRef=useRef<{epoch:number;promise:Promise<MediaStream>}|null>(null);
  const cameraBusyRef=useRef(false);
  const cameraEnabledRef = useRef(cameraEnabled);
  cameraEnabledRef.current = cameraEnabled;
  const callSoundsEnabledRef = useRef(callSoundsEnabled);
  const callSoundsVolumeRef = useRef(callSoundsVolume);
  callSoundsEnabledRef.current = callSoundsEnabled;
  callSoundsVolumeRef.current = callSoundsVolume;
  const mountedRef = useRef(true);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const reconnectingRef = useRef(false);
  // Latest options from the caller. The active call itself is pinned to the
  // conversation/peer recorded in `call`, so switching chats never re-routes
  // signalling or tears the call down; these refs are only used for new
  // invites and for the call-event listener to keep receiving its own signals.
  const currentConversationIdRef = useRef(conversationId);
  currentConversationIdRef.current = conversationId;
  const currentPeerIdRef = useRef(peerId);
  currentPeerIdRef.current = peerId;
  // Signalling target of the active call (empty while idle).
  const callConversationIdRef = useRef('');
  const callPeerIdRef = useRef('');
  const currentAttempt=useCallback((callId:string,epoch:number)=> mountedRef.current && Boolean(accountRef.current) && accountRef.current===callOwnerRef.current && callEpochRef.current===epoch && callRef.current.callId===callId,[]);
  const assertAttempt=useCallback((callId:string,epoch:number)=>{if(!currentAttempt(callId,epoch))throw new Error('Call attempt ended');},[currentAttempt]);
  const setCallState=useCallback((next:CallState)=>{callRef.current=next;callConversationIdRef.current=next.conversationId;callPeerIdRef.current=next.peerId;if(mountedRef.current)setCall(next);},[]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        audioInputId, audioOutputId, videoInputId, remoteVolume, remoteScreenVolume, audioProcessing, videoQuality, callSoundsEnabled, callSoundsVolume,
      } satisfies PersistedCallSettings));
    } catch { /* Settings remain usable for this session if storage is unavailable. */ }
  }, [audioInputId, audioOutputId, videoInputId, remoteVolume, remoteScreenVolume, audioProcessing, videoQuality, callSoundsEnabled, callSoundsVolume]);



  const setStatus = useCallback((status: CallStatus, error = '') => {
    if (mountedRef.current) setCallState({...callRef.current,status,error});
  },[setCallState]);

  // Stable for the lifetime of the hook: uses the conversation the call was
  // started in (recorded in the call state/refs), never the conversation that
  // happens to be open in the UI right now. Otherwise the listener effect
  // below re-ran on every chat switch and sent `end` to the peer.
  const sendSignal = useCallback(async (
    targetUserId: string, callId: string, signalType: CallSignalType,
    payload: Record<string, unknown> = {},
  ) => {
    if (!accountRef.current || accountRef.current!==callOwnerRef.current || callRef.current.callId!==callId) throw new Error('Call attempt ended');
    const targetConversation = callConversationIdRef.current || currentConversationIdRef.current;
    if (!targetConversation) throw new Error('Диалог ещё не готов.');
    await invoke('call_signal', { callId, conversationId: targetConversation, targetUserId, signalType, payload });
  }, []);

  const closeMedia = useCallback(() => {
    callEpochRef.current++;
    mediaPendingRef.current=null;
    const endingCall=callRef.current.callId;
    if(endingCall)void invoke('remote_input_call_ended',{callId:endingCall}).catch(()=>undefined);
    screenStartBusy.current=false;screenStopBusy.current=false;cameraBusyRef.current=false;
    const connection=peerConnectionRef.current;
    peerConnectionRef.current=null;
    if(connection){connection.onicecandidate=null;connection.ontrack=null;connection.onconnectionstatechange=null;connection.oniceconnectionstatechange=null;connection.close();}
    if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = null;
    reconnectAttemptsRef.current = 0;
    reconnectingRef.current = false;
    if (screenStatsTimerRef.current !== null) window.clearInterval(screenStatsTimerRef.current);
    screenStatsTimerRef.current = null;
    screenStatsPreviousRef.current = null;
    screenSenderParametersRef.current = null;
    screenAudioSenderRef.current = null;
    cameraVideoSenderRef.current = null;
    screenAudioGainRef.current = null;
    screenAudioOutputTrackRef.current?.stop();screenAudioOutputTrackRef.current=null;
    if (screenAudioContextRef.current) void screenAudioContextRef.current.close().catch(() => undefined);
    screenAudioContextRef.current = null;
    screenStreamRef.current?.getTracks().forEach((track) => {track.onended=null;track.stop();});
    screenStreamRef.current = null;
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    remoteCandidatesRef.current = [];
    remoteVideoStopGuardRef.current = null;
    remoteVisualIntentRef.current=false;
    cameraEnabledRef.current=false;
    setRemoteStream(null);
    setRemoteScreenAudioStream(null);
    setRemoteScreenAudioActive(false);
    setLocalStream(null);
    setMuted(false);
    setSpeakerEnabled(true);
    setCameraEnabled(false);
    setRemoteHasVideo(false);
    setCameraError('');
    setScreenSharing(false);
    setScreenAudioAvailable(false);
    setScreenAudioWarning('');
    setScreenQualityLabel(SCREEN_SHARE_DEFAULT_LABEL);
    setPingMs(null);
    screenQualityLevelRef.current = 0;
    screenBadSamplesRef.current = 0;
    screenGoodSamplesRef.current = 0;
  }, []);

  const endLocal=useCallback((next:CallState=IDLE_CALL)=>{closeMedia();callOwnerRef.current=undefined;setCallState(next);setBusyInvite(null);stopCallLoop();},[closeMedia,setCallState]);
  const failAttempt=useCallback((callId:string,epoch:number,error:unknown)=>{if(currentAttempt(callId,epoch))endLocal({...IDLE_CALL,status:'error',error:error instanceof Error?error.message:String(error)});},[currentAttempt,endLocal]);
  // App remains mounted on the login screen. An account transition is a hard
  // local media boundary, even if an old capture picker or ICE request is open.
  useLayoutEffect(()=>{if(callOwnerRef.current!==accountId && (callOwnerRef.current || callRef.current.status!=='idle')){endLocal();disposeCallAudio();}},[accountId,endLocal]);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const list = await navigator.mediaDevices.enumerateDevices();
    setDevices({
      audioInputs: list.filter((d) => d.kind === 'audioinput'),
      audioOutputs: list.filter((d) => d.kind === 'audiooutput'),
      videoInputs: list.filter((d) => d.kind === 'videoinput'),
    });
  }, []);

  // Capture settings are read through refs so `acquireMedia` and
  // `createPeerConnection` keep a stable identity. Previously they changed on
  // every echo/noise/gain toggle and device change, which re-ran the call
  // listener effect (its cleanup sent `end` and closed the media) and dropped
  // the active call as soon as a setting in Audio & Video settings was touched.
  const audioInputIdRef = useRef(audioInputId);
  audioInputIdRef.current = audioInputId;
  const audioProcessingRef = useRef(audioProcessing);
  audioProcessingRef.current = audioProcessing;
  const videoInputIdRef = useRef(videoInputId);
  videoInputIdRef.current = videoInputId;
  const videoQualityRef = useRef(videoQuality);
  videoQualityRef.current = videoQuality;

  const audioConstraints = useCallback((): MediaTrackConstraints => {
    const processing = audioProcessingRef.current;
    const inputId = audioInputIdRef.current;
    return {
      ...(inputId ? { deviceId: { exact: inputId } } : {}),
      echoCancellation: { ideal: processing.echoCancellation },
      noiseSuppression: { ideal: processing.noiseSuppression },
      autoGainControl: { ideal: processing.autoGainControl },
    };
  }, []);

  const videoConstraints = useCallback((): MediaTrackConstraints => {
    const quality = videoQualityRef.current;
    const inputId = videoInputIdRef.current;
    const size = quality === '1080p' ? [1920, 1080] : quality === '480p' ? [640, 480] : [1280, 720];
    return { ...(inputId ? { deviceId: { exact: inputId } } : {}), width: { ideal: size[0] }, height: { ideal: size[1] }, frameRate: { ideal: 30, max: 30 } };
  }, []);

  const acquireMedia = useCallback(async (media:CallMedia,callId:string,epoch:number) => {
    assertAttempt(callId,epoch);
    if(localStreamRef.current)return localStreamRef.current;
    if(mediaPendingRef.current?.epoch===epoch)return mediaPendingRef.current.promise;
    if(!navigator.mediaDevices?.getUserMedia)throw new Error('WebRTC media devices unavailable');
    const promise=(async()=>{
      const stream=await navigator.mediaDevices.getUserMedia({audio:audioConstraints(),video:media==='video'?videoConstraints():false});
      if(!currentAttempt(callId,epoch)){stream.getTracks().forEach(track=>track.stop());throw new Error('Call attempt ended');}
      localStreamRef.current=stream;setLocalStream(stream);
      await refreshDevices().catch(()=>undefined);assertAttempt(callId,epoch);return stream;
    })();
    mediaPendingRef.current={epoch,promise};
    try{return await promise;}finally{if(mediaPendingRef.current?.promise===promise)mediaPendingRef.current=null;}
  },[assertAttempt,audioConstraints,currentAttempt,refreshDevices,videoConstraints]);

  const flushRemoteCandidates = useCallback(async (pc: RTCPeerConnection) => {
    const queued = remoteCandidatesRef.current.splice(0);
    for (const candidate of queued) await pc.addIceCandidate(new RTCIceCandidate(candidate));
  }, []);

  const createPeerConnection = useCallback(async (callId: string,epoch:number) => {
    assertAttempt(callId,epoch);
    if (peerConnectionRef.current) return peerConnectionRef.current;
    const peerId = callPeerIdRef.current;
    // Every call starts as an audio call. A reserved video transceiver lets
    // either side add or remove its camera later without a second call mode.
    const stream = await acquireMedia('audio',callId,epoch);
    const iceServers = await loadIceServers();assertAttempt(callId,epoch);
    if(peerConnectionRef.current)return peerConnectionRef.current;
    const pc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 4 });
    peerConnectionRef.current = pc;
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    let videoSender = pc.getSenders().find((sender) => sender.track?.kind === 'video');
    if (!videoSender) {
      videoSender = pc.addTransceiver('video', { direction: 'sendrecv' }).sender;
    }
    cameraVideoSenderRef.current = videoSender;
    // Reserve a second audio m-line during initial negotiation. This lets us
    // attach captured system audio later without renegotiating an active call.
    screenAudioSenderRef.current = pc.addTransceiver('audio', { direction: 'sendrecv' }).sender;
    pc.onicecandidate = (event) => {
      if (!currentAttempt(callId,epoch) || peerConnectionRef.current!==pc || !event.candidate || !peerId) return;
      void sendSignal(peerId, callId, 'ice', { candidate: event.candidate.toJSON() })
        .catch((error) => failAttempt(callId,epoch,error));
    };
    pc.ontrack = (event) => {
      if(!currentAttempt(callId,epoch)||peerConnectionRef.current!==pc)return;
      // The main microphone track is sent with a MediaStream (addTrack), but
      // the reserved transceiver for captured system audio is created without
      // a stream. Browsers only play one audio track per <audio> element, so
      // the screen-audio track must go to its own element and volume control.
      if (event.track.kind === 'audio' && event.streams.length === 0) {
        setRemoteScreenAudioStream(new MediaStream([event.track]));
        return;
      }
      const incoming = event.streams[0] ?? new MediaStream([event.track]);
      setRemoteStream((current) => {
        // Keep one current track per media kind. Replacing a camera/screen
        // sender or a renegotiated audio sender can leave an ended track in
        // the old aggregate stream, which makes Android and Windows disagree
        // about whether there is a playable remote video.
        const tracks = new Map<string, MediaStreamTrack>();
        for (const track of current?.getTracks() ?? []) {
          if (track.id !== event.track.id && track.kind !== event.track.kind && track.readyState !== 'ended') tracks.set(track.id, track);
        }
        for (const track of incoming.getTracks()) {
          if (track.readyState !== 'ended') tracks.set(track.id, track);
        }
        if (event.track.readyState !== 'ended') tracks.set(event.track.id, event.track);
        return new MediaStream(Array.from(tracks.values()));
      });
    };
    const attemptIceRestart = async () => {
      if (!currentAttempt(callId,epoch)||peerConnectionRef.current!==pc||reconnectingRef.current || pc.signalingState !== 'stable' || !peerId || callRef.current.status === 'idle') return;
      if (reconnectAttemptsRef.current >= 2) {
        failAttempt(callId,epoch,'Не удалось восстановить соединение. Проверьте сеть; возможно, потребуется TURN-сервер.');
        return;
      }
      reconnectingRef.current = true;
      reconnectAttemptsRef.current += 1;
      setStatus('connecting', `Восстанавливаем соединение… (${reconnectAttemptsRef.current}/2)`);
      try {
        const offer = await pc.createOffer({ iceRestart: true });assertAttempt(callId,epoch);
        await pc.setLocalDescription(offer);assertAttempt(callId,epoch);
        await sendSignal(peerId, callId, 'offer', { type: offer.type, sdp: offer.sdp });
      } catch (error) {
        failAttempt(callId,epoch,error);
      } finally {
        window.setTimeout(() => { if(currentAttempt(callId,epoch))reconnectingRef.current = false; }, 1500);
      }
    };
    pc.onconnectionstatechange = () => {
      if(!currentAttempt(callId,epoch)||peerConnectionRef.current!==pc)return;
      if (pc.connectionState === 'connected') {
        reconnectAttemptsRef.current = 0;
        reconnectingRef.current = false;
        if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
        setStatus('connected');
      }
      if (pc.connectionState === 'failed') void attemptIceRestart();
      if (pc.connectionState === 'disconnected') {
        setStatus('connecting', 'Связь прервалась. Пытаемся восстановить…');
        if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = window.setTimeout(() => {
          if (pc.connectionState === 'disconnected' || pc.iceConnectionState === 'failed') void attemptIceRestart();
        }, 3000);
      }
      if (pc.connectionState === 'closed' && currentAttempt(callId,epoch)) endLocal();
    };
    pc.oniceconnectionstatechange = () => {
      if(!currentAttempt(callId,epoch)||peerConnectionRef.current!==pc)return;
      if (pc.iceConnectionState === 'failed') void attemptIceRestart();
      if (pc.iceConnectionState === 'disconnected' && reconnectTimerRef.current === null) {
        reconnectTimerRef.current = window.setTimeout(() => {
          reconnectTimerRef.current = null;
          if (pc.iceConnectionState === 'disconnected') void attemptIceRestart();
        }, 3000);
      }
    };
    return pc;
  }, [acquireMedia, assertAttempt,currentAttempt,endLocal,failAttempt,sendSignal,setStatus]);

  const finishCall = useCallback(async (signalType?:'end'|'reject') => {
    const current=callRef.current;
    if(callSoundsEnabled&&current.status!=='idle')playCallTone(signalType==='reject'?'rejected':'ended',callSoundsVolume);
    // Start the optional notification with the old call binding, but never
    // wait for its HTTP response before revoking capture and the local call.
    const signal=signalType&&current.callId&&current.peerId&&accountRef.current===callOwnerRef.current?sendSignal(current.peerId,current.callId,signalType).catch(()=>undefined):undefined;
    endLocal();await signal;
  },[callSoundsEnabled,callSoundsVolume,endLocal,sendSignal]);

  const start = useCallback(async()=>{
    if(!accountRef.current||!peerId||!conversationId||callRef.current.status!=='idle')return;
    const callId=crypto.randomUUID();const epoch=++callEpochRef.current;const owner=accountRef.current,accountEpoch=accountEpochRef.current;callOwnerRef.current=owner;
    remoteCandidatesRef.current=[];reconnectAttemptsRef.current=0;remoteVideoStopGuardRef.current=null;remoteVisualIntentRef.current=false;setCameraEnabled(false);setRemoteHasVideo(false);setCameraError('');
    setCallState({callId,status:'connecting',error:'',media:'audio',conversationId,peerId});
    try{await acquireMedia('audio',callId,epoch);assertAttempt(callId,epoch);setStatus('outgoing');await sendSignal(peerId,callId,'invite',{media:'audio',unified:true});
      // A late HTTP acknowledgement may mean the user already hung up while
      // the invite was being delivered. Revoke that exact old invite only in
      // the same login epoch; never emit it under a different account.
      if(!currentAttempt(callId,epoch)&&accountRef.current===owner&&accountEpochRef.current===accountEpoch)void invoke('call_signal',{callId,conversationId,targetUserId:peerId,signalType:'end',payload:{}}).catch(()=>undefined);
    }
    catch(error){failAttempt(callId,epoch,error);}
  },[acquireMedia,assertAttempt,conversationId,currentAttempt,failAttempt,peerId,sendSignal,setCallState,setStatus]);

  const accept=useCallback(async()=>{
    const current=callRef.current;const epoch=callEpochRef.current;const targetPeer=current.peerId;
    if(current.status!=='incoming'||!targetPeer||!currentAttempt(current.callId,epoch))return;
    setStatus('connecting');if(callSoundsEnabled)playCallTone('accepted',callSoundsVolume);
    try{await acquireMedia('audio',current.callId,epoch);await createPeerConnection(current.callId,epoch);assertAttempt(current.callId,epoch);await sendSignal(targetPeer,current.callId,'accept');}
    catch(error){if(currentAttempt(current.callId,epoch)){void sendSignal(targetPeer,current.callId,'reject').catch(()=>undefined);failAttempt(current.callId,epoch,error);}}
  },[acquireMedia,assertAttempt,callSoundsEnabled,callSoundsVolume,createPeerConnection,currentAttempt,failAttempt,sendSignal,setStatus]);

  const replaceMediaTrack = useCallback(async (kind: 'audio' | 'video', constraints: MediaTrackConstraints) => {
    const current = localStreamRef.current;
    const callId=callRef.current.callId,epoch=callEpochRef.current;
    const live=()=>currentAttempt(callId,epoch)&&localStreamRef.current===current;
    if (!current || !live()) return;
    let fresh:MediaStream;try{fresh=await navigator.mediaDevices.getUserMedia({ audio: kind === 'audio' ? constraints : false, video: kind === 'video' ? constraints : false });}catch(error){if(live())throw error;return;}
    if(!live()){fresh.getTracks().forEach(track=>track.stop());return;}
    const nextTrack = kind === 'audio' ? fresh.getAudioTracks()[0] : fresh.getVideoTracks()[0];
    if (!nextTrack) { fresh.getTracks().forEach((track) => track.stop()); throw new Error('Устройство не вернуло медиапоток.'); }
    const sender = peerConnectionRef.current?.getSenders().find((item) => item.track?.kind === kind);
    try{if(sender)await sender.replaceTrack(nextTrack);}catch(error){fresh.getTracks().forEach(track=>track.stop());if(live())throw error;return;}
    if(!live()){fresh.getTracks().forEach(track=>track.stop());return;}
    const oldTracks = current.getTracks().filter((track) => track.kind === kind);
    if (oldTracks.length) nextTrack.enabled = oldTracks[0].enabled;
    oldTracks.forEach((track) => { current.removeTrack(track); track.stop(); });
    current.addTrack(nextTrack);
    fresh.getTracks().filter((track) => track !== nextTrack).forEach((track) => track.stop());
    setLocalStream(new MediaStream(current.getTracks()));
    await refreshDevices();
  }, [currentAttempt,refreshDevices]);

  useEffect(() => {
    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.addEventListener) return;
    const handleDeviceChange = () => {
      const callId=callRef.current.callId,epoch=callEpochRef.current;
      void refreshDevices().then(() => {
        void (async () => {
          const list = await mediaDevices.enumerateDevices();
          if(callId && !currentAttempt(callId,epoch))return;
          const available = new Set(list.map((device) => device.deviceId));
          if (audioInputId && !available.has(audioInputId)) {
            setAudioInputId('');
            if (localStreamRef.current?.getAudioTracks().length) {
              await replaceMediaTrack('audio', {
                echoCancellation: audioProcessing.echoCancellation,
                noiseSuppression: audioProcessing.noiseSuppression,
                autoGainControl: audioProcessing.autoGainControl,
              }).catch((error) => failAttempt(callId,epoch,`Микрофон отключён. Не удалось переключиться на устройство по умолчанию: ${String(error)}`));
            }
          }
          if (videoInputId && !available.has(videoInputId)) {
            setVideoInputId('');
            if (!screenStreamRef.current && localStreamRef.current?.getVideoTracks().length) {
              await replaceMediaTrack('video', { width: { ideal: 1280 }, height: { ideal: 720 } })
                .catch((error) => {if(currentAttempt(callId,epoch))setCameraError(`Камера отключена. Не удалось переключиться на устройство по умолчанию: ${String(error)}`);});
            }
          }
          if (audioOutputId && !available.has(audioOutputId)) {
            setAudioOutputId('');
            const audio = remoteAudioRef.current as (HTMLAudioElement & { setSinkId?: (sinkId: string) => Promise<void> }) | null;
            if (audio?.setSinkId) await audio.setSinkId('').catch(() => undefined);
          }
        })();
      }).catch(() => undefined);
    };
    mediaDevices.addEventListener('devicechange', handleDeviceChange);
    return () => mediaDevices.removeEventListener('devicechange', handleDeviceChange);
  }, [audioInputId, audioOutputId, audioProcessing,currentAttempt,failAttempt,refreshDevices, replaceMediaTrack, videoInputId]);

  const selectAudioInput = useCallback(async (id: string) => {
    setAudioInputId(id);
    if (localStreamRef.current) await replaceMediaTrack('audio', { ...(id ? { deviceId: { exact: id } } : {}), echoCancellation: audioProcessing.echoCancellation, noiseSuppression: audioProcessing.noiseSuppression, autoGainControl: audioProcessing.autoGainControl });
  }, [audioProcessing, replaceMediaTrack]);

  const selectCamera = useCallback(async (id: string) => {
    if (screenStreamRef.current) throw new Error('Сначала остановите демонстрацию экрана, затем смените камеру.');
    setVideoInputId(id);
    if (localStreamRef.current?.getVideoTracks().length) await replaceMediaTrack('video', { ...(id ? { deviceId: { exact: id } } : {}), width: { ideal: videoQuality === '1080p' ? 1920 : videoQuality === '480p' ? 640 : 1280 }, height: { ideal: videoQuality === '1080p' ? 1080 : videoQuality === '480p' ? 480 : 720 }, frameRate: { ideal: 30, max: 30 } });
  }, [replaceMediaTrack, videoQuality]);

  const selectAudioOutput = useCallback(async (id: string) => {
    setAudioOutputId(id);
    const audio = remoteAudioRef.current as (HTMLAudioElement & { setSinkId?: (sinkId: string) => Promise<void> }) | null;
    if (audio?.setSinkId) await audio.setSinkId(id);
    const screenAudio = remoteScreenAudioRef.current as (HTMLAudioElement & { setSinkId?: (sinkId: string) => Promise<void> }) | null;
    if (screenAudio?.setSinkId) await screenAudio.setSinkId(id).catch(() => undefined);
  }, []);

  const changeRemoteVolume = useCallback((value: number) => {
    const volume = Math.max(0, Math.min(1, value));
    setRemoteVolume(volume);
    if (volumePeer) { peerVolumeRef.current = {...peerVolumeRef.current,[volumePeer]:volume}; try { localStorage.setItem('opencord.call.peerVolumes.v1', JSON.stringify(peerVolumeRef.current)); } catch {} }
    if (remoteAudioRef.current) remoteAudioRef.current.volume = volume;
  }, [volumePeer]);

  const changeRemoteScreenVolume = useCallback((value: number) => {
    const volume = Math.max(0, Math.min(1, value));
    setRemoteScreenVolume(volume);
    if (remoteScreenAudioRef.current) remoteScreenAudioRef.current.volume = volume;
  }, []);

  const updateAudioProcessing = useCallback(async (key: keyof AudioProcessing, value: boolean) => {
    const next = { ...audioProcessingRef.current, [key]: value };
    audioProcessingRef.current = next;
    setAudioProcessing(next);
    const track = localStreamRef.current?.getAudioTracks()[0];
    if (!track) return;
    // Apply the change to the live capture track in place. Reacquiring the
    // microphone with a new track briefly interrupted the call audio and could
    // fall back to different device defaults; the browser applies the
    // constraints to the running audio pipeline instead.
    try {
      await track.applyConstraints({
        echoCancellation: { ideal: next.echoCancellation },
        noiseSuppression: { ideal: next.noiseSuppression },
        autoGainControl: { ideal: next.autoGainControl },
      });
      // Some WebViews ignore applyConstraints on audio. Verify what the track
      // actually reports and only reacquire when the state did not change.
      const applied = track.getSettings() as MediaTrackSettings & { echoCancellation?: boolean; noiseSuppression?: boolean; autoGainControl?: boolean };
      const target = key === 'echoCancellation' ? next.echoCancellation : key === 'noiseSuppression' ? next.noiseSuppression : next.autoGainControl;
      if (typeof applied[key] === 'boolean' && applied[key] !== target && !track.muted) {
        await replaceMediaTrack('audio', {
          ...(audioInputIdRef.current ? { deviceId: { exact: audioInputIdRef.current } } : {}),
          echoCancellation: { ideal: next.echoCancellation },
          noiseSuppression: { ideal: next.noiseSuppression },
          autoGainControl: { ideal: next.autoGainControl },
        });
      }
    } catch {
      await replaceMediaTrack('audio', {
        ...(audioInputIdRef.current ? { deviceId: { exact: audioInputIdRef.current } } : {}),
        echoCancellation: { ideal: next.echoCancellation },
        noiseSuppression: { ideal: next.noiseSuppression },
        autoGainControl: { ideal: next.autoGainControl },
      }).catch(() => undefined);
    }
  }, [replaceMediaTrack]);

  const changeVideoQuality = useCallback(async (quality: VideoQuality) => {
    setVideoQuality(quality);
    const track = localStreamRef.current?.getVideoTracks()[0];
    if (track && !screenStreamRef.current) {
      const size = quality === '1080p' ? [1920, 1080] : quality === '480p' ? [640, 480] : [1280, 720];
      await track.applyConstraints({ width: { ideal: size[0] }, height: { ideal: size[1] }, frameRate: { ideal: 30, max: 30 } });
    }
  }, []);

  const changeScreenAudioVolume = useCallback((value: number) => {
    const volume = Math.max(0, Math.min(1, value));
    setScreenAudioVolume(volume);
    if (screenAudioGainRef.current) screenAudioGainRef.current.gain.setTargetAtTime(volume, screenAudioGainRef.current.context.currentTime, 0.015);
  }, []);

  const toggleMute = useCallback(() => {
    const next = !muted;
    localStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = !next; });
    setMuted(next);
  }, [muted]);

  const toggleSpeaker = useCallback(() => setSpeakerEnabled((enabled) => !enabled), []);
  const toggleCamera = useCallback(async () => {
    const current = localStreamRef.current;const callId=callRef.current.callId,epoch=callEpochRef.current;
    const live=()=>currentAttempt(callId,epoch)&&localStreamRef.current===current;
    if (!current || !live()||cameraBusyRef.current) return;
    cameraBusyRef.current=true;
    const publishVideoState = (camera: boolean) => {
      if(!live())return;
      const targetPeer = callRef.current.peerId || callPeerIdRef.current;
      if (callId && targetPeer) {
        void sendSignal(targetPeer, callId, 'screen_state', {
          sharing: Boolean(screenStreamRef.current),
          camera,
        }).catch(() => undefined);
      }
    };
    if (cameraEnabled) {
      // Stop the capture track to release the camera device; the negotiated
      // transceiver stays alive so the camera can be enabled again later.
      current.getVideoTracks().forEach((track) => { track.enabled = false; track.stop(); current.removeTrack(track); });
      if (!screenStreamRef.current && cameraVideoSenderRef.current) {
        await cameraVideoSenderRef.current.replaceTrack(null).catch(() => undefined);
      }
      if(!live())return;
      cameraBusyRef.current=false;
      setLocalStream(new MediaStream(current.getTracks()));
      setCameraEnabled(false);
      setCameraError('');
      publishVideoState(false);
      return;
    }
    let acquiredTrack: MediaStreamTrack | null = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Доступ к камере недоступен в текущем WebView.');
      const fresh = await navigator.mediaDevices.getUserMedia({ audio: false, video: videoConstraints() });
      if(!live()){fresh.getTracks().forEach(track=>track.stop());return;}
      const track = fresh.getVideoTracks()[0];
      if (!track) { fresh.getTracks().forEach((item) => item.stop()); throw new Error('Камера не вернула видеопоток.'); }
      acquiredTrack = track;
      current.addTrack(track);
      setLocalStream(new MediaStream(current.getTracks()));
      if (!screenStreamRef.current) {
        if (cameraVideoSenderRef.current) await cameraVideoSenderRef.current.replaceTrack(track);
        else if (peerConnectionRef.current) peerConnectionRef.current.addTrack(track, current);
        if(!live()){track.stop();return;}
        // Camera bitrate is capped per quality so the video track cannot
        // starve the audio track (or the encoder thread) on a loaded PC; the
        // share path sets its own, much higher parameters on top of this.
        const cameraSender = cameraVideoSenderRef.current;
        if (cameraSender) {
          const cap = videoQualityRef.current === '1080p' ? 4_000_000 : videoQualityRef.current === '480p' ? 1_000_000 : 2_500_000;
          try {
            const parameters = cameraSender.getParameters();
            parameters.encodings = (parameters.encodings?.length ? parameters.encodings : [{}]).map((encoding) => ({ ...encoding, maxBitrate: cap, maxFramerate: 30 }));
            await cameraSender.setParameters(parameters);
          } catch { /* keep encoder defaults */ }
        }
      }
      if(!live()){track.stop();return;}
      if (!screenStreamRef.current) {
        // Smooth motion suits a camera; the screen-share path sets 'detail'.
        try { track.contentHint = 'motion'; } catch { /* readonly in some WebViews */ }
      }
      setCameraEnabled(true);
      setCameraError('');
      publishVideoState(true);
      await refreshDevices();
    } catch (error) {
      if(!live()){acquiredTrack?.stop();return;}
      // A missing/busy camera must not drop the audio connection.
      if (acquiredTrack) {
        acquiredTrack.stop();
        current.removeTrack(acquiredTrack);
        setLocalStream(new MediaStream(current.getTracks()));
        if (!screenStreamRef.current) await cameraVideoSenderRef.current?.replaceTrack(null).catch(() => undefined);
      }
      if(live())setCameraError(error instanceof Error ? error.message : String(error));
    } finally {if(currentAttempt(callId,epoch))cameraBusyRef.current=false;}
  }, [cameraEnabled,currentAttempt, refreshDevices, sendSignal, videoConstraints]);

  const stopScreenShare = useCallback(async () => {
    const screenStream = screenStreamRef.current;
    if (!screenStream || screenStopBusy.current) return;
    screenStopBusy.current = true;
    const activeConnection = peerConnectionRef.current;const epoch=callEpochRef.current;const callId=callRef.current.callId;
    const live=()=>currentAttempt(callId,epoch)&&peerConnectionRef.current===activeConnection;
    try {
    if (screenStatsTimerRef.current !== null) window.clearInterval(screenStatsTimerRef.current);
    screenStatsTimerRef.current = null;
    screenStatsPreviousRef.current = null;
    screenStream.getTracks().forEach((track) => { track.onended = null; track.stop(); });
    screenStreamRef.current = null;
    setScreenSharing(false);
    void invoke('remote_input_call_ended', {callId:callRef.current.callId}).catch(()=>undefined);
    const screenAudioSender=screenAudioSenderRef.current,screenAudioContext=screenAudioContextRef.current;
    screenAudioContextRef.current=null;screenAudioGainRef.current=null;screenAudioOutputTrackRef.current?.stop();screenAudioOutputTrackRef.current=null;
    if(screenAudioContext)void screenAudioContext.close().catch(()=>undefined);
    const previous=screenSenderParametersRef.current;screenSenderParametersRef.current=null;
    const cameraTrack = localStreamRef.current?.getVideoTracks()[0] ?? null;
    const videoSender = cameraVideoSenderRef.current ?? peerConnectionRef.current?.getSenders().find((sender) => sender.track?.kind === 'video');
    if (videoSender) {
      await videoSender.replaceTrack(cameraEnabledRef.current ? cameraTrack : null).catch(() => undefined);
      if (!live()) return;
      if (previous) {
        try { await restoreVideoSenderParameters(videoSender, previous); } catch (error) { console.warn('OpenCord could not restore video sender parameters.', error); }
      }
    }
    if(!live())return;
    if(screenAudioSender)await screenAudioSender.replaceTrack(null).catch(()=>undefined);
    if(!live())return;
    screenQualityLevelRef.current = 0;
    screenBadSamplesRef.current = 0;
    screenGoodSamplesRef.current = 0;
    setScreenAudioAvailable(false);
    setScreenAudioWarning('');
    setScreenQualityLabel(SCREEN_SHARE_DEFAULT_LABEL);
    setScreenSharing(false);
    const sharePeer = callRef.current.peerId || callPeerIdRef.current;
    if (callRef.current.callId && sharePeer) {
      // Soft presence signal: lets the remote controller auto-stop when the
      // owner ends the share (it does not grant or execute anything).
      void sendSignal(sharePeer, callRef.current.callId, 'screen_state', {
        sharing: false,
        camera: cameraEnabledRef.current,
      }).catch(() => undefined);
    }
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      void localVideoRef.current.play().catch(() => undefined);
    }
    } finally { if(currentAttempt(callId,epoch))screenStopBusy.current = false; }
  }, [currentAttempt,sendSignal]);

  const startScreenShare = useCallback(async () => {
    if (callRef.current.status !== 'connected') {
      throw new Error('Демонстрация экрана доступна во время активного звонка.');
    }
    if (screenStartBusy.current || screenStopBusy.current || screenStreamRef.current) return;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error('Захват экрана недоступен в текущей версии WebView2.');
    }
    const videoSender = cameraVideoSenderRef.current ?? peerConnectionRef.current?.getSenders().find((sender) => sender.track?.kind === 'video');
    if (!videoSender) throw new Error('Видеоканал ещё не готов. Попробуйте через несколько секунд.');
    // Create/resume the Web Audio graph while the click still has user
    // activation. Otherwise the system-audio graph can stay suspended after
    // the screen picker closes and the remote side receives silence.
    const activeConnection = peerConnectionRef.current;
    const callIdAtStart = callRef.current.callId;const epoch=callEpochRef.current;
    const stillCurrent = () => currentAttempt(callIdAtStart,epoch)&&peerConnectionRef.current === activeConnection && Boolean(activeConnection) && callRef.current.status === 'connected';
    if(!stillCurrent())return;
    let preparedAudioContext: AudioContext | null = null;
    screenStartBusy.current = true;
    setScreenAudioWarning('');
    // Do not await resume(): a pending audio unlock must never consume the
    // gesture needed for the browser's explicit screen-source picker.
    if (screenAudioEnabled) {
      try {
        preparedAudioContext = new AudioContext();screenAudioContextRef.current=preparedAudioContext;
        if (preparedAudioContext.state === 'suspended') void preparedAudioContext.resume().catch(() => undefined);
      } catch { /* Video remains usable if the optional audio graph is unavailable. */ }
    }
    type ExtendedDisplayMediaOptions = DisplayMediaStreamOptions & {
      systemAudio?: 'include' | 'exclude';
      monitorTypeSurfaces?: 'include' | 'exclude';
    };
    let displayStream: MediaStream;
    try {
      const displayOptions: ExtendedDisplayMediaOptions = {
        video: {
          width: { ideal: SCREEN_SHARE_CAPTURE.width, max: SCREEN_SHARE_CAPTURE.width },
          height: { ideal: SCREEN_SHARE_CAPTURE.height, max: SCREEN_SHARE_CAPTURE.height },
          frameRate: { ideal: SCREEN_SHARE_CAPTURE.fps, max: SCREEN_SHARE_CAPTURE.fps },
        },
        audio: screenAudioEnabled
          ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false } as MediaTrackConstraints
          : false,
        systemAudio: screenAudioEnabled ? 'include' : 'exclude',
        monitorTypeSurfaces: 'include',
      };
      displayStream = await navigator.mediaDevices.getDisplayMedia(displayOptions);
      if (!stillCurrent()) { displayStream.getTracks().forEach(track => track.stop()); throw new Error('call.shareUnavailable'); }
    } catch (error) {
      if(currentAttempt(callIdAtStart,epoch))screenStartBusy.current = false;
      if (preparedAudioContext) void preparedAudioContext.close().catch(() => undefined);
      if(screenAudioContextRef.current===preparedAudioContext)screenAudioContextRef.current=null;
      if(!currentAttempt(callIdAtStart,epoch))return;
      // Chromium/WebView2 can reject the entire display request if the optional
      // audio source fails. Do not retry a denied/cancelled picker or silently
      // begin capture: require a fresh click and a new source selection.
      if (stillCurrent() && screenAudioEnabled && error instanceof DOMException &&
          error.name === 'NotReadableError' && /audio (?:source|capture)|system audio/i.test(error.message)) {
        setScreenAudioEnabled(false);
        setScreenAudioWarning(t('call.screenAudioRetry'));
        throw new Error(t('call.screenAudioRetry'));
      }
      throw error;
    }
    const displayTrack = displayStream.getVideoTracks()[0];
    if (!displayTrack || displayTrack.readyState !== 'live') {
      if(currentAttempt(callIdAtStart,epoch))screenStartBusy.current = false;
      displayStream.getTracks().forEach((track) => track.stop());
      if (preparedAudioContext) void preparedAudioContext.close().catch(() => undefined);
      if(screenAudioContextRef.current===preparedAudioContext)screenAudioContextRef.current=null;
      throw new Error('Не удалось получить видеопоток экрана.');
    }
    let displayRevoked = false;
    displayTrack.onended = () => { displayRevoked = true; if (screenStreamRef.current === displayStream && !screenStartBusy.current) void stopScreenShare(); };
    const assertLiveCapture = () => { if (!stillCurrent() || displayRevoked || displayTrack.readyState !== 'live') throw new Error('call.shareUnavailable'); };
    try {
      assertLiveCapture();
      // Own the captured stream before awaiting any WebRTC operations so
      // hangup/account loss can immediately stop all of its tracks.
      screenStreamRef.current=displayStream;
      // Detail mode keeps small text and window borders sharp.  Motion mode
      // favours smooth camera-like movement and makes desktop text blurry.
      displayTrack.contentHint = 'detail';
      const sourceSettings = displayTrack.getSettings();
      const sourceWidth = sourceSettings.width && sourceSettings.width > 0 ? sourceSettings.width : 1920;
      const sourceHeight = sourceSettings.height && sourceSettings.height > 0 ? sourceSettings.height : 1080;
      const initialTier = screenShareTier(0, sourceWidth, sourceHeight);
      const senderParameters = videoSender.getParameters();
      screenSenderParametersRef.current = structuredClone(senderParameters);
      const encodings = senderParameters.encodings?.length ? senderParameters.encodings : [{}];
      senderParameters.encodings = encodings.map((encoding) => ({
        ...encoding,
        maxBitrate: initialTier.bitrate,
        maxFramerate: initialTier.fps,
        scaleResolutionDownBy: initialTier.scaleResolutionDownBy,
      }));
      // Keep the native resolution of text and UI; WebRTC still adapts actual
      // sending bitrate to the available network capacity.
      (senderParameters as RTCRtpSendParameters & { degradationPreference?: 'maintain-framerate' | 'maintain-resolution' | 'balanced' }).degradationPreference = 'maintain-resolution';
      await videoSender.setParameters(senderParameters);
      assertLiveCapture();
      await videoSender.replaceTrack(displayTrack);
      assertLiveCapture();
      screenStreamRef.current = displayStream;
      setScreenQualityLabel(initialTier.label);
      const displayAudioTrack = displayStream.getAudioTracks()[0];
      if (screenAudioEnabled && displayAudioTrack && screenAudioSenderRef.current && screenAudioContextRef.current) {
        const audioContext = screenAudioContextRef.current;
        if (audioContext.state === 'suspended') {
          void audioContext.resume().catch(() => undefined);
        }
        const source = audioContext.createMediaStreamSource(new MediaStream([displayAudioTrack]));
        const gain = audioContext.createGain();
        const destination = audioContext.createMediaStreamDestination();
        gain.gain.value = screenAudioVolume;
        source.connect(gain);
        gain.connect(destination);
        const outgoingAudioTrack = destination.stream.getAudioTracks()[0];
        if (!outgoingAudioTrack) throw new Error('Не удалось подготовить системный звук для передачи.');
        screenAudioOutputTrackRef.current=outgoingAudioTrack;
        await screenAudioSenderRef.current.replaceTrack(outgoingAudioTrack);assertLiveCapture();
        screenAudioGainRef.current = gain;
        setScreenAudioAvailable(true);
        setScreenAudioWarning('');
      } else {
        setScreenAudioAvailable(false);
        setScreenAudioWarning(screenAudioEnabled
          ? 'Windows не предоставила звук для выбранного источника. В окне выбора экрана включите «Поделиться системным звуком» или выберите весь экран.'
          : '');
      }
      assertLiveCapture();
      setScreenSharing(true);
      const sharePeer = callRef.current.peerId || callPeerIdRef.current;
      if (callRef.current.callId && sharePeer) {
        void sendSignal(sharePeer, callRef.current.callId, 'screen_state', { sharing: true }).catch(() => undefined);
      }
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = displayStream;
        void localVideoRef.current.play().catch(() => undefined);
      }

      // Sample sender/ICE statistics for diagnosis without flooding the console.
      screenStatsTimerRef.current = window.setInterval(() => {
        const pc = peerConnectionRef.current;
        if (!stillCurrent()||!pc || screenStreamRef.current!==displayStream) return;
        void pc.getStats().then(async (report) => {
          if(!stillCurrent()||screenStreamRef.current!==displayStream)return;
          // Keep the diagnostics compatible with the DOM typings shipped by the
          // project's TypeScript version. Some WebRTC stats interfaces are not
          // exposed consistently across TypeScript/lib.dom releases.
          type ScreenOutboundStats = RTCOutboundRtpStreamStats & {
            kind?: string;
            bytesSent?: number;
            framesPerSecond?: number;
            framesEncoded?: number;
            qualityLimitationReason?: string;
          };
          type ScreenRemoteInboundStats = RTCStats & {
            kind?: string;
            packetsLost?: number;
            fractionLost?: number;
          };
          type ScreenCandidateStats = RTCStats & { candidateType?: string };
          let outbound: ScreenOutboundStats | undefined;
          let remoteInbound: ScreenRemoteInboundStats | undefined;
          let selectedPair: RTCIceCandidatePairStats | undefined;
          report.forEach((stat) => {
            if (stat.type === 'outbound-rtp') {
              const videoStat = stat as ScreenOutboundStats;
              if (videoStat.kind === 'video') outbound = videoStat;
            }
            if (stat.type === 'remote-inbound-rtp') {
              const videoStat = stat as ScreenRemoteInboundStats;
              if (videoStat.kind === 'video') remoteInbound = videoStat;
            }
            if (stat.type === 'candidate-pair') {
              const pair = stat as RTCIceCandidatePairStats;
              if (pair.state === 'succeeded' && pair.nominated) selectedPair = pair;
            }
          });
          if (!outbound) return;
          const previous = screenStatsPreviousRef.current;
          const bytesSent = outbound.bytesSent ?? 0;
          // Never infer poor quality from a low frame rate: a static screen
          // may send almost no frames while remaining perfectly sharp.
          // Only an explicit encoder/bandwidth limitation justifies a change.
          const limitation = outbound.qualityLimitationReason;
          const limited = limitation === 'cpu' || limitation === 'bandwidth';
          if (limited) {
            screenBadSamplesRef.current += 1;
            screenGoodSamplesRef.current = 0;
          } else if (limitation === 'none' || limitation == null) {
            screenGoodSamplesRef.current += 1;
            screenBadSamplesRef.current = 0;
          } else {
            screenBadSamplesRef.current = Math.max(0, screenBadSamplesRef.current - 1);
            screenGoodSamplesRef.current = 0;
          }
          // React on the second consecutive bad sample (the first sample
          // after a tier change is skewed by the switch itself): under a
          // loaded PC the encoder reports `cpu` continuously, and waiting
          // for a third sample meant several seconds of stutter and a
          // growing sender queue before the resolution came down.
          let nextLevel = screenQualityLevelRef.current;
          if (screenBadSamplesRef.current >= 2 && nextLevel < SCREEN_SHARE_TIERS.length - 1) nextLevel += 1;
          else if (screenGoodSamplesRef.current >= 10 && nextLevel > 0) nextLevel -= 1;
          if (nextLevel !== screenQualityLevelRef.current && !screenAdaptationBusyRef.current) {
            screenAdaptationBusyRef.current = true;
            screenQualityLevelRef.current = nextLevel;
            screenBadSamplesRef.current = 0;
            screenGoodSamplesRef.current = 0;
            const tier = screenShareTier(nextLevel, sourceWidth, sourceHeight);
            setScreenQualityLabel(tier.label);
            const sender = pc.getSenders().find((item) => item.track?.kind === 'video');
            if (sender) {
              try {
                const parameters = sender.getParameters();
                parameters.encodings = (parameters.encodings?.length ? parameters.encodings : [{}]).map((encoding) => ({
                  ...encoding, maxBitrate: tier.bitrate, maxFramerate: tier.fps, scaleResolutionDownBy: tier.scaleResolutionDownBy,
                }));
                await sender.setParameters(parameters);
                const activeTrack = screenStreamRef.current?.getVideoTracks()[0];
                if (activeTrack) await activeTrack.applyConstraints({ frameRate: { ideal: tier.fps, max: tier.fps } }).catch(() => undefined);
              } catch (adaptError) {
                console.warn('OpenCord adaptive screen quality update failed.', adaptError);
              }
            }
            screenAdaptationBusyRef.current = false;
          }
          const elapsedSeconds = previous ? (outbound.timestamp - previous.timestamp) / 1000 : 0;
          const bitrateKbps = previous && elapsedSeconds > 0 ? Math.max(0, (bytesSent - previous.bytesSent) * 8 / elapsedSeconds / 1000) : 0;
          screenStatsPreviousRef.current = { timestamp: outbound.timestamp, bytesSent };
          // Diagnostics are never worth CPU on a loaded machine: skip the
          // report entirely while the document is hidden, and emit at most
          // one line per 15 seconds otherwise.
          if (typeof document !== 'undefined' && document.hidden) return;
          const now = Date.now();
          if (now - screenDebugLoggedAtRef.current < 15_000) return;
          screenDebugLoggedAtRef.current = now;
          const localCandidate = selectedPair ? report.get(selectedPair.localCandidateId) as ScreenCandidateStats | undefined : undefined;
          const remoteCandidate = selectedPair ? report.get(selectedPair.remoteCandidateId) as ScreenCandidateStats | undefined : undefined;
          console.debug('[OpenCord screen-share]', {
            fps: outbound.framesPerSecond ?? null,
            adaptiveQuality: screenQualityLevelRef.current,
            bitrateKbps: Math.round(bitrateKbps),
            framesEncoded: outbound.framesEncoded ?? null,
            qualityLimitation: outbound.qualityLimitationReason ?? 'unknown',
            remotePacketsLost: remoteInbound?.packetsLost ?? null,
            remoteFractionLost: remoteInbound?.fractionLost ?? null,
            candidateRoute: localCandidate?.candidateType && remoteCandidate?.candidateType ? `${localCandidate.candidateType} → ${remoteCandidate.candidateType}` : 'unknown',
            rttMs: selectedPair?.currentRoundTripTime != null ? Math.round(selectedPair.currentRoundTripTime * 1000) : null,
          });
        }).catch((error) => console.debug('OpenCord screen-share stats unavailable.', error));
      }, 2000);
    } catch (error) {
      displayTrack.onended = null;
      if (!currentAttempt(callIdAtStart,epoch)) {
        displayStream.getTracks().forEach(track => track.stop());
        if (preparedAudioContext) void preparedAudioContext.close().catch(() => undefined);
        return;
      }
      const previous = screenSenderParametersRef.current;
      if (previous) {
        try { await restoreVideoSenderParameters(videoSender, previous); } catch (restoreError) { console.warn('OpenCord could not roll back screen-share sender parameters.', restoreError); }
      }
      if(!currentAttempt(callIdAtStart,epoch))return;
      if (screenAudioSenderRef.current) await screenAudioSenderRef.current.replaceTrack(null).catch(() => undefined);
      if(!currentAttempt(callIdAtStart,epoch))return;
      screenAudioOutputTrackRef.current?.stop();screenAudioOutputTrackRef.current=null;
      screenAudioGainRef.current = null;
      if (screenAudioContextRef.current) void screenAudioContextRef.current.close().catch(() => undefined);
      screenAudioContextRef.current = null;
      screenStreamRef.current = null;
      setScreenAudioAvailable(false);
      setScreenAudioWarning('');
      screenSenderParametersRef.current = null;
      displayStream.getTracks().forEach((track) => track.stop());
      // A failure after replaceTrack must not leave the peer looking at a
      // stopped screen track: restore the camera track (or silence) first.
      const cameraTrack = cameraEnabledRef.current ? localStreamRef.current?.getVideoTracks()[0] ?? null : null;
      try { await videoSender.replaceTrack(cameraTrack); } catch (restoreError) { console.warn('OpenCord could not restore camera after failed screen share.', restoreError); }
      if(!currentAttempt(callIdAtStart,epoch))return;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
        void localVideoRef.current.play().catch(() => undefined);
      }
      throw error;
    } finally {
      if(currentAttempt(callIdAtStart,epoch))screenStartBusy.current = false;
      if (displayRevoked && screenStreamRef.current === displayStream) void stopScreenShare();
    }
  }, [currentAttempt,screenAudioEnabled, screenAudioVolume, stopScreenShare, sendSignal]);


  useEffect(() => {
    const unlock = () => {
      unlockCallAudio();
      const audio = screenAudioContextRef.current;
      if (audio?.state === 'suspended') void audio.resume().catch(() => undefined);
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(() => {
    if (!callSoundsEnabled) {
      stopCallLoop();
      return;
    }
    if (call.status === 'incoming') startCallLoop('incoming', callSoundsVolume);
    else if (call.status === 'outgoing') startCallLoop('outgoing', callSoundsVolume);
    else {
      stopCallLoop();
      if (call.status === 'error') playCallTone('error', callSoundsVolume);
    }
    return () => stopCallLoop();
  }, [call.status, callSoundsEnabled, callSoundsVolume]);

  useEffect(() => {
    mountedRef.current = true;
    let stopped = false;
    let unlisten: (() => void) | undefined;
    void listen<CallSignalEvent>('call-event', ({ payload }) => {
      if (stopped || !accountId || accountRef.current!==accountId || payload.event !== 'call.signal') return;
      const current = callRef.current;
      if (payload.signalType === 'invite') {
        // An invitation is only relevant for the chat that is open right now.
        if (current.status !== 'idle' || callRef.current.callId) {
          if (current.callId === payload.callId && current.peerId === payload.fromUserId) return; // duplicate invitation
          setBusyInvite({ peerId:payload.fromUserId,conversationId:payload.conversationId,callId:payload.callId });
          void invoke('call_signal', { callId:payload.callId, conversationId:payload.conversationId, targetUserId:payload.fromUserId, signalType:'reject', payload:{reason:'busy'} }).catch(() => undefined);
          return;
        }
        const invitePayload = payload.payload as { media?: CallMedia };
        const media: CallMedia = invitePayload.media === 'video' ? 'video' : 'audio';
        callEpochRef.current++;callOwnerRef.current=accountId;
        remoteCandidatesRef.current = [];
        reconnectAttemptsRef.current = 0;
        const incoming: CallState = { callId: payload.callId, status: 'incoming', error: '', media, conversationId: payload.conversationId, peerId: payload.fromUserId }; setCallState(incoming);
        return;
      }
      // A signal for the active call is accepted even if the user has opened
      // another chat in the meantime: the call stays pinned to its own
      // conversation and peer.
      if (current.conversationId && payload.conversationId !== current.conversationId) return;
      if (current.peerId && payload.fromUserId !== current.peerId) return;
      if (!current.callId || payload.callId !== current.callId) return;
      if (payload.signalType === 'screen_state') {
        const sharing = (payload.payload as { sharing?: unknown } | null)?.sharing === true;
        const camera = (payload.payload as { camera?: unknown } | null)?.camera === true;
        remoteVisualIntentRef.current=sharing||camera;
        if (sharing || camera) {
          remoteVideoStopGuardRef.current = null;
          setRemoteHasVideo(true);
        } else {
          remoteVideoStopGuardRef.current = performance.now();
          setRemoteHasVideo(false);
        }
        return;
      }
      const epoch=callEpochRef.current;
      if(!currentAttempt(payload.callId,epoch))return;
      void (async () => {
        try {
          const pc = peerConnectionRef.current;
          switch (payload.signalType) {
            case 'accept': {
              if (callRef.current.status !== 'outgoing') return;
              setStatus('connecting');
              if (callSoundsEnabledRef.current) playCallTone('accepted', callSoundsVolumeRef.current);
              const connection = await createPeerConnection(payload.callId,epoch);assertAttempt(payload.callId,epoch);
              const offer = await connection.createOffer();assertAttempt(payload.callId,epoch);
              await connection.setLocalDescription(offer);assertAttempt(payload.callId,epoch);
              await sendSignal(current.peerId || payload.fromUserId, payload.callId, 'offer', { type: offer.type, sdp: offer.sdp });
              if (currentAttempt(payload.callId,epoch)&&connection.connectionState !== 'connected') setStatus('connecting');
              break;
            }
            case 'reject':
            case 'end':
              if (callSoundsEnabledRef.current) playCallTone(payload.signalType === 'reject' ? 'rejected' : 'ended', callSoundsVolumeRef.current);
              endLocal();
              break;
            case 'offer': {
              const connection = pc ?? await createPeerConnection(payload.callId,epoch);assertAttempt(payload.callId,epoch);
              const sdp = payload.payload as { type?: RTCSdpType; sdp?: string };
              if (!sdp.sdp || !sdp.type) throw new Error('Получено некорректное SDP-предложение.');
              await connection.setRemoteDescription(new RTCSessionDescription({ type: sdp.type, sdp: sdp.sdp }));assertAttempt(payload.callId,epoch);
              // Keep reserved m-lines two-way and bind the sender references to
              // the transceivers Chrome actually associated with this offer.
              bindNegotiatedMediaSenders(connection, cameraVideoSenderRef, screenAudioSenderRef, true);
              await flushRemoteCandidates(connection);assertAttempt(payload.callId,epoch);
              const answer = await connection.createAnswer();assertAttempt(payload.callId,epoch);
              await connection.setLocalDescription(answer);assertAttempt(payload.callId,epoch);
              await sendSignal(current.peerId || payload.fromUserId, payload.callId, 'answer', { type: answer.type, sdp: answer.sdp });
              // Connection can become ready while the answer signal is in flight.
              // Do not overwrite the connected state with a stale connecting one.
              if (currentAttempt(payload.callId,epoch)&&connection.connectionState !== 'connected') setStatus('connecting');
              break;
            }
            case 'answer': {
              if (!pc) return;
              const sdp = payload.payload as { type?: RTCSdpType; sdp?: string };
              if (!sdp.sdp || !sdp.type) throw new Error('Получен некорректный SDP-ответ.');
              await pc.setRemoteDescription(new RTCSessionDescription({ type: sdp.type, sdp: sdp.sdp }));assertAttempt(payload.callId,epoch);
              bindNegotiatedMediaSenders(pc, cameraVideoSenderRef, screenAudioSenderRef, false);
              await flushRemoteCandidates(pc);
              break;
            }
            case 'ice': {
              const ice = payload.payload as { candidate?: RTCIceCandidateInit };
              if (!ice.candidate) return;
              if (pc?.remoteDescription) await pc.addIceCandidate(new RTCIceCandidate(ice.candidate));
              else remoteCandidatesRef.current.push(ice.candidate);
              break;
            }
          }
        } catch (error) {
          failAttempt(payload.callId,epoch,error);
        }
      })();
    }).then((stop) => { if (stopped) stop(); else unlisten = stop; }).catch((error) => {
      if (!stopped && accountId && accountRef.current===accountId) setStatus('error', `Не удалось подписаться на события звонков: ${String(error)}`);
    });
    return () => {
      stopped = true;
      unlisten?.();
      const current=callRef.current;
      if(current.callId&&current.peerId&&accountRef.current===accountId&&callOwnerRef.current===accountId)void sendSignal(current.peerId,current.callId,'end').catch(()=>undefined);
      if(current.status!=='idle')endLocal();
      mountedRef.current=false;
    };
    // The listener is registered once per mount. It reads the pinned call and
    // the latest options through refs, so changing conversation, switching
    // chats or changing audio settings never tears the active call down.
  }, [accountId,assertAttempt,createPeerConnection,currentAttempt,endLocal,failAttempt,flushRemoteCandidates,sendSignal,setCallState,setStatus]);

  useEffect(() => {
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = remoteStream;
      remoteAudioRef.current.muted = !speakerEnabled;
      remoteAudioRef.current.volume = remoteVolume;
      const audioElement = remoteAudioRef.current as HTMLAudioElement & { setSinkId?: (sinkId: string) => Promise<void> };
      if (audioOutputId && audioElement.setSinkId) void audioElement.setSinkId(audioOutputId).catch(() => undefined);
      if (remoteStream) {const callId=callRef.current.callId,epoch=callEpochRef.current;void remoteAudioRef.current.play().catch(error => {
        if(currentAttempt(callId,epoch)&&remoteAudioRef.current?.srcObject===remoteStream&&error?.name!=='AbortError')failAttempt(callId,epoch,'Браузер заблокировал воспроизведение звука.');
      });}
    }
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStream;
      // The dedicated <audio> element owns playback and volume; the video
      // element must stay muted to avoid double audio and ignored mute.
      remoteVideoRef.current.muted = true;
      if (remoteStream?.getVideoTracks().length) void remoteVideoRef.current.play().catch(() => undefined);
    }
    if (localVideoRef.current) {
      const localPreview = screenStreamRef.current ?? localStream;
      localVideoRef.current.srcObject = localPreview;
      // The self tile mounts only after screenSharing/cameraEnabled flips to
      // true.  By then startScreenShare() has already run, so this effect is
      // the only place that can attach the capture stream to the new video.
      if (localPreview?.getVideoTracks().length) void localVideoRef.current.play().catch(() => undefined);
    }
  }, [audioOutputId, cameraEnabled, localStream, remoteStream, remoteVolume, screenSharing, speakerEnabled]);

  useEffect(() => {
    const tracks = remoteStream?.getVideoTracks() ?? [];
    const video = remoteVideoRef.current;
    const callId=callRef.current.callId,epoch=callEpochRef.current;
    const pc = peerConnectionRef.current;
    let disposed = false;
    let frameCallback: number | null = null;
    let confirmedAt = 0;
    let observedStopAt: number | null = null;
    let postStopProofAt = 0;
    let sampling = false;
    const decodedCounts = new Map<string, number>();
    const stillCurrent = () => !disposed && currentAttempt(callId,epoch) && peerConnectionRef.current === pc;

    // A reserved receive-only video transceiver can be live and even unmuted
    // before transmitting a single video frame. Neither track flags nor a
    // video element's stale dimensions/metadata prove a visual call.
    const updateFromTrack = () => {
      if (!stillCurrent()) return;
      if (remoteVisualIntentRef.current) { setRemoteHasVideo(true); return; }
      if (remoteVideoStopGuardRef.current !== null) { confirmedAt = 0; setRemoteHasVideo(false); return; }
      const live = tracks.some(track => track.readyState === 'live');
      const unmuted = tracks.some(track => track.readyState === 'live' && !track.muted);
      if (!live || (!unmuted && performance.now() - confirmedAt > 2000)) confirmedAt = 0;
      setRemoteHasVideo(confirmedAt > 0);
    };

    const confirmFrame = () => {
      if (!stillCurrent() || !tracks.some(track => track.readyState === 'live')) return;
      const now = performance.now();
      const stoppedAt = remoteVideoStopGuardRef.current;
      if (stoppedAt !== null) {
        // Do not resurrect stopped video from a frame already queued for
        // rendering, or one delayed packet. Require renewed frame delivery.
        if (stoppedAt !== observedStopAt) { observedStopAt = stoppedAt; postStopProofAt = 0; }
        if (now - stoppedAt < 750) return;
        if (!postStopProofAt) { postStopProofAt = now; return; }
        if (now - postStopProofAt < 120) return;
        remoteVideoStopGuardRef.current = null;
      }
      confirmedAt = now;
      setRemoteHasVideo(true);
    };

    const sampleDecoded = async () => {
      if (!stillCurrent() || !pc || sampling) return;
      sampling = true;
      try {
        const report = await pc.getStats();
        if (!stillCurrent()) return;
        let newFrames = false;
        report.forEach(raw => {
          const stat = raw as RTCStats & { kind?: string; mediaType?: string; framesDecoded?: number };
          if (stat.type !== 'inbound-rtp' || (stat.kind !== 'video' && stat.mediaType !== 'video') || typeof stat.framesDecoded !== 'number') return;
          const previous = decodedCounts.get(stat.id);
          // First sample proves a frame only on a fresh/non-stopped stream.
          // After explicit stop, establish the baseline before counting a delta.
          if ((previous === undefined && remoteVideoStopGuardRef.current === null && stat.framesDecoded > 0) ||
              (previous !== undefined && stat.framesDecoded > previous)) newFrames = true;
          decodedCounts.set(stat.id, stat.framesDecoded);
        });
        if (newFrames) confirmFrame();
        else updateFromTrack();
      } catch { /* a decoded frame callback can still provide proof */ }
      finally { sampling = false; }
    };

    updateFromTrack();
    const stateTimer = tracks.length ? window.setInterval(updateFromTrack, 500) : null;
    const statsTimer = tracks.length && pc ? window.setInterval(() => void sampleDecoded(), 1000) : null;
    if (statsTimer !== null) void sampleDecoded();
    tracks.forEach(track => {
      track.addEventListener('mute', updateFromTrack);
      track.addEventListener('unmute', updateFromTrack);
      track.addEventListener('ended', updateFromTrack);
    });
    const retryPlayback = () => {
      if (!stillCurrent() || !video || video.srcObject !== remoteStream) return;
      if (video.paused) void video.play().catch(() => undefined);
    };
    video?.addEventListener('loadedmetadata', retryPlayback);
    video?.addEventListener('loadeddata', retryPlayback);
    video?.addEventListener('canplay', retryPlayback);
    const watchFrames = () => {
      if (!stillCurrent() || !video?.requestVideoFrameCallback || tracks.every(track => track.readyState !== 'live')) return;
      frameCallback = video.requestVideoFrameCallback((_now, metadata) => {
        frameCallback = null;
        // RTP timestamp identifies a genuinely received WebRTC video frame.
        // On WebViews lacking this metadata, inbound framesDecoded is the
        // fallback; synthetic/stale playing and resize events are not evidence.
        if (video.srcObject === remoteStream && typeof (metadata as VideoFrameCallbackMetadata & { rtpTimestamp?: number }).rtpTimestamp === 'number') confirmFrame();
        watchFrames();
      });
    };
    watchFrames();
    return () => {
      disposed = true;
      if (stateTimer !== null) window.clearInterval(stateTimer);
      if (statsTimer !== null) window.clearInterval(statsTimer);
      tracks.forEach(track => {
        track.removeEventListener('mute', updateFromTrack);
        track.removeEventListener('unmute', updateFromTrack);
        track.removeEventListener('ended', updateFromTrack);
      });
      video?.removeEventListener('loadedmetadata', retryPlayback);
      video?.removeEventListener('loadeddata', retryPlayback);
      video?.removeEventListener('canplay', retryPlayback);
      if (frameCallback !== null) video?.cancelVideoFrameCallback?.(frameCallback);
    };
  }, [remoteStream, currentAttempt]);

  // Captured system audio arrives on the reserved second audio transceiver.
  // It is played by its own hidden <audio> element with an independent
  // playback volume, so the remote microphone track cannot mask it.
  useEffect(() => {
    const audio = remoteScreenAudioRef.current;
    if (!audio) return;
    audio.srcObject = remoteScreenAudioStream;
    audio.volume = remoteScreenVolume;
    const sinkAudio = audio as HTMLAudioElement & { setSinkId?: (sinkId: string) => Promise<void> };
    if (audioOutputId && sinkAudio.setSinkId) void sinkAudio.setSinkId(audioOutputId).catch(() => undefined);
    if (remoteScreenAudioStream) void audio.play().catch(() => undefined);
  }, [audioOutputId, remoteScreenAudioStream, remoteScreenVolume]);

  useEffect(() => {
    const tracks = remoteScreenAudioStream?.getAudioTracks() ?? [];
    const update = () => setRemoteScreenAudioActive(tracks.some((track) => track.readyState === 'live' && !track.muted));
    update();
    tracks.forEach((track) => {
      track.addEventListener('mute', update);
      track.addEventListener('unmute', update);
      track.addEventListener('ended', update);
    });
    return () => tracks.forEach((track) => {
      track.removeEventListener('mute', update);
      track.removeEventListener('unmute', update);
      track.removeEventListener('ended', update);
    });
  }, [remoteScreenAudioStream]);

  useEffect(() => () => { closeMedia(); disposeCallAudio(); }, [closeMedia]);

  // Do not ring forever: an unanswered outgoing invitation ends after 45 s.
  useEffect(() => {
    if (call.status !== 'outgoing') return;
    const timer = window.setTimeout(() => {
      const current = callRef.current;
      if (current.status !== 'outgoing') return;
      if (current.callId && current.peerId) void sendSignal(current.peerId, current.callId, 'end').catch(() => undefined);
      endLocal({...IDLE_CALL,status:'error',error:'Собеседник не ответил. Вызов отменён.'});
    }, 45_000);
    return () => window.clearTimeout(timer);
  }, [call.status, endLocal, sendSignal]);

  // Live round-trip latency of the selected ICE candidate pair.  The value
  // comes from WebRTC's own STUN connectivity checks, so it is available for
  // both encrypted peer-to-peer and relayed calls without extra traffic.
  useEffect(() => {
    if (call.status !== 'connected') {
      if (mountedRef.current) setPingMs(null);
      return;
    }
    const pc = peerConnectionRef.current;
    if (!pc || typeof pc.getStats !== 'function') return;
    let cancelled = false;
    const sample = async () => {
      try {
        const report = await pc.getStats();
        let roundTripSeconds: number | null = null;
        let fallbackSeconds: number | null = null;
        report.forEach((raw) => {
          const stat = raw as RTCStats & { currentRoundTripTime?: number; roundTripTime?: number; nominated?: boolean; selectedCandidatePairId?: string };
          if (stat.type === 'candidate-pair' && stat.nominated === true && typeof stat.currentRoundTripTime === 'number') {
            roundTripSeconds = stat.currentRoundTripTime;
          }
          if ((stat.type === 'remote-inbound-rtp' || stat.type === 'remote-outbound-rtp') && typeof stat.roundTripTime === 'number') {
            fallbackSeconds = stat.roundTripTime;
          }
        });
        const seconds = roundTripSeconds ?? fallbackSeconds;
        if (!cancelled && mountedRef.current) setPingMs(seconds == null ? null : Math.max(0, Math.round(seconds * 1000)));
      } catch {
        if (!cancelled && mountedRef.current) setPingMs(null);
      }
    };
    void sample();
    const timer = window.setInterval(() => { if (typeof document === 'undefined' || !document.hidden) void sample(); }, 2500);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [call.status]);

  return {
    activeMicTrack:localStreamRef.current?.getAudioTracks()[0]??null,
    call, busyInvite, dismissBusyInvite: () => setBusyInvite(null), muted, speakerEnabled, cameraEnabled, remoteHasVideo, cameraError, remoteAudioRef, remoteScreenAudioRef, remoteVideoRef, localVideoRef,
    start, accept, reject: () => finishCall('reject'), end: () => finishCall('end'),
    toggleMute, toggleSpeaker, toggleCamera, screenSharing, startScreenShare, stopScreenShare,
    hasFullMonitorCapture: () => { const track=screenStreamRef.current?.getVideoTracks()[0]; return Boolean(track && track.readyState === 'live' && !track.muted && track.getSettings().displaySurface === 'monitor'); },
    screenAudioEnabled, setScreenAudioEnabled, screenAudioVolume, screenAudioAvailable, screenAudioWarning, changeScreenAudioVolume, screenQualityLabel,
    remoteScreenAudioActive, remoteScreenVolume, changeRemoteScreenVolume, pingMs,
    devices, audioInputId, audioOutputId, videoInputId, remoteVolume, audioProcessing, videoQuality,
    callSoundsEnabled, callSoundsVolume, setCallSoundsEnabled, setCallSoundsVolume,
    refreshDevices, selectAudioInput, selectAudioOutput, selectCamera, changeRemoteVolume, updateAudioProcessing, changeVideoQuality,
  };
}
