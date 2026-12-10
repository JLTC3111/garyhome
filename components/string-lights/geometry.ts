import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const RING = 8;

const C9_PROFILE: [number, number][] = [
  [0.27, 0], [0.28, 0.1], [0.31, 0.2], [0.4, 0.32], [0.47, 0.47],
  [0.5, 0.64], [0.485, 0.84], [0.435, 1.04], [0.355, 1.25],
  [0.255, 1.44], [0.15, 1.6], [0.06, 1.7], [0, 1.73],
];

function globeProfile(): [number, number][] {
  const points: [number, number][] = [[0.2, 0], [0.2, 0.18], [0.21, 0.29]];
  const start = Math.asin(0.42);
  for (let i = 0; i <= 28; i++) {
    const angle = start + ((Math.PI - start) * i) / 28;
    points.push([0.5 * Math.sin(angle), 0.78 - 0.5 * Math.cos(angle)]);
  }
  return points;
}

function lathe(profile: [number, number][], size: number, base: number, smoothPoints = 0) {
  let points = profile.map(([r, s]) => new THREE.Vector2(r * size, base - s * size));
  if (smoothPoints) points = new THREE.SplineCurve(points).getPoints(smoothPoints);
  points[points.length - 1].x = 0;
  return new THREE.LatheGeometry(points, 40);
}

export function buildBulbParts(shape: "c9" | "globe", size: number, wireRadius: number) {
  const socketLength = size * 0.78;
  const insert = size * 0.1;
  const base = -(socketLength - insert);
  const top = -wireRadius * 1.3;
  const socketProfile: [number, number][] = [
    [0, top], [0.17 * size, top], [0.2 * size, top - 0.04 * size],
    [0.25 * size, -0.17 * size], [0.27 * size, -0.25 * size], [0.28 * size, -0.3 * size],
    [0.262 * size, -0.335 * size], [0.28 * size, -0.37 * size], [0.28 * size, -0.45 * size],
    [0.262 * size, -0.485 * size], [0.28 * size, -0.52 * size], [0.29 * size, -0.63 * size],
    [0.31 * size, -0.7 * size], [0.316 * size, -socketLength + 0.025 * size],
    [0.302 * size, -socketLength], [0.262 * size, -socketLength],
  ];
  const body = new THREE.LatheGeometry(socketProfile.map(([r, y]) => new THREE.Vector2(r, y)), 36);
  const clip = new THREE.CylinderGeometry(wireRadius * 2.5, wireRadius * 2.5, size * 0.46, 20, 1, false);
  clip.rotateZ(Math.PI / 2);
  const ridge = new THREE.CylinderGeometry(size * 0.14, size * 0.19, wireRadius * 2.2, 24, 1, false);
  ridge.translate(0, -wireRadius * 1.6, 0);
  const indexed = [body, clip, ridge];
  const unindexed = indexed.map(part => part.toNonIndexed());
  const socket = mergeGeometries(unindexed);
  [...indexed, ...unindexed].forEach(part => part.dispose());
  if (!socket) throw new Error("Could not build string light sockets");

  const globe = shape === "globe";
  const glass = globe ? lathe(globeProfile(), size, base) : lathe(C9_PROFILE, size, base, 64);
  const filamentLocal = new THREE.Vector3(0, base - (globe ? 0.74 : 0.42) * size, 0);
  const path = (globe
    ? [
        [-0.05, 0.08], [-0.05, 0.5], [-0.17, 0.62], [-0.1, 0.86], [-0.02, 0.66],
        [0.02, 0.66], [0.1, 0.86], [0.17, 0.62], [0.05, 0.5], [0.05, 0.08],
      ]
    : [
        [-0.06, 0.05], [-0.06, 0.36], [-0.045, 0.42], [-0.02, 0.4], [0, 0.44],
        [0.02, 0.4], [0.045, 0.42], [0.06, 0.36], [0.06, 0.05],
      ]).map(([x, s]) => new THREE.Vector3(x * size, base - s * size, 0));
  const filament = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(path, false, "centripetal"),
    96,
    Math.max(0.35, size * (globe ? 0.014 : 0.018)),
    5,
    false,
  );

  return {
    socket, glass, filament, filamentLocal,
    tip: base - (globe ? 1.28 : 1.62) * size,
    reach: socketLength + size * 0.7,
  };
}

