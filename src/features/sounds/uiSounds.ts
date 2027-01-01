/**
 * Interface sound events (separate AudioContext from callSounds, microphone
 * WebRTC audio and captured screen audio). Tones are synthesised with WebAudio
 * so no external assets or network requests are needed.
 */
import { CuePlayer } from './cuePlayer';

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

const EVENT_CATEGORY:Record<UiSoundEvent,UiSoundCategory>={messageIncoming:'messages',messageOutgoing:'messages',notification:'notifications',fileSuccess:'files',sendError:'errors'};
const player=new CuePlayer(4);
export function unlockUiSounds():void{player.unlock();}
export function playUiSound(event:UiSoundEvent,preferences:UiSoundPreferences,enabled:boolean):void{
  if(!enabled||!preferences.categories[EVENT_CATEGORY[event]])return;
  player.play(event,preferences.volume);
}
export function disposeUiSounds():void{player.dispose();}
