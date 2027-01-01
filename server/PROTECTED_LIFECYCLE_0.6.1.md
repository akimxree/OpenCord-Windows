# Protected direct messages — server wire contract (0.6.1)

This is the server lifecycle only. Native clients must supply authenticated
end-to-end encrypted containers, using a reviewed existing cryptographic
protocol; the server does not select, derive, sign, decrypt, or persist
plaintext keys. Communities are a separate peer-to-peer implementation. No
scheduled message delivery is implemented here.

## Dedicated protected prekeys and reservation (required)

All endpoints require the existing authenticated bearer session and exact direct
conversation membership. Protected operations require a registered nonrevoked device bound to the bearer session using x-opencord-device-id. Creation applies current friendship rules (explicit
block forbids all protected sends; one-view attachments additionally require an
accepted friendship, like ordinary attachment upload).

Protected prekeys are distinct from ordinary device_one_time_prekeys. They are
public-only signed records using the exact native binary signature framing:
ASCII opencord-protected-prekey-v1 followed by NUL, user UUID 16 bytes, device
UUID 16 bytes, Ed25519 public key 32 bytes, X25519 identity public 32 bytes,
protected signed-prekey public 32 bytes, OTP UUID 16 bytes, OTP public 32 bytes,
not_after_ms signed i64 big-endian. Signature is Ed25519, standard padded
canonical Base64. Every public record binds the current authenticated device:
`{"device":{"user_id":"uuid","device_key":"uuid","public_key":"base64","identity_key_public":"base64"},"signed_prekey_public":"base64","otp_id":"uuid","otp_public":"base64","not_after_ms":1234567890000,"signature":"base64"}`.
Public keys are exactly 32 decoded bytes, signature exactly 64 bytes.
No private key or ordinary OTP state is uploaded/changed.

* `POST /devices/protected-prekeys` JSON `{"prekeys":[record,...]}` returns
  200 `{"availableCount":n}`, private/no-store. Maximum batch and current
  available stock 64, at most 512 live records per device, compact immutable
  ID/public-hash capacity 250,000 records/device, public issuance deadline
  at most 7 days from server publication. Exact immutable publication retry
  is accepted without restoring availability. Changed record/same ID or same
  OTP public key/new ID is 409; malformed signature/identity or collisions
  with currently known ordinary keys are 400; quota/rate is 429.
* `POST /devices/protected-prekeys/status` JSON `{"otp_ids":["uuid",...]}`,
  up to 256 known IDs, empty list allowed. Returns 200
  `{"availableCount":n,"items":[{"otpId":"uuid","state":"available|reserved|linked|expired|burned|terminal|retired","notAfterMs":1234567890000,"reservedUntil":null,"messageId":null,"messageExpiresAt":null,"canErasePrivate":false}]}`.
  Only the caller's current authenticated device records are returned.
  **Only true on a returned item's canErasePrivate permits retirement**:
  omitted/unknown/busy IDs must not cause private key deletion. A linked
  unread valid message retains its private OTP despite publication and
  reservation deadlines. Status locks known rows with SKIP LOCKED and reads
  a fresh snapshot; public compaction also locks and rechecks, so a valid
  in-flight create cannot race with premature private erasure.
* `POST /messages/lifecycle/reserve` takes the exact protected create intent
  below, **minus payload and reservation_id**. On a new request 201, exact
  same account/device/client UUID/intent and still-valid reservation retry
  200: `{"reservationId":"uuid","expiresAt":"RFC3339","prekeys":[record,...]}`.
  Server authenticates the exact conversation, membership, friendship and
  current sender/target key identity; atomically reserves one distinct fresh
  OTP per target, all or none, for at most 15 minutes. A different target
  set/context, expired/burned/linked reservation, key rotation, or missing
  target stock returns 409 (invalid membership/bindings denied separately).
  No fallback. Reserved OTPs are never reassigned even after expiry.
  At most 32 pending reservations per sender and separate rate limits.
  Client encrypts using these exact returned signed records. Preserve the
  immutable ciphertext, logical client UUID and reservation ID for retry;
  never re-encrypt or reuse a reservation after a confirmed rejection.

* `GET /messages/conversations/{id}/protected-targets`: authenticated bound device, exact direct membership and no blocked relationship. Returns only an array of current encryption-capable roster `{userId,deviceKey,ready}` booleans (no stock counts or OTP records), ready when fresh protected stock can cover a new 15-minute reservation. Older/unprovisioned devices are false. Native intentionally selects all ready recipient devices and ready own TTL devices (current sender TTL mandatory, at least one recipient); recipient devices excluded from the target set display a safe unavailable placeholder. Reserve still rechecks bindings and stock atomically, no fallback.

