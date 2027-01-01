// Local-only diagnostic summary. Never return addresses, ports, candidate
// strings, SDP, IDs, URLs, credentials or stats objects to the renderer/logs.
export type IceCandidateCounts = { host: number; srflx: number; prflx: number; relay: number };
export type IceDiagnostic = {
  connection: RTCPeerConnectionState; ice: RTCIceConnectionState; gathering: RTCIceGatheringState;
  local: IceCandidateCounts; remote: IceCandidateCounts;
};
const empty=():IceCandidateCounts=>({host:0,srflx:0,prflx:0,relay:0});
function increment(counts:IceCandidateCounts,value:unknown):void {
  if(value==='host'||value==='srflx'||value==='prflx'||value==='relay')counts[value]=Math.min(512,counts[value]+1);
}
function fromSdp(sdp:string|undefined):IceCandidateCounts {
  const counts=empty();
  // The signed offer/answer is already in local memory. Extract only the
  // four standardized candidate type tokens, never copy a full line.
  for(const match of (sdp??'').matchAll(/^a=candidate:[^\r\n]*?\s+typ\s+(host|srflx|prflx|relay)(?=\s|$)/gm))increment(counts,match[1]);
  return counts;
}
export function iceDiagnostic(pc:RTCPeerConnection):IceDiagnostic {
  return {connection:pc.connectionState,ice:pc.iceConnectionState,gathering:pc.iceGatheringState,local:fromSdp(pc.localDescription?.sdp),remote:fromSdp(pc.remoteDescription?.sdp)};
}
export async function enrichIceDiagnostic(pc:RTCPeerConnection,base:IceDiagnostic):Promise<IceDiagnostic> {
  try {
    const stats=await pc.getStats();const local=empty(),remote=empty();
    stats.forEach(stat=>{if(stat.type==='local-candidate')increment(local,stat.candidateType);else if(stat.type==='remote-candidate')increment(remote,stat.candidateType);});
    // Stats may be incomplete on a failed or already closed ICE transport.
    // Keep the gathered counts while adding observed peer-reflexive types.
    for(const key of ['host','srflx','prflx','relay'] as const){local[key]=Math.max(local[key],base.local[key]);remote[key]=Math.max(remote[key],base.remote[key]);}
    return {...base,local,remote};
  }catch{return base;}
}
