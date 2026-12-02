
const RING_HZ = 425;
const RING_ENABLED_S = 1;
const CYCLE_OF_RING_MS = 5000;
const TIME_OF_DIGITS_S = 0.72;
const DIGITS: readonly (readonly [number, number])[] = [
  [770, 1336],
  [941, 1209],
  [697, 1477],
  [852, 1336],
  [770, 1209],
  [697, 1336],
];

let context: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined" || !window.AudioContext) return null;
  context ??= new AudioContext();
  return context;
}

export function liberarSons(): void {
  void audio()?.resume();
}

function tone(a: AudioContext, destinationLocal: AudioNode, hz: number, startLocal: number, duration: number, peak: number): void {
  const oscillator = a.createOscillator();
  const volume = a.createGain();
  oscillator.frequency.setValueAtTime(hz, startLocal);
  volume.gain.setValueAtTime(0.0001, startLocal);
  volume.gain.exponentialRampToValueAtTime(peak, startLocal + 0.015);
  volume.gain.setValueAtTime(peak, Math.max(startLocal + 0.015, startLocal + duration - 0.03));
  volume.gain.exponentialRampToValueAtTime(0.0001, startLocal + duration);
  oscillator.connect(volume);
  volume.connect(destinationLocal);
  oscillator.start(startLocal);
  oscillator.stop(startLocal + duration + 0.02);
}

export function tocarDiscando(): () => void {
  const a = audio();
  if (!a) return () => {};
  void a.resume();
  const output = a.createGain();
  output.connect(a.destination);

  const startLocal2 = a.currentTime + 0.02;
  DIGITS.forEach(([severe, sharp], i) => {
    tone(a, output, severe, startLocal2 + i * 0.12, 0.08, 0.05);
    tone(a, output, sharp, startLocal2 + i * 0.12, 0.08, 0.05);
  });

  const oneRing = (when: number) => tone(a, output, RING_HZ, when, RING_ENABLED_S, 0.1);
  oneRing(startLocal2 + TIME_OF_DIGITS_S);
  const cycle = window.setInterval(() => oneRing(a.currentTime + 0.01), CYCLE_OF_RING_MS);

  return () => {
    window.clearInterval(cycle);
    output.disconnect();
  };
}

export function tocarAtendeu(): void {
  const a = audio();
  if (!a) return;
  void a.resume();
  const startLocal3 = a.currentTime + 0.01;
  [659, 880, 1175].forEach((hz, i) => tone(a, a.destination, hz, startLocal3 + i * 0.1, i === 2 ? 0.28 : 0.11, 0.14));
}

export function tocarEncerrou(): void {
  const a = audio();
  if (!a) return;
  void a.resume();
  const startLocal4 = a.currentTime + 0.01;
  [494, 330].forEach((hz, i) => tone(a, a.destination, hz, startLocal4 + i * 0.16, 0.17, 0.11));
}

export function tocarRecusada(): void {
  const a = audio();
  if (!a) return;
  void a.resume();
  const startLocal5 = a.currentTime + 0.01;
  for (let i = 0; i < 5; i++) tone(a, a.destination, RING_HZ, startLocal5 + i * 0.5, 0.25, 0.12);
}