## Create and fetch
* `POST /messages/lifecycle` JSON:
  `{"conversation_id":"uuid","client_id":"uuid","kind":"ttl","ttl_seconds":60,"recipient_device_keys":["uuid"],"sender_device_keys":["uuid"],"device_bindings":[...],"reservation_id":"uuid","payload":"ocp061:<base64>"}`
  or
  `{"conversation_id":"uuid","client_id":"uuid","kind":"view_once","media_kind":"photo|voice|video","recipient_device_keys":["uuid"],"device_bindings":[...],"reservation_id":"uuid","payload":"ocp061:<base64>"}`.
  Recipient device keys must be a nonempty unique list of up to 32 real, nonrevoked encryption-capable device_key UUIDs belonging to the recipient. Optional sender_device_keys is TTL-only (up to 32), for sender-side retrieval. One-view sender_device_keys must be omitted/empty. Required device_bindings is the exact union of recipient/sender targets (one element each: {"user_id":"uuid","device_key":"uuid","public_key":"canonical 32-byte Ed25519 public key base64","identity_key_public":"canonical 32-byte X25519 public key base64"}). Use the same keys from the authenticated conversation roster that the native encryption used. The server verifies each expected pair against the live locked device row before insertion. A changed identity returns 409 and no message; unknown/noneligible targets or malformed/missing/extra bindings return 400. Refetch roster and reconstruct the encrypted container on confirmed rejection. The server captures public signing and X25519 identities under each UUID; rotation under the same UUID or later revocation cannot consume previously encrypted content. A valid reservation_id from the exact intent is mandatory. The same transaction verifies current sender/target key bindings, locks the reserved public OTP rows, links the reservation to the new canonical message and stores the ciphertext. No reservation means no protected content. No additional request fields are accepted. Use a fresh unique client UUID
  per logical send; retry that same UUID with the same request after transport
  failure. A successful new send returns 201, a successful retry returns 200
  with the existing message (possibly terminal), not a duplicate.
* `GET /messages/{id}/lifecycle` returns the following response:
  `{"messageId":"uuid","conversationId":"uuid","senderId":"uuid","clientId":"uuid","deletedAt":null,"availableOnDevice":false,"senderDevice":null,"protectedOtpId":null,"protectedSignedPrekeyPublic":null,"messageLifecycle":{"kind":"ttl|view_once","expiresAt":"RFC3339 UTC","consumedAt":null,"mediaKind":null},"payload":null}`.
  For a live TTL text only, authenticated visible sender/recipient members may
  receive the opaque payload only if their current session-bound device matches an originally captured key identity. Unlisted/rotated devices receive metadata with availableOnDevice=false and payload=null. A live eligible target gets only its protectedOtpId and protectedSignedPrekeyPublic plus senderDevice (nested public identity tuple in snake_case, captured from sender authenticated session). Native must verify local protected private OTP/SPK availability and trusted/pinned sender identity before claim; no other target roster is disclosed. For one-view media, this endpoint never returns
  the payload, including to the sender. Expired/deleted messages return no
  payload and a terminal deletedAt. Missing, foreign or personally cleared
  messages return 404. HTTP successful responses are private, no-store.
* `POST /messages/{id}/claim`, empty body: authorized recipient account only.
  Returns the same response shape, with payload, captured sender/claimant target metadata and terminal consumedAt /
  deletedAt. A single database transaction locks the message, erases stored
  payload and tombstones the canonical row **before** sending bytes. A prior
  claim/deletion/expiry returns 409. Sender, outsiders, unlisted/rotated devices or cleared members
  return 404; revoked/mismatched session-device authentication returns 401; blocked relationship returns 403. Simultaneous claims from
  different recipient sessions/processes have at most one successful result.
  The viewer must keep returned ciphertext/plaintext in volatile memory only.
  A lost HTTP response, crash or failed decryption after the claim commits
  means the content is consumed; never promise a second view.
* `POST /messages/lifecycle/state`, JSON `{"message_ids":["uuid",...]}`, at most
  200 known cached IDs. Returns a list of binding IDs, lifecycle metadata and
  deletedAt, without payload. Eligible-device metadata uses the same optional senderDevice/protectedOtpId/protectedSignedPrekeyPublic fields; terminal/unavailable entries omit content and return null for those fields. Foreign, missing and personally cleared IDs are
  omitted. Clients must purge omitted known protected IDs, and apply terminal
  state monotonically even if a stale in-flight create/metadata response
  arrives later. Call after reconnect/resume, and before reusing a cached
  protected message. Do not retain protected plaintext for offline viewing.

