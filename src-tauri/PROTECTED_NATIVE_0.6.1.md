# Protected direct messages: native cryptographic core and integration gate

Status: pure native Rust implementation, not wired to application IPC or
released. Requires a separate server protected-prekey reservation protocol,
encrypted local protected-prekey/key vault, lifecycle API integration and
end-to-end QA before enabling the feature. This change does not alter ordinary
X3DH/Double Ratchet sessions, authentication or prekey behavior.

## Why a separate one-time-prekey namespace

The existing ordinary prekey pool stores current and archived private OTPs,
and ordinary publication can republish a current batch. Ordinary server
prekey endpoints consume ordinary OTPs, not an irrevocable protected
reservation. Reusing these OTPs or allocating ordinary ratchet message keys
for disposable content would either retain/reuse the one-time secret or leave
ratchet gaps when contents expire before delivery. A protected message **must
not** consume/poison ordinary ratchet state or fall back to no-OTP X3DH.

Use a distinct encrypted private protected-signed-prekey/OTP vault and server
public registry. Persist each fresh protected private OTP and matching protected signed-prekey material atomically in the encrypted vault before publishing the signed public record. If persistence fails, do not publish; publication retries preserve the same immutable record. Reuse the established authenticated Ed25519 device signing
identity and X25519 identity; protected signed prekeys, one-time prekeys and
ephemeral ratchet keys are separate, freshly generated and never copied from
ordinary prekeys. No new cryptographic primitive is implemented.

## Core protocol: version 1

- Public identity tuple: account UUID, installation device_key UUID, canonical
  32-byte Ed25519 signing public key and X25519 identity public key, both
  standard padded Base64. These are the authenticated conversation roster
  keys; clients must honor existing pinned peer identities and fail closed
  on a change. Do not treat an embedded public key as its own trust anchor.
- Each protected OTP is a unique random UUID + fresh X25519 public key, with a
  protected signed-prekey public key and an issuance deadline. All keys are
  canonical 32-byte Base64; the device signs the **fixed-width** binary tuple:
  ASCII `opencord-protected-prekey-v1\0`; user UUID 16 bytes; device UUID
  16 bytes; Ed25519 public key 32 bytes; X25519 identity public 32 bytes;
  protected signed prekey public 32 bytes; OTP UUID 16 bytes; OTP public
  32 bytes; signed `not_after_ms` i64 big-endian UTC milliseconds. Ed25519
  signature is canonical padded Base64 of 64 bytes. JSON record fields:
  `device:{user_id,device_key,public_key,identity_key_public}`,
  `signed_prekey_public,otp_id,otp_public,not_after_ms,signature`.
  No private key appears in the record. Check all public fields against the
  registered identity and verify signature before using the bundle.
- Signed message context: conversation UUID, client_id UUID (stable send ID),
  sender account UUID, recipient account UUID, sender installation UUID,
  TTL text or view-once photo/voice/video, duration_seconds (TTL 5–2592000,
  view-once unread retention exactly 2592000). Server assigns createdAt and
  expiresAt at actual commit; receiver checks exact duration and current
  terminal metadata before decrypting. There is no sender-signed claim about
  the server's future insertion time. Server-clock integrity remains part of
  the existing trusted lifecycle policy.
- Generate one fresh random 32-byte content key + 96-bit nonce. Encrypt
  plaintext once with existing ring ChaCha20-Poly1305. Separately wrap the
  content key for each authorized target, using a distinct fresh X3DH
  initiator ephemeral key and fresh DH-ratchet key for that target.
- Reuse the existing X3DH DH1/DH2/DH3/DH4 ordering and `e2ee::derive` HKDF;
  unlike ordinary compatibility mode, DH4 (OTP) is mandatory, and each
  X25519 DH must be contributory. Derive a protected root with HKDF-SHA256
  salt SHA256(wrap AAD), info ASCII `opencord-protected-x3dh-root-v1`.
  Apply exactly the existing Double Ratchet initial `root_ratchet` and
  `chain_step` formulas using the fresh sender DH-ratchet private key and
  recipient protected signed-prekey public key (receiver uses the inverse).
  Use the first message key to encrypt the 32-byte content key with
  ChaCha20-Poly1305 and independent random nonce; no second ratchet message
  or persisted ratchet state. No skip/cache or ordinary chain advancement.
- Wrap AAD uses ASCII `opencord-protected-wrap-v1\0` plus the exact canonical
  JSON serialization of {context,sender,prekey,ephemeral_public,
  ratchet_public,nonce}. Each wrap is bound to the exact signed prekey record,
  recipient account/device and message context. Payload AAD is ASCII
  `opencord-protected-payload-v1\0` plus the framed header described below.
