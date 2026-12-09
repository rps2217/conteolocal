let context: AudioContext | null = null;

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!context) context = new Ctor();
  if (context.state === 'suspended') void context.resume();
  return context;
}

export type FeedbackKind = 'ok' | 'warn' | 'error' | 'match' | 'over';

const TONES: Record<FeedbackKind, Array<{ frequency: number; delay: number }>> = {
  ok: [
    { frequency: 880, delay: 0 },
    { frequency: 1320, delay: 70 },
  ],
  match: [
    { frequency: 880, delay: 0 },
    { frequency: 1175, delay: 80 },
    { frequency: 1568, delay: 160 },
  ],
  over: [
    { frequency: 1046, delay: 0 },
    { frequency: 587, delay: 110 },
  ],
  warn: [
    { frequency: 660, delay: 0 },
    { frequency: 660, delay: 150 },
  ],
  error: [{ frequency: 220, delay: 0 }],
};

export function beep(kind: FeedbackKind = 'ok', enabled = true): void {
  if (!enabled) return;
  const audio = getContext();
  if (!audio) return;
  const now = audio.currentTime;
  for (const tone of TONES[kind]) {
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = kind === 'error' ? 'sawtooth' : 'sine';
    oscillator.frequency.value = tone.frequency;
    gain.gain.setValueAtTime(0.0001, now + tone.delay / 1000);
    gain.gain.exponentialRampToValueAtTime(0.09, now + tone.delay / 1000 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + tone.delay / 1000 + 0.12);
    oscillator.connect(gain);
    gain.connect(audio.destination);
    oscillator.start(now + tone.delay / 1000);
    oscillator.stop(now + tone.delay / 1000 + 0.14);
  }
}

export function vibrate(pattern: number | number[], enabled = true): void {
  if (!enabled) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* algunos navegadores de escritorio no lo permiten */
  }
}

export function feedback(
  kind: FeedbackKind,
  options: { sound: boolean; vibrate: boolean },
): void {
  beep(kind, options.sound);
  if (kind === 'ok') vibrate(30, options.vibrate);
  else if (kind === 'match') vibrate([40, 50, 85], options.vibrate);
  else if (kind === 'over') vibrate([70, 55, 110], options.vibrate);
  else if (kind === 'warn') vibrate([40, 60, 40], options.vibrate);
  else vibrate([60, 40, 60, 40, 120], options.vibrate);
}
