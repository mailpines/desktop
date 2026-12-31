const SOUND_KEY = "mp_sound_enabled";

let audioCtx: AudioContext | null = null;
let reverbNode: ConvolverNode | null = null;

export function isSoundEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== "false";
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, enabled ? "true" : "false");
  } catch {
    /* ignore storage restrictions */
  }
}

function getAudio(): { ac: AudioContext; verb: ConvolverNode } | null {
  if (typeof window === "undefined") return null;
  try {
    if (!audioCtx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      audioCtx = new AC();
      const rate = audioCtx.sampleRate;
      const len = Math.floor(rate * 0.65);
      const impulse = audioCtx.createBuffer(2, len, rate);
      for (let ch = 0; ch < 2; ch++) {
        const data = impulse.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          const decay = Math.pow(1 - i / len, 3.2);
          data[i] = (Math.random() * 2 - 1) * decay * 0.28;
        }
      }
      reverbNode = audioCtx.createConvolver();
      reverbNode.buffer = impulse;
      const wet = audioCtx.createGain();
      wet.gain.value = 0.24;
      reverbNode.connect(wet).connect(audioCtx.destination);
    }
    if (audioCtx.state === "suspended") {
      void audioCtx.resume();
    }
    return { ac: audioCtx, verb: reverbNode! };
  } catch {
    return null;
  }
}

/**
 * MailPines signature "Sun Drop" notification sound:
 * Velvety upward water-drop pitch glide blooming into a bright golden bell
 * through a warm stereo studio reverb tail.
 */
export function playSunDrop(volume = 0.85, force = false): void {
  if (!force && !isSoundEnabled()) return;
  const engine = getAudio();
  if (!engine) return;
  const { ac, verb } = engine;
  const t = ac.currentTime + 0.02;

  // Primary silky upward droplet glide
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(480, t);
  osc.frequency.exponentialRampToValueAtTime(1046.5, t + 0.068);
  osc.frequency.exponentialRampToValueAtTime(880, t + 0.3);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.28 * volume, t + 0.014);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
  osc.connect(g).connect(ac.destination);
  g.connect(verb);
  osc.start(t);
  osc.stop(t + 0.45);

  // Golden harmonic bell bloom (E6 + E7 shimmer)
  const filter = ac.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(5600, t + 0.06);
  filter.frequency.exponentialRampToValueAtTime(1800, t + 0.6);

  const bellGain = ac.createGain();
  bellGain.gain.setValueAtTime(0.0001, t + 0.06);
  bellGain.gain.exponentialRampToValueAtTime(0.14 * volume, t + 0.068);
  bellGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);

  const bell1 = ac.createOscillator();
  bell1.type = "sine";
  bell1.frequency.setValueAtTime(1318.51, t + 0.06);
  bell1.connect(filter);

  const bell2 = ac.createOscillator();
  const overGain = ac.createGain();
  bell2.type = "triangle";
  bell2.frequency.setValueAtTime(2637.02, t + 0.06);
  overGain.gain.setValueAtTime(0.14, t + 0.06);
  overGain.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
  bell2.connect(overGain).connect(filter);

  filter.connect(bellGain);
  bellGain.connect(ac.destination);
  bellGain.connect(verb);

  bell1.start(t + 0.06);
  bell2.start(t + 0.06);
  bell1.stop(t + 0.64);
  bell2.stop(t + 0.64);
}
