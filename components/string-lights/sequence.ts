const clamp = (value: number) => Math.max(0, Math.min(1, value));

function ramp(elapsed: number, duration: number) {
  const t = clamp(elapsed / duration);
  return t * t * (3 - 2 * t);
}

export function strandTiming(count: number) {
  const compact = count <= 8;
  const cable = compact ? 105 : 120;
  const stagger = compact ? 42 : 50;
  const glass = compact ? 96 : 110;
  const power = compact ? 55 : 62;
  const powerStart = glass + 12;
  const total = cable + (count - 1) * stagger + powerStart + power;
  return { cable, stagger, glass, power, powerStart, total };
}

type StrandTiming = ReturnType<typeof strandTiming>;

export function cableOpacity(timing: StrandTiming, elapsed: number) {
  return ramp(elapsed, timing.cable);
}

export function bulbOpacity(timing: StrandTiming, elapsed: number, index: number) {
  return ramp(elapsed - timing.cable - index * timing.stagger, timing.glass);
}

export function bulbPower(timing: StrandTiming, elapsed: number, index: number) {
  return ramp(elapsed - timing.cable - index * timing.stagger - timing.powerStart, timing.power);
}

// The renderers sample the same playhead. Changing direction anchors it at
// the current position, regardless of where the last frame was drawn.
export class StrandSequence {
  private position = 0;
  private started = 0;
  private duration = 1;
  private destination = 0;
  private listeners = new Set<() => void>();

  get target() { return this.destination; }

  progress(now: number) {
    const delta = Math.max(0, now - this.started) / this.duration;
    return this.destination === 1
      ? Math.min(1, this.position + delta)
      : Math.max(0, this.position - delta);
  }

  move(on: boolean, duration: number, now: number, immediate: boolean) {
    const target = Number(on);
    const position = immediate ? target : this.progress(now);
    if (target === this.destination && duration === this.duration && (!immediate || this.progress(now) === target)) return;
    this.position = position;
    this.started = now;
    this.duration = duration;
    this.destination = target;
    for (const listener of this.listeners) listener();
  }

  remaining(now: number) {
    return Math.abs(this.destination - this.progress(now)) * this.duration;
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
}
