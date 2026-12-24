import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

/** Seconds: the box winds up, the lid pops, and the card has replaced the box by the end. */
export const GIFT_TIMES = { pop: 0.55, end: 1.75 } as const;

const BODY = { width: 1.6, height: 1.2 }, LID = { width: 1.74, height: 0.32 }, BAND = 0.28;
const CONFETTI = 70, GRAVITY = 5.2;

export type GiftScene = {
  /** The gift fills a box-sized square at the bottom left; the rest is room for the lid and confetti. */
  resize: (width: number, height: number, box: number) => void;
  idle: (time: number) => void;
  opening: (time: number) => void;
  dispose: () => void;
};

/** Throws when WebGL is unavailable; the caller falls back to an icon. */
export function createGiftScene(canvas: HTMLCanvasElement, { boxColor, ribbonColor }: { boxColor: string; ribbonColor: string }): GiftScene {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(32, 1, 0.1, 30);
  camera.position.set(0, 2.2, 6.3);
  camera.lookAt(0, 0.12, 0);
  const key = new THREE.DirectionalLight("#fff4e0", 2.6), rim = new THREE.DirectionalLight("#dfe9ff", 1);
  key.position.set(3, 5, 5);
  rim.position.set(-4, 2, -2);
  scene.add(new THREE.HemisphereLight("#ffffff", "#8c7a6a", 1.7), key, rim);

  const paper = new THREE.MeshStandardMaterial({ color: boxColor, roughness: 0.55 });
  const satin = new THREE.MeshStandardMaterial({ color: ribbonColor, roughness: 0.32, metalness: 0.15 });
  const inside = new THREE.MeshStandardMaterial({ color: new THREE.Color(boxColor).multiplyScalar(0.35), roughness: 1 });
  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, y = 0) => {
    const item = new THREE.Mesh(geometry, material);
    item.position.y = y;
    return item;
  };
  const wrapped = (width: number, height: number) => {
    const group = new THREE.Group(), over = width + 0.025;
    group.add(mesh(new RoundedBoxGeometry(width, height, width, 4, 0.05), paper),
      mesh(new RoundedBoxGeometry(BAND, height + 0.025, over, 3, 0.03), satin),
      mesh(new RoundedBoxGeometry(over, height + 0.025, BAND, 3, 0.03), satin));
    return group;
  };

  const gift = new THREE.Group(), body = wrapped(BODY.width, BODY.height), lid = wrapped(LID.width, LID.height);
  // A dark square stands in for the open interior once the lid has gone.
  const opening = mesh(new THREE.PlaneGeometry(BODY.width - 0.12, BODY.width - 0.12), inside, BODY.height / 2 + 0.016);
  opening.rotation.x = -Math.PI / 2;
  body.add(opening);
  const bow = new THREE.Group();
  for (const side of [-1, 1]) {
    const loop = new THREE.CatmullRomCurve3([[0, 0], [0.3, 0.32], [0.62, 0.34], [0.66, 0.12], [0.34, 0.02]]
      .map(([x, y]) => new THREE.Vector3(x * side, y, 0)), true);
    const tail = new THREE.CatmullRomCurve3([[0, 0.02], [0.24, 0.07], [0.5, 0.02]]
      .map(([x, y], index) => new THREE.Vector3(x * side, y, index * 0.14)));
    const loopMesh = mesh(new THREE.TubeGeometry(loop, 40, 0.045, 8, true), satin);
    const tailMesh = mesh(new THREE.TubeGeometry(tail, 16, 0.045, 8), satin);
    loopMesh.scale.z = 2.6;
    loopMesh.rotation.y = side * 0.25;
    bow.add(loopMesh, tailMesh);
  }
  const knot = mesh(new THREE.SphereGeometry(0.13, 20, 14), satin, 0.08);
  knot.scale.set(1, 0.85, 1.1);
  bow.add(knot);
  bow.position.y = LID.height / 2 + 0.02;
  lid.add(bow);
  gift.add(body, lid);
  scene.add(gift);
  const lidRest = BODY.height / 2 + LID.height / 2 - 0.06;

  const confetti = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.09, 0.055),
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), CONFETTI);
  const colors = [boxColor, ribbonColor, "#ffffff", "#6f9a72"].map(color => new THREE.Color(color));
  const pieces = Array.from({ length: CONFETTI }, (_, index) => {
    confetti.setColorAt(index, colors[index % colors.length]);
    const angle = Math.random() * Math.PI * 2, spread = 0.4 + Math.random() * 1.5;
    return { x: Math.cos(angle) * spread, z: Math.sin(angle) * spread, y: 2.4 + Math.random() * 2.2, spin: 4 + Math.random() * 8 };
  });
  confetti.frustumCulled = false;
  confetti.visible = false;
  scene.add(confetti);
  const dummy = new THREE.Object3D();

  const pose = (time: number) => {
    gift.position.set(0, -0.28 + Math.sin(time * 1.7) * 0.035, 0);
    gift.rotation.set(0, -0.6 + Math.sin(time * 0.8) * 0.16, 0);
    gift.scale.setScalar(1);
    lid.position.set(0, lidRest, 0);
    lid.rotation.set(0, 0, 0);
  };
  let idleTime = 0;
  return {
    resize(width, height, box) {
      renderer.setSize(width, height, false);
      camera.setViewOffset(box, box, 0, box - height, width, height);
    },
    idle(time) {
      idleTime = time;
      pose(time);
      renderer.render(scene, camera);
    },
    opening(time) {
      pose(idleTime);
      const wind = Math.min(1, time / GIFT_TIMES.pop), after = Math.max(0, time - GIFT_TIMES.pop);
      const squash = after ? -0.09 * Math.exp(-after * 7) * Math.cos(after * 20) : 0.13 * wind * wind;
      gift.scale.set(1 + squash * 0.5, 1 - squash, 1 + squash * 0.5);
      if (!after) gift.rotation.z = Math.sin(time * 42) * 0.035 * wind;
      lid.position.set(after * 0.9, lidRest + 4.6 * after - GRAVITY / 2 * after * after, -after * 0.7);
      lid.rotation.set(-after * 1.8, after * 0.8, -after * 2.4);
      confetti.visible = after > 0;
      if (after) {
        pieces.forEach((piece, index) => {
          dummy.position.set(piece.x * after, 0.35 + piece.y * after - GRAVITY / 2 * after * after, piece.z * after);
          dummy.rotation.set(after * piece.spin, index + after * piece.spin, index);
          dummy.updateMatrix();
          confetti.setMatrixAt(index, dummy.matrix);
        });
        confetti.instanceMatrix.needsUpdate = true;
      }
      renderer.render(scene, camera);
    },
    dispose() {
      scene.traverse(item => { if (item instanceof THREE.Mesh) item.geometry.dispose(); });
      for (const material of [paper, satin, inside, confetti.material]) material.dispose();
      confetti.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
