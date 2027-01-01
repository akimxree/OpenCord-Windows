import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRecordedExpiryClock,pruneExpiredRecorded,recordedExpiryDeadlines,scheduleRecordedExpiry } from './recordedExpiry';
import { createPortal } from 'react-dom';
import { useClampedMenu } from '../../hooks/useClampedMenu';
import { Copy, LockKeyhole, Radio, Volume2, CalendarClock, Timer, Mic, Video, Image as ImageIcon, Forward } from 'lucide-react';
import { useCommunityAudioOutput, type SinkAudioElement } from './communityAudioOutput';
import { loadIdentity, type P2PIdentity } from './crypto';
import { P2P_LIMITS, P2P_PERMISSIONS, PERMISSION_LABELS, decodeInvite, validateSavedCommunity, isTtlEntry,validTtlEntry,validTtlSeconds,TTL_MIN_SECONDS,TTL_MAX_SECONDS, type SavedCommunity, type ChatEntry, type IncomingFile, type RosterMember, type RoleDef, type P2PPermission } from './protocol';
import { P2PSession, type AccountProfile, type SessionEvents } from './session';
import type { IceDiagnostic, IceCandidateCounts } from './iceDiagnostics';
import { P2PMedia, type MediaSnapshot } from './media';
import { getLocale, useLocale, t, localizeError } from '../../localization';
import { SelectionToggle, SelectionBar, ForwardedLabel, decodeForwarded, isProtectedMessage, MAX_SELECTION, type ForwardItem } from '../chat/forwardSelection';
import { copyableUserText, copyUserMessage } from '../chat/copyMessage';
import { loadRooms, saveRooms } from './communityStore';
import { validReceipt, makeControl, makeDeletionControl, verifyDeletionControl, sendCommunityControl, type CommunityReceipt, type CommunityControl } from './communityTransport';
import {Modal} from '../../components/ui';
import {MediaMessageRecorder,type RecordedKind} from '../media-message/MediaMessageRecorder';
import {OneViewCard,OneViewOpenDialog,OneViewViewer} from '../protected-message/OneViewMedia';
import {useSequentialPlayback,type PlaybackPreferences} from '../chat/sequentialPlayback';
import {CommunityRecordedMedia,protectedKind,validRecordedBlob,type CommunityRecordedEntry} from './CommunityRecordedMedia';
import {validateProtectedPhoto} from './protectedPhoto';
import {disposePreparedRecordedForward,type PreparedRecordedForward} from './recordedMediaTransport';
import './p2p.css';

const tr=(ru:string,en:string):string=>getLocale()==='ru'?ru:en;
const networkWarning=()=>tr('VPN, фильтрация UDP и ограничения NAT могут мешать прямому P2P-соединению. Убедитесь, что владелец в сети; попробуйте другую сеть или временно отключите VPN, если это безопасно.','VPNs, filtered UDP and NAT restrictions may prevent a direct P2P connection. Make sure the owner is online; try a different network or temporarily turn off the VPN if safe.');
const iceCounts=(value:IceCandidateCounts)=>`host ${value.host} · srflx ${value.srflx} · prflx ${value.prflx} · relay ${value.relay}`;
const EN_PERMISSION_LABELS:Record<P2PPermission,string>={manageRoles:'Manage roles',kick:'Remove members',mute:'Mute members',chat:'Send messages',speak:'Speak',screen:'Share screen'};
const permissionLabel=(id:P2PPermission)=>getLocale()==='ru'?PERMISSION_LABELS[id]:EN_PERMISSION_LABELS[id];

type Mode = 'home' | 'host' | 'guest';
type RoomTab = 'members' | 'connect' | 'roles';
type RoleTone = 'owner' | 'admin' | 'moderator' | 'member' | 'custom';

function formatTime(ts: number): string {
  try { return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
}

function initialsOf(name: string): string {
  const trimmed = name.trim();
  return trimmed ? Array.from(trimmed)[0]!.toLocaleUpperCase() : '?';
}

function roleTone(roleId: string): RoleTone {
  return roleId === 'owner' || roleId === 'admin' || roleId === 'moderator' || roleId === 'member' ? roleId : 'custom';
}

/** The highest role decides the badge shown on a member card. */
function primaryRole(member: RosterMember): string {
  const weight = (id: string): number => id === 'owner' ? 0 : id === 'admin' ? 1 : id === 'moderator' ? 2 : id === 'member' ? 9 : 3;
  return [...member.roles].sort((a, b) => weight(a) - weight(b))[0] ?? 'member';
}

function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, '0');
  const seconds = Math.floor(totalSeconds % 60).toString().padStart(2, '0');
  return minutes + ':' + seconds;
}

function RemoteVideo({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (element) { element.srcObject = stream; void element.play().catch(() => undefined); }
    return () => { if (ref.current) ref.current.srcObject = null; };
  }, [stream]);
  if (!stream.getVideoTracks().some((track) => track.readyState === 'live')) return null;
  return <video ref={ref} className="p2p-remote-video" data-testid="p2p-remote-video" autoPlay playsInline muted />;
}

function RemoteAudio({ stream, muted, outputId, onOutputError }: { stream: MediaStream; muted: boolean; outputId:string; onOutputError:(id:string)=>void }) {
  const ref = useRef<HTMLAudioElement | null>(null);
  const wantedMute=useRef(muted);wantedMute.current=muted;
  const ready=useRef(false);const pending=useRef<Promise<void>>(Promise.resolve());
  useEffect(()=>{const element=ref.current;return()=>{if(element){ready.current=false;element.muted=true;element.pause();element.srcObject=null;}};},[]);
  useEffect(()=>{
    const element=ref.current as SinkAudioElement|null;if(!element)return;
    let current=true;ready.current=false;element.muted=true;
    if(element.srcObject!==stream)element.srcObject=stream;
    // Serialize sink requests on this element. A slow old request cannot
    // overwrite a newer selection, and no audio plays on the wrong device.
    pending.current=pending.current.catch(()=>{}).then(async()=>{
      if(!current||ref.current!==element)return;
      try{
        if(typeof element.setSinkId==='function'){
          if((element.sinkId??'')!==outputId)await element.setSinkId(outputId);
        }else if(outputId)throw new Error('Output selection unavailable');
      }catch{if(current&&ref.current===element)onOutputError(outputId);return;}
      if(!current||ref.current!==element)return;
      ready.current=true;element.muted=wantedMute.current;void element.play().catch(()=>undefined);
    });
    return()=>{current=false;ready.current=false;element.muted=true;};
  },[stream,outputId,onOutputError]);
  useEffect(()=>{if(ref.current)ref.current.muted=muted||!ready.current;},[muted]);
  if(!stream.getAudioTracks().some(track=>track.readyState==='live'))return null;
  return <audio ref={ref} data-testid="p2p-remote-audio" />;
}

type CommunityFriend = { id: string; username: string; displayName: string };
export type CommunityScheduleEndpoint={roomId:string;label:string;send:(text:string,clientId:string,dueAt:number)=>Promise<void>};
type CommunityProps = { playbackPreferences?:PlaybackPreferences; directMediaActive?:boolean; visible?:boolean; protectedCaptureReady?:boolean; onProtectedExposureNeeded?:(needed:boolean)=>void; onLocalCaptureChanged?:(active:boolean)=>void; account: AccountProfile; onClose: () => void;
  onScheduleEndpoint?:(endpoint:CommunityScheduleEndpoint|null)=>void;
  onScheduleRequest?:(roomId:string,label:string,text:string,onSaved:()=>void)=>void; friends?: CommunityFriend[]; controls?: CommunityReceipt[];
  selectedInviteId?: string | null; onSelectedInviteHandled?: (messageId:string) => void; onControlsChanged?: () => void; onMessageCopyFeedback?: (success:boolean)=>void; onForwardEndpoint?:(endpoint:{roomId:string;label:string;send:(text:string,clientId:string)=>Promise<void>}|null)=>void; onForwardRequest?:(items:ForwardItem[],source:string,valid:()=>boolean)=>void };