- Decoded framing: 8-byte magic `OCPL061\x01`, 4-byte big-endian header length,
  canonical bounded JSON header, raw 64-byte sender Ed25519 signature, raw
  content ciphertext with 16-byte AEAD tag. Header fields are
  version=1, context, sender, payload_nonce, wraps. Each wrap includes
  prekey record, ephemeral_public, ratchet_public, nonce, wrapped_key (48
  bytes encoded as Base64). Header <=128 KiB, at most 32 device targets per
  account and at least one recipient target. No sender target for view-once.
  Signature input is ASCII `opencord-protected-envelope-signature-v1\0`
  plus magic/length/header bytes, then SHA256(raw content ciphertext).
  Header canonical serialization is checked and signature verified against a
  **trusted roster/pinned sender identity**, not an embedded key. Sender hint
  from parse is explicitly untrusted. All opaque container bytes are encoded
  **once** in standard padded Base64, prefixed with `ocp061:`.
- TTL plain text valid UTF-8 <=6500 chars and nonblank; view-once core accepts
  raw media bytes <=50 MiB, never double Base64 encodes media. Backend limits:
  TTL wire <=64 KiB, media wire <=72 MiB, decoded container <=52 MiB.
  Large device roster plus long text or media overhead can exceed wire limit;
  fail explicitly rather than truncate or weaken encryption.
- Secrets in this core are wrapped with existing zeroize dependency (already
  locked 1.9.2), and decrypted media reuses the decoded allocation instead of
  a second full plaintext copy. Temporary root/chain keys are zeroized. This
  is best-effort process memory hygiene, not a guarantee of erasing all
  compiler copies, OS swap or other components' buffers.

## Native read, replay and lifecycle integration (not implemented)

1. Construct the expected Context from authenticated backend lifecycle
   metadata (conversation/clientId/sender/recipient/kind/media/duration) and
   the trusted sender device identity. Use parse_for_kind with authenticated metadata to reject oversized wrong-kind payloads before decoding. Compare exact creation and expiry
   duration, current UTC server-derived clock, availability, deletion/consume
   status. Never accept access or claimed_here from a WebView/JS parameter;
   native task constructs them from authenticated HTTP results. A true
   claimed_here comes only from the successful one-view POST /claim response
   owned by that live native task. Require the exact signed sender/recipient
   and local device identity, authenticated header signature and AEAD tags.
2. Before one-view claim, query metadata to check current eligible device,
   trusted sender device key/signing/X25519 identity (pin or verified
   conversation roster), matching protected OTP ID and protected signed
   prekey public key for this device against the encrypted local vault.
   Missing/revoked/rotated/undecryptable-by-this-device should be unavailable
   before consuming, not silently fallback. A malicious/buggy sender can
   still send an invalid ciphertext; a valid claim is terminal even if
   later decryption or rendering fails.
3. For an authenticated first read use only the selected wrap; on success,
   in-memory OTP is retired. **Before releasing any plaintext or cached TTL
   key to the viewer, durably erase the private OTP in the account-scoped
   encrypted vault.** This must be serialized across native concurrent tasks
   and persisted atomically with any TTL key record. A failed parse,
   signature, context, expiry or AEAD check cannot consume a private OTP.
   Never store view-once content key, plaintext, decrypted preview, blob URL
   or persistent file after viewing. Reconcile terminal/expired/abandoned
   server reservations to retire remaining private OTPs.
4. TTL may retain only the content key in a separate account/device-scoped
   encrypted vault record with exact signed context, envelope digest and
   immutable expiry. Recheck authenticated metadata/state on resume or
   reconnect; erase key on terminal, expiry, logout/reset/device revoke and
   shared clear. Cached TTL key only opens the exact ciphertext, on that
   target device, while the message is live; never grants a view-once read.
   This pure core's TtlReadKey does not implement unscoped serialization.
5. The ordinary decrypted-message vault, ordinary history/outbox export,
   search, preview, OS notification, history-transfer and P2P cache must
   not receive protected plaintext or keys. Use dedicated encrypted
   ciphertext-only send retry storage (same immutable client_id,
   reservation and exact wire; never re-encrypt using an already reserved
   OTP after a request has been attempted).
6. Account epoch and session liveness must be checked before/after each
   async request/storage step, especially before yielding any plaintext.
   Viewer closes and wipes volatile buffers/URLs on close, terminal event,
   logout/account change, app suspension and timer expiry. Native media
   content metadata/MIME can be inside the encrypted raw payload and must
   be checked by viewer. No absolute protection against a modified recipient,
   OS recording, external camera or already-exported copies.
