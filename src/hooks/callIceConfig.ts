// A TURN allocation is charged per relayed candidate. Eager ICE pooling can
// allocate multiple relay sockets before negotiation, especially on hosts
// with many interfaces. Gather on demand whenever relay URLs are configured.
// Preserve the existing STUN-only setup and normal ICE restart behavior.
export function directCallIceConfiguration(iceServers: RTCIceServer[]): RTCConfiguration {
  const usesTurn = iceServers.some(server => {
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    return urls.some(url => typeof url === 'string' && /^turns?:/i.test(url.trim()));
  });
  return { iceServers, iceCandidatePoolSize: usesTurn ? 0 : 4 };
}
