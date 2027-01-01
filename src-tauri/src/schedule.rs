//! Durable, installation-local scheduled text queue. This module never sends
//! messages; a caller must use an authenticated transport, retaining clientId
//! across retries and acknowledging only a confirmed delivery.
use super::{current_cache_session, verify_cache_session, storage, AccountCacheSession, E2EE_SESSION_SERIAL};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use tauri::AppHandle;
use uuid::Uuid;

const SLOT_KIND: &str = "scheduled-messages-v1";
const MAX_ROWS: usize = 100;
const MAX_BYTES: usize = 5 * 1024 * 1024;
const MAX_TS: i64 = 253_402_300_799_999; // UTC year 9999; exact JS integer
const MAX_REVISION: u64 = 9_007_199_254_740_991;
const LEASE_MS: i64 = 120_000;
const MINUTE: i64 = 60_000;
const MAX_INTERVAL_MINUTES: u32 = 30 * 24 * 60;
const MAX_BACKOFF_MS: i64 = 15 * MINUTE;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub(crate) enum ScheduleTarget {
    Direct { conversation_id: Uuid },
    Community { room_id: String, channel_id: Option<String> },
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ScheduleDraft {
    target: ScheduleTarget,
    #[serde(default)]
    target_label: Option<String>,
    text: String,
    due_at: i64,
    interval_minutes: Option<u32>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ScheduleState { Active, Paused, Cancelled, Completed }

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Occurrence {
    client_id: Uuid,
    due_at: i64,
    attempt: u32,
    retry_at: i64,
    lease_until: Option<i64>,
    claim_id: Option<Uuid>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ScheduledMessage {
    id: Uuid,
    revision: u64,
    target: ScheduleTarget,
    #[serde(default)]
    target_label: Option<String>,
    text: String,
    interval_minutes: Option<u32>,
    next_due_at: Option<i64>,
    state: ScheduleState,
    occurrence: Option<Occurrence>,
    last_sent_at: Option<i64>,
    last_sent_client_id: Option<Uuid>,
    last_sent_claim_id: Option<Uuid>,
    last_error: Option<String>,
    created_at: i64,
    updated_at: i64,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Queue { v: u8, rows: Vec<ScheduledMessage> }
impl Default for Queue { fn default() -> Self { Self { v: 1, rows: Vec::new() } } }

fn now_ms() -> i64 { (time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000) as i64 }
fn valid_ts(value: i64) -> bool { (0..=MAX_TS).contains(&value) }
fn valid_uuid(id: Uuid) -> bool { !id.is_nil() }
fn valid_channel(value: &str) -> bool {
    !value.is_empty() && value.len() <= 128 &&
        value.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}
fn valid_target(target: &ScheduleTarget) -> bool {
    match target {
        ScheduleTarget::Direct { conversation_id } => valid_uuid(*conversation_id),
        ScheduleTarget::Community { room_id, channel_id } =>
            room_id.len() == 24 && room_id.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                && channel_id.as_deref().is_none_or(valid_channel),
    }
}
fn valid_text(target: &ScheduleTarget, text: &str) -> bool {
    let cap = match target { ScheduleTarget::Direct { .. } => 10_000, ScheduleTarget::Community { .. } => 4_000 };
    // These are plain text drafts, not internal authenticated control envelopes.
    !text.trim().is_empty() && text.chars().count() <= cap && text.len() <= cap * 4
        && !text.trim_start().starts_with("OCP2P-CTRL1:")
        && !text.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
}
fn valid_label(value: Option<&str>) -> bool { value.is_none_or(|v| !v.trim().is_empty() && v.chars().count()<=128 && v.len()<=512 && !v.chars().any(char::is_control)) }
fn valid_interval(value: Option<u32>) -> bool { value.is_none_or(|i|(1..=MAX_INTERVAL_MINUTES).contains(&i)) }
fn checked_draft(draft: &ScheduleDraft, now: i64) -> Result<(), String> {
    if !valid_target(&draft.target) || !valid_text(&draft.target, &draft.text) || !valid_interval(draft.interval_minutes) || !valid_label(draft.target_label.as_deref()) {
        return Err("Invalid scheduled message target, text or interval.".into());
    }
    // A due time may pass between opening the editor and committing. Reject
    // dates clearly in the past; the exact boundary is still claimable.
    if !valid_ts(draft.due_at) || draft.due_at < now { return Err("Choose a scheduled time in the future.".into()); }
    Ok(())
}
fn valid_error(error: &str) -> bool {
    !error.trim().is_empty() && error.len() <= 256 && !error.chars().any(char::is_control)
}
fn validate_queue(q: &Queue) -> Result<(), String> {
    let mut ids = HashSet::new();
    let mut occurrences = HashSet::new();
    if q.v != 1 || q.rows.len() > MAX_ROWS { return Err("Invalid scheduled message queue.".into()); }
    for row in &q.rows {
        let terminal = matches!(row.state, ScheduleState::Cancelled | ScheduleState::Completed);
        if !valid_uuid(row.id) || !ids.insert(row.id) || !(1..=MAX_REVISION).contains(&row.revision)
            || !valid_target(&row.target) || !valid_text(&row.target, &row.text) || !valid_interval(row.interval_minutes) || !valid_label(row.target_label.as_deref())
            || !valid_ts(row.created_at) || !valid_ts(row.updated_at)
            || row.next_due_at.is_some_and(|t|!valid_ts(t)) || terminal != row.next_due_at.is_none()
            || row.last_sent_at.is_some_and(|t|!valid_ts(t))
            || row.last_sent_at.is_some() != row.last_sent_client_id.is_some()
            || row.last_sent_at.is_some() != row.last_sent_claim_id.is_some()
            || row.last_sent_client_id.is_some_and(|id|!valid_uuid(id) || !occurrences.insert(id))
            || row.last_sent_claim_id.is_some_and(|id|!valid_uuid(id))
            || row.last_error.as_deref().is_some_and(|e|!valid_error(e))
            || (row.state == ScheduleState::Completed && row.occurrence.is_some()) {
            return Err("Invalid encrypted scheduled message record.".into());
        }
        if let Some(o) = &row.occurrence {
            if !valid_uuid(o.client_id) || !occurrences.insert(o.client_id) || !valid_ts(o.due_at)
                || !valid_ts(o.retry_at) || o.attempt == 0 || o.lease_until.is_some() != o.claim_id.is_some()
                || o.lease_until.is_some_and(|t|!valid_ts(t))
                || o.claim_id.is_some_and(|id|!valid_uuid(id))
                || (!terminal && row.next_due_at != Some(o.due_at))
                || (row.state != ScheduleState::Active && o.lease_until.is_some()) {
                return Err("Invalid encrypted scheduled occurrence.".into());
            }
        }
    }
    Ok(())
}
fn revision(row: &ScheduledMessage, expected: u64) -> Result<(), String> {
    if row.revision != expected { return Err("Scheduled message changed; refresh it and try again.".into()); }
    Ok(())
}
fn bump(row: &mut ScheduledMessage, now: i64) -> Result<(), String> {
    row.revision = row.revision.checked_add(1).filter(|r|*r<=MAX_REVISION)
        .ok_or("Scheduled message revision exhausted.")?;
    row.updated_at = now;
    Ok(())
}
fn live_lease(row: &ScheduledMessage, now: i64) -> bool {
    row.occurrence.as_ref().and_then(|o|o.lease_until).is_some_and(|until|now < until)
}
fn ensure_not_live(row: &ScheduledMessage, now: i64) -> Result<(), String> {
    if live_lease(row, now) { return Err("A send attempt is in progress; wait for its result before modifying it.".into()); }
    Ok(())
}
fn next_due(due: i64, interval_minutes: u32, now: i64) -> Option<i64> {
    let period = i64::from(interval_minutes).checked_mul(MINUTE)?;
    if period == 0 { return None; }
    // Anchor to the scheduled occurrence, rather than send completion. Skip
    // all missed periods in constant time; never emit a catch-up burst.
    let elapsed = now.saturating_sub(due).max(0);
    let periods = (elapsed / period).checked_add(1)?;
    due.checked_add(period.checked_mul(periods)?).filter(|v|valid_ts(*v))
}
fn backoff(attempt: u32) -> i64 {
    (5_000_i64 << attempt.saturating_sub(1).min(8)).min(MAX_BACKOFF_MS)
}

impl Queue {
    fn row_mut(&mut self, id: Uuid) -> Result<&mut ScheduledMessage, String> {
        self.rows.iter_mut().find(|r|r.id==id).ok_or("Scheduled message not found.".into())
    }
    fn create(&mut self, draft: ScheduleDraft, now: i64) -> Result<ScheduledMessage, String> {
        checked_draft(&draft, now)?;
        if self.rows.len() >= MAX_ROWS { return Err("Scheduled message limit reached (100).".into()); }
        let row = ScheduledMessage {
            id: Uuid::new_v4(), revision: 1, target: draft.target, target_label: draft.target_label.map(|v|v.trim().to_owned()), text: draft.text.trim().to_owned(),
            interval_minutes: draft.interval_minutes, next_due_at: Some(draft.due_at), state: ScheduleState::Active,
            occurrence: None, last_sent_at: None, last_sent_client_id: None, last_sent_claim_id: None,
            last_error: None, created_at: now, updated_at: now,
        };
        self.rows.push(row.clone()); Ok(row)
    }
    fn update(&mut self, id: Uuid, expected: u64, draft: ScheduleDraft, now: i64) -> Result<ScheduledMessage, String> {
        checked_draft(&draft, now)?;
        let row = self.row_mut(id)?;
        revision(row, expected)?; ensure_not_live(row, now)?;
        if !matches!(row.state, ScheduleState::Active | ScheduleState::Paused) || row.occurrence.is_some() {
            return Err("Cannot edit a finished or unresolved send. Cancel it and create a new scheduled message if needed.".into());
        }
        bump(row, now)?;
        row.target = draft.target; row.target_label = draft.target_label.map(|v|v.trim().to_owned()); row.text = draft.text.trim().to_owned();
        row.interval_minutes = draft.interval_minutes; row.next_due_at = Some(draft.due_at);
        row.last_error = None; Ok(row.clone())
    }
    fn set_state(&mut self, id: Uuid, expected: u64, state: ScheduleState, now: i64) -> Result<ScheduledMessage, String> {
        let row = self.row_mut(id)?;
        revision(row, expected)?;
        if state == ScheduleState::Completed { return Err("Only a confirmed send completes an occurrence.".into()); }
        if row.state == state { return Ok(row.clone()); }
        if matches!(row.state, ScheduleState::Completed | ScheduleState::Cancelled) {
            return Err("Finished scheduled messages cannot be restarted.".into());
        }
        ensure_not_live(row, now)?;
        bump(row, now)?;
        if let Some(o) = row.occurrence.as_mut() {
            // Previous outcome may be unknown after an expired lease. Keep
            // clientId and due time on pause/cancel and expose the uncertainty.
            o.lease_until = None; o.claim_id = None;
            row.last_error = Some("Previous send outcome is unconfirmed; it may already have been delivered.".into());
        }
        row.state = state;
        if state == ScheduleState::Cancelled { row.next_due_at = None; }
        Ok(row.clone())
    }
    fn delete(&mut self, id: Uuid, expected: u64, now: i64) -> Result<(), String> {
        let index = self.rows.iter().position(|r|r.id==id).ok_or("Scheduled message not found.")?;
        let row = &self.rows[index];
        revision(row, expected)?; ensure_not_live(row, now)?;
        if row.occurrence.is_some() && row.state != ScheduleState::Cancelled {
            return Err("Send outcome unconfirmed. Cancel the scheduled message explicitly before deleting it.".into());
        }
        self.rows.remove(index); Ok(())
    }
    fn claim_due(&mut self, now: i64, direct_online: bool, community_room_id: Option<&str>) -> Result<Option<ScheduledMessage>, String> {
        let selected = self.rows.iter().enumerate().filter_map(|(i,row)| {
            if row.state != ScheduleState::Active || live_lease(row,now) { return None; }
            let eligible_target = match &row.target {
                ScheduleTarget::Direct { .. } => direct_online,
                ScheduleTarget::Community { room_id, .. } => community_room_id == Some(room_id.as_str()),
            };
            if !eligible_target { return None; }
            let due = row.next_due_at?;
            let eligible = row.occurrence.as_ref().map_or(due, |o|o.retry_at.max(due));
            (eligible <= now).then_some((eligible,due,row.id,i))
        }).min().map(|(_,_,_,i)|i);
        let Some(index) = selected else { return Ok(None); };
        let row = &mut self.rows[index];
        let lease = now.checked_add(LEASE_MS).filter(|t|valid_ts(*t)).ok_or("Invalid current schedule time.")?;
        bump(row, now)?;
        let due = row.next_due_at.ok_or("Scheduled due time missing.")?;
        let was_unresolved = row.occurrence.is_some();
        let o = row.occurrence.get_or_insert_with(|| Occurrence {
            client_id: Uuid::new_v4(), due_at: due, attempt: 0,
            retry_at: due, lease_until: None, claim_id: None,
        });
        o.attempt = o.attempt.saturating_add(1);
        o.lease_until = Some(lease); o.claim_id = Some(Uuid::new_v4());
        if was_unresolved { row.last_error = Some("Retrying an unconfirmed send with the same message identifier.".into()); }
        Ok(Some(row.clone()))
    }
    fn check_claim(row: &ScheduledMessage, expected: u64, client_id: Uuid, claim_id: Uuid) -> Result<(), String> {
        revision(row, expected)?;
        if row.state != ScheduleState::Active || !row.occurrence.as_ref()
            .is_some_and(|o|o.client_id==client_id && o.claim_id==Some(claim_id) && o.lease_until.is_some()) {
            return Err("Scheduled send claim is no longer current.".into());
        }
        Ok(())
    }
    fn mark_sent(&mut self, id: Uuid, expected: u64, client_id: Uuid, claim_id: Uuid, now: i64) -> Result<ScheduledMessage, String> {
        let row = self.row_mut(id)?;
        // Retrying an acknowledgement after its response was lost must not
        // advance a recurring schedule twice.
        if row.last_sent_client_id == Some(client_id) && row.last_sent_claim_id == Some(claim_id) { return Ok(row.clone()); }
        Self::check_claim(row, expected, client_id, claim_id)?;
        let due = row.occurrence.as_ref().unwrap().due_at;
        bump(row, now)?;
        row.last_sent_at = Some(now); row.last_sent_client_id = Some(client_id); row.last_sent_claim_id = Some(claim_id);
        row.last_error = None; row.occurrence = None;
        row.next_due_at = row.interval_minutes.and_then(|interval|next_due(due,interval,now));
        if row.next_due_at.is_none() { row.state = ScheduleState::Completed; }
        Ok(row.clone())
    }
    fn mark_failed(&mut self, id: Uuid, expected: u64, client_id: Uuid, claim_id: Uuid, error: String, now: i64) -> Result<ScheduledMessage, String> {
        if !valid_error(&error) { return Err("Invalid scheduled send error.".into()); }
        let row = self.row_mut(id)?;
        Self::check_claim(row, expected, client_id, claim_id)?;
        let delay = backoff(row.occurrence.as_ref().unwrap().attempt);
        let retry = now.checked_add(delay).filter(|t|valid_ts(*t)).ok_or("Invalid retry time.")?;
        bump(row, now)?;
        let o = row.occurrence.as_mut().unwrap();
        o.retry_at = retry; o.lease_until = None; o.claim_id = None;
        // Never persist the caller-provided error (which could contain private text or credentials).
        row.last_error = Some("Send not confirmed. Retrying with the same message identifier.".into());
        Ok(row.clone())
    }
}

// One lock covers account verification, encrypted load, mutation and durable
// save. The OS file lock additionally serializes independent app processes.
// Slot names include canonical origin/account; the installation-local app
// data and credential-store AEAD key provide persistent installation scope.
async fn transact<T>(app: AppHandle, account_id: String, mutate: bool, f: impl FnOnce(&mut Queue, i64) -> Result<T,String>) -> Result<T,String> {
    if account_id.is_empty() || account_id.len() > 128 { return Err("Invalid scheduled message account.".into()); }
    let scope: AccountCacheSession = current_cache_session(Some(&account_id))?;
    let _guard = E2EE_SESSION_SERIAL.get_or_init(||tokio::sync::Mutex::new(())).lock().await;
    verify_cache_session(&scope)?;
    let slot = scope.file(SLOT_KIND)?;
    let _file = storage::lock_schedule_slot(&app, &slot)?;
    let mut q = storage::load_schedule_json::<Queue>(&app,&slot,MAX_BYTES).await?.unwrap_or_default();
    validate_queue(&q)?;
    let now = now_ms();
    if !valid_ts(now) { return Err("Invalid system clock for scheduled messages.".into()); }
    let before = if mutate { Some(q.rows.clone()) } else { None };
    let result = f(&mut q, now)?;
    verify_cache_session(&scope)?;
    if before.as_ref().is_some_and(|rows|rows!=&q.rows) {
        validate_queue(&q)?;
        storage::save_schedule_json(&app,&slot,MAX_BYTES,&q).await?;
    }
    verify_cache_session(&scope)?;
    Ok(result)
}
#[tauri::command]
pub(crate) async fn scheduled_list(app: AppHandle, account_id: String) -> Result<Vec<ScheduledMessage>,String> {
    transact(app,account_id,false,|q,_|Ok(q.rows.clone())).await
}
#[tauri::command]
pub(crate) async fn scheduled_create(app: AppHandle, account_id: String, draft: ScheduleDraft) -> Result<ScheduledMessage,String> {
    transact(app,account_id,true,|q,now|q.create(draft,now)).await
}
#[tauri::command]
pub(crate) async fn scheduled_update(app: AppHandle, account_id: String, id: Uuid, expected_revision: u64, draft: ScheduleDraft) -> Result<ScheduledMessage,String> {
    transact(app,account_id,true,|q,now|q.update(id,expected_revision,draft,now)).await
}
#[tauri::command]
pub(crate) async fn scheduled_set_state(app: AppHandle, account_id: String, id: Uuid, expected_revision: u64, state: ScheduleState) -> Result<ScheduledMessage,String> {
    transact(app,account_id,true,|q,now|q.set_state(id,expected_revision,state,now)).await
}
#[tauri::command]
pub(crate) async fn scheduled_delete(app: AppHandle, account_id: String, id: Uuid, expected_revision: u64) -> Result<(),String> {
    transact(app,account_id,true,|q,now|q.delete(id,expected_revision,now)).await
}
#[tauri::command]
pub(crate) async fn scheduled_claim_due(app: AppHandle, account_id: String, direct_online: Option<bool>, community_room_id: Option<String>) -> Result<Option<ScheduledMessage>,String> {
    transact(app,account_id,true,|q,now|q.claim_due(now,direct_online.unwrap_or(true),community_room_id.as_deref())).await
}
#[tauri::command]
pub(crate) async fn scheduled_mark_sent(app: AppHandle, account_id: String, id: Uuid, expected_revision: u64, client_id: Uuid, claim_id: Uuid) -> Result<ScheduledMessage,String> {
    transact(app,account_id,true,|q,now|q.mark_sent(id,expected_revision,client_id,claim_id,now)).await
}
#[tauri::command]
pub(crate) async fn scheduled_mark_failed(app: AppHandle, account_id: String, id: Uuid, expected_revision: u64, client_id: Uuid, claim_id: Uuid, error: String) -> Result<ScheduledMessage,String> {
    transact(app,account_id,true,|q,now|q.mark_failed(id,expected_revision,client_id,claim_id,error,now)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    const T: i64 = 1_800_000_000_000;
    fn draft(due_at:i64, interval_minutes:Option<u32>)->ScheduleDraft {
        ScheduleDraft{target:ScheduleTarget::Direct{conversation_id:Uuid::new_v4()},target_label:Some("Synthetic recipient".into()),text:"synthetic text".into(),due_at,interval_minutes}
    }
    fn claim(row:&ScheduledMessage)->(Uuid,Uuid) {
        let o=row.occurrence.as_ref().unwrap(); (o.client_id,o.claim_id.unwrap())
    }
    #[test]
    fn schedule_due_boundary_persisted_retry_and_stale_ack() {
        let mut q=Queue::default();
        let initial=q.create(draft(T+100,None),T).unwrap();
        assert_eq!(q.claim_due(T+99,true,None).unwrap(),None);
        let first=q.claim_due(T+100,true,None).unwrap().unwrap();
        let (client,claim1)=claim(&first);
        assert!(first.revision>initial.revision);
        assert_eq!(q.claim_due(T+101,true,None).unwrap(),None);
        // Model reopening the application from its exact serialized state.
        let mut restarted:Queue=serde_json::from_slice(&serde_json::to_vec(&q).unwrap()).unwrap();
        validate_queue(&restarted).unwrap();
        assert_eq!(restarted.claim_due(T+100+LEASE_MS-1,true,None).unwrap(),None);
        let second=restarted.claim_due(T+100+LEASE_MS,true,None).unwrap().unwrap();
        let (same,claim2)=claim(&second);
        assert_eq!(same,client); assert_ne!(claim1,claim2);
        assert_eq!(second.occurrence.as_ref().unwrap().due_at,T+100);
        assert!(restarted.mark_sent(first.id,first.revision,client,claim1,T+200_000).is_err());
        let done=restarted.mark_sent(second.id,second.revision,client,claim2,T+200_000).unwrap();
        assert_eq!(done.state,ScheduleState::Completed);
        assert_eq!(done.next_due_at,None);assert!(done.occurrence.is_none());
        assert_eq!(restarted.mark_sent(second.id,second.revision,client,claim2,T+210_000).unwrap(),done);
        assert_eq!(restarted.claim_due(T+300_000,true,None).unwrap(),None);
        validate_queue(&restarted).unwrap();
    }
    #[test]
    fn schedule_recurring_skips_missed_slots_and_retry_has_backoff() {
        let mut q=Queue::default();
        q.create(draft(T,Some(1)),T).unwrap();
        let first=q.claim_due(T,true,None).unwrap().unwrap();
        let (client,claim_id)=claim(&first);
        let failed=q.mark_failed(first.id,first.revision,client,claim_id,"Network unavailable".into(),T+1).unwrap();
        assert_eq!(failed.occurrence.as_ref().unwrap().retry_at,T+5_001);
        assert_ne!(failed.last_error.as_deref(),Some("Network unavailable"));
        assert_eq!(q.claim_due(T+5_000,true,None).unwrap(),None);
        let retry=q.claim_due(T+5_001,true,None).unwrap().unwrap();
        let (same,lease)=claim(&retry); assert_eq!(same,client);
        let finished=q.mark_sent(retry.id,retry.revision,same,lease,T+11*MINUTE+10_000).unwrap();
        assert_eq!(finished.next_due_at,Some(T+12*MINUTE)); assert_eq!(finished.state,ScheduleState::Active);
        assert_eq!(q.claim_due(T+12*MINUTE-1,true,None).unwrap(),None);
        let new=q.claim_due(T+12*MINUTE,true,None).unwrap().unwrap();
        assert_ne!(claim(&new).0,client);
        assert_eq!(backoff(u32::MAX),MAX_BACKOFF_MS);
        assert_eq!(next_due(MAX_TS-1,1,MAX_TS),None);
        assert_eq!(next_due(T,MAX_INTERVAL_MINUTES,T),Some(T+i64::from(MAX_INTERVAL_MINUTES)*MINUTE));
        validate_queue(&q).unwrap();
    }
    #[test]
    fn schedule_cancel_pause_edit_and_claim_races_are_explicit() {
        let mut q=Queue::default();
        let row=q.create(draft(T,None),T).unwrap();
        let paused=q.set_state(row.id,row.revision,ScheduleState::Paused,T).unwrap();
        assert_eq!(q.claim_due(T,true,None).unwrap(),None);
        assert!(q.update(row.id,row.revision,draft(T,Some(2)),T).is_err());
        let edited=q.update(row.id,paused.revision,draft(T,Some(2)),T).unwrap();
        let active=q.set_state(row.id,edited.revision,ScheduleState::Active,T).unwrap();
        let sending=q.claim_due(T,true,None).unwrap().unwrap();
        let (client,claim_id)=claim(&sending);
        assert!(q.delete(row.id,sending.revision,T+1).is_err());
        assert!(q.set_state(row.id,sending.revision,ScheduleState::Cancelled,T+1).is_err());
        assert!(q.update(row.id,sending.revision,draft(T+1,None),T+1).is_err());
        assert!(q.set_state(row.id,active.revision,ScheduleState::Paused,T+1).is_err());
        assert!(q.mark_sent(row.id,sending.revision,client,Uuid::new_v4(),T+1).is_err());
        let paused_uncertain=q.set_state(row.id,sending.revision,ScheduleState::Paused,T+LEASE_MS).unwrap();
        assert!(paused_uncertain.last_error.as_ref().unwrap().contains("may already have been delivered"));
        assert_eq!(paused_uncertain.occurrence.as_ref().unwrap().client_id,client);
        assert!(q.update(row.id,paused_uncertain.revision,draft(T+LEASE_MS,None),T+LEASE_MS).is_err());
        assert!(q.mark_sent(row.id,sending.revision,client,claim_id,T+LEASE_MS).is_err());
        assert!(q.delete(row.id,paused_uncertain.revision,T+LEASE_MS).is_err());
        let cancelled=q.set_state(row.id,paused_uncertain.revision,ScheduleState::Cancelled,T+LEASE_MS).unwrap();
        assert_eq!(q.claim_due(T+2*LEASE_MS,true,None).unwrap(),None);
        assert!(q.set_state(row.id,cancelled.revision,ScheduleState::Active,T+LEASE_MS).is_err());
        validate_queue(&q).unwrap();
        q.delete(row.id,cancelled.revision,T+LEASE_MS).unwrap();
        assert!(q.rows.is_empty());
    }
    #[test]
    fn schedule_validates_target_text_interval_max_and_wire_shape() {
        let mut q=Queue::default();
        let mut d=draft(T,None);
        d.interval_minutes=Some(0);assert!(q.create(d.clone(),T).is_err());
        d.interval_minutes=Some(MAX_INTERVAL_MINUTES+1);assert!(q.create(d.clone(),T).is_err());
        d.interval_minutes=None;d.due_at=T-1;assert!(q.create(d.clone(),T).is_err());
        d.due_at=T;d.text=" ".into();assert!(q.create(d.clone(),T).is_err());
        d.text="OCP2P-CTRL1:bad".into();assert!(q.create(d.clone(),T).is_err());
        d.text="x".repeat(10_001);assert!(q.create(d.clone(),T).is_err());
        d.text="hello".into();d.target=ScheduleTarget::Direct{conversation_id:Uuid::nil()};
        assert!(q.create(d.clone(),T).is_err());
        d.target=ScheduleTarget::Community{room_id:"not-a-room".into(),channel_id:None};assert!(q.create(d.clone(),T).is_err());
        d.target=ScheduleTarget::Community{room_id:"a".repeat(24),channel_id:Some("../bad".into())};assert!(q.create(d.clone(),T).is_err());
        d.target=ScheduleTarget::Community{room_id:"a".repeat(24),channel_id:None};
        d.text="x".repeat(4_001);assert!(q.create(d.clone(),T).is_err());
        d.text="synthetic".into();
        let row=q.create(d,T).unwrap();
        let json=serde_json::to_value(&row).unwrap();
        assert_eq!(json["target"]["kind"],"community");assert_eq!(json["target"]["roomId"],"a".repeat(24));
        assert!(json["target"]["channelId"].is_null());assert_eq!(json["nextDueAt"],T);
        for _ in 1..MAX_ROWS {q.create(draft(T,None),T).unwrap();}
        assert!(q.create(draft(T,None),T).is_err());validate_queue(&q).unwrap();
        let duplicate=q.rows[0].clone();q.rows[1]=duplicate;assert!(validate_queue(&q).is_err());
    }
    #[test]
    fn schedule_connectivity_filter_and_account_scope() {
        let mut q=Queue::default();
        let mut d=draft(T,None);
        d.target=ScheduleTarget::Community{room_id:"b".repeat(24),channel_id:None};
        let room=q.create(d,T).unwrap();
        let direct=q.create(draft(T,None),T).unwrap();
        assert_eq!(q.claim_due(T,false,None).unwrap(),None);
        assert_eq!(q.claim_due(T,false,Some(&"a".repeat(24))).unwrap(),None);
        assert_eq!(q.claim_due(T,true,None).unwrap().unwrap().id,direct.id);
        assert_eq!(q.claim_due(T,false,Some(&"b".repeat(24))).unwrap().unwrap().id,room.id);
        let a=AccountCacheSession::new("https://server.example","alice","synthetic-a").unwrap();
        let same=AccountCacheSession::new("https://server.example:443","alice","synthetic-b").unwrap();
        let b=AccountCacheSession::new("https://server.example","bob","synthetic-c").unwrap();
        let other=AccountCacheSession::new("https://other.example","alice","synthetic-d").unwrap();
        assert_eq!(a.file(SLOT_KIND).unwrap(),same.file(SLOT_KIND).unwrap());
        assert_ne!(a.file(SLOT_KIND).unwrap(),b.file(SLOT_KIND).unwrap());
        assert_ne!(a.file(SLOT_KIND).unwrap(),other.file(SLOT_KIND).unwrap());
    }
}
