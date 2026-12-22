/**
 * Interface sound events (separate AudioContext from callSounds, microphone
 * WebRTC audio and captured screen audio). Tones are synthesised with WebAudio
 * so no external assets or network requests are needed.
 */
export type UiSoundCategory = 'messages' | 'notifications' | 'files' | 'errors';
export type UiSoundEvent = 'messageIncoming' | 'messageOutgoing' | 'notification' | 'fileSuccess' | 'sendError';
export type UiSoundPreferences = { volume: number; categories: Record<UiSoundCategory, boolean> };

export const UI_SOUND_STORAGE_KEY = 'opencord.ui-sounds.v1';
export const DEFAULT_UI_SOUND_PREFERENCES: UiSoundPreferences = {
  volume: 0.65,
  categories: { messages: true, notifications: true, files: true, errors: true },
};
export const UI_SOUND_CATEGORY_LABELS: Record<UiSoundCategory, string> = {
  messages: 'Сообщения',
  notifications: 'Уведомления',
  files: 'Файлы',
  errors: 'Ошибки',
};

export function loadUiSoundPreferences(): UiSoundPreferences {
  try {
    const raw = localStorage.getItem(UI_SOUND_STORAGE_KEY);
    if (!raw) return DEFAULT_UI_SOUND_PREFERENCES;
    const value = JSON.parse(raw) as Partial<UiSoundPreferences>;
    return {
      volume: typeof value.volume === 'number' && Number.isFinite(value.volume) ? Math.max(0, Math.min(1, value.volume)) : DEFAULT_UI_SOUND_PREFERENCES.volume,
      categories: {
        messages: value.categories?.messages !== false,
        notifications: value.categories?.notifications !== false,
        files: value.categories?.files !== false,
        errors: value.categories?.errors !== false,
      },
    };
  } catch { return DEFAULT_UI_SOUND_PREFERENCES; }
}

export function saveUiSoundPreferences(preferences: UiSoundPreferences): void {
  try { localStorage.setItem(UI_SOUND_STORAGE_KEY, JSON.stringify(preferences)); } catch { /* Session-only fallback. */ }
}

type Note = { frequencies: number[]; duration: number; offset: number; level: number };
type EventConfig = { category: UiSoundCategory; notes: Note[] };

const EVENT_CONFIG: Record<UiSoundEvent, EventConfig> = {
  messageIncoming: {
    category: 'messages',
    notes: [
      { frequencies: [659.25, 987.77], duration: 0.22, offset: 0, level: 0.7 },
      { frequencies: [783.99, 1046.5], duration: 0.28, offset: 0.12, level: 0.55 },
    ],
  },
  messageOutgoing: { category: 'messages', notes: [{ frequencies: [523.25], duration: 0.08, offset: 0, level: 0.25 }] },
  notification: {
    category: 'notifications',
    notes: [
      { frequencies: [880], duration: 0.18, offset: 0, level: 0.65 },
      { frequencies: [1174.66], duration: 0.22, offset: 0.11, level: 0.5 },
    ],
  },
  fileSuccess: {
    category: 'files',
    notes: [
      { frequencies: [523.25, 659.25], duration: 0.13, offset: 0, level: 0.6 },
      { frequencies: [659.25, 783.99], duration: 0.19, offset: 0.11, level: 0.55 },
    ],
  },
  sendError: {
    category: 'errors',
    notes: [
      { frequencies: [329.63, 246.94], duration: 0.18, offset: 0, level: 0.6 },
      { frequencies: [246.94], duration: 0.24, offset: 0.15, level: 0.5 },
    ],
  },
};

let context: AudioContext | null = null;
let activeOscillators = new Set<OscillatorNode>();

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioContextCtor = window.AudioContext;
  if (!AudioContextCtor) return null;
  context ??= new AudioContextCtor();
  return context;
}

export function unlockUiSounds(): void {
  const audio = getContext();
  if (audio?.state === 'suspended') void audio.resume().catch(() => undefined);
}

function scheduleNotes(notes: Note[], volume: number): void {
  const audio = getContext();
  if (!audio) return;
  if (audio.state === 'suspended') void audio.resume().catch(() => undefined);
  const masterLevel = Math.max(0, Math.min(1, volume)) * 0.12;
  if (masterLevel <= 0) return;
  for (const note of notes) {
    const level = masterLevel * note.level;
    if (level <= 0) continue;
    const startAt = audio.currentTime + note.offset;
    const gain = audio.createGain();
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(level, startAt + 0.025);
    gain.gain.setValueAtTime(level, startAt + Math.max(0.03, note.duration - 0.06));
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + note.duration);
    gain.connect(audio.destination);
    for (const frequency of note.frequencies) {
      const oscillator = audio.createOscillator();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(frequency, startAt);
      oscillator.connect(gain);
      oscillator.start(startAt);
      oscillator.stop(startAt + note.duration + 0.02);
      activeOscillators.add(oscillator);
      oscillator.onended = () => {
        activeOscillators.delete(oscillator);
        oscillator.disconnect();
      };
    }
    window.setTimeout(() => gain.disconnect(), (note.offset + note.duration + 0.1) * 1000);
  }
}

export function playUiSound(event: UiSoundEvent, preferences: UiSoundPreferences, enabled: boolean): void {
  if (!enabled) return;
  const config = EVENT_CONFIG[event];
  if (!preferences.categories[config.category]) return;
  try { scheduleNotes(config.notes, preferences.volume); } catch { /* Sound must never break messaging. */ }
}

export function disposeUiSounds(): void {
  for (const oscillator of activeOscillators) {
    try { oscillator.stop(); } catch { /* Already stopped. */ }
  }
  activeOscillators = new Set();
  if (context && context.state !== 'closed') void context.close().catch(() => undefined);
  context = null;
}