7. Actual endpoint/physical testing on both clients is mandatory. Pure
   cryptographic tests cannot prove private vault durability, correct
   reservation semantics, trusted sender preflight, screen/viewer cleanup,
   offline behavior or a real 90-second camera recording size.

## Proposed separate server migration / API design

This is a design, not an applied migration. Existing migration
20270109000000_message_lifecycle remains immutable after deployment.

Add a protected public prekey registry keyed by (device row, otp_id),
with unique (device row, OTP public bytes), immutable signed record,
publication deadline, optional reservation ID/time and lifecycle message ID.
No ordinary OTP rows, private keys or plaintext. Keep burned UUID/public
fingerprint tombstones so republish/retry cannot reissue an OTP, even under
a new ID for the same public key. Delete only on authorized device/account
deletion per existing ownership rules. Require signed public records;
protected SPK/OTP must be generated separately (reject equality with
currently known ordinary keys if visible), identity pair must match current
nonrevoked registered device under transaction lock. Bound batch sizes,
available per-device stock, per-user reservation rate and validity
(e.g. 64 current published OTPs, replenish below 16, publication <=7 days).
No fallback when recipient stock is exhausted, including offline recipients.

- POST /devices/protected-prekeys: device-bound authenticated current session,
  signed public prekey array; exact immutable retry is idempotent without
  clearing any reservation or republishing consumed/burned state. Reject
  changed record, duplicate key, wrong owner/account/key, invalid signature,
  over-limit/deadline. Never delete/reinsert a batch as ordinary prekeys do.
- POST /messages/lifecycle/reserve: same canonical client_id, exact
  conversation, kind/media/duration, recipient device keys and sender TTL
  keys, device_bindings as protected create. Require a registered sender
  session/device and exact conversation membership/friendship constraints.
  Lock eligible current device identities and available protected OTP rows;
  atomically reserve one unique fresh signed record per target (all or none),
  bound to sender account/device/public identity, recipient, conversation,
  client_id, mode/duration and exact target set. Return public-only records
  and reservation UUID/deadline (e.g. at most 15 minutes, not later than any
  signed publication deadline). Reservation retry with same client UUID and
  exact parameters returns the same still-valid reservation; changed target
  set/context or expired reservation fails. Burn expired/abandoned reserved
  OTPs; never assign to another client_id.
- Extend protected creation to require reservation UUID. Verify it and
  original sender/target key snapshots, kind, duration, context, exact
  device_bindings derived from the exact native Target list used for encryption; same transaction as lifecycle insertion links reservation
  and protected public records to canonical message ID. Idempotent existing
  client UUID response precedes re-reservation; retry exact sealed wire.
  If not yet sent and reservation expires or roster changes, explicitly
  discard it and use fresh client UUID, fresh OTPs and newly encrypted payload.
  Server cannot inspect ciphertext for cryptographic validity.
- POST /devices/protected-prekeys/status: device-bound private metadata only,
  known local protected OTP UUID statuses (available/reserved/linked/burned),
  reservation deadline and linked message ID/expiry/terminal state for this
  device. Enables safe local encrypted-private-key pruning; never expose
  another account/device's stock or raw public roster list unnecessarily.
  Keep private records only while eligible/linked and live. For offline
  retention bound use signed publication deadline + max 30-day content
  lifetime (create must precede reservation/publication deadline). Terminal
  lifecycle events and status reconciliation erase private OTPs and unused
  protected signed-prekey private material; retain public immutable tombstones.
- Extend protected metadata GET and state for the **current authenticated
  device only** to report selected protected OTP ID and protected signed-prekey
  public key (or unavailable). Include the authenticated sender's captured
  device_key and signing/X25519 public identity in lifecycle metadata; compare
  to an existing trusted pin/current authenticated roster before claim.
  This prevents consuming when the intended OTP has been lost, or the sender
  signing identity cannot be verified after device revocation/rotation.
  Do not list other device targets. Verify current device remains eligible
  inside the existing atomic claim transaction. No recipient plaintext in
  standard message history or ordinary attachment/gallery endpoints.

## Verification so far

Run `cargo test --locked --offline --lib protected_lifecycle` in src-tauri.
Synthetic tests cover multiple recipient devices plus sender TTL device,
mandatory OTP, TTL cached read scope/expiry, successful one-view claim only,
one-use retirement/replay rejection, tampered signatures/header/ciphertext,
wrong context/device/identity/OTP, non-contributory DH, stale signed prekeys,
exact X3DH formula/first ratchet domain separation, ordinary ratchet continuity,
and 50 MiB single-Base64 round trip. Real server reservations, protected
IPC/vault, device viewer and release are intentionally not implemented/tested.
This is a new protocol composition using established primitives, not an
independent security audit. It requires review and end-to-end testing before
production. Do not claim ordinary long-lived Double Ratchet post-compromise
security for these one-shot protected envelopes; their confidentiality
depends on authenticated keys, unique OTP use and actual private OTP erasure.

## Native IPC integration

The protected API uses the authenticated owner, current session/origin and exact installation UUID on every request. `protected_capabilities({ownerId})` provisions the separate immutable public OTP pool only after private encrypted persistence; `ready` is true only after actual server stock reconciliation. `GET /messages/conversations/{id}/protected-targets` identifies ready devices; reserve every ready recipient target and ready sender target for TTL, requiring current sender inclusion for TTL and at least one recipient. Excluded/unprovisioned devices receive only unavailable metadata. Captured sender identity is checked against the current authenticated conversation roster and existing ordinary identity pins before any claim; ordinary ratchet state is not changed.

- `protected_text_send({conversationId,content,ttlSeconds,clientId,ownerId})` returns ordinary safe placeholder plus lifecycle metadata (5s–30d). No protected plaintext is stored in ordinary history or outbox.
- `protected_media_send_bytes` receives raw IPC bytes with `x-opencord-conversation-id`, `x-opencord-owner-id`, `x-opencord-client-id`, `x-opencord-media-kind`, `x-opencord-media-mime`, and `x-opencord-duration-ms` for recordings. Bounds: photo 25 MiB, voice 8 MiB/10 min, video 50 MiB/90 s (small recorder duration tolerance). Supported MIME and magic bytes are checked; encrypted inner frame is u32 BE header length + JSON `{kind,mime,durationMs?}` + raw media. Raw claim response uses that same frame.
- `protected_message_metadata({conversationId,messageId,ownerId})` returns safe metadata/readiness only; no key, OTP, wire or plaintext. `protected_message_state({messageIds,ownerId})` returns lifecycle reconciliation, not proof of local opening readiness. `protected_text_open` and `protected_media_claim` accept the same identifiers as metadata; both require actual OS capture protection on the main window (Windows display affinity 0x11; Android actual FLAG_SECURE via separate plugin). Metadata is checked before access, and capture/owner again before release. TTL returns `{content,expiresAt}`; one-view first claims account-wide, then authenticates and retires local OTP durably before returning bytes. If interrupted after claim, the content remains consumed.
- Separate account/origin/device-scoped encrypted vault uses an authenticated storage slot; strict current file only, no old-backup restoration. Private OTPs are erased only on explicit terminal server status or after authenticated opening with successful durable save. TTL content keys may persist only in that dedicated encrypted vault while live; logout/session rotation, expiry/state reconciliation, delete and clear purge cached reads. Physical forensic erasure is not guaranteed. Unopened eligible private OTPs survive ordinary logout so later legitimate login can open still-live messages. Unknown/unmatched server OTP stock fails closed, not re-keyed or silently discarded.
- Transient upload errors retain the exact encrypted pending wire in a dedicated bounded vault, keyed to client UUID and plaintext digest; retry must use the same content and context. Terminal rejection atomically replaces pending ciphertext with a compact encrypted retired-ID marker and warns that delivery may already have occurred. Exact explicit retry uses the original sealed wire and server idempotent ACK until retirement. If four queued sends prevent a new send, expired reservations (deadline plus five-minute local grace) may be retired without retransmitting, but the triggering send stops with the same ambiguity warning. Missing indexed slots also retire, rather than reseal. A local clock jump may cause early local retirement, never a definitive non-delivery assertion or same-ID reseal; the user must check history before a fresh send. Marker inventory is bounded at 4096 per vault with fail-closed behavior, no silent recycling; the protected server reservation independently prevents old UUID reuse. This is not a plaintext scheduled/offline protected outbox: the caller must explicitly retry. No ordinary E2EE fallback.

Verification: Windows `cargo test --locked --offline --lib` passed 86/86, including actual filesystem strict-primary storage, protected pending matching, readiness-safe projection, 50 MiB binary media frame, one-view claim/OTP retirement, TTL/cache expiry and ordinary ratchet continuity. The matching backend separately passed actual disposable PostgreSQL lifecycle, OTP reservation and target-readiness tests. Native end-to-end account/device/capture integration remains a required gate. The viewer must still prevent unintended renderer copy/forward/autoplay, dispose volatile plaintext and object URLs, and explain OS capture protection cannot prevent external cameras or modified clients.