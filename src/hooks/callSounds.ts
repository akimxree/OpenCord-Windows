export type CallTone = 'accepted' | 'ended' | 'rejected' | 'error';
export type CallLoopTone = 'incoming' | 'outgoing';

let audioContext: AudioContext | null = null;
let loopTimer: number | null = null;
let activeOscillators: OscillatorNode[] = [];

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioContextConstructor = window.AudioContext;
  if (!AudioContextConstructor) return null;
  audioContext ??= new AudioContextConstructor();
  return audioContext;
}

export function unlockCallAudio(): void {
  const context = getAudioContext();
  if (context?.state === 'suspended') void context.resume().catch(() => undefined);
}

function playNote(frequencies: number[], duration: number, volume: number, offset = 0): void {
  const context = getAudioContext();
  if (!context) return;
  if (context.state === 'suspended') void context.resume().catch(() => undefined);

  const startAt = context.currentTime + offset;
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, volume), startAt + 0.025);
  gain.gain.setValueAtTime(Math.max(0.0001, volume), startAt + Math.max(0.03, duration - 0.06));
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  gain.connect(context.destination);

  frequencies.forEach((frequency) => {
    const oscillator = context.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(frequency, startAt);
    oscillator.connect(gain);
    oscillator.start(startAt);
    oscillator.stop(startAt + duration + 0.02);
    activeOscillators.push(oscillator);
    oscillator.onended = () => {
      oscillator.disconnect();
      activeOscillators = activeOscillators.filter((item) => item !== oscillator);
    };
  });
  window.setTimeout(() => gain.disconnect(), (offset + duration + 0.1) * 1000);
}

function playLoopPattern(kind: CallLoopTone, volume: number): void {
  const level = Math.max(0, Math.min(1, volume)) * 0.22;
  if (level <= 0) return;
  if (kind === 'incoming') {
    playNote([660, 880], 0.34, level);
    playNote([660, 880], 0.34, level, 0.48);
  } else {
    playNote([440, 480], 1.0, level);
  }
}

export function stopCallLoop(): void {
  if (loopTimer !== null) window.clearInterval(loopTimer);
  loopTimer = null;
  activeOscillators.forEach((oscillator) => {
    try { oscillator.stop(); } catch { /* Already stopped. */ }
  });
  activeOscillators = [];
}

export function startCallLoop(kind: CallLoopTone, volume: number): void {
  stopCallLoop();
  playLoopPattern(kind, volume);
  loopTimer = window.setInterval(() => playLoopPattern(kind, volume), kind === 'incoming' ? 2400 : 4000);
}

export function playCallTone(tone: CallTone, volume: number): void {
  stopCallLoop();
  const level = Math.max(0, Math.min(1, volume)) * 0.2;
  if (level <= 0) return;
  switch (tone) {
    case 'accepted':
      playNote([660, 880], 0.12, level);
      playNote([880, 1100], 0.16, level, 0.14);
      break;
    case 'rejected':
      playNote([520, 390], 0.22, level);
      break;
    case 'ended':
      playNote([480], 0.18, level);
      playNote([360], 0.22, level, 0.2);
      break;
    case 'error':
      playNote([260], 0.16, level);
      playNote([220], 0.2, level, 0.2);
      break;
  }
}

export function disposeCallAudio(): void {
  stopCallLoop();
  activeOscillators.forEach((oscillator) => {
    try { oscillator.stop(); } catch { /* Already stopped. */ }
  });
  activeOscillators = [];
  if (audioContext && audioContext.state !== 'closed') void audioContext.close().catch(() => undefined);
  audioContext = null;
}
