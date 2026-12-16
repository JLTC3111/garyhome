import { Vector3 } from "three";

const NODES_PER_BULB = 4;
const ITERATIONS = 24;
const GRAVITY = -2600;
const TILT = Math.cos(1.1);
const SCROLL_AXES = [[0, 0.5], [2, 1]] as const;
export const STEP = 1 / 120;
export const MAX_SCROLL_IMPULSE = 0.28;

export function createRope(count: number, initialReach: number, gravityScale = 1) {
  const total = (count + 1) * NODES_PER_BULB + 1;
  const pos = new Float32Array(total * 3);
  const prev = new Float32Array(total * 3);
  const tips = new Float32Array(count * 3);
  const tipsPrev = new Float32Array(count * 3);
  const pinned = { index: -1, x: 0, y: 0, z: 0 };
  const left = new Vector3();
  const right = new Vector3();
  let segment = 1;
  let reach = initialReach;

  const bulbNode = (i: number) => (i + 1) * NODES_PER_BULB;

  function freeze() {
    prev.set(pos);
    tipsPrev.set(tips);
  }

  function place(falling: boolean, slack: number, nextReach = reach) {
    reach = nextReach;
    const span = left.distanceTo(right);
    segment = (span * (1 + slack)) / (total - 1);
    const length = segment * (total - 1);
    const dip = falling ? 0 : Math.sqrt(Math.max(0, 0.375 * span * (length - span)));
    for (let i = 0; i < total; i++) {
      const t = i / (total - 1);
      const k = i * 3;
      pos[k] = left.x + (right.x - left.x) * t;
      pos[k + 1] = left.y + (right.y - left.y) * t - dip * 4 * t * (1 - t);
      pos[k + 2] = left.z + (right.z - left.z) * t;
    }
    for (let i = 0; i < count; i++) {
      const k = bulbNode(i) * 3;
      tips[i * 3] = pos[k];
      tips[i * 3 + 1] = pos[k + 1] - reach;
      tips[i * 3 + 2] = pos[k + 2];
    }
    freeze();
  }

  function moveAnchors(nextLeft: Vector3, nextRight: Vector3, slack: number, nextReach: number) {
    // Carry current and previous positions together so resizing keeps Verlet velocity.
    for (let axis = 0; axis < 3; axis++) {
      const start = nextLeft.getComponent(axis) - left.getComponent(axis);
      const change = nextRight.getComponent(axis) - right.getComponent(axis) - start;
      for (let i = 0; i < total; i++) {
        const k = i * 3 + axis;
        const displacement = start + change * i / (total - 1);
        pos[k] += displacement;
        prev[k] += displacement;
      }
      for (let i = 0; i < count; i++) {
        const t = i * 3 + axis;
        const displacement = start + change * bulbNode(i) / (total - 1);
        tips[t] += displacement;
        tipsPrev[t] += displacement;
      }
    }
    left.copy(nextLeft);
    right.copy(nextRight);
    segment = left.distanceTo(right) * (1 + slack) / (total - 1);
    reach = nextReach;
  }

  function pushByScroll(impulse: number) {
    for (let i = 0; i < count; i++) {
      const k = i * 3;
      const weight = Math.sin(Math.PI * (i + 1) / (count + 1));
      for (const [axis, strength] of SCROLL_AXES) {
        const velocity = tips[k + axis] - tipsPrev[k + axis];
        const room = Math.max(0, MAX_SCROLL_IMPULSE - Math.abs(velocity));
        const kick = impulse * weight * strength;
        tipsPrev[k + axis] -= Math.max(-room, Math.min(room, kick));
      }
    }
  }

  function constrainPin() {
    const { index, x, y, z } = pinned;
    if (index <= 0) return;
    let px = x;
    let py = y;
    let pz = z;
    for (let pass = 0; pass < 3; pass++) {
      for (let end = 0; end < 2; end++) {
        const anchor = end === 0 ? left : right;
        const max = (end === 0 ? index : total - 1 - index) * segment * 0.995;
        const dx = px - anchor.x;
        const dy = py - anchor.y;
        const dz = pz - anchor.z;
        const d = Math.hypot(dx, dy, dz);
        if (d > max) {
          px = anchor.x + (dx / d) * max;
          py = anchor.y + (dy / d) * max;
          pz = anchor.z + (dz / d) * max;
        }
      }
    }
    const k = index * 3;
    pos[k] = px;
    pos[k + 1] = py;
    pos[k + 2] = pz;
  }

  function step(swing: number) {
    const clampedSwing = Math.max(0, Math.min(1, swing));
    const damp = 0.9965 - (1 - clampedSwing) * 0.012;
    const g = GRAVITY * gravityScale * STEP * STEP;
    for (let i = 1; i < total - 1; i++) {
      const k = i * 3;
      const vx = (pos[k] - prev[k]) * damp;
      const vy = (pos[k + 1] - prev[k + 1]) * damp;
      const vz = (pos[k + 2] - prev[k + 2]) * damp;
      prev[k] = pos[k];
      prev[k + 1] = pos[k + 1];
      prev[k + 2] = pos[k + 2];
      pos[k] += vx;
      pos[k + 1] += vy + g;
      pos[k + 2] += vz;
    }
    pos[0] = left.x;
    pos[1] = left.y;
    pos[2] = left.z;
    const end = (total - 1) * 3;
    pos[end] = right.x;
    pos[end + 1] = right.y;
    pos[end + 2] = right.z;
    constrainPin();
    for (let iteration = 0; iteration < ITERATIONS; iteration++) {
      for (let i = 0; i < total - 1; i++) {
        const a = i * 3;
        const b = a + 3;
        const dx = pos[b] - pos[a];
        const dy = pos[b + 1] - pos[a + 1];
        const dz = pos[b + 2] - pos[a + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
        if (d <= segment) continue;
        const diff = (d - segment) / d;
        const fixedA = i === 0 || i === pinned.index;
        const fixedB = i + 1 === total - 1 || i + 1 === pinned.index;
        if (fixedA && fixedB) continue;
        const wa = fixedA ? 0 : fixedB ? 1 : 0.5;
        const wb = fixedB ? 0 : fixedA ? 1 : 0.5;
        pos[a] += dx * diff * wa;
        pos[a + 1] += dy * diff * wa;
        pos[a + 2] += dz * diff * wa;
        pos[b] -= dx * diff * wb;
        pos[b + 1] -= dy * diff * wb;
        pos[b + 2] -= dz * diff * wb;
      }
    }
    const tipDamp = 0.993 - (1 - clampedSwing) * 0.02;
    for (let i = 0; i < count; i++) {
      const t = i * 3;
      const k = bulbNode(i) * 3;
      const vx = (tips[t] - tipsPrev[t]) * tipDamp;
      const vy = (tips[t + 1] - tipsPrev[t + 1]) * tipDamp;
      const vz = (tips[t + 2] - tipsPrev[t + 2]) * tipDamp;
      tipsPrev[t] = tips[t];
      tipsPrev[t + 1] = tips[t + 1];
      tipsPrev[t + 2] = tips[t + 2];
      tips[t] += vx;
      tips[t + 1] += vy + g;
      tips[t + 2] += vz;
      let dx = tips[t] - pos[k];
      let dy = tips[t + 1] - pos[k + 1];
      let dz = tips[t + 2] - pos[k + 2];
      const d = Math.hypot(dx, dy, dz) || 1e-6;
      dx /= d;
      dy /= d;
      dz /= d;
      if (-dy < TILT) {
        const horizontal = Math.hypot(dx, dz) || 1e-6;
        const hs = Math.sqrt(1 - TILT * TILT) / horizontal;
        dx *= hs;
        dz *= hs;
        dy = -TILT;
      }
      tips[t] = pos[k] + dx * reach;
      tips[t + 1] = pos[k + 1] + dy * reach;
      tips[t + 2] = pos[k + 2] + dz * reach;
    }
  }

  function energy() {
    let sum = 0;
    for (let i = 0; i < pos.length; i++) sum += Math.abs(pos[i] - prev[i]);
    for (let i = 0; i < tips.length; i++) sum += Math.abs(tips[i] - tipsPrev[i]);
    return sum;
  }

  return { total, pos, tips, left, right, pinned, bulbNode, place, moveAnchors, pushByScroll, step, energy, freeze };
}