## Bounds

TTL starts at the **actual server-clock insertion timestamp**, not delivery,
read, local scheduling or the time the client began composing. Bounds:
5–2,592,000 seconds (30 days). One-view content has a maximum unread lifetime
of 30 days; unread expiration is terminal without consumedAt.

Transport must be `ocp061:` followed by canonical padded standard Base64 of an
opaque ciphertext container (minimum 32 decoded bytes). Server validates
format/limits in fixed-size chunks; it cannot tell cryptographic ciphertext
from base64-encoded plaintext, so native encryption must fail closed. TTL
encoded payload is at most 64 KiB including prefix (~48 KiB decoded). One-view
payload at most 72 MiB encoded including prefix, and at most 52 MiB decoded
including encryption framing. This accommodates a 50 MiB media recording
only if its actual encrypted container fits. Outer JSON body limit is 73 MiB.
Normal attachment limits are unchanged.

Each author may retain at most 128 MiB of encoded live protected bytes and
1,000 live rows, serialized by an author quota lock in the transaction; the
existing upload limiter also applies. One large protected create or claim
request per running server process may enter body parsing/response streaming
at a time; authenticated requests arriving while busy return 429 with
Retry-After. This is separate from ordinary messages, attachment uploads and
metadata/status queries. Native retries must preserve logical send id; a
claim that actually committed remains non-replayable.

## History, cleanup and old clients

Canonical message rows contain only a static safe compatibility placeholder:
`[OpenCord 0.6.1 protected message]`. Ordinary history/direct/inbox/preview/WS
DTOs add optional `messageLifecycle` and `clientId` for protected messages only;
these DTOs never include encrypted containers. Standard attachment tables,
list/gallery/download and ordinary reply targets/edit/pin may never expose or
replace protected content. Native clients must also exclude protected content
from reply/forward/share/export/gallery, search, preview, OS notification,
persistent local history, decrypted plaintext vault, history transfer and
crash logs. Older clients only receive the placeholder. The normal message
receipt mechanism remains intact.

Creation atomically adds message, lifecycle row and recipient receipt; hidden
chat restoration uses normal send semantics. A successful claim or timed
expiry emits the existing message.deleted event to both account members; the
message includes terminal lifecycle metadata. Shared clear or the existing
sender deletion transaction nulls protected payload through a DB trigger.
Personal clear denies that member further retrieval. Offline expiration is
enforced at access time even if the worker has not run. The server worker runs
every two seconds, with small SKIP LOCKED batches; after restart it catches up
and emits terminal events. Captured device snapshots are removed on terminal deletion. Public protected OTP records compact after terminal/expiry, while immutable ID/public hashes are retained to prevent reuse. Ordinary send/edit reject the reserved ocp061 wire prefix; normal E2EE messages and ordinary OTP operations are unchanged. Database tombstones and the state endpoint provide
authoritative reconciliation if an event is lost or there are multiple instances.

Deleting server rows/bytes does not instantly overwrite PostgreSQL MVCC pages,
WAL, backups, user exports, screen recordings or copies acquired outside the
trusted client. No one-view protocol can prevent a modified recipient client
or an external camera from copying what was legitimately displayed. Do not
market this as irreversible deletion from every copy.

## Local verification

`cargo test --locked --offline` runs pure validation and compiles the ignored
integration test. For a separate, disposable PostgreSQL instance only, set
DATABASE_URL to its temporary database admin and run:

```powershell
cargo test --locked --test protected_lifecycle -- --ignored --nocapture
```

SQLx creates a separate _sqlx_test_ database, applies all migrations, asserts
the disposable name before seeding, and uses synthetic users/sessions only.
It tests real Axum routes, recipient-account competing claims across independent
server state, protected request admission, no-store, history/preview/gallery,
signed registration, immutable publication/dedup, cross-conversation reservation race, all-or-none recovery, burned deadline, busy-status/compaction guard, stock quota, linked OTP retention, idempotency, sender/outsider denial, roster rotation between encryption and create (no partial message), new/unlisted/revoked/rotated devices and mismatched session headers, reconnect, expiry before worker, worker
cleanup, normal deletion and personal/shared clear. Do not run against
production, a shared database cluster, real accounts or real credentials.
