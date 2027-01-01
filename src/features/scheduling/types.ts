export type ScheduledTarget =
  | { kind: 'direct'; conversationId: string }
  | { kind: 'community'; roomId: string; channelId: string | null };
export type ScheduledDraft = { target: ScheduledTarget; targetLabel?: string|null; text: string; dueAt: number; intervalMinutes: number | null };
export type ScheduledState = 'active' | 'paused' | 'cancelled' | 'completed';
export type ScheduledOccurrence = { clientId: string; dueAt: number; attempt: number; retryAt: number; leaseUntil: number | null; claimId: string | null };
export type ScheduledMessage = { id: string; revision: number; target: ScheduledTarget; targetLabel?: string|null; text: string; intervalMinutes: number | null; nextDueAt: number | null; state: ScheduledState; occurrence: ScheduledOccurrence | null; lastSentAt: number | null; lastError: string | null; createdAt: number; updatedAt: number };
export type IntervalUnit = 'minutes' | 'hours' | 'days';
export const MAX_SCHEDULE_TEXT = 4000;
export const MAX_INTERVAL_MINUTES = 43200;
const intervalFactors: Record<IntervalUnit, number> = { minutes: 1, hours: 60, days: 1440 };

/** datetime-local values are local wall-clock times. Reject normalized invalid dates and DST gaps. */
export function parseLocalDateTime(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [,y,m,d,h,min] = match.map(Number);
  if (y < 1970 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31 || h > 23 || min > 59) return null;
  const result = new Date(y,m-1,d,h,min,0,0);
  return result.getFullYear() === y && result.getMonth() === m-1 && result.getDate() === d && result.getHours() === h && result.getMinutes() === min ? result.getTime() : null;
}
export function toLocalDateTime(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2,'0');
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
export function intervalMinutes(value: string, unit: IntervalUnit): number | null {
  if (!/^\d+$/.test(value)) return null;
  const result = Number(value)*intervalFactors[unit];
  return Number.isSafeInteger(result)&&result>=1&&result<=MAX_INTERVAL_MINUTES?result:null;
}
export function splitInterval(minutes: number | null): {value: string; unit: IntervalUnit} {
  if (minutes === null) return {value:'1',unit:'days'};
  if (minutes % 1440 === 0) return {value:String(minutes/1440),unit:'days'};
  if (minutes % 60 === 0) return {value:String(minutes/60),unit:'hours'};
  return {value:String(minutes),unit:'minutes'};
}
export function nextInitialDue(now = Date.now()): number { return Math.ceil((now+5*60_000)/60_000)*60_000; }
export function isLeaseActive(item: ScheduledMessage, now = Date.now()): boolean { return item.occurrence?.leaseUntil != null && item.occurrence.leaseUntil > now; }
export function formatScheduledDate(ms: number | null, locale: string): string {
  return ms === null || !Number.isFinite(ms) ? '—' : new Intl.DateTimeFormat(locale === 'ru' ? 'ru-RU' : 'en-US',{dateStyle:'medium',timeStyle:'short'}).format(new Date(ms));
}
export function intervalDisplay(minutes: number, ru: boolean): string {
  const {value,unit}=splitInterval(minutes);
  return ru ? `Каждые ${value} ${unit==='days'?'дн.':unit==='hours'?'ч.':'мин.'}` : `Every ${value} ${unit==='days'?'day(s)':unit==='hours'?'hour(s)':'min'}`;
}