// The two things that are felt rather than seen when a pack opens. Both are optional and fail quietly.
import { buzzFor, rank, type Rarity } from './opening';

/** Haptics: Capacitor's plugin when the Android app has one, otherwise the browser's own vibration. */
export function buzz(rarity: Rarity) {
  try {
    const haptics = (globalThis as { Capacitor?: { Plugins?: { Haptics?: { impact?: (o: { style: string }) => unknown; vibrate?: (o: { duration: number }) => unknown } } } }).Capacitor?.Plugins?.Haptics;
    if (haptics?.impact) {
      void haptics.impact({ style: rank(rarity) >= 3 ? 'HEAVY' : rank(rarity) >= 1 ? 'MEDIUM' : 'LIGHT' });
      return;
    }
    navigator.vibrate?.(buzzFor(rarity));
  } catch {
    // No haptics here.
  }
}

let context: AudioContext | undefined;

/** A soft synthesised chime, higher and longer for rarer cards. Only called when the person turned sound on. */
export function chime(rarity: Rarity) {
  try {
    context ??= new AudioContext();
    if (context.state === 'suspended') void context.resume();
    const notes = [523.25, 659.25, 783.99, 1046.5].slice(0, 1 + Math.min(3, rank(rarity)));
    notes.forEach((hz, i) => {
      const osc = context!.createOscillator();
      const gain = context!.createGain();
      const start = context!.currentTime + i * 0.09;
      osc.type = 'sine';
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.07, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.5);
      osc.connect(gain).connect(context!.destination);
      osc.start(start);
      osc.stop(start + 0.55);
    });
  } catch {
    // No audio here.
  }
}