type GuestExchange = { roomId: string; hostId: string; exchangeId: string; expiresAt: number; offer: CommunityControl; sent: boolean };
const EMPTY_CONTROLS: CommunityReceipt[] = [];
const EMPTY_FRIENDS: CommunityFriend[] = [];
const NO_AUTO_PLAY:PlaybackPreferences={audio:false,video:false};
export function P2PView({ visible=true,playbackPreferences=NO_AUTO_PLAY,directMediaActive=false, protectedCaptureReady=false,onProtectedExposureNeeded, onLocalCaptureChanged, account, onClose, friends=EMPTY_FRIENDS, controls=EMPTY_CONTROLS, selectedInviteId, onSelectedInviteHandled, onControlsChanged, onScheduleEndpoint, onScheduleRequest, onMessageCopyFeedback,onForwardEndpoint,onForwardRequest }: CommunityProps) {
  useLocale();
  const [identity, setIdentity] = useState<P2PIdentity | null>(null);
  const [identityError, setIdentityError] = useState('');
  const [mode, setMode] = useState<Mode>('home');
  const [hostTitle, setHostTitle] = useState(tr("Моё сообщество","My community"));
  const [hostMax, setHostMax] = useState(6);
  const [inviteInput, setInviteInput] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [offerCode, setOfferCode] = useState('');
  const [offerInput, setOfferInput] = useState('');
  const [answerInput, setAnswerInput] = useState('');
  const [answerCode, setAnswerCode] = useState('');
  const [status, setStatus] = useState('');
  const [iceFailure,setIceFailure]=useState<IceDiagnostic|null>(null);
  const [error, setError] = useState('');
  const [messages, setMessages] = useState<ChatEntry[]>([]);
  const liveMessages=useRef(messages);liveMessages.current=messages;
  const [selectedIds,setSelectedIds]=useState<string[]|null>(null);
  const forwardAttempts=useRef(new Map<string,number>());
  const [messageMenu,setMessageMenu]=useState<{id:string;x:number;y:number}|null>(null);
  const menuRef=useRef<HTMLDivElement>(null);
  useClampedMenu(menuRef,messageMenu,visible);
  useEffect(()=>{
    if(!visible){setMessageMenu(null);setSelectedIds(null);return;}
    if(!messageMenu)return;
    const outside=(event:PointerEvent)=>{if(!menuRef.current?.contains(event.target as Node))setMessageMenu(null);};
    const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();setMessageMenu(null);}};
    document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',key);
    return()=>{document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',key);};
  },[visible,messageMenu]);
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [roleDefs, setRoleDefs] = useState<RoleDef[]>([]);
  const [files, setFiles] = useState<IncomingFile[]>([]);
  const [recordedEntries,setRecordedEntries]=useState<CommunityRecordedEntry[]>([]);
  const [consumedRecordings,setConsumedRecordings]=useState<Set<string>>(new Set());
  const [recordMenu,setRecordMenu]=useState(false),[recordingTarget,setRecordingTarget]=useState<{kind:RecordedKind;roomId:string;epoch:number}|null>(null);
  const [oneOpen,setOneOpen]=useState<CommunityRecordedEntry|null>(null),[oneViewer,setOneViewer]=useState<{entry:CommunityRecordedEntry;blob:Blob}|null>(null),[oneBusy,setOneBusy]=useState(false),[recordedNotice,setRecordedNotice]=useState(''),[recordedClock,setRecordedClock]=useState(Date.now);
  const [recordingProtected,setRecordingProtected]=useState(false),[protectedPhoto,setProtectedPhoto]=useState<{blob:Blob;url:string;roomId:string;epoch:number}|null>(null),[photoSending,setPhotoSending]=useState(false);
  type RecordedForwardJob={owner:string;scope:number;sourceRoom:string;targetRoom:string;targetTitle:string;deadline:number;items:{cap:PreparedRecordedForward;clientId:string;requestedAt:number}[];sending:boolean};
  const [recordedForwardDraft,setRecordedForwardDraft]=useState<{ids:string[];targetRoom:string;includeSender:boolean}|null>(null),[recordedForwardStatus,setRecordedForwardStatus]=useState<'preparing'|'ready'|'sending'|null>(null),[recordedForwardError,setRecordedForwardError]=useState('');
  const recordedForwardRef=useRef<RecordedForwardJob|null>(null),recordedForwardGeneration=useRef(0);
  const mediaUiEpoch=useRef(0),oneAttempt=useRef<{id:string;epoch:number}|null>(null),recordingSending=useRef(false),visibleRef=useRef(visible),captureReadyRef=useRef(protectedCaptureReady);
  visibleRef.current=visible;captureReadyRef.current=protectedCaptureReady;
  const [draft, setDraft] = useState('');

  const [ttlSeconds,setTtlSeconds]=useState<number|null>(null);
  const [ttlPanel,setTtlPanel]=useState(false);
  const [ttlValue,setTtlValue]=useState('60');
  const [ttlClock,setTtlClock]=useState(Date.now());
  const [ttlSending,setTtlSending]=useState(false);
  const ttlSendingRef=useRef(false);
  const ttlAttempt=useRef<{roomId:string;text:string;ttl:number;clientId:string;requestedAt:number}|null>(null);
  const resetTtl=()=>{setTtlSeconds(null);setTtlPanel(false);ttlAttempt.current=null;ttlSendingRef.current=false;setTtlSending(false);};

  const [busy, setBusy] = useState(false);
  const [media, setMedia] = useState<MediaSnapshot | null>(null);
  useEffect(()=>{onLocalCaptureChanged?.(Boolean(media?.sharing||media?.screenPending));return()=>onLocalCaptureChanged?.(false);},[media?.sharing,media?.screenPending,onLocalCaptureChanged]);
  const [micInput,setMicInput]=useState('');const micInputRef=useRef('');
  const [micWarning,setMicWarning]=useState<''|'failed'|'fallback'|'ended'>('');
  const micRecovery=useRef<P2PMedia|null>(null);const lastMissingMic=useRef('');
  const rememberMic=(id:string)=>{micInputRef.current=id;setMicInput(id);};
  const [newRoleName, setNewRoleName] = useState('');
  const [newRolePerms, setNewRolePerms] = useState<P2PPermission[]>(['chat', 'speak']);
  const [tab, setTab] = useState<RoomTab>('members');
  const [expandedMember, setExpandedMember] = useState<string | null>(null);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const sessionRef = useRef<P2PSession | null>(null);
  const mediaRef = useRef<P2PMedia | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);

  const accountId = account.id ?? '';
  const [rooms, setRooms] = useState<SavedCommunity[]>([]);
  const [storageReady, setStorageReady] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [friendId, setFriendId] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [switchPrompt,setSwitchPrompt]=useState<{from:string;to:string}|null>(null);
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [retryVersion, setRetryVersion] = useState(0);
  const [connected, setConnected] = useState(false);
  const roomsRef = useRef<SavedCommunity[]>([]);
  const scopeRef = useRef(0);
  const sessionEpoch = useRef(0);
  const busyRef = useRef(false);
  const writeTail = useRef<Promise<void>>(Promise.resolve());
  const pendingGuest = useRef<GuestExchange | null>(null);
  const initialAdmission = useRef<CommunityReceipt | null>(null);
  const pendingAnswers = useRef(new Map<string, CommunityControl>());
  const processed = useRef(new Set<string>());
  const attempted = useRef(new Set<string>());
  const selectedHandled = useRef<string | null>(null);
  const selectedInviteRef = useRef(selectedInviteId);
  selectedInviteRef.current = selectedInviteId;
  const switchDecision=useRef<{selection:string|null|undefined;resolve:(confirmed:boolean)=>void}|null>(null);
  const fileUrls = useRef(new Set<string>());
  const activeAccount = useRef(accountId);
  activeAccount.current = accountId;

  function settleSwitch(confirmed:boolean):void {
    const pending=switchDecision.current;if(!pending)return;
    switchDecision.current=null;setSwitchPrompt(null);pending.resolve(confirmed);
  }
  function confirmMediaSwitch(from:string,to:string):Promise<boolean>{
    settleSwitch(false);
    return new Promise(resolve=>{switchDecision.current={selection:selectedInviteRef.current,resolve};setSwitchPrompt({from,to});});
  }
  useEffect(()=>{const pending=switchDecision.current;if(pending&&pending.selection!==selectedInviteId)settleSwitch(false);},[selectedInviteId]);

  function cancelRecordedForward():void{++recordedForwardGeneration.current;const job=recordedForwardRef.current;recordedForwardRef.current=null;if(job&&sessionRef.current?.invite.roomId===job.sourceRoom)sessionRef.current.cancelRecordedMediaOpen();if(job)for(const item of job.items)disposePreparedRecordedForward(item.cap);setRecordedForwardDraft(null);setRecordedForwardStatus(null);setRecordedForwardError('');}
  function closeMediaUi():void {
    ++mediaUiEpoch.current;const session=sessionRef.current;
    if(oneAttempt.current)session?.cancelRecordedMediaOpen(oneAttempt.current.id);
    oneAttempt.current=null;recordingSending.current=false;setOneBusy(false);setOneOpen(null);setOneViewer(null);setRecordMenu(false);setRecordingTarget(null);setProtectedPhoto(null);setPhotoSending(false);setRecordingProtected(false);setRecordedNotice('');
  }
  useEffect(()=>{if(!visible){closeMediaUi();cancelRecordedForward();return;}const hide=()=>{if(document.visibilityState==='hidden'){closeMediaUi();cancelRecordedForward();}};document.addEventListener('visibilitychange',hide);return()=>document.removeEventListener('visibilitychange',hide);},[visible,accountId]);
  useEffect(()=>{if(!protectedPhoto)return;return()=>URL.revokeObjectURL(protectedPhoto.url);},[protectedPhoto]);
  const [recordedNow]=useState(()=>createRecordedExpiryClock());
  const expiryDeadlines=useMemo(()=>recordedExpiryDeadlines(recordedEntries,oneOpen,oneViewer?.entry),[recordedEntries,oneOpen?.expiresAt,oneViewer?.entry.expiresAt]);
  useLayoutEffect(()=>{
    const timer=scheduleRecordedExpiry(expiryDeadlines,now=>{
      if((oneOpen&&oneOpen.expiresAt<=now)||(oneViewer&&oneViewer.entry.expiresAt<=now))closeMediaUi();
      setRecordedClock(now);setRecordedEntries(items=>pruneExpiredRecorded(items,now));
    },{now:recordedNow,visible:()=>visible&&document.visibilityState!=='hidden',set:(fn,delay)=>window.setTimeout(fn,delay),clear:id=>window.clearTimeout(id)});
    document.addEventListener('visibilitychange',timer.recheck);
    return()=>{document.removeEventListener('visibilitychange',timer.recheck);timer.dispose();};
  },[expiryDeadlines,visible,accountId,recordedNow]);
  function stopRoom(preserveRecordedForward=false): void {
    if(!preserveRecordedForward){sessionRef.current?.invalidatePreparedRecordedForwards();cancelRecordedForward();}
    closeMediaUi();setRecordedEntries([]);setConsumedRecordings(new Set());
    settleSwitch(false);
    sessionEpoch.current += 1;
    mediaRef.current?.dispose(); mediaRef.current = null;
    sessionRef.current?.close(); sessionRef.current = null;
    pendingGuest.current = null;initialAdmission.current=null;
    pendingAnswers.current.clear();
    for (const url of fileUrls.current) URL.revokeObjectURL(url);
    fileUrls.current.clear();
  }

  function resetRoom(preserveRecordedForward=false): void {
    setSelectedIds(null);forwardAttempts.current.clear();
    setMessageMenu(null);
    stopRoom(preserveRecordedForward);
    setMode('home'); setActiveRoomId(null); setConnected(false); setInviteCode(''); setOfferCode(''); setAnswerCode(''); setOfferInput(''); setAnswerInput('');
    setMessages([]); setRoster([]); setRoleDefs([]); setNewRoleName('');setNewRolePerms(['chat','speak']); setFiles([]); setStatus(''); setIceFailure(null); setMedia(null);
    setDraft(''); resetTtl(); setTab('members'); setExpandedMember(null); setVoiceSeconds(0); setAdvanced(false);
  }

  useEffect(() => {
    const scope = ++scopeRef.current;
    resetRoom(); busyRef.current=false; setBusy(false); setIdentity(null); setIdentityError(''); setError('');
    roomsRef.current=[]; setRooms([]); setStorageReady(false); setDeleteId(null);
    processed.current.clear(); attempted.current.clear(); selectedHandled.current=null;
    const run=async()=>{
      try {
        const key=await loadIdentity(accountId);
        const saved=await loadRooms(accountId);
        const verified=await Promise.all(saved.map(record=>validateSavedCommunity(record,key,accountId)));
        if(scope!==scopeRef.current||activeAccount.current!==accountId)return;
        roomsRef.current=verified;setRooms(verified);setIdentity(key);setStorageReady(true);
      } catch(err) {
        if(scope===scopeRef.current&&activeAccount.current===accountId)setIdentityError(String((err as Error)?.message||err));
      }
    };
    void run();
    return ()=>{++scopeRef.current;stopRoom();};
  }, [accountId]);

  function updateRegistry(scope:number, updater:(current:SavedCommunity[])=>SavedCommunity[]):Promise<void> {
    if(scope!==scopeRef.current||activeAccount.current!==accountId)return Promise.resolve();
    const next=updater(roomsRef.current);
    roomsRef.current=next;setRooms(next);
    const snapshot=structuredClone(next);
    const write=writeTail.current.catch(()=>{}).then(async()=>{
      if(scope!==scopeRef.current||activeAccount.current!==accountId)return;
      await saveRooms(accountId,snapshot);
    });
    writeTail.current=write;
    return write.catch(err=>{
      if(scope===scopeRef.current&&activeAccount.current===accountId)setError(tr("Не удалось сохранить сообщества: ","Could not save communities: ")+String((err as Error)?.message||err));
      throw err;
    });
  }


  useEffect(()=>{onProtectedExposureNeeded?.(visible&&(messages.some(e=>validTtlEntry(e)&&e.expiresAt>Date.now())||!!oneOpen||!!oneViewer||recordingProtected||!!protectedPhoto));return()=>onProtectedExposureNeeded?.(false);},[visible,messages,oneOpen,oneViewer,recordingProtected,protectedPhoto,onProtectedExposureNeeded]);
  const hasTtl=messages.some(isTtlEntry)||rooms.some(room=>room.history.some(isTtlEntry));
  useEffect(()=>{
    if(!hasTtl)return;
    const tick=()=>{
      const now=Date.now();setTtlClock(old=>Math.max(old,now));
      setMessages(items=>items.filter(e=>!isTtlEntry(e)||(validTtlEntry(e)&&e.expiresAt>now)));
      const scope=scopeRef.current;
      if(roomsRef.current.some(room=>room.history.some(e=>isTtlEntry(e)&&(!validTtlEntry(e)||e.expiresAt<=now)))){
        void updateRegistry(scope,current=>current.map(room=>{
          const cutoff=Math.max(now,room.ttlPrunedAt??0);
          const history=room.history.filter(e=>!isTtlEntry(e)||(validTtlEntry(e)&&e.expiresAt>cutoff));
          return history.length===room.history.length?room:{...room,history,ttlPrunedAt:cutoff};
        })).catch(()=>{});
      }
    };
    tick();const timer=window.setInterval(tick,1000);document.addEventListener('visibilitychange',tick);
    return()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',tick);};
  },[hasTtl,accountId]);

  useEffect(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight; }, [messages]);

  function events(scope:number,epoch:number):SessionEvents {
    const live=()=>scope===scopeRef.current&&epoch===sessionEpoch.current&&activeAccount.current===accountId;
    return {
      onStatus: (text) => {if(live()){setStatus(text);const online=sessionRef.current?.isConnected()??false;setConnected(online);if(!online){const manager=mediaRef.current;if(manager?.isInVoice()||manager?.isVoicePending()||manager?.isMicSwitchPending())manager.leaveVoice();if(manager?.isSharing()||manager?.isScreenPending())manager.stopScreen();manager?.closePeerConnections();}}},
      onMessage: (entry) => {if(live())setMessages(current=>current.some(item=>item.id===entry.id)?current:[...current,entry].slice(-P2P_LIMITS.maxHistory));},
      onRecordedMedia:entry=>{if(live()&&entry.expiresAt>Date.now())setRecordedEntries(current=>[...current.filter(item=>item.id!==entry.id),entry]);},
      onRecordedMediaExpired:(ids,reason)=>{if(live()){const removed=new Set(ids);setRecordedEntries(current=>current.filter(item=>!removed.has(item.id)));if(reason!=='consumed'){if(oneAttempt.current&&removed.has(oneAttempt.current.id))closeMediaUi();setOneOpen(current=>current&&removed.has(current.id)?null:current);setOneViewer(current=>current&&removed.has(current.entry.id)?null:current);}}},
      onExpired: ids=>{if(live()){const removed=new Set(ids);setMessages(current=>current.filter(e=>!removed.has(e.id)));}},
      onRoster: (members,roles) => {
        if(!live())return;
        setRoster(members);setRoleDefs(roles);setConnected(sessionRef.current?.isConnected()??false);
        const permitted=(member:RosterMember,permission:P2PPermission)=>member.roles.includes('owner')||roles.some(role=>member.roles.includes(role.id)&&role.permissions.includes(permission));
        mediaRef.current?.syncMembers(members.map(member=>({pub:member.pub,inVoice:!!member.inVoice,sharing:!!member.sharing,muted:!!member.muted,canSpeak:permitted(member,'speak'),canScreen:permitted(member,'screen')})));
        setExpandedMember(current=>current&&members.some(member=>member.pub===current)?current:null);
      },
      onFile: file=>{if(live()){fileUrls.current.add(file.url);setFiles(current=>[...current,file]);}else URL.revokeObjectURL(file.url);},
      onSignal: inner=>{if(live())void mediaRef.current?.handleSignal(inner);},
      onRemoved: roomId=>{if(live())void updateRegistry(scope,current=>current.filter(room=>room.roomId!==roomId)).catch(()=>{});},
      onKicked: reason=>{if(live()){resetRoom();setError(reason==="Community was deleted by its owner."?tr("Владелец удалил сообщество.","The owner deleted the community."):tr("Вас исключили из сообщества: ","You were removed from the community: ")+reason);}},
      onError: text=>{if(live())setError(text);},
      onIceDiagnostic: diagnostic=>{if(live())setIceFailure(diagnostic);},
      onPersist: record=>{
        if(!live()||record.accountId!==accountId)return;
        return updateRegistry(scope,current=>[...current.filter(room=>room.roomId!==record.roomId),record].sort((a,b)=>b.updatedAt-a.updatedAt));
      },
    };
  }

  const fail=(err:unknown)=>setError(String((err as Error)?.message||err));
  const copy=(text:string,what:string)=>{
    if(!text)return;
    navigator.clipboard?.writeText(text).then(()=>setStatus(what+tr(" скопирован."," copied."))).catch(()=>setError(tr("Не удалось скопировать код.","Could not copy the code.")));
  };
  const copyText=(entry:ChatEntry)=>isTtlEntry(entry)||isProtectedMessage(entry)?null:copyableUserText(decodeForwarded(entry.text)?.text??entry.text);
  const selectEntry=(entry:ChatEntry)=>{if(copyText(entry)===null)return;setSelectedIds(ids=>ids?.includes(entry.id)?ids.filter(id=>id!==entry.id):[...(ids??[]),entry.id].slice(0,MAX_SELECTION));setMessageMenu(null);};
  const chosen=()=>liveMessages.current.filter(row=>selectedIds?.includes(row.id)&&copyText(row)!==null);
  const copyChosen=async()=>{const rows=chosen();if(!rows.length||rows.length!==selectedIds?.length){setError(tr('Часть сообщений недоступна. Выберите заново.','Some messages are unavailable. Select again.'));return;}try{await copyUserMessage(rows.map(row=>copyText(row)!).join('\n\n'));onMessageCopyFeedback?.(true);setSelectedIds(null);}catch{onMessageCopyFeedback?.(false);}};
  const forwardChosen=()=>{const rows=chosen(),session=sessionRef.current,epoch=sessionEpoch.current;if(!session||!rows.length||rows.length!==selectedIds?.length){setError(tr('Часть сообщений недоступна. Выберите заново.','Some messages are unavailable. Select again.'));return;}const items=rows.map(row=>({id:row.id,text:copyText(row)!,senderDisplayName:decodeForwarded(row.text)?.forwarded.senderDisplayName??row.name}));onForwardRequest?.(items,session.invite.roomId,()=>sessionRef.current===session&&sessionEpoch.current===epoch&&rows.every(row=>liveMessages.current.some(m=>m.id===row.id&&m.text===row.text&&copyText(m)!==null)));};
  const copyMessage=async(entry:ChatEntry)=>{
    const text=copyText(entry);if(text===null)return;const scope=scopeRef.current,epoch=sessionEpoch.current;
    let success=false;try{await copyUserMessage(text);success=true;}catch{/* localized below */}
    if(scope!==scopeRef.current||epoch!==sessionEpoch.current||activeAccount.current!==accountId)return;
    if(onMessageCopyFeedback)onMessageCopyFeedback(success);else if(success)setStatus(t('toast.messageCopied'));else setError(t('toast.messageCopyFailed'));
  };
  function install(session:P2PSession,key:P2PIdentity,scope:number,epoch:number):boolean {
    if(scope!==scopeRef.current||epoch!==sessionEpoch.current||activeAccount.current!==accountId){session.close();return false;}
    sessionRef.current=session;setActiveRoomId(session.invite.roomId);setMode(session.role);setConnected(session.isConnected());
    const manager=new P2PMedia({identity:key,send:inner=>{void session.sendSignal(inner);},onChange:snapshot=>{if(epoch===sessionEpoch.current)setMedia(snapshot);},onError:text=>{if(epoch===sessionEpoch.current)setError(text);},onScreenEnded:()=>{if(epoch===sessionEpoch.current&&sessionRef.current===session&&mediaRef.current===manager)void session.setVoiceState(manager.isInVoice(),false).catch(()=>{});},onMicEnded:()=>{if(epoch===sessionEpoch.current&&sessionRef.current===session&&mediaRef.current===manager)void recoverMic(manager,session);},isSessionConnected:()=>epoch===sessionEpoch.current&&sessionRef.current===session&&session.isConnected()});
    mediaRef.current=manager;manager.syncMembers([{pub:key.pub,inVoice:false,sharing:false,muted:false,canSpeak:session.role==='host',canScreen:session.role==='host'}]);setMedia(manager.snapshot());return true;
  }
  async function operation(run:(scope:number)=>Promise<void>):Promise<void>{
    if(busyRef.current||!storageReady||!identity)return;
    const scope=scopeRef.current;busyRef.current=true;setBusy(true);setError('');
    try{await run(scope);}catch(err){if(scope===scopeRef.current)fail(err);}
    finally{if(scope===scopeRef.current){busyRef.current=false;setBusy(false);}}
  }

  const createHost=()=>operation(async scope=>{
    if(!identity)return;
    if(roomsRef.current.length>=32)throw new Error(tr("Лимит сообществ: 32.","Community limit: 32."));
    resetRoom();const epoch=sessionEpoch.current;
    const result=await P2PSession.host(identity,account,hostTitle,hostMax,events(scope,epoch));
    if(install(result.session,identity,scope,epoch)){setInviteCode(result.inviteCode);setStatus(tr("Сообщество создано. Пригласите друзей.","Community created. Invite your friends."));}
  });

  async function sendControl(control:CommunityControl,scope:number):Promise<void>{
    if(scope!==scopeRef.current||activeAccount.current!==accountId)throw new Error('Community account changed.');
    await sendCommunityControl(accountId,control);
    if(scope===scopeRef.current&&activeAccount.current===accountId)onControlsChanged?.();
  }

  async function sendGuestExchange(pending:GuestExchange,scope:number):Promise<void>{
    if(pending.expiresAt<=Date.now())throw new Error(tr("Запрос истёк. Откройте сообщество заново.","Request expired. Reopen the community."));
    await sendControl(pending.offer,scope);
    if(pendingGuest.current===pending){pending.sent=true;setStatus(tr("Запрос отправлен. Ожидается владелец сообщества.","Request sent. Waiting for the community owner."));}
  }

  async function activateSaved(record:SavedCommunity,scope:number,sendReconnect:boolean,stillSelected:()=>boolean=()=>true,preserveRecordedForward=false):Promise<P2PSession|null>{
    if(!identity||!stillSelected())return null;
    resetRoom(preserveRecordedForward);const epoch=sessionEpoch.current;
    const result=await P2PSession.restore(identity,account,record,events(scope,epoch));
    if(!stillSelected()){result.session.close();return null;}
    if(!install(result.session,identity,scope,epoch))return null;
    setInviteCode(result.inviteCode??'');setOfferCode(result.offerCode??'');setTab(record.role==='guest'?'connect':'members');
    if(record.role==='guest'&&result.offerCode&&record.hostAccountVerified===true&&record.hostAccountId&&sendReconnect){
      const offer=makeControl(accountId,record.hostAccountId,'offer',record.roomId,result.offerCode);
      const pending={roomId:record.roomId,hostId:record.hostAccountId,exchangeId:offer.exchangeId,expiresAt:offer.expiresAt,offer,sent:false};
      pendingGuest.current=pending;await sendGuestExchange(pending,scope);
    }else if(record.role==='guest'){setAdvanced(true);setStatus(tr("Для соединения нужен владелец. Используйте ручное подключение в расширенном разделе.","The owner must be online. Manual connection is available under Advanced."));}
    return result.session;
  }

  const reopenSaved=(record:SavedCommunity)=>operation(async scope=>{await activateSaved(record,scope,true);});
  // Keep the authenticated explicit receipt across a failed first ICE
  // generation. A fresh request gets a fresh correlation ID but uses exactly
  // the original owner's still-valid signed invitation.
  async function beginInitialAdmission(receipt:CommunityReceipt,scope:number,fresh:boolean,stillSelected:()=>boolean=()=>true):Promise<void>{
    if(!identity||!validReceipt(receipt,accountId)||!stillSelected())return;
    const c=receipt.control;
    if(c.kind!=='invite'||c.senderId===accountId||c.targetId!==accountId||c.expiresAt<=Date.now())throw new Error(tr("Приглашение истекло или недействительно.","Invitation expired or is invalid."));
    const invite=await decodeInvite(c.code,identity);
    if(scope!==scopeRef.current||activeAccount.current!==accountId||!stillSelected())return;
    if(invite.roomId!==c.roomId||c.expiresAt>invite.expiresAt||c.expiresAt<=Date.now())throw new Error('Invitation room or expiration mismatch.');
    const saved=roomsRef.current.find(room=>room.roomId===c.roomId);
    if(saved&&(saved.role!=='guest'||saved.invite.hostPub!==invite.hostPub||saved.invite.secret!==invite.secret))throw new Error('Saved community identity mismatch.');
    if(saved?.hostAccountId&&saved.hostAccountId!==c.senderId)throw new Error('Saved community owner account mismatch.');
    if(saved?.hostAccountVerified===true){await activateSaved(saved,scope,true,stillSelected);return;}
    resetRoom();const epoch=sessionEpoch.current;
    initialAdmission.current=receipt;
    const result=await P2PSession.guest(identity,account,c.code,events(scope,epoch),saved);
    if(!stillSelected()){result.session.close();return;}
    if(!install(result.session,identity,scope,epoch))return;
    setOfferCode(result.offerCode);setTab('connect');
    const offer=makeControl(accountId,c.senderId,'offer',c.roomId,result.offerCode,fresh?undefined:c.exchangeId,Math.min(c.expiresAt,Date.now()+5*60_000));
    const pending={roomId:c.roomId,hostId:c.senderId,exchangeId:offer.exchangeId,expiresAt:offer.expiresAt,offer,sent:false};
    pendingGuest.current=pending;await sendGuestExchange(pending,scope);
  }

  const retryGuest=()=>operation(async scope=>{
    const current=sessionRef.current;
    const saved=roomsRef.current.find(room=>room.role==='guest'&&room.roomId===current?.invite.roomId&&room.hostAccountVerified===true&&room.hostAccountId);
    // After an answer was consumed, re-sending the old offer cannot restart
    // ICE. A saved verified guest explicitly starts a fresh PC/exchange.
    if(saved&&current&&!current.isConnected()){await activateSaved(saved,scope,true);return;}
    const pending=pendingGuest.current;
    if (pending && !pending.sent && pending.expiresAt > Date.now() && current) { await sendGuestExchange(pending,scope);return; }
    const original=initialAdmission.current;
    if (original && (!current || (current.role==='guest' && !current.isConnected() && current.invite.roomId===original.control.roomId))) { await beginInitialAdmission(original,scope,true);return; }
  });

  const acceptOffer=()=>operation(async()=>{
    const session=sessionRef.current;if(!session)return;
    const code=await session.acceptOfferCode(offerInput);
    if(sessionRef.current===session){setAnswerCode(code);setOfferInput('');}
  });

  const startGuest=()=>operation(async scope=>{
    if(!identity)return;
    const invite=await decodeInvite(inviteInput,identity);
    const known=roomsRef.current.find(room=>room.roomId===invite.roomId);
    if(known){
      // A repeated manual code must not replace the room's saved membership or history.
      if(known.invite.hostPub!==invite.hostPub||known.invite.secret!==invite.secret)throw new Error('Saved community identity mismatch.');
      if(known.role==='host')throw new Error(tr("Это ваше сохранённое сообщество. Откройте его из списка.","This is your saved community. Open it from the list."));
      await activateSaved(known,scope,false);setAdvanced(true);return;
    }
    resetRoom();const epoch=sessionEpoch.current;
    const result=await P2PSession.guest(identity,account,inviteInput,events(scope,epoch));
    if(install(result.session,identity,scope,epoch)){setOfferCode(result.offerCode);setTab('connect');setAdvanced(true);setStatus(tr("Передайте код владельцу сообщества.","Send the connection code to the community owner."));}
  });
  const finishJoin=()=>operation(async()=>{
    const session=sessionRef.current;if(!session)return;
    await session.completeJoin(answerInput);if(sessionRef.current===session)setAnswerInput('');
  });

  const inviteFriend=()=>operation(async scope=>{
    const session=sessionRef.current;
    if(!session||session.role!=='host'||!friends.some(friend=>friend.id===friendId))return;
    const code=await session.renewInvite();
    if(sessionRef.current!==session)return;
    setInviteCode(code);
    const control=makeControl(accountId,friendId,'invite',session.invite.roomId,code,undefined,session.invite.expiresAt);
    await sendControl(control,scope);
    setStatus(tr("Приглашение отправлено в личный чат.","Invitation sent in your direct chat."));
  });

  const acceptInvitation=(receipt:CommunityReceipt,selectedMessageId?:string)=>operation(async scope=>{
    if(!identity||!validReceipt(receipt,accountId))return;
    const stillSelected=()=>!selectedMessageId||selectedInviteRef.current===selectedMessageId;
    if(!stillSelected()||(selectedMessageId!==undefined&&receipt.messageId!==selectedMessageId))return;
    const c=receipt.control;
    if(c.kind!=='invite'||c.senderId===accountId||c.targetId!==accountId||c.expiresAt<=Date.now())throw new Error(tr("Приглашение истекло или недействительно.","Invitation expired or is invalid."));
    const invite=await decodeInvite(c.code,identity);
    if(invite.roomId!==c.roomId||c.expiresAt>invite.expiresAt||c.expiresAt<=Date.now())throw new Error('Invitation room or expiration mismatch.');
    if(!stillSelected()||scope!==scopeRef.current||activeAccount.current!==accountId)return;
    const known=roomsRef.current.find(room=>room.roomId===c.roomId);
    if(known&&(known.role!=='guest'||known.invite.hostPub!==invite.hostPub||known.invite.secret!==invite.secret))throw new Error('Saved community owner key or secret mismatch.');
    if(known?.hostAccountId&&known.hostAccountId!==c.senderId)throw new Error('Saved community owner account mismatch.');
    const active=sessionRef.current;
    if(active?.invite.roomId===c.roomId){
      if(active.invite.hostPub!==invite.hostPub||active.invite.secret!==invite.secret||active.role!=='guest')throw new Error('Active community identity mismatch.');
      // A repeated card on the connected room only opens the existing UI.
      // An identical still-pending exchange also should not create another
      // PeerConnection or resend its offer unless the user retries explicitly.
      if(active.isConnected()||(pendingGuest.current&&pendingGuest.current.hostId===c.senderId&&pendingGuest.current.expiresAt>Date.now()&&(pendingGuest.current.exchangeId===c.exchangeId||initialAdmission.current?.messageId===receipt.messageId)))return;
    }
    // Never close an active microphone or presentation just because a
    // different valid invitation was selected. Confirm the exact transition.
    const manager=mediaRef.current;
    if(active&&active.invite.roomId!==c.roomId&&manager&&(manager.isInVoice()||manager.isSharing()||manager.isVoicePending()||manager.isScreenPending())){
      if(!await confirmMediaSwitch(active.invite.title,invite.title))return;
      if(!stillSelected()||scope!==scopeRef.current||activeAccount.current!==accountId||sessionRef.current!==active||mediaRef.current!==manager)return;
      if(c.expiresAt<=Date.now()||invite.expiresAt<=Date.now())throw new Error(tr("Приглашение истекло.","Invitation expired."));
    }
    // The exact receipt has been checked and any live-room switch confirmed.
    // A previously consumed first offer must not reuse its exchange ID.
    const alreadySent=controls.some(other=>validReceipt(other,accountId)&&other.control.kind==='offer'&&other.control.senderId===accountId&&other.control.targetId===c.senderId&&other.control.roomId===c.roomId&&other.control.exchangeId===c.exchangeId);
    await beginInitialAdmission(receipt,scope,alreadySent,stillSelected);
  });

  const deleteRoom=(roomId:string)=>operation(async scope=>{
    const active=sessionRef.current,record=roomsRef.current.find(room=>room.roomId===roomId);
    let sent=0,unavailable=0;
    if(record?.role==='host'&&record.hostState&&identity){
      // Only members with an authenticated account binding are DM targets.
      // Manual-code-only members remain reachable by the live data channel.
      const mappings=record.hostState.memberAccounts.filter(([pub,id])=>pub!==record.devicePub&&id!==accountId&&!record.hostState!.banned.includes(pub));
      const recipients=[...new Set(mappings.map(([,id])=>id))];
      unavailable=record.hostState.memberRoles.filter(([pub])=>pub!==record.devicePub&&!mappings.some(([member])=>member===pub)).length;
      for(const target of recipients){
        if(scope!==scopeRef.current||activeAccount.current!==accountId)return;
        try{await sendControl(await makeDeletionControl(identity,accountId,target,roomId),scope);sent++;}
        catch{unavailable++;}
      }
    }
    if(scope!==scopeRef.current||activeAccount.current!==accountId)return;
    if(active?.invite.roomId===roomId){
      if(active.role==='host'&&sessionRef.current===active)await active.deleteOwnedCommunity();
      resetRoom();
    }
    await updateRegistry(scope,current=>current.filter(room=>room.roomId!==roomId));
    setDeleteId(null);
    const result=tr("Сообщество удалено с этого устройства.","Community removed from this device.");
    setStatus(record?.role==='host'?result+' '+tr(`Уведомления отправлены: ${sent}; без подтверждённого канала: ${unavailable}. Участники получат удаление после доставки.`,`Notices sent: ${sent}; without a confirmed channel: ${unavailable}. Members receive the deletion when delivered.`):result);
  });

  // Signed permanent owner deletion is separate from the short-lived RTC
  // exchange. Never remove an owner record, an unrelated room, or a guest
  // record based on a server plaintext, a bearer invite, or a third party.
  useEffect(()=>{
    if(!identity||!storageReady||busyRef.current)return;
    const candidate=controls.find(receipt=>validReceipt(receipt,accountId)&&receipt.control.kind==='delete'&&receipt.control.targetId===accountId
      &&!processed.current.has(receipt.messageId)&&!attempted.current.has(receipt.messageId)&&roomsRef.current.some(room=>room.role==='guest'&&room.roomId===receipt.control.roomId));
    if(!candidate)return;
    attempted.current.add(candidate.messageId);
    void operation(async scope=>{
      const c=candidate.control,record=roomsRef.current.find(room=>room.role==='guest'&&room.roomId===c.roomId);
      if(record?.hostAccountVerified!==true||!record.hostAccountId||!await verifyDeletionControl(identity,c,record.invite.hostPub,record.hostAccountId,accountId,record.roomId))return;
      if(scope!==scopeRef.current||activeAccount.current!==accountId)return;
      if(sessionRef.current?.invite.roomId===c.roomId)resetRoom();
      await updateRegistry(scope,current=>current.filter(room=>room.roomId!==c.roomId));
      processed.current.add(candidate.messageId);
      setStatus(tr("Владелец удалил сообщество.","The owner deleted the community."));
    });
  },[controls,storageReady,identity,busy,rooms,retryVersion]);

  const liveReceipts=controls.filter(receipt=>validReceipt(receipt,accountId)&&receipt.control.expiresAt>Date.now());
  const incomingInvites=liveReceipts.filter(receipt=>receipt.control.kind==='invite'&&receipt.control.senderId!==accountId&&receipt.control.targetId===accountId
    &&!rooms.some(room=>room.roomId===receipt.control.roomId&&(room.role==='host'||room.hostAccountVerified===true)));

  useEffect(()=>{
    if(!selectedInviteId){selectedHandled.current=null;return;}
    if(!storageReady||!identity||selectedHandled.current===selectedInviteId||busyRef.current)return;
    const receipt=liveReceipts.find(r=>r.messageId===selectedInviteId&&r.control.kind==='invite'&&r.control.targetId===accountId);
    if(!receipt)return;
    selectedHandled.current=selectedInviteId;
    const handledId=selectedInviteId;
    void acceptInvitation(receipt,handledId).finally(()=>onSelectedInviteHandled?.(handledId));
  },[selectedInviteId,storageReady,identity,controls,busy]);

  useEffect(()=>{
    if(!storageReady||!identity||busyRef.current)return;
    const receipt=liveReceipts.find(r=>{
      const c=r.control;
      if(c.targetId!==accountId||c.senderId===accountId||processed.current.has(r.messageId)||attempted.current.has(r.messageId))return false;
      if(c.kind==='answer'){
        const pending=pendingGuest.current;
        return !!pending&&pending.roomId===c.roomId&&pending.hostId===c.senderId&&pending.exchangeId===c.exchangeId&&pending.expiresAt>Date.now()&&sessionRef.current?.role==='guest';
      }
      if(c.kind!=='offer')return false;
      const active=sessionRef.current;
      if(active&&(active.role!=='host'||active.invite.roomId!==c.roomId))return false;
      const record=roomsRef.current.find(room=>room.role==='host'&&room.roomId===c.roomId);
      if(!record)return false;
      if(liveReceipts.some(other=>other.control.kind==='answer'&&other.control.senderId===accountId&&other.control.exchangeId===c.exchangeId&&other.control.roomId===c.roomId&&other.control.targetId===c.senderId))return false;
      const explicit=liveReceipts.some(other=>other.control.kind==='invite'&&other.control.senderId===accountId&&other.control.targetId===c.senderId&&other.control.roomId===c.roomId);
      return explicit||!!record.hostState?.memberAccounts.some(([pub,id])=>id===c.senderId&&pub!==record.devicePub&&!record.hostState!.banned.includes(pub));
    });
    if(!receipt)return;
    attempted.current.add(receipt.messageId);
    void operation(async scope=>{
      const c=receipt.control;
      if(c.kind==='answer'){
        const pending=pendingGuest.current,session=sessionRef.current;
        if(!pending||!session||session.role!=='guest'||pending.roomId!==c.roomId||pending.exchangeId!==c.exchangeId||pending.hostId!==c.senderId)return;
        await session.completeJoin(c.code,c.senderId);
        if(sessionRef.current===session)pendingGuest.current=null;
      }else{
        const inviteCodes=liveReceipts.filter(other=>other.control.kind==='invite'&&other.control.senderId===accountId&&other.control.targetId===c.senderId&&other.control.roomId===c.roomId&&other.control.expiresAt>Date.now()).map(other=>other.control.code);
        const authenticated=controls.filter(other=>validReceipt(other,accountId));
        const answeredOfferCodes=authenticated.filter(other=>other.control.kind==='offer'&&other.control.senderId===c.senderId&&other.control.targetId===accountId&&other.control.roomId===c.roomId&&other.control.exchangeId!==c.exchangeId&&authenticated.some(answer=>answer.control.kind==='answer'&&answer.control.senderId===accountId&&answer.control.targetId===c.senderId&&answer.control.roomId===c.roomId&&answer.control.exchangeId===other.control.exchangeId)).map(other=>other.control.code);
        let session=sessionRef.current;
        if(!session){const record=roomsRef.current.find(room=>room.role==='host'&&room.roomId===c.roomId);if(!record)return;session=await activateSaved(record,scope,false);}
        if(!session||session.role!=='host'||session.invite.roomId!==c.roomId)return;
        if(!inviteCodes.length&&!session.hasKnownMemberAccount(c.senderId))throw new Error('Unknown reconnect account.');
        let response=pendingAnswers.current.get(receipt.messageId);
        if(!response){
          if(session.invite.expiresAt<=Date.now())await session.renewInvite();
          const answer=await session.acceptOfferCode(c.code,c.senderId,true,{inviteCodes,answeredOfferCodes});
          if(sessionRef.current!==session)return;
          response=makeControl(accountId,c.senderId,'answer',c.roomId,answer,c.exchangeId,Math.min(c.expiresAt,Date.now()+5*60_000));
          for(const [id,queued] of pendingAnswers.current){if(queued.roomId===c.roomId&&queued.targetId===c.senderId&&queued.exchangeId!==c.exchangeId)pendingAnswers.current.delete(id);}
          pendingAnswers.current.set(receipt.messageId,response);
        }
        await sendControl(response,scope);pendingAnswers.current.delete(receipt.messageId);
        if(sessionRef.current===session&&!session.hasConnectedMemberAccount(c.senderId))setStatus(tr("Ответ отправлен в защищённой переписке. Ожидаем соединения.","Answer sent in your encrypted chat. Waiting for connection."));
      }
      processed.current.add(receipt.messageId);
    });
  },[controls,storageReady,identity,busy,activeRoomId,retryVersion]);
  async function recoverMic(manager:P2PMedia,session:P2PSession):Promise<void>{
    const same=()=>mediaRef.current===manager&&sessionRef.current===session;
    if(!same()||!manager.isInVoice()||manager.isMicSwitchPending()||micRecovery.current===manager)return;
    micRecovery.current=manager;
    try{
      if(session.isConnected()&&await manager.switchMicrophone('')){
        if(same()){rememberMic('');setMicWarning('fallback');}return;
      }
      if(!same()||!manager.isInVoice())return;
      if(!manager.hasLiveMicrophone()){manager.leaveVoice();void session.setVoiceState(false,manager.isSharing()).catch(()=>{});rememberMic('');setMicWarning('ended');}
    }catch{
      if(!same())return;
      if(!manager.hasLiveMicrophone()){manager.leaveVoice();void session.setVoiceState(false,manager.isSharing()).catch(()=>{});rememberMic('');setMicWarning('ended');}
      else setMicWarning('failed');
    }finally{if(micRecovery.current===manager)micRecovery.current=null;}
  }
  const changeMicInput=async(id:string)=>{
    const manager=mediaRef.current,session=sessionRef.current;
    if(id===micInputRef.current||!session?.isConnected()||!manager||!canSpeak||manager.isVoicePending()||manager.isMicSwitchPending())return;
    if(!manager.isInVoice()){rememberMic(id);setMicWarning('');return;}
    try{
      if(await manager.switchMicrophone(id)&&mediaRef.current===manager&&sessionRef.current===session){rememberMic(id);setMicWarning('');}
    }catch{
      if(mediaRef.current!==manager||sessionRef.current!==session)return;
      setMicWarning('failed');if(!manager.hasLiveMicrophone())void recoverMic(manager,session);
    }
  };
  const toggleVoice = async () => {
    const manager = mediaRef.current; const session = sessionRef.current;
    if (!manager || !session) return;
    setError('');
    try {
      if (manager.isInVoice()) { manager.leaveVoice(); await session.setVoiceState(false, manager.isSharing()); setStatus(tr("Вы вышли из голосового канала.","You left the voice channel.")); }
      else { if(myMuted||!myPerm('speak'))return;setMicWarning('');const preferred=micInputRef.current;
        try{await manager.joinVoice(preferred);}catch(error){
          if(preferred&&error instanceof DOMException&&(error.name==='NotFoundError'||error.name==='OverconstrainedError')&&mediaRef.current===manager&&sessionRef.current===session&&session.isConnected()){await manager.joinVoice();if(mediaRef.current===manager&&sessionRef.current===session&&manager.isInVoice()){rememberMic('');setMicWarning('fallback');}}else throw error;
        }
        if(mediaRef.current!==manager||sessionRef.current!==session||!manager.isInVoice())return;await session.setVoiceState(true, manager.isSharing());setStatus(tr("Голосовой канал подключён.","Voice channel connected.")); }
    } catch (err) { fail(err); }
  };

  const toggleScreen = async () => {
    const manager = mediaRef.current; const session = sessionRef.current;
    if (!manager || !session) return;
    setError('');
    try {
      if (manager.isSharing()) { manager.stopScreen(); await session.setVoiceState(manager.isInVoice(), false); setStatus(tr("Демонстрация экрана остановлена.","Screen sharing stopped.")); }
      else { if(myMuted||!myPerm('screen'))return;if(messages.some(e=>validTtlEntry(e)&&e.expiresAt>Date.now())||oneOpen||oneViewer||recordingProtected||protectedPhoto){setError(tr("Скройте защищённое содержимое перед демонстрацией.","Hide protected content before sharing your screen."));return;}await manager.startScreen();if(mediaRef.current!==manager||sessionRef.current!==session||!manager.isSharing())return;await session.setVoiceState(manager.isInVoice(),true);setStatus(tr("Демонстрация экрана началась.","Screen sharing started.")); }
    } catch (err) { fail(err); }
  };

  const toggleMic = () => { const manager = mediaRef.current; if (!manager) return; manager.setMicMuted(!manager.snapshot().micMuted); };

  const send = async () => {
    const session = sessionRef.current;
    if (!session || !draft.trim() || myMuted || !myPerm('chat')) return;
    if(/OCFWD1:/i.test(draft)){setError(tr('Зарезервированный формат сообщения','Reserved message format'));return;}
    setError('');
    if(ttlSendingRef.current)return;
    const currentText=draft.trim();
    if(ttlSeconds!==null){
      let attempt=ttlAttempt.current;
      if(!attempt||attempt.roomId!==session.invite.roomId||attempt.text!==currentText||attempt.ttl!==ttlSeconds){
        attempt={roomId:session.invite.roomId,text:currentText,ttl:ttlSeconds,clientId:crypto.randomUUID(),requestedAt:Date.now()};
        ttlAttempt.current=attempt;
      }
      ttlSendingRef.current=true;setTtlSending(true);
      try{await session.sendDisappearingText(currentText,ttlSeconds,attempt.clientId,attempt.requestedAt);
        if(sessionRef.current===session&&ttlAttempt.current===attempt){setDraft('');resetTtl();}
      }catch{if(sessionRef.current===session&&ttlAttempt.current===attempt)setError(tr('Доставка исчезающего сообщения не подтверждена. Повторите попытку.','Disappearing message delivery is unconfirmed. Try again.'));}
      finally{if(sessionRef.current===session){ttlSendingRef.current=false;setTtlSending(false);}}
    }else try { await session.sendText(draft); if(sessionRef.current===session)setDraft(''); } catch (err) { fail(err); }
  };

  const currentRoomAction=(session:P2PSession,epoch:number,owner:string)=>sessionRef.current===session&&sessionEpoch.current===epoch&&activeAccount.current===owner;
  const sendFile = async (file: File | null) => {
    const session = sessionRef.current;
    if (!session || !file || ttlSeconds!==null || ttlSendingRef.current || myMuted || !myPerm('chat')) return;
    const epoch=sessionEpoch.current,owner=activeAccount.current;const valid=()=>currentRoomAction(session,epoch,owner);
    setError('');
    try { await session.sendFile(file); if(valid())setStatus(tr("Файл «","File “") + file.name + tr("» отправлен.","” sent.")); } catch (err) { if(valid())fail(err); }
  };

  const adminAction = async (action: (session:P2PSession) => Promise<void>) => { const session=sessionRef.current;if(!session)return;const epoch=sessionEpoch.current,owner=activeAccount.current;setError('');try{await action(session);}catch(err){if(currentRoomAction(session,epoch,owner))fail(err);} };

  const createRole = async () => {
    const session=sessionRef.current;if(!session)return;
    const epoch=sessionEpoch.current,owner=activeAccount.current,name=newRoleName,permissions=newRolePerms;const valid=()=>currentRoomAction(session,epoch,owner);
    setError('');
    try{await session.createRole(name,permissions);if(!valid())return;setNewRoleName(current=>current===name?'':current);setNewRolePerms(current=>current===permissions?['chat','speak']:current);setStatus(tr("Роль создана.","Role created."));}
    catch(err){if(valid())fail(err);}
  };

  const myMember = roster.find((member) => member.pub === identity?.pub);
  const myMuted = !!myMember?.muted;
  const myPerm = (permission: P2PPermission): boolean => {
    if (!identity) return false;
    if (mode === 'host') return true;
    const roles = myMember?.roles ?? [];
    return roleDefs.some((role) => roles.includes(role.id) && role.permissions.includes(permission));
  };
  const canChat=!myMuted&&myPerm('chat');
  useEffect(()=>{
    const session=sessionRef.current;
    if(!onScheduleEndpoint||!session||!connected||!canChat||activeRoomId!==session.invite.roomId){onScheduleEndpoint?.(null);return;}
    const epoch=sessionEpoch.current,owner=activeAccount.current;
    onScheduleEndpoint({roomId:session.invite.roomId,label:session.invite.title,send:async(text,clientId,dueAt)=>{
      if(sessionRef.current!==session||sessionEpoch.current!==epoch||activeAccount.current!==owner||!session.isConnected())throw Error('Community unavailable');
      await session.sendScheduledText(text,clientId,dueAt);
    }});
    return()=>onScheduleEndpoint(null);
  },[activeRoomId,connected,canChat,accountId,onScheduleEndpoint]);
  useEffect(()=>{const session=sessionRef.current;if(!onForwardEndpoint||!session||!connected||!canChat||activeRoomId!==session.invite.roomId){onForwardEndpoint?.(null);return;}const epoch=sessionEpoch.current,owner=activeAccount.current;onForwardEndpoint({roomId:session.invite.roomId,label:session.invite.title,send:async(text,clientId)=>{if(sessionRef.current!==session||sessionEpoch.current!==epoch||activeAccount.current!==owner||!session.isConnected())throw Error('Community unavailable');let due=forwardAttempts.current.get(clientId);if(due===undefined){due=Date.now();forwardAttempts.current.set(clientId,due);if(forwardAttempts.current.size>128)forwardAttempts.current.delete(forwardAttempts.current.keys().next().value!);}await session.sendScheduledText(text,clientId,due);}});return()=>onForwardEndpoint(null);},[activeRoomId,connected,canChat,accountId,onForwardEndpoint]);
  const openCommunitySchedule=()=>{
    const session=sessionRef.current;if(!onScheduleRequest||!session||!connected||!canChat||ttlSeconds!==null||ttlSendingRef.current)return;
    const saved=draft,epoch=sessionEpoch.current,owner=activeAccount.current;
    onScheduleRequest(session.invite.roomId,session.invite.title,saved,()=>{if(sessionEpoch.current===epoch&&activeAccount.current===owner)setDraft(value=>value===saved?'':value);});
  };
  const canSpeak=!myMuted&&myPerm('speak');
  const canScreen=!myMuted&&myPerm('screen');
  const roleName = (id: string): string => getLocale()==='en'&&['owner','admin','moderator','member'].includes(id)?({owner:'Owner',admin:'Administrator',moderator:'Moderator',member:'Member'} as Record<string,string>)[id]:roleDefs.find((role)=>role.id===id)?.name??id;
  const isMemberMuted = (pub: string): boolean => !!roster.find((member) => member.pub === pub)?.muted;

  useEffect(() => {
    const manager = mediaRef.current; const session = sessionRef.current;
    if (!manager) return;
    let changed=false;
    if(!canSpeak&&manager.isInVoice()){manager.leaveVoice();changed=true;}
    if(!canScreen&&manager.isSharing()){manager.stopScreen();changed=true;}
    if(changed)void session?.setVoiceState(manager.isInVoice(),manager.isSharing()).catch(()=>{});
  }, [canSpeak,canScreen]);

  const inVoice = !!media?.inVoice;
  const audioOutput=useCommunityAudioOutput(inVoice);
  useEffect(()=>{
    if(!audioOutput.loaded)return;
    const manager=mediaRef.current,session=sessionRef.current;
    const selected=micInputRef.current;
    // With System default selected, the actual active ID can still disappear.
    const actual=manager?.isInVoice()&&audioOutput.inputs.length?manager.getActiveMicDeviceId():'';
    const id=selected||(actual!=='default'?actual:'');if(!id||audioOutput.inputs.some(device=>device.id===id)){lastMissingMic.current='';return;}
    if(lastMissingMic.current===id)return;
    if(manager?.isMicSwitchPending()||manager?.isVoicePending())return;
    lastMissingMic.current=id;
    if(manager?.isInVoice()&&session?.isConnected())void recoverMic(manager,session);
    else{rememberMic('');setMicWarning('fallback');}
  },[audioOutput.loaded,audioOutput.inputs,micInput,media?.micSwitchPending,media?.voicePending,connected]);
  const sharing = !!media?.sharing;
  const localScreen = sharing ? mediaRef.current?.getScreenStream() ?? null : null;
  const hasRemoteScreen=!!media?.peers.some(peer=>peer.streams.some(stream=>stream.getVideoTracks().some(track=>track.readyState==='live')));
  const roomTransport=sessionRef.current;
  const recordingSupported=!!roomTransport?.supportsRecordedMedia();
  const canRecord=recordingSupported&&connected&&canChat&&!directMediaActive&&!inVoice&&!sharing&&!media?.voicePending&&!media?.screenPending&&ttlSeconds===null&&!ttlSending&&!ttlPanel;
  const recordingPermission=useRef(canRecord);recordingPermission.current=canRecord;
  useEffect(()=>{if(!canRecord)setRecordMenu(false);if(!connected||!canChat||directMediaActive||inVoice||sharing)closeMediaUi();},[canRecord,connected,canChat,directMediaActive,inVoice,sharing]);
  useEffect(()=>{if(!protectedCaptureReady&&(oneViewer||oneAttempt.current))closeMediaUi();},[protectedCaptureReady,oneViewer]);
  const startCommunityRecording=(kind:RecordedKind)=>{const session=sessionRef.current;if(!session||!canRecord)return;setRecordMenu(false);setRecordingTarget({kind,roomId:session.invite.roomId,epoch:sessionEpoch.current});};
  const sendCommunityRecording=async(blob:Blob,oneView?:{clientId:string;durationMs:number;kind:RecordedKind},durationMs?:number)=>{const target=recordingTarget,session=roomTransport;if(recordingSending.current||!target||!session||!recordingPermission.current||!visibleRef.current||sessionRef.current!==session||sessionEpoch.current!==target.epoch||session.invite.roomId!==target.roomId||!session.isConnected()||!durationMs||oneView&&!captureReadyRef.current)throw Error(tr('Сообщество недоступно.','Community unavailable.'));recordingSending.current=true;try{await session.sendRecordedMedia(blob,target.kind==='voice'?'audio':'video',durationMs,!!oneView);}finally{if(sessionRef.current===session&&sessionEpoch.current===target.epoch)recordingSending.current=false;}};
  const chooseProtectedPhoto=async(blob:File)=>{const session=sessionRef.current,epoch=sessionEpoch.current;if(!session||!canRecord)return;setRecordMenu(false);try{await validateProtectedPhoto(blob);if(sessionRef.current!==session||sessionEpoch.current!==epoch||!visibleRef.current||!recordingPermission.current)return;setProtectedPhoto({blob,url:URL.createObjectURL(blob),roomId:session.invite.roomId,epoch});}catch{setRecordedNotice(tr('Недопустимое фото.','Invalid protected photo.'));}};
  const sendProtectedPhoto=async()=>{const photo=protectedPhoto,session=roomTransport;if(!photo||!session||photoSending||!protectedCaptureReady||photo.epoch!==sessionEpoch.current||photo.roomId!==session.invite.roomId||!recordingPermission.current)return;setPhotoSending(true);try{await session.sendRecordedMedia(photo.blob,'photo',0,true);if(sessionRef.current===session&&sessionEpoch.current===photo.epoch)setProtectedPhoto(null);}catch{if(sessionRef.current===session&&sessionEpoch.current===photo.epoch)setRecordedNotice(tr('Не удалось отправить фото.','Photo delivery not confirmed.'));}finally{if(sessionRef.current===session&&sessionEpoch.current===photo.epoch)setPhotoSending(false);}};
  const openNormalRecording=async(id:string)=>{const entry=recordedEntries.find(item=>item.id===id),session=roomTransport,epoch=sessionEpoch.current;if(!entry||entry.viewOnce||entry.roomId!==session?.invite.roomId||!session.isConnected()||!visibleRef.current||entry.expiresAt<=Date.now())throw Error('Recording unavailable');const blob=await session.openRecordedMedia(id);if(sessionRef.current!==session||sessionEpoch.current!==epoch||!visibleRef.current||entry.expiresAt<=Date.now())throw Error('Recording unavailable');return blob;};
  const confirmOneView=async()=>{const entry=oneOpen,session=roomTransport;if(!entry||oneAttempt.current||oneBusy||!protectedCaptureReady||!entry.viewOnce||entry.senderAccountId===accountId||consumedRecordings.has(entry.id)||entry.expiresAt<=Date.now()||entry.roomId!==session?.invite.roomId||!session.isConnected()||!visibleRef.current)return;const epoch=++mediaUiEpoch.current,roomEpoch=sessionEpoch.current;oneAttempt.current={id:entry.id,epoch};setOneBusy(true);setConsumedRecordings(current=>new Set([...current,entry.id]));const valid=()=>mediaUiEpoch.current===epoch&&sessionEpoch.current===roomEpoch&&sessionRef.current===session&&visibleRef.current&&captureReadyRef.current&&entry.expiresAt>Date.now()&&document.visibilityState!=='hidden';try{const blob=await session.openRecordedMedia(entry.id);if(!valid())return;if(!validRecordedBlob(entry,blob))throw Error('Invalid recording');setOneOpen(null);setOneViewer({entry,blob});}catch{if(valid()){setOneOpen(null);setRecordedNotice(tr('Не удалось открыть. Просмотр мог быть использован.','Could not open. The view may have been consumed.'));}}finally{if(mediaUiEpoch.current===epoch){oneAttempt.current=null;setOneBusy(false);}}};
  const roomRecordings=useMemo(()=>recordedEntries.filter(entry=>entry.roomId===activeRoomId&&entry.expiresAt>recordedClock&&(!entry.viewOnce||!consumedRecordings.has(entry.id))).sort((a,b)=>a.ts-b.ts||a.id.localeCompare(b.id)),[recordedEntries,activeRoomId,recordedClock,consumedRecordings]);
  const playbackTracks=useMemo(()=>roomRecordings.flatMap(entry=>entry.viewOnce||entry.kind==='photo'?[]:[{id:entry.id,kind:entry.kind}]),[roomRecordings]);
  const mediaPlaybackScope=visible&&connected&&activeRoomId&&recordingSupported&&!oneOpen&&!oneViewer&&!recordingTarget&&!protectedPhoto&&!recordedForwardDraft&&!recordedForwardStatus?JSON.stringify([accountId,activeRoomId,sessionEpoch.current]):null;
  const bindRecording=useSequentialPlayback(mediaPlaybackScope,playbackTracks,playbackPreferences);
  const forwardableRecordings=roomRecordings.filter(entry=>!entry.viewOnce&&entry.kind!=='photo'&&entry.expiresAt===253_402_300_799_999);
  const recordedTargets=rooms.filter(room=>room.roomId!==activeRoomId&&(room.role==='host'||room.hostAccountVerified===true&&!!room.hostAccountId));
  const canForwardRecording=visible&&connected&&recordingSupported&&canChat&&!directMediaActive&&!inVoice&&!sharing&&!media?.voicePending&&!media?.screenPending&&!recordingTarget&&!oneOpen&&!oneViewer&&!protectedPhoto&&!recordedForwardStatus&&recordedTargets.length>0;
  const beginRecordedForward=(id:string)=>{if(!canForwardRecording||!forwardableRecordings.some(entry=>entry.id===id))return;setRecordedForwardError('');setRecordedForwardDraft({ids:[id],targetRoom:'',includeSender:false});};
  const prepareRecordedForward=()=>void operation(async scope=>{const draft=recordedForwardDraft,source=sessionRef.current;if(!draft||!source||!canForwardRecording||draft.ids.length<1||draft.ids.length>8||!draft.ids.every(id=>forwardableRecordings.some(entry=>entry.id===id)))return;const target=roomsRef.current.find(room=>room.roomId===draft.targetRoom&&room.roomId!==source.invite.roomId&&(room.role==='host'||room.hostAccountVerified===true&&!!room.hostAccountId));if(!target)return;const generation=++recordedForwardGeneration.current;const job:RecordedForwardJob={owner:accountId,scope,sourceRoom:source.invite.roomId,targetRoom:target.roomId,targetTitle:target.title,deadline:Date.now()+120000,items:[],sending:false};recordedForwardRef.current=job;setRecordedForwardStatus('preparing');setRecordedForwardError('');const valid=()=>recordedForwardRef.current===job&&recordedForwardGeneration.current===generation&&scopeRef.current===scope&&activeAccount.current===accountId&&visibleRef.current&&Date.now()<job.deadline;try{for(const id of draft.ids){if(!valid()||sessionRef.current!==source)throw Error('Source changed');const cap=await source.prepareForwardedRecordedMedia(id,draft.includeSender);if(!valid()||sessionRef.current!==source){disposePreparedRecordedForward(cap);throw Error('Source changed');}job.items.push({cap,clientId:crypto.randomUUID(),requestedAt:Date.now()});}if(!valid())throw Error('Source changed');setRecordedForwardDraft(null);const destination=await activateSaved(target,scope,true,valid,true);if(!destination||!valid()||sessionRef.current!==destination||destination.invite.roomId!==job.targetRoom)throw Error('Destination unavailable');setRecordedForwardStatus('ready');}catch(e){if(recordedForwardRef.current===job){cancelRecordedForward();setRecordedNotice(tr('Не удалось подготовить пересылку.','Could not prepare forwarding.'));}else for(const item of job.items)disposePreparedRecordedForward(item.cap);}});
  const sendPreparedRecordedForward=async()=>{const job=recordedForwardRef.current,dest=sessionRef.current;if(!job||job.sending||job.owner!==accountId||job.scope!==scopeRef.current||job.targetRoom!==dest?.invite.roomId||!dest.supportsRecordedMedia()||!canChat||!visible||Date.now()>=job.deadline)return;job.sending=true;setRecordedForwardStatus('sending');setRecordedForwardError('');const valid=()=>recordedForwardRef.current===job&&job.owner===activeAccount.current&&job.scope===scopeRef.current&&sessionRef.current===dest&&visibleRef.current&&Date.now()<job.deadline;try{while(job.items.length){if(!valid())throw Error('Destination changed');const item=job.items[0];await dest.sendForwardedRecordedMedia(item.cap,item.clientId,item.requestedAt);if(!valid())return;job.items.shift();}if(valid()){cancelRecordedForward();setRecordedNotice(tr('Записи пересланы.','Recordings forwarded.'));}}catch{if(valid()){job.sending=false;setRecordedForwardStatus('ready');setRecordedForwardError(tr('Не подтверждено. Можно повторить до истечения срока.','Delivery not confirmed. Retry before expiry.'));}}};
  useEffect(()=>{if(!recordedForwardStatus)return;const timer=window.setInterval(()=>{const job=recordedForwardRef.current;if(job&&Date.now()>=job.deadline){cancelRecordedForward();setRecordedNotice(tr('Срок пересылки истёк.','Forwarding expired.'));}},250);return()=>window.clearInterval(timer);},[recordedForwardStatus]);
  const voiceMembers = roster.filter((member) => member.inVoice);
  const voiceCount = voiceMembers.length;

  useEffect(() => {
    if (!inVoice) { setVoiceSeconds(0); return; }
    const timer = window.setInterval(() => setVoiceSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [inVoice]);

  /* ------------------------------------------------------------ chat */

  const renderRecordedEntry=(entry:CommunityRecordedEntry)=><div key={'recorded:'+entry.id} className="p2p-msg p2p-recorded-msg" data-testid="p2p-recorded-message"><span className="p2p-msg-avatar" aria-hidden="true">{initialsOf(entry.name)}</span><div className="p2p-msg-body"><div className="p2p-msg-meta"><strong>{entry.name}</strong><span>{formatTime(entry.ts)}</span></div>{entry.viewOnce?<OneViewCard kind={protectedKind(entry)} mine={entry.senderAccountId===accountId} consumed={consumedRecordings.has(entry.id)} expired={entry.expiresAt<=recordedClock} available={visible&&connected&&recordingSupported&&!sharing&&!media?.screenPending&&!directMediaActive} onOpen={()=>{setRecordedNotice('');setOneOpen(entry);}}/>:<><ForwardedLabel metadata={entry.forwarded}/><CommunityRecordedMedia entry={entry} playback={bindRecording({id:entry.id,messageId:entry.id,originalFilename:entry.kind==='audio'?'voice':'video',mimeType:entry.mime,sizeBytes:entry.size,createdAt:new Date(entry.ts).toISOString()})} open={openNormalRecording} cancel={id=>roomTransport?.cancelRecordedMediaOpen(id)}/>{canForwardRecording&&<button type="button" className="oc-btn p2p-recorded-forward" data-testid="p2p-recorded-forward" onClick={()=>beginRecordedForward(entry.id)}><Forward size={15}/>{tr("Переслать","Forward")}</button>}</>}</div></div>;
  const timeline=[...messages.filter(entry=>!isTtlEntry(entry)||(validTtlEntry(entry)&&entry.expiresAt>Math.max(ttlClock,Date.now()))).map(entry=>({kind:'text' as const,entry})),...roomRecordings.map(entry=>({kind:'recorded' as const,entry}))].sort((a,b)=>a.entry.ts-b.entry.ts||a.entry.id.localeCompare(b.entry.id));
  const chat = (
    <section className="p2p-chat">
      <div className="p2p-log" ref={logRef} data-testid="p2p-log">
        <div className="p2p-chat-notice"><LockKeyhole size={13} aria-hidden="true" focusable="false" /><span>{tr("Сообщения шифруются ключом сообщества (AES-GCM) и подписываются ключом устройства. История хранится только на этом устройстве.","Messages are encrypted with the community key (AES-GCM) and signed with your device key. History stays on this device.")}</span></div>
        <div className="p2p-messages">
          {timeline.map(item=>{if(item.kind==='recorded')return renderRecordedEntry(item.entry);const entry=item.entry;return (
            <div key={entry.id} className={"p2p-msg"+(isTtlEntry(entry)?" is-ttl":"")+(selectedIds?.includes(entry.id)?" is-multi-selected":"")} data-testid="p2p-message" tabIndex={copyText(entry)!==null?0:undefined}
              onContextMenu={event=>{event.preventDefault();event.stopPropagation();if(copyText(entry)!==null)setMessageMenu({id:entry.id,x:event.clientX,y:event.clientY});}}
              onKeyDown={event=>{if(event.target===event.currentTarget&&(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10'))&&copyText(entry)!==null){event.preventDefault();const r=event.currentTarget.getBoundingClientRect();setMessageMenu({id:entry.id,x:r.left,y:r.bottom});}}}>
              {selectedIds!==null&&copyText(entry)!==null&&<SelectionToggle checked={selectedIds.includes(entry.id)} onChange={()=>selectEntry(entry)}/>}<span className="p2p-msg-avatar" aria-hidden="true">{initialsOf(entry.name)}</span>
              <div className="p2p-msg-body">
                <div className="p2p-msg-meta"><strong>{entry.name}</strong><span>{formatTime(entry.ts)}</span>{validTtlEntry(entry)&&<span className="p2p-ttl-badge" title={tr("Исчезающее сообщение","Disappearing message")}><Timer size={12}/>{Math.max(1,Math.ceil((entry.expiresAt-Math.max(ttlClock,Date.now()))/1000))}{tr(" с","s")}</span>}</div>
                <div className="p2p-msg-text">{isTtlEntry(entry)&&(!protectedCaptureReady||sharing||media?.screenPending)?tr("Защищённое сообщение","Protected message"):isTtlEntry(entry)?entry.text:<><ForwardedLabel metadata={decodeForwarded(entry.text)?.forwarded}/>{decodeForwarded(entry.text)?.text??entry.text}</>}</div>
              </div>
              {copyText(entry)!==null&&<button type="button" className="p2p-msg-copy" aria-label={t('chat.copyMessage')} title={t('chat.copyMessage')} data-testid="p2p-copy-message" onClick={()=>void copyMessage(entry)}><Copy size={15}/></button>}
            </div>
          );})}
          {files.map((file) => (
            <div key={file.id} className="p2p-msg p2p-file">
              <span className="p2p-msg-avatar" aria-hidden="true">{tr("Ф","F")}</span>
              <div className="p2p-msg-body">
                <div className="p2p-msg-meta"><strong>{tr("Файл","File")}</strong><span>{file.size}{tr(" байт"," bytes")}</span></div>
                <a href={file.url} download={file.name}>{file.name}</a>
              </div>
            </div>
          ))}
        </div>
      </div>

      {recordedNotice&&<div className="p2p-copy-notice" role="status">{recordedNotice}</div>}
      {recordMenu&&canRecord&&<div className="p2p-record-menu" role="group" aria-label={tr("Запись сообщения","Record message")}><button type="button" className="oc-btn" onClick={()=>startCommunityRecording('voice')}><Mic size={18}/>{t('media.voice')}</button><button type="button" className="oc-btn" onClick={()=>startCommunityRecording('video')}><Video size={18}/>{t('media.video')}</button><label className="oc-btn p2p-protected-photo"><ImageIcon size={18}/>{tr("Одноразовое фото","View-once photo")}<input type="file" accept="image/png,image/jpeg,image/webp" aria-label={tr("Одноразовое фото","View-once photo")} onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file)void chooseProtectedPhoto(file);}}/></label></div>}
      {ttlPanel&&<div className="p2p-ttl-panel" role="group" aria-label={tr("Исчезающее сообщение","Disappearing message")}>
        <strong><Timer size={15}/>{tr("Исчезающее сообщение","Disappearing message")}</strong>
        <div className="p2p-ttl-presets">{[5,30,60,3600,86400,604800,2592000].map(seconds=><button type="button" key={seconds} className={Number(ttlValue)===seconds?'is-selected':''} disabled={ttlSending} onClick={()=>setTtlValue(String(seconds))}>{seconds<60?seconds+tr(" с","s"):seconds<3600?seconds/60+tr(" мин","m"):seconds<86400?seconds/3600+tr(" ч","h"):seconds/86400+tr(" д","d")}</button>)}</div>
        <label>{tr("Время, секунд","Time, seconds")}<input type="number" min={TTL_MIN_SECONDS} max={TTL_MAX_SECONDS} step={1} value={ttlValue} disabled={ttlSending} onChange={event=>setTtlValue(event.target.value)} aria-label={tr("Время исчезновения, секунд","Disappearance time, seconds")}/></label>
        <small>{tr("Сообщение исчезнет из истории совместимых клиентов. Получатель может сохранить копию.","The message disappears from compatible clients’ history. Recipients can still save a copy.")}</small>
        <div className="p2p-ttl-actions"><button type="button" disabled={ttlSending} onClick={()=>{setTtlSeconds(null);setTtlPanel(false);ttlAttempt.current=null;}}>{tr("Без таймера","No timer")}</button><button type="button" className="is-selected" disabled={ttlSending||!validTtlSeconds(Number(ttlValue))} onClick={()=>{setTtlSeconds(Number(ttlValue));setTtlPanel(false);ttlAttempt.current=null;}}>{tr("Установить","Apply")}</button></div>
      </div>}
      {selectedIds!==null&&<SelectionBar count={chosen().length} onCopy={()=>void copyChosen()} onForward={forwardChosen} onCancel={()=>setSelectedIds(null)}/>}
      <form className="p2p-compose" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <label className="p2p-file-label">{tr("+ Файл","+ File")}<input type="file" disabled={!canChat || !connected || ttlSeconds!==null || ttlSending} onChange={(event) => { const file = event.target.files?.[0] ?? null; event.target.value = ''; void sendFile(file); }} /></label>
        <input value={draft} onChange={(event) => {setDraft(event.target.value);if(!ttlSendingRef.current)ttlAttempt.current=null;}} placeholder={myMuted ? tr("Вы заглушены администратором","Muted by an administrator") : !canChat?tr("Роль не разрешает писать","Your role does not allow chat"):tr("Сообщество…","Community…")} maxLength={P2P_LIMITS.maxText} aria-label={tr("Сообщество","Community")} disabled={!canChat || !connected || ttlSending} />
        <button type="button" className="p2p-record-tool" aria-label={tr("Голосовое или видеосообщение","Voice or video message")} aria-expanded={recordMenu} disabled={!canRecord} onClick={()=>setRecordMenu(value=>!value)}><Mic size={17}/></button>
        <button type="button" className={"p2p-ttl-tool"+(ttlSeconds!==null?" is-active":"")} aria-label={tr("Таймер исчезновения","Disappearing message timer")} title={tr("Таймер исчезновения","Disappearing message timer")} aria-expanded={ttlPanel} aria-pressed={ttlSeconds!==null} disabled={!canChat||!connected||ttlSending} onClick={()=>{setTtlPanel(value=>!value);if(ttlSeconds!==null)setTtlValue(String(ttlSeconds));}}><Timer size={17}/></button>{onScheduleRequest&&<button type="button" className="p2p-schedule-tool" aria-label={tr("Запланировать сообщение","Schedule a message")} title={tr("Запланировать сообщение","Schedule a message")} disabled={!canChat||!connected||ttlSeconds!==null||ttlSending} onClick={openCommunitySchedule}><CalendarClock size={17}/></button>}
        <button type="submit" disabled={!draft.trim() || !canChat || !connected || ttlSending}>{tr("Отправить","Send")}</button>
      </form>
    </section>
  );

  /* ------------------------------------------------------------ voice */

  const remoteStreams = (
    <div className="p2p-streams" data-testid="p2p-streams">
      {localScreen && <div className="p2p-stream-card has-video" data-testid="p2p-local-screen"><RemoteVideo stream={localScreen} /><span className="p2p-stream-name">{tr("Ваш экран","Your screen")}</span></div>}
      {(media?.peers ?? []).map((peer) => peer.streams.map((stream, index) => {
        const hasVideo = stream.getVideoTracks().some((track) => track.readyState === 'live');
        const hasAudio = stream.getAudioTracks().some((track) => track.readyState === 'live');
        if (!hasVideo && !hasAudio) return null;
        const name = roster.find((member) => member.pub === peer.pub)?.name ?? tr("Участник","Participant");
        return (
          <div key={peer.pub + ':' + index} className={'p2p-stream-card' + (hasVideo ? ' has-video' : ' has-audio-only')} data-testid="p2p-stream-card">
            {hasVideo && <RemoteVideo stream={stream} />}
            {hasAudio && <RemoteAudio stream={stream} muted={isMemberMuted(peer.pub)} outputId={audioOutput.selected} onOutputError={audioOutput.failed} />}
            <span className="p2p-stream-name">{hasVideo ? name + tr(" — экран"," — screen") : name}</span>
          </div>
        );
      }))}
    </div>
  );

  const voiceCard = (
    <section className="p2p-voice" data-testid="p2p-voicebar">
      <div className="p2p-voice-top">
        <div className="p2p-voice-head">
          <strong className="p2p-voice-title">{tr("Голосовой канал","Voice channel")}</strong>
          <div className="p2p-voice-meta">
            <span className={'p2p-voice-state' + (inVoice ? ' is-live' : '')} data-testid="p2p-voice-state">{inVoice ? tr("Голос подключён","Voice connected") : tr("Не подключён","Not connected")}</span>
            <span className="p2p-voice-sep" aria-hidden="true">·</span>
            <span className="p2p-voice-count" data-testid="p2p-voice-count">{tr("в голосе: ","In voice: ")}{voiceCount}</span>
          </div>
        </div>
        {inVoice ? (
          <span className="p2p-voice-timer" aria-hidden="true">{formatDuration(voiceSeconds)}</span>
        ) : (
          <div className="p2p-voice-actions">
            <button type="button" className={'p2p-ghost'+(sharing?' is-sharing':'')} data-testid="p2p-screen-toggle" disabled={!!media?.screenPending||(!sharing&&(!canScreen||!connected))} onClick={() => void toggleScreen()}>{sharing?tr("Остановить показ","Stop sharing"):tr("Показать экран","Share screen")}</button>
            <button type="button" className="p2p-voice-toggle" data-testid="p2p-voice-toggle" disabled={!!media?.voicePending||!canSpeak||!connected} onClick={() => void toggleVoice()}>{tr("Войти в голос","Join voice")}</button>
          </div>
        )}
      </div>
      <div className="p2p-audio-output-row"><label className="p2p-audio-output-label" htmlFor="p2p-audio-input">{tr("Микрофон","Microphone")}</label><select className="oc-select" id="p2p-audio-input" data-testid="p2p-audio-input" value={micInput} disabled={!audioOutput.enumerationSupported||!connected||!canSpeak||!!media?.voicePending||!!media?.micSwitchPending} onChange={event=>void changeMicInput(event.target.value)}><option value="">{tr("По умолчанию в системе","System default")}</option>{micInput&&!audioOutput.inputs.some(device=>device.id===micInput)&&<option value={micInput} disabled>{tr("Недоступное устройство","Unavailable device")}</option>}{audioOutput.inputs.map((device,index)=><option key={device.id} value={device.id}>{device.label||tr("Микрофон ","Microphone ")+(index+1)}</option>)}</select></div>
      {(micWarning||media?.micSwitchPending)&&<p className="p2p-step-hint p2p-audio-output-warning" role="status" data-testid="p2p-audio-input-warning">{media?.micSwitchPending?tr("Переключаем микрофон…","Switching microphone…"):micWarning==='fallback'?tr("Устройство недоступно. Выбран системный микрофон.","Device unavailable. Using the system microphone."):micWarning==='ended'?tr("Не удалось восстановить микрофон. Голос отключён.","Could not restore the microphone. Voice disconnected."):tr("Не удалось сменить микрофон. Предыдущее устройство сохранено.","Could not switch microphone. Previous device retained.")}</p>}
      <div className="p2p-audio-output-row"><label className="p2p-audio-output-label" htmlFor="p2p-audio-output"><Volume2 size={15}/>{tr("Вывод звука","Audio output")}</label><select className="oc-select" id="p2p-audio-output" data-testid="p2p-audio-output" value={audioOutput.selected} disabled={!audioOutput.supported} onChange={event=>audioOutput.choose(event.target.value)}><option value="">{tr("По умолчанию в системе","System default")}</option>{audioOutput.outputs.map((device,index)=><option key={device.id} value={device.id}>{device.label||tr("Аудиоустройство ","Audio device ")+(index+1)}</option>)}</select></div>
      {(!audioOutput.supported||audioOutput.warning)&&<p className="p2p-step-hint p2p-audio-output-warning" role="status" data-testid="p2p-audio-output-warning">{!audioOutput.supported?tr("Выбор устройства вывода недоступен. Используется системное устройство.","Output selection is unavailable. The system device is used."):audioOutput.warning==='removed'?tr("Устройство отключено. Выбрано системное устройство.","Device disconnected. Using the system output."):audioOutput.warning==='failed'?tr("Не удалось выбрать устройство. Используется системное устройство.","Could not select the device. Using the system output."):audioOutput.warning==='defaultFailed'?tr("Не удалось переключиться на системный вывод. Проверьте устройство вывода.","Could not switch to system output. Check your audio device."):tr("Не удалось получить список устройств. Используется системное устройство.","Could not list devices. Using the system output.")}</p>}
      {!inVoice&&(sharing||hasRemoteScreen)&&remoteStreams}
      {inVoice && (
        <>
          <div className="p2p-voice-grid">
            {voiceMembers.map((member) => {
              const muted = !!member.muted || (member.pub === identity?.pub && !!media?.micMuted);
              return (
                <div key={member.pub} className={'p2p-voice-tile' + (muted ? ' is-muted' : '')}>
                  <span className="p2p-avatar p2p-avatar--lg" aria-hidden="true">{initialsOf(member.name)}<i className="p2p-avatar-dot is-live" /></span>
                  <strong>{member.name}</strong>
                  <small>{muted ? tr("микрофон выключен","Microphone off") : tr("говорит","Speaking")}</small>
                </div>
              );
            })}
          </div>
          {remoteStreams}
          <div className="p2p-voice-controls">
            <button type="button" className="p2p-ghost p2p-btn-sm" data-testid="p2p-mic-toggle" onClick={toggleMic}>{media?.micMuted ? tr("Включить микрофон","Unmute mic") : tr("Микрофон","Microphone")}</button>
            <button type="button" className={'p2p-ghost p2p-btn-sm' + (sharing ? ' is-sharing' : '')} data-testid="p2p-screen-toggle" disabled={!!media?.screenPending||(!sharing&&(!canScreen||!connected))} onClick={() => void toggleScreen()}>{sharing ? tr("Остановить показ","Stop sharing") : tr("Показать экран","Share screen")}</button>
            <button type="button" className="p2p-ghost p2p-btn-sm p2p-leave-voice" data-testid="p2p-voice-toggle" onClick={() => void toggleVoice()}>{tr("Отключиться","Disconnect")}</button>
          </div>
        </>
      )}
    </section>
  );

  /* ------------------------------------------------------------ members tab */

  const participants = (
    <div className="p2p-participants" data-testid="p2p-members">
      <ul className="p2p-member-list">
        {roster.map((member) => {
          const isSelf = member.pub === identity?.pub;
          const isOwner = member.roles.includes('owner');
          const canManageRoles = myPerm('manageRoles') && !isSelf && !isOwner;
          const canAct = !isSelf && !isOwner && (canManageRoles || myPerm('mute') || myPerm('kick'));
          const isOpen = expandedMember === member.pub;
          const topRole = primaryRole(member);
          const muted = !!member.muted || (isSelf && !!media?.micMuted);
          return (
            <li key={member.pub} className={'p2p-member' + (isOpen ? ' is-expanded' : '')} data-testid="p2p-participant">
              <button type="button" className="p2p-member-row" aria-expanded={canAct ? isOpen : undefined} onClick={() => { if (canAct) setExpandedMember(isOpen ? null : member.pub); }}>
                <span className="p2p-avatar" aria-hidden="true">{initialsOf(member.name)}<i className={'p2p-avatar-dot' + (member.inVoice ? ' is-live' : '')} /></span>
                <span className="p2p-member-info">
                  <strong>{member.name}{isSelf && <em>{tr(" (вы)"," (you)")}</em>}</strong>
                  {member.username && <small>@{member.username}</small>}
                </span>
                <span className={'p2p-role-chip p2p-role-chip--' + roleTone(topRole)} data-testid="p2p-role-chip">{roleName(topRole)}</span>
              </button>
              {(muted || member.sharing) && (
                <div className="p2p-member-flags">
                  {muted && <span className="p2p-flag p2p-flag--muted">{tr("заглушён","Muted")}</span>}
                  {member.sharing && <span className="p2p-flag">{tr("демонстрация экрана","Screen sharing")}</span>}
                </div>
              )}
              {isOpen && canAct && (
                <div className="p2p-admin-actions">
                  {canManageRoles && (
                    <div className="p2p-role-assign">
                      <span className="p2p-admin-title">{tr("Роли","Roles")}</span>
                      {roleDefs.filter((role) => role.id !== 'owner').map((role) => (
                        <label key={role.id} className="p2p-role-option">
                          <input type="checkbox" checked={member.roles.includes(role.id)} onChange={(event) => { const rest = member.roles.filter((id) => id !== role.id && id !== 'owner'); const next = event.target.checked ? Array.from(new Set([...rest, role.id])) : (rest.length ? rest : ['member']); void adminAction(session => session.setMemberRoles(member.pub, next)); }} />
                          <span>{roleName(role.id)}</span>
                        </label>
                      ))}
                    </div>
                  )}
                  <div className="p2p-member-buttons">
                    {myPerm('mute') && <button type="button" className="p2p-ghost p2p-btn-sm" data-testid="p2p-member-mute" onClick={() => void adminAction(session => session.setMuted(member.pub, !member.muted))}>{member.muted ? tr("Снять заглушку","Unmute") : tr("Заглушить","Mute")}</button>}
                    {myPerm('kick') && <button type="button" className="p2p-ghost p2p-btn-sm p2p-danger" data-testid="p2p-member-kick" onClick={() => void adminAction(session => session.kickMember(member.pub))}>{tr("Исключить","Remove")}</button>}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="p2p-hint">{tr("Нажмите на участника, чтобы изменить роль, заглушить или исключить.","Tap a participant to change roles, mute or remove them.")}</p>
    </div>
  );

  /* ------------------------------------------------------------ connect tab */

  const hostConnection = (
    <div className="p2p-connect">
      <section className="p2p-step p2p-friend-invite">
        <h3>{tr("Пригласить друга","Invite a friend")}</h3>
        <p className="p2p-step-hint">{tr("Приглашение и подключение передаются через личный чат со сквозным шифрованием. Владелец должен быть в сети.","Invitation and connection go through an end-to-end encrypted direct chat. The owner must be online.")}</p>
        <label className="p2p-field"><span>{tr("Друг","Friend")}</span><select data-testid="p2p-friend-select" value={friendId} onChange={event=>setFriendId(event.target.value)}><option value="">{tr("Выберите друга","Choose a friend")}</option>{friends.filter(friend=>friend.id!==accountId).map(friend=><option key={friend.id} value={friend.id}>{friend.displayName} (@{friend.username})</option>)}</select></label>
        <button type="button" className="p2p-primary" data-testid="p2p-send-invite" disabled={busy||!friendId} onClick={()=>void inviteFriend()}>{tr("Отправить приглашение","Send invitation")}</button>
      </section>
      <button type="button" className="p2p-ghost p2p-advanced-toggle" data-testid="p2p-advanced" aria-expanded={advanced} onClick={()=>setAdvanced(value=>!value)}>{advanced?tr("Скрыть ручное подключение","Hide manual connection"):tr("Расширенное: ручное подключение","Advanced: manual connection")}</button>
      {advanced&&<div className="p2p-manual">
        <button type="button" className="p2p-ghost" onClick={()=>void operation(async()=>{const session=sessionRef.current;if(session?.role==='host')setInviteCode(await session.renewInvite());})}>{tr("Обновить код приглашения","Renew invitation code")}</button>
        <section className="p2p-step">
          <div className="p2p-step-head"><span className="p2p-step-num">1</span><strong>{tr("Отправьте приглашение","Send the invitation")}</strong></div>
          <textarea value={inviteCode} readOnly rows={1} spellCheck={false} className="p2p-code" data-testid="p2p-invite-code" aria-label={tr("Код приглашения","Invitation code")} />
          <button type="button" className="p2p-copy" onClick={()=>copy(inviteCode,tr("Код приглашения","Invitation code"))}>{tr("Копировать приглашение","Copy invitation")}</button>
        </section>
        <section className="p2p-step">
          <div className="p2p-step-head"><span className="p2p-step-num">2</span><strong>{tr("Вставьте код участника (offer)","Paste the participant code (offer)")}</strong></div>
          <textarea value={offerInput} onChange={event=>setOfferInput(event.target.value)} rows={2} spellCheck={false} aria-label={tr("Код участника (offer)","Participant code (offer)")} />
          <button type="button" className="p2p-copy p2p-copy--quiet" onClick={()=>void acceptOffer()} disabled={busy||!offerInput.trim()} data-testid="p2p-accept-offer">{tr("Создать код ответа","Create answer code")}</button>
        </section>
        <section className="p2p-step">
          <div className="p2p-step-head"><span className="p2p-step-num">3</span><strong>{tr("Отправьте код ответа","Send the answer")}</strong></div>
          {answerCode?<><textarea value={answerCode} readOnly rows={1} spellCheck={false} className="p2p-code" data-testid="p2p-answer-code" aria-label={tr("Код ответа","Answer code")} /><button type="button" className="p2p-copy" onClick={()=>copy(answerCode,tr("Код ответа","Answer code"))}>{tr("Копировать ответ","Copy answer")}</button></>:<p className="p2p-step-hint">{tr("Код ответа появится после шага 2.","The answer code appears after step 2.")}</p>}
        </section>
      </div>}
    </div>
  );
  const guestConnection = (
    <div className="p2p-connect">
      <section className="p2p-step">
        <h3>{connected?tr("Подключено","Connected"):tr("Ожидание владельца","Waiting for owner")}</h3>
        <p className="p2p-step-hint">{tr("Сообщество доступно, пока владелец находится в сети. История сохранена на этом устройстве.","The community is available while its owner is online. History is saved on this device.")}</p>
        {(pendingGuest.current||initialAdmission.current)&&!connected&&<button type="button" className="p2p-ghost" data-testid="p2p-retry-guest" disabled={busy} onClick={()=>void retryGuest()}>{pendingGuest.current&&!pendingGuest.current.sent?tr("Повторить отправку","Retry request"):tr("Повторить подключение","Retry connection")}</button>}
      </section>
      <button type="button" className="p2p-ghost p2p-advanced-toggle" data-testid="p2p-advanced" aria-expanded={advanced} onClick={()=>setAdvanced(value=>!value)}>{advanced?tr("Скрыть ручное подключение","Hide manual connection"):tr("Расширенное: ручное подключение","Advanced: manual connection")}</button>
      {advanced&&<div className="p2p-manual">
      <section className="p2p-step">
        <div className="p2p-step-head"><span className="p2p-step-num">1</span><strong>{tr("Отправьте код подключения (offer)","Send the connection code (offer)")}</strong></div>
        <textarea value={offerCode} readOnly rows={1} spellCheck={false} className="p2p-code" data-testid="p2p-offer-code" aria-label={tr("Код подключения","Connection code")} />
        <button type="button" className="p2p-copy" onClick={() => copy(offerCode, tr("Код подключения","Connection code"))}>{tr("Копировать код подключения","Copy connection code")}</button>
      </section>
      <section className="p2p-step">
        <div className="p2p-step-head"><span className="p2p-step-num">2</span><strong>{tr("Вставьте ответ владельца (answer)","Paste the owner’s answer")}</strong></div>
        <textarea value={answerInput} onChange={(event) => setAnswerInput(event.target.value)} placeholder={tr("Вставьте код ocp2p1:…, который прислал владелец","Paste the ocp2p1:… code from the owner")} rows={2} spellCheck={false} aria-label={tr("Код ответа владельца","Owner answer code")} />
        <button type="button" className="p2p-copy" onClick={() => void finishJoin()} disabled={busy || !answerInput.trim()} data-testid="p2p-complete-join">{tr("Подключиться","Connect")}</button>
      </section>
      </div>}
    </div>
  );

  /* ------------------------------------------------------------ roles tab */

  const rolesPanel = (
    <div className="p2p-roles">
      <div className="p2p-role-list">
        {roleDefs.map((role) => (
          <div key={role.id} className={'p2p-role-card p2p-role-card--' + roleTone(role.id)}>
            <span className={'p2p-role-tag p2p-role-tag--' + roleTone(role.id)}>{roleName(role.id)}</span>
            <p>{role.permissions.map((item) => permissionLabel(item)).join(', ')}</p>
          </div>
        ))}
      </div>
      {myPerm('manageRoles') && (
        <form className="p2p-role-form" onSubmit={(event) => { event.preventDefault(); void createRole(); }}>
          <h4>{tr("Новая роль","New role")}</h4>
          <input data-testid="p2p-role-name" value={newRoleName} onChange={(event) => setNewRoleName(event.target.value)} placeholder={tr("Название роли","Role name")} maxLength={32} aria-label={tr("Название новой роли","New role name")} />
          <div className="p2p-perm-list">{P2P_PERMISSIONS.map((permission) => <label key={permission} className="p2p-role-option"><input type="checkbox" data-testid={'p2p-perm-' + permission} checked={newRolePerms.includes(permission)} onChange={(event) => setNewRolePerms((current) => event.target.checked ? Array.from(new Set([...current, permission])) : current.filter((item) => item !== permission))} /><span>{permissionLabel(permission)}</span></label>)}</div>
          <button type="submit" className="p2p-primary" data-testid="p2p-role-create" disabled={!newRoleName.trim()}>{tr("Создать роль","Create role")}</button>
        </form>
      )}
    </div>
  );

  const tabs: { id: RoomTab; label: string; badge?: string }[] = [
    { id: 'members', label: tr("Участники","Members"), badge: String(roster.length) },
    { id: 'connect', label: tr("Подключение","Connection") },
    { id: 'roles', label: tr("Роли","Roles"), badge: String(roleDefs.length) },
  ];

  return (
    <div className="p2p-overlay" role="region" aria-label={tr("Сообщество","Community")} data-testid="p2p-overlay">
      <div className="p2p-panel">
        {visible&&messageMenu&&messages.some(entry=>entry.id===messageMenu.id&&copyText(entry)!==null)&&createPortal(
          <div ref={menuRef} className="message-context-menu p2p-message-menu oc-clamped-menu" style={{left:messageMenu.x,top:messageMenu.y}} role="menu" aria-label={t('chat.messageActions')} onClick={event=>event.stopPropagation()}>
            <div className="message-menu-actions"><button type="button" role="menuitem" autoFocus onClick={()=>{const entry=messages.find(item=>item.id===messageMenu.id);setMessageMenu(null);if(entry)void copyMessage(entry);}}><Copy size={15}/>{t('chat.copyMessage')}</button><button type="button" role="menuitem" data-testid="select-message-menu" onClick={()=>{const entry=messages.find(item=>item.id===messageMenu.id);if(entry)selectEntry(entry);}}>{tr("Выбрать сообщения","Select messages")}</button></div>
          </div>,document.body)}
        <header className="p2p-header">
          <div className="p2p-brand">
            <span className="p2p-brand-icon" aria-hidden="true"><Radio size={18} /></span>
            <div className="p2p-brand-text">
              <span className="p2p-eyebrow">OPENCORD / {t('brand.community')}</span>
              <h2 className="p2p-title">{mode === 'home' ? tr("Сообщества","Communities") : tr("Сообщество","Community")}</h2>
              <span className="p2p-sub">{tr("Закрытая P2P-комната без сервера OpenCord","Private P2P room without the OpenCord server")}</span>
            </div>
          </div>
          <div className="p2p-header-actions">
            {mode !== 'home' && <button type="button" className="p2p-ghost p2p-ghost--accent" disabled={busy} onClick={()=>resetRoom()} data-testid="p2p-room-list">{tr("Сообщества","Communities")}</button>}
            <button type="button" className="p2p-ghost" onClick={onClose} data-testid="p2p-back-chat">{tr("К переписке","Back to chat")}</button>
          </div>
        </header>
        {identityError && <div className="auth-error" role="alert">{localizeError(identityError)}</div>}
        {mode === 'home' && (
          <div className="p2p-home">
            <p className="p2p-note">{tr("Сообщество работает внутри вашего аккаунта: имя и @username берутся из профиля. Голос, демонстрация экрана, чат, участники, роли и модерация доступны в одном окне.","The community uses your account profile and @username. Voice, screen sharing, chat, members, roles and moderation are in one place.")}</p>
            <p className="p2p-account">{tr("Вы входите как ","You are signed in as ")}<strong>{account.displayName}</strong>{account.username ? ' (@' + account.username + ')' : ''}</p>
            <p className="p2p-note p2p-availability">{tr("Сообщества работают напрямую между устройствами. Владелец должен быть в сети; одновременно активно одно сообщество. Закрытие комнаты не удаляет её.","Communities are direct between devices. The owner must be online; only one community is active at a time. Closing a room does not delete it.")}</p>
            <p className="p2p-note p2p-network-warning" data-testid="p2p-network-warning">{networkWarning()}</p>
            <section className="p2p-registry" data-testid="p2p-room-registry">
              <h3>{tr("Мои сообщества","My communities")}</h3>
              {!storageReady&&!identityError&&<span className="p2p-step-hint">{tr("Загрузка защищённого хранилища…","Loading secure storage…")}</span>}
              {storageReady&&!rooms.length&&<p className="p2p-step-hint">{tr("Пока нет сохранённых сообществ.","No saved communities yet.")}</p>}
              {rooms.map(room=><article key={room.roomId} className="p2p-saved-room" data-testid="p2p-saved-room">
                <div className="p2p-saved-copy"><strong>{room.title}</strong><span>{room.role==='host'?tr("Владелец","Owner"):tr("Участник","Member")} · {tr("На устройстве","On this device")}</span></div>
                <div className="p2p-saved-actions"><button type="button" className="p2p-primary" data-testid="p2p-open-saved" disabled={busy} onClick={()=>void reopenSaved(room)}>{room.role==='host'?tr("Открыть","Open"):tr("Подключиться","Reconnect")}</button><button type="button" className="p2p-ghost p2p-danger" data-testid="p2p-delete-saved" disabled={busy} onClick={()=>setDeleteId(room.roomId)}>{room.role==='host'?tr("Удалить","Delete"):tr("Покинуть","Leave")}</button></div>
              </article>)}
            </section>
            {incomingInvites.length>0&&<section className="p2p-registry" data-testid="p2p-incoming-invites"><h3>{tr("Приглашения","Invitations")}</h3>
              {incomingInvites.map(receipt=><article className="p2p-saved-room" key={receipt.messageId} data-testid="p2p-incoming-invite"><div className="p2p-saved-copy"><strong>{friends.find(friend=>friend.id===receipt.control.senderId)?.displayName??tr("Друг","Friend")}</strong><span>{tr("Приглашение в сообщество","Community invitation")}</span></div><button type="button" className="p2p-primary" disabled={busy} data-testid="p2p-accept-invite" onClick={()=>void acceptInvitation(receipt)}>{tr("Принять","Accept")}</button></article>)}
            </section>}
            <div className="p2p-home-grid">
              <section className="p2p-card">
                <h3>{tr("Создать сообщество","Create community")}</h3>
                <label className="p2p-field"><span>{tr("Название сообщества","Community name")}</span><input value={hostTitle} onChange={(event) => setHostTitle(event.target.value)} maxLength={P2P_LIMITS.maxTitle} /></label>
                <label className="p2p-field"><span>{tr("Участников (2–10)","Participants (2–10)")}</span>
                  <select value={hostMax} onChange={(event) => setHostMax(Number(event.target.value))}>{Array.from({ length: 9 }, (_, i) => i + 2).map((n) => <option key={n} value={n}>{n}</option>)}</select>
                </label>
                <button type="button" className="p2p-primary" onClick={() => void createHost()} disabled={busy || !identity || !storageReady} data-testid="p2p-create">{tr("Создать сообщество","Create community")}</button>
              </section>
              <details className="p2p-card p2p-manual-home" data-testid="p2p-manual-join"><summary>{tr("Расширенное: ручное приглашение","Advanced: manual invitation")}</summary>
                <h3>{tr("Войти по приглашению","Join by invitation")}</h3>
                <label className="p2p-field"><span>{tr("Код приглашения","Invitation code")}</span>
                  <textarea value={inviteInput} onChange={(event) => setInviteInput(event.target.value)} placeholder={tr("Вставьте код приглашения ocp2p1:…","Paste the invitation code ocp2p1:…")} rows={3} spellCheck={false} aria-label={tr("Код приглашения","Invitation code")} />
                </label>
                <button type="button" className="p2p-primary" onClick={() => void startGuest()} disabled={busy || !identity || !inviteInput.trim()} data-testid="p2p-join">{tr("Войти в сообщество","Join community")}</button>
              </details>
            </div>
          </div>
        )}
        {mode !== 'home' && (
          <div className="p2p-room">
            <main className="p2p-main">
              {voiceCard}
              {chat}
            </main>
            <aside className="p2p-side">
              <div className="p2p-tabs" role="tablist" aria-label={tr("Разделы сообщества","Community sections")}>
                {tabs.map((item) => (
                  <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={'p2p-tab' + (tab === item.id ? ' is-active' : '')} data-testid={'p2p-tab-' + item.id} onClick={() => setTab(item.id)}>
                    {item.label}{item.badge !== undefined && <span className="p2p-tab-badge">{item.badge}</span>}
                  </button>
                ))}
              </div>
              <div className="p2p-tabpanel" role="tabpanel">
                {tab === 'members' && participants}
                {tab === 'connect' && (mode === 'host' ? hostConnection : guestConnection)}
                {tab === 'roles' && rolesPanel}
              </div>
              {tab === 'members' && mode==='host' && <button type="button" className="p2p-invite" onClick={() => setTab('connect')}>{tr("+ Пригласить участника","+ Invite member")}</button>}
              {status && <div className="p2p-status" role="status">✓ {status}</div>}
            </aside>
          </div>
        )}
        {mode!=='home'&&activeRoomId&&<div className="p2p-room-footer"><span>{sessionRef.current?.invite.title}</span><button type="button" className="p2p-ghost p2p-danger" data-testid="p2p-delete-active" disabled={busy} onClick={()=>setDeleteId(activeRoomId)}>{mode==='host'?tr("Удалить сообщество","Delete community"):tr("Покинуть сообщество","Leave community")}</button></div>}
        {visible&&recordedForwardDraft&&!recordedForwardStatus&&<Modal title={tr('Пересылка записей','Forward recordings')} size="sm" closeLabel={t('common.close')} onClose={cancelRecordedForward} footer={<><button className="oc-btn" onClick={cancelRecordedForward}>{t('common.cancel')}</button><button className="oc-btn oc-btn--primary" data-testid="p2p-forward-switch" disabled={!recordedForwardDraft.targetRoom||!recordedForwardDraft.ids.length||busy} onClick={prepareRecordedForward}>{tr('Подготовить и перейти','Prepare and switch')}</button></>}><div className="p2p-recorded-forward-form"><p>{tr('Обычные записи будут временно подготовлены в памяти (до 2 минут). Текущее сообщество закроется.','Ordinary recordings will be prepared in memory for up to two minutes. The current community will close.')}</p><label>{tr('Сообщество назначения','Destination community')}<select data-testid="p2p-forward-room" className="oc-select" value={recordedForwardDraft.targetRoom} onChange={event=>setRecordedForwardDraft(d=>d&&({...d,targetRoom:event.target.value}))}><option value="">{tr('Выберите сообщество','Choose community')}</option>{recordedTargets.map(room=><option key={room.roomId} value={room.roomId}>{room.title}</option>)}</select></label><div className="p2p-recorded-forward-list">{forwardableRecordings.map(entry=><label key={entry.id}><input type="checkbox" checked={recordedForwardDraft.ids.includes(entry.id)} onChange={()=>setRecordedForwardDraft(d=>d&&({...d,ids:d.ids.includes(entry.id)?d.ids.filter(id=>id!==entry.id):[...d.ids,entry.id].slice(0,8)}))}/>{entry.kind==='audio'?t('media.voice'):t('media.video')} · {entry.name} · {formatTime(entry.ts)}</label>)}</div><label><input type="checkbox" checked={recordedForwardDraft.includeSender} onChange={event=>setRecordedForwardDraft(d=>d&&({...d,includeSender:event.target.checked}))}/>{tr('Показать исходного отправителя','Include original sender')}</label></div></Modal>}
        {visible&&recordedForwardStatus&&recordedForwardRef.current&&<Modal title={tr('Пересылка записей','Forward recordings')} size="sm" closeLabel={t('common.close')} onClose={()=>{if(recordedForwardStatus!=='sending')cancelRecordedForward();}} footer={<><button className="oc-btn" disabled={recordedForwardStatus==='sending'} onClick={cancelRecordedForward}>{t('common.cancel')}</button><button className="oc-btn oc-btn--primary" data-testid="p2p-forward-send" disabled={recordedForwardStatus!=='ready'||!connected||activeRoomId!==recordedForwardRef.current.targetRoom||!recordingSupported||!canChat} onClick={()=>void sendPreparedRecordedForward()}>{t('common.send')}</button></>}><div className="p2p-recorded-forward-form"><strong>{recordedForwardRef.current.targetTitle}</strong><p role="status">{recordedForwardStatus==='preparing'?tr('Подготовка и переход…','Preparing and switching…'):recordedForwardStatus==='sending'?tr('Отправка…','Sending…'):connected?tr('Сообщество подключено. Подтвердите отправку.','Community connected. Confirm sending.'):tr('Ожидание владельца сообщества…','Waiting for community owner…')}</p>{recordedForwardError&&<p role="alert">{recordedForwardError}</p>}</div></Modal>}
        {visible&&recordingTarget&&recordingTarget.epoch===sessionEpoch.current&&recordingTarget.roomId===activeRoomId&&<MediaMessageRecorder kind={recordingTarget.kind} oneViewAvailable captureReady={protectedCaptureReady} onProtectedExposureNeeded={setRecordingProtected} onClose={()=>setRecordingTarget(null)} onSend={sendCommunityRecording}/>}
        {visible&&oneOpen&&<OneViewOpenDialog kind={protectedKind(oneOpen)} busy={oneBusy} confirmDisabled={!protectedCaptureReady} error={!protectedCaptureReady?tr('Защита экрана недоступна.','Screen capture protection unavailable.'):undefined} onClose={closeMediaUi} onConfirm={()=>{if(protectedCaptureReady)void confirmOneView();}}/>}
        {visible&&oneViewer&&protectedCaptureReady&&<OneViewViewer kind={protectedKind(oneViewer.entry)} blob={oneViewer.blob} onClose={closeMediaUi}/>}
        {visible&&protectedPhoto&&<Modal title={tr('Одноразовое фото','View-once photo')} size="sm" closeLabel={t('common.close')} onClose={()=>{if(!photoSending)setProtectedPhoto(null);}} footer={<button className="oc-btn oc-btn--primary" disabled={photoSending||!protectedCaptureReady} onClick={()=>void sendProtectedPhoto()}>{t('common.send')}</button>}>{protectedCaptureReady?<img src={protectedPhoto.url} style={{width:'100%',maxHeight:320,objectFit:'contain'}} alt=""/>:<p>{tr('Защищённый предпросмотр недоступен','Protected preview unavailable')}</p>}</Modal>}
        {switchPrompt&&<div className="p2p-confirm" role="dialog" aria-modal="true" aria-label={tr("Сменить активное сообщество","Switch active community")} data-testid="p2p-switch-confirm"><div><h3>{tr("Перейти в другое сообщество?","Switch to another community?")}</h3><p>{switchPrompt.from} → {switchPrompt.to}</p><p>{tr("Текущий голосовой канал или демонстрация экрана будут остановлены. Сообщество и история останутся сохранены.","Your current voice channel or screen share will stop. The community and its history will stay saved.")}</p><div className="p2p-saved-actions"><button type="button" className="p2p-ghost" data-testid="p2p-cancel-switch" onClick={()=>settleSwitch(false)}>{tr("Отмена","Cancel")}</button><button type="button" className="p2p-primary" data-testid="p2p-confirm-switch" onClick={()=>settleSwitch(true)}>{tr("Перейти","Switch")}</button></div></div></div>}
        {deleteId&&<div className="p2p-confirm" role="dialog" aria-modal="true" aria-label={tr("Подтверждение удаления","Confirm removal")}><div><h3>{tr("Удалить сообщество с этого устройства?","Remove this community from this device?")}</h3><p>{tr("История и данные будут удалены. Владелец уведомляет подключённых участников и подтверждённые аккаунты. Офлайн-участники получат уведомление после доставки; другие могут удалить локальную копию вручную.","Saved history and community data will be removed. Owner deletion is sent to connected members and verified accounts; offline members receive it when the notice is delivered. Manual-only or unreachable members may still need to remove their local copy.")}</p><div className="p2p-saved-actions"><button type="button" className="p2p-ghost" disabled={busy} onClick={()=>setDeleteId(null)}>{tr("Отмена","Cancel")}</button><button type="button" className="p2p-ghost p2p-danger" disabled={busy} data-testid="p2p-confirm-delete" onClick={()=>void deleteRoom(deleteId)}>{tr("Удалить","Remove")}</button></div></div></div>}
        {mode!=='home'&&((mode==='guest'&&!connected)||iceFailure)&&<p className="p2p-note p2p-network-warning" data-testid="p2p-network-warning">{networkWarning()}</p>}
        {iceFailure&&<div className="p2p-note p2p-ice-diagnostic" role="status" data-testid="p2p-ice-diagnostics"><strong>{tr('Диагностика ICE','ICE diagnostics')}: {iceFailure.connection} / {iceFailure.ice} / {iceFailure.gathering}</strong><span>{tr('Локальные','Local')}: {iceCounts(iceFailure.local)}</span><span>{tr('Удалённые','Remote')}: {iceCounts(iceFailure.remote)}</span></div>}
        {mode==='home'&&status&&<div role="status" className="p2p-status">{status}</div>}
        {error&&storageReady&&<button type="button" className="p2p-ghost p2p-retry" data-testid="p2p-retry-connection" onClick={()=>{const session=sessionRef.current;if(initialAdmission.current||(session?.role==='guest'&&roomsRef.current.some(room=>room.roomId===session.invite.roomId&&room.hostAccountVerified===true))){void retryGuest();return;}attempted.current.clear();setRetryVersion(value=>value+1);}}>{tr("Повторить подключение","Retry connection")}</button>}
        {error && <div className="auth-error" role="alert">{localizeError(error)}</div>}
      </div>
    </div>
  );
}