export function buildTwistedWires(total: number, wireRadius: number, material: THREE.ShaderMaterial, scene: THREE.Scene) {
  const sub = 10;
  const samples = (total - 1) * sub + 1;
  const index: number[] = [];
  for (let i = 0; i < samples - 1; i++) {
    for (let j = 0; j < RING; j++) {
      const a = i * RING + j;
      const b = i * RING + ((j + 1) % RING);
      const c = (i + 1) * RING + j;
      const d = (i + 1) * RING + ((j + 1) % RING);
      index.push(a, b, c, b, d, c);
    }
  }
  const indices = new THREE.Uint16BufferAttribute(index, 1);
  const wires = [0, 1].map(() => {
    const geometry = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(new Float32Array(samples * RING * 3), 3);
    const normal = new THREE.BufferAttribute(new Float32Array(samples * RING * 3), 3);
    position.setUsage(THREE.DynamicDrawUsage);
    normal.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("position", position);
    geometry.setAttribute("normal", normal);
    // Each geometry owns its index buffer so disposal is independent.
    geometry.setIndex(indices.clone());
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return { geometry, position, normal };
  });

  const center = new Float32Array(samples * 3);
  const strand = new Float32Array(samples * 3);
  const frameN = new THREE.Vector3();
  const frameB = new THREE.Vector3();
  const frameT = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const cos = Array.from({ length: RING }, (_, j) => Math.cos((j / RING) * Math.PI * 2));
  const sin = Array.from({ length: RING }, (_, j) => Math.sin((j / RING) * Math.PI * 2));

  function update(pos: Float32Array) {
    let sample = 0;
    for (let i = 0; i < total - 1; i++) {
      const i0 = Math.max(0, i - 1) * 3;
      const i1 = i * 3;
      const i2 = (i + 1) * 3;
      const i3 = Math.min(total - 1, i + 2) * 3;
      for (let s = 0; s < sub; s++) {
        const t = s / sub;
        const t2 = t * t;
        const t3 = t2 * t;
        for (let c = 0; c < 3; c++) {
          const p0 = pos[i0 + c];
          const p1 = pos[i1 + c];
          const p2 = pos[i2 + c];
          const p3 = pos[i3 + c];
          center[sample * 3 + c] = 0.5 * (
            2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3
          );
        }
        sample++;
      }
    }
    center.set(pos.subarray((total - 1) * 3), sample * 3);

    const pitch = wireRadius * 15;
    const offset = wireRadius * 0.96;
    for (let k = 0; k < 2; k++) {
      let arc = 0;
      frameN.set(0, 1, 0);
      for (let i = 0; i < samples; i++) {
        const a = Math.max(0, i - 1) * 3;
        const b = Math.min(samples - 1, i + 1) * 3;
        frameT.set(center[b] - center[a], center[b + 1] - center[a + 1], center[b + 2] - center[a + 2]).normalize();
        if (i > 0) {
          arc += Math.hypot(center[i * 3] - center[i * 3 - 3], center[i * 3 + 1] - center[i * 3 - 2], center[i * 3 + 2] - center[i * 3 - 1]);
        }
        frameN.addScaledVector(frameT, -frameN.dot(frameT)).normalize();
        frameB.crossVectors(frameT, frameN);
        const angle = (arc / pitch) * Math.PI * 2 + k * Math.PI;
        const ca = Math.cos(angle) * offset;
        const sa = Math.sin(angle) * offset;
        strand[i * 3] = center[i * 3] + frameN.x * ca + frameB.x * sa;
        strand[i * 3 + 1] = center[i * 3 + 1] + frameN.y * ca + frameB.y * sa;
        strand[i * 3 + 2] = center[i * 3 + 2] + frameN.z * ca + frameB.z * sa;
      }
      const { position, normal } = wires[k];
      const vertices = position.array;
      const normals = normal.array;
      frameN.set(0, 0, 1);
      for (let i = 0; i < samples; i++) {
        const a = Math.max(0, i - 1) * 3;
        const b = Math.min(samples - 1, i + 1) * 3;
        frameT.set(strand[b] - strand[a], strand[b + 1] - strand[a + 1], strand[b + 2] - strand[a + 2]).normalize();
        frameN.addScaledVector(frameT, -frameN.dot(frameT));
        if (frameN.lengthSq() < 1e-8) frameN.set(0, 1, 0).addScaledVector(frameT, -frameT.y);
        frameN.normalize();
        frameB.crossVectors(frameT, frameN);
        for (let j = 0; j < RING; j++) {
          tmp.copy(frameN).multiplyScalar(cos[j]).addScaledVector(frameB, sin[j]);
          const v = (i * RING + j) * 3;
          vertices[v] = strand[i * 3] + tmp.x * wireRadius;
          vertices[v + 1] = strand[i * 3 + 1] + tmp.y * wireRadius;
          vertices[v + 2] = strand[i * 3 + 2] + tmp.z * wireRadius;
          normals[v] = tmp.x;
          normals[v + 1] = tmp.y;
          normals[v + 2] = tmp.z;
        }
      }
      position.needsUpdate = true;
      normal.needsUpdate = true;
    }
  }

  return { update, dispose: () => wires.forEach(wire => wire.geometry.dispose()) };
}
