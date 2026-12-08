let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctx) {
    return null;
  }
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playTactileTone(
  kind: 'select' | 'add' | 'remove' | 'submit' | 'error',
  enabled: boolean
): void {
  if (!enabled) {
    return;
  }
  const ctx = getAudioContext();
  if (!ctx) {
    return;
  }

  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (kind === 'select') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      gain.gain.setValueAtTime(0.03, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      osc.start(now);
      osc.stop(now + 0.05);
      return;
    }

    if (kind === 'add') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(480, now + 0.065);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      osc.start(now);
      osc.stop(now + 0.08);
      return;
    }

    if (kind === 'remove') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(280, now + 0.065);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      osc.start(now);
      osc.stop(now + 0.08);
      return;
    }

    if (kind === 'submit') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.07);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.23);
      return;
    }

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(190, now);
    gain.gain.setValueAtTime(0.035, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.start(now);
    osc.stop(now + 0.1);
  } catch {
    // Ignore audio playback errors in restricted environments
  }
}

export type HapticKind =
  | 'inspect'
  | 'add'
  | 'remove'
  | 'tolerance'
  | 'submit'
  | 'error';

export function triggerTactileHaptic(kind: HapticKind, enabled = true): void {
  if (!enabled || typeof navigator === 'undefined') {
    return;
  }
  const vibrate = navigator.vibrate?.bind(navigator);
  if (typeof vibrate !== 'function') {
    return;
  }
  try {
    switch (kind) {
      case 'inspect':
        vibrate(8);
        break;
      case 'add':
        vibrate(14);
        break;
      case 'remove':
        vibrate(10);
        break;
      case 'tolerance':
        vibrate([14, 24, 18]);
        break;
      case 'submit':
        vibrate([16, 28, 22]);
        break;
      case 'error':
        vibrate([24, 20, 24]);
        break;
    }
  } catch {
    // Ignore haptic permission/browser errors
  }
}
