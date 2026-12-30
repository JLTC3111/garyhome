"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";

// A sheet of three panels that folds along two creases. Panels are one unit tall.
const FLAP = 26, FOLD = 10, BASE = 6, COLUMNS = FLAP * 2 + FOLD * 2 + BASE + 1;
const THICKNESS = 0.0034, CREASE = 0.0096, REST = 0.11, WALL = -0.78, HOVER_LIFT = 16 / 180;
const SHADOW_WIDTH = 216, SHADOW_HEIGHT = 144;
// The card moves for this long after the last touch, then rests instead of drawing forever.
const SWAY_SECONDS = 6;

const BLUR_VERTEX = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const BLUR_WEIGHTS = [0.1253, 0.1051, 0.0783, 0.0519, 0.0306, 0.016, 0.0075, 0.0031];
const BLUR_FRAGMENT = `
precision highp float;
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 uStep;
void main() {
  float sum = texture2D(tMap, vUv).r * 0.1329;
${BLUR_WEIGHTS.map((weight, index) => `  sum += (texture2D(tMap, vUv + uStep * ${index + 1}.0).r + texture2D(tMap, vUv - uStep * ${index + 1}.0).r) * ${weight};`).join("\n")}
  gl_FragColor = vec4(vec3(sum), 1.0);
}`;
const WALL_VERTEX = `
varying vec4 vCast;
uniform mat4 uCast;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vCast = uCast * world;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;
const WALL_FRAGMENT = `
precision highp float;
varying vec4 vCast;
uniform sampler2D tMap;
uniform float uOpacity;
void main() {
  vec2 uv = vCast.xy / vCast.w * 0.5 + 0.5;
  vec2 edge = smoothstep(vec2(0.0), vec2(0.08), uv) * smoothstep(vec2(0.0), vec2(0.08), 1.0 - uv);
  float cover = texture2D(tMap, clamp(uv, 0.0, 1.0)).r * edge.x * edge.y;
  gl_FragColor = vec4(0.0, 0.0, 0.0, cover * uOpacity);
}`;

const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function canvasOf(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas unavailable");
  return { canvas, context };
}

/** The print with light wear along both creases. */
function printSheet(print: HTMLCanvasElement, width: number, total: number) {
  const { canvas, context } = canvasOf(print.width, print.height);
  context.drawImage(print, 0, 0);
  for (const fold of [width + CREASE / 2, width * 2 + CREASE * 1.5]) {
    const x = canvas.width * fold / total, soft = canvas.width * 0.0045;
    const band = context.createLinearGradient(x - soft, 0, x + soft, 0);
    band.addColorStop(0, "rgba(255,255,255,0)");
    band.addColorStop(0.5, "rgba(255,255,255,.15)");
    band.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = band;
    context.fillRect(x - soft, 0, soft * 2, canvas.height);
  }
  return canvas;
}

/** Plain paper with the cover mirrored onto the flap that closes last. */
function backSheet(cover: HTMLCanvasElement, paper: string, width: number, total: number) {
  const { canvas, context } = canvasOf(1800, Math.round(1800 / total));
  context.fillStyle = paper;
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (let index = 0; index < 1400; index++) {
    context.fillStyle = index % 2 ? "rgba(255,255,255,.12)" : "rgba(0,0,0,.025)";
    context.fillRect(Math.random() * canvas.width, Math.random() * canvas.height, 2 + Math.random() * 8, 1);
  }
  const span = Math.round(canvas.width * width / total);
  context.translate(span, 0);
  context.scale(-1, 1);
  context.drawImage(cover, 0, 0, span, canvas.height);
  return canvas;
}

function buildSheet(width: number, frontMaterial: THREE.Material, backMaterial: THREE.Material) {
  const total = width * 3 + CREASE * 2;
  const steps = [[FLAP, width], [FOLD, CREASE], [BASE, width], [FOLD, CREASE], [FLAP, width]]
    .flatMap(([count, length]) => Array.from({ length: count }, () => length / count));
  const uvs = new Float32Array(COLUMNS * 4);
  let travelled = 0;
  for (let i = 0; i < COLUMNS; i++) {
    const u = travelled / total;
    uvs.set([u, 0, u, 1], i * 4);
    travelled += steps[i] ?? 0;
  }
  const make = (material: THREE.Material, facing: number) => {
    const geometry = new THREE.BufferGeometry(), index: number[] = [];
    for (let a = 0; a < (COLUMNS - 1) * 2; a += 2) {
      if (facing > 0) index.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
      else index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(COLUMNS * 6), 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(COLUMNS * 6), 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs.slice(), 2));
    geometry.setIndex(index);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  };
  const front = make(frontMaterial, 1), back = make(backMaterial, -1);
  const spine = new Float32Array(COLUMNS * 4), left = FLAP + FOLD, right = left + BASE;

  const shape = (angles: number[], bends: number[]) => {
    for (let i = left; i <= right; i++) spine.set([-width / 2 + width * (i - left) / BASE, 0, 0, 1], i * 4);
    let x = -width / 2, z = 0, heading = 0;
    for (let i = left - 1; i >= 0; i--) {
      const step = steps[i], turn = i >= FLAP ? angles[0] / FOLD : bends[0] * step, middle = heading + turn / 2;
      x -= Math.cos(middle) * step;
      z += Math.sin(middle) * step;
      heading += turn;
      spine.set([x, z, Math.sin(heading), Math.cos(heading)], i * 4);
    }
    x = width / 2; z = 0; heading = 0;
    for (let i = right; i < COLUMNS - 1; i++) {
      const step = steps[i], turn = i < right + FOLD ? angles[1] / FOLD : -bends[1] * step, middle = heading + turn / 2;
      // A Z-fold: the right flap goes behind the sheet, so it never meets the left one.
      x += Math.cos(middle) * step;
      z -= Math.sin(middle) * step;
      heading += turn;
      spine.set([x, z, Math.sin(heading), Math.cos(heading)], (i + 1) * 4);
    }
    for (const [mesh, facing] of [[front, 1], [back, -1]] as const) {
      const position = mesh.geometry.getAttribute("position"), normal = mesh.geometry.getAttribute("normal");
      for (let i = 0; i < COLUMNS; i++) {
        const nx = spine[i * 4 + 2] * facing, nz = spine[i * 4 + 3] * facing;
        const px = spine[i * 4] + nx * THICKNESS * 0.5, pz = spine[i * 4 + 1] + nz * THICKNESS * 0.5;
        position.setXYZ(i * 2, px, -0.5, pz);
        position.setXYZ(i * 2 + 1, px, 0.5, pz);
        normal.setXYZ(i * 2, nx, 0, nz);
        normal.setXYZ(i * 2 + 1, nx, 0, nz);
      }
      position.needsUpdate = normal.needsUpdate = true;
    }
  };
  const region = (u: number) => u * total < width + CREASE / 2 ? 0 : u * total > width * 2 + CREASE * 1.5 ? 2 : 1;
  shape([REST, REST], [0, 0]);
  return { front, back, shape, region, total };
}

/** Fold-out print: click, drag or press Enter to fold. Reports onUnavailable when WebGL is missing. */
export function Foldout({ image, cover, label, paperColor = "#f4f1ea", introDelay = 900, onUnavailable }: {
  image: HTMLCanvasElement; cover: HTMLCanvasElement; label: string; paperColor?: string; introDelay?: number; onUnavailable?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const unavailable = useRef(onUnavailable);
  useEffect(() => { unavailable.current = onUnavailable; }, [onUnavailable]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true }); }
    catch { unavailable.current?.(); return; }
    renderer.setClearColor(0x000000, 0);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const canvas = renderer.domElement;
    canvas.setAttribute("aria-hidden", "true");
    host.appendChild(canvas);

    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(24, 1, 0.1, 60), root = new THREE.Group();
    const key = new THREE.DirectionalLight(0xfff7ec, 1.75);
    key.position.set(-1.5, 2.3, 3.4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -2.6, right: 2.6, top: 2, bottom: -2, near: 0.5, far: 9 });
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.012;
    scene.add(root, new THREE.HemisphereLight(0xffffff, 0xd9d2c6, 1.9), key);

    // Soft shadow on the wall behind: a blurred silhouette seen from the light.
    const caster = new THREE.OrthographicCamera(-2.7, 2.7, 1.8, -1.8, 0.1, 14);
    caster.position.set(-0.75, 1.25, 4.6);
    caster.lookAt(0, 0, 0);
    caster.updateMatrixWorld();
    const target = () => new THREE.WebGLRenderTarget(SHADOW_WIDTH, SHADOW_HEIGHT, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    const outline = target(), softA = target(), softB = target();
    const flat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    const blurMaterial = new THREE.ShaderMaterial({
      vertexShader: BLUR_VERTEX, fragmentShader: BLUR_FRAGMENT, depthTest: false, depthWrite: false,
      uniforms: { tMap: { value: null }, uStep: { value: new THREE.Vector2() } },
    });
    const blurScene = new THREE.Scene(), blurCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const blurQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blurMaterial);
    blurQuad.frustumCulled = false;
    blurScene.add(blurQuad);
    const wallMaterial = new THREE.ShaderMaterial({
      vertexShader: WALL_VERTEX, fragmentShader: WALL_FRAGMENT, transparent: true, depthWrite: false,
      uniforms: {
        tMap: { value: softB.texture }, uOpacity: { value: 0.24 },
        uCast: { value: new THREE.Matrix4().multiplyMatrices(caster.projectionMatrix, caster.matrixWorldInverse) },
      },
    });
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(14, 9), wallMaterial);
    wall.position.z = WALL;
    wall.renderOrder = -1;
    scene.add(wall);
    const castShadow = () => {
      wall.visible = false;
      scene.overrideMaterial = flat;
      renderer.setClearColor(0x000000, 1);
      renderer.setRenderTarget(outline);
      renderer.render(scene, caster);
      scene.overrideMaterial = null;
      wall.visible = true;
      for (const [from, to, x, y] of [[outline, softA, 1, 0], [softA, softB, 0, 1], [softB, softA, 1.6, 0], [softA, softB, 0, 1.6]] as const) {
        blurMaterial.uniforms.tMap.value = from.texture;
        blurMaterial.uniforms.uStep.value.set(x / SHADOW_WIDTH, y / SHADOW_HEIGHT);
        renderer.setRenderTarget(to);
        renderer.render(blurScene, blurCamera);
      }
      renderer.setRenderTarget(null);
      renderer.setClearColor(0x000000, 0);
    };

    const width = (image.width / image.height - CREASE * 2) / 3, total = width * 3 + CREASE * 2;
    const materials = [printSheet(image, width, total), backSheet(cover, paperColor, width, total)].map(source => {
      const map = new THREE.CanvasTexture(source);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = renderer.capabilities.getMaxAnisotropy();
      return new THREE.MeshStandardMaterial({ map, roughness: 0.88 });
    });
    const sheet = buildSheet(width, materials[0], materials[1]);
    root.add(sheet.front, sheet.back);

    // Reduced motion starts unfolded, so the offer never waits on an animation.
    let open = reduce;
    const flaps = [0, 1].map(() => ({ value: open ? 1 : 0, speed: 0, target: open ? 1 : 0, bend: 0, bendSpeed: 0, held: false }));
    const pose = { x: 0, y: 0, distance: 0 }, pointer = { x: 0, y: 0, inside: false, over: -1 };
    let raf = 0, last = 0, clock = 0, stagger = 0, awake = 0;
    let drag: { id: number; x: number; y: number; flap: number; reach: number; moved: boolean } | null = null;

    // With reduced motion every change needs a single frame.
    const wake = () => {
      awake = reduce ? 0 : SWAY_SECONDS;
      if (raf) return;
      last = 0;
      raf = requestAnimationFrame(frame);
    };
    const setOpen = (next: boolean, lead = next ? 0 : 1) => {
      window.clearTimeout(stagger);
      open = next;
      host.setAttribute("aria-expanded", String(open));
      flaps[lead].target = next ? 1 : 0;
      stagger = window.setTimeout(() => { flaps[1 - lead].target = next ? 1 : 0; wake(); }, reduce ? 0 : 170);
      wake();
    };
    const introTimer = reduce ? 0 : window.setTimeout(() => setOpen(true), introDelay);
    const resize = () => {
      // Layout size, not getBoundingClientRect: the card mounts while its parent is scaled down.
      const w = Math.max(1, host.clientWidth), h = Math.max(1, host.clientHeight);
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      wake();
    };

    const raycaster = new THREE.Raycaster(), ndc = new THREE.Vector2(), origin = new THREE.Vector3(), ahead = new THREE.Vector3();
    const aim = (event: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      ndc.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
      raycaster.setFromCamera(ndc, camera);
    };
    const pick = (event: PointerEvent) => {
      aim(event);
      const uv = raycaster.intersectObjects([sheet.front, sheet.back], false)[0]?.uv;
      return uv ? sheet.region(uv.x) : -1;
    };
    const sheetX = (event: PointerEvent) => {
      aim(event);
      ahead.copy(origin.copy(raycaster.ray.origin)).add(raycaster.ray.direction);
      root.worldToLocal(origin);
      root.worldToLocal(ahead);
      const step = ahead.z - origin.z;
      return origin.x + (ahead.x - origin.x) * (Math.abs(step) < 1e-6 ? 0 : -origin.z / step);
    };
    const onMove = (event: PointerEvent) => {
      wake();
      aim(event);
      pointer.x = ndc.x;
      pointer.y = -ndc.y;
      pointer.inside = true;
      if (drag?.id === event.pointerId) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 5) drag.moved = true;
        if (!drag.moved || drag.flap < 0) return;
        const side = drag.flap === 0 ? -1 : 1;
        const angle = Math.acos(clamp((sheetX(event) - side * width / 2) * side / drag.reach, -1, 1));
        flaps[drag.flap].target = clamp(1 - (angle - REST) / (Math.PI - REST), 0, 1.02);
        return;
      }
      pointer.over = pick(event);
      host.classList.toggle("is-over", pointer.over >= 0);
    };
    const onDown = (event: PointerEvent) => {
      if (event.button > 0) return;
      const hit = pick(event);
      if (hit < 0) return;
      window.clearTimeout(introTimer);
      const flap = hit === 0 ? 0 : hit === 2 ? 1 : -1, side = flap === 0 ? -1 : 1, x = sheetX(event);
      const from = flap === 0 && flaps[0].value < 0.5 ? x + width / 2 : (x - side * width / 2) * side;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, flap, reach: clamp(Math.abs(from), width * 0.35, width), moved: false };
      if (flap >= 0) flaps[flap].held = true;
      host.setPointerCapture(event.pointerId);
      host.classList.add("is-dragging");
      wake();
    };
    const onUp = (event: PointerEvent) => {
      if (drag?.id !== event.pointerId) return;
      const held = drag;
      drag = null;
      wake();
      host.classList.remove("is-dragging");
      for (const flap of flaps) flap.held = false;
      if (!held.moved) {
        // A cancelled touch is the page scrolling, not a tap.
        if (event.type === "pointerup") setOpen(!open);
      } else if (held.flap >= 0) {
        const flap = flaps[held.flap];
        setOpen(flap.speed > 1.4 || flap.speed >= -1.4 && flap.value > 0.5, held.flap);
      }
    };
    const onLeave = () => { pointer.inside = false; pointer.over = -1; host.classList.remove("is-over"); wake(); };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      window.clearTimeout(introTimer);
      setOpen(!open);
    };

    const frame = (now: number) => {
      const dt = last ? Math.min(0.034, (now - last) / 1000) : 1 / 60;
      last = now;
      // Slow down over the last second, so the sway does not stop with a jerk.
      if (!reduce) clock += dt * Math.min(1, awake);
      const angles = [0, 0], bends = [0, 0];
      flaps.forEach((flap, index) => {
        let goal = flap.target;
        if (!drag) {
          if (index === 0 && !open && pointer.over >= 0) goal = Math.max(goal, HOVER_LIFT);
          else if (open && pointer.over === index * 2 && flap.target === 1) goal = 1 - HOVER_LIFT * 0.45;
        }
        const stiffness = flap.held ? 520 : 105, damping = 2 * Math.sqrt(stiffness) * (flap.held ? 0.9 : 0.74);
        for (let i = 0; i < 2; i++) {
          flap.speed += ((goal - flap.value) * stiffness - flap.speed * damping) * (dt / 2);
          flap.value += flap.speed * (dt / 2);
          if (flap.value < 0) { flap.value = 0; flap.speed = Math.abs(flap.speed) * 0.12; }
        }
        if (reduce) { flap.value = goal; flap.speed = 0; }
        const angle = REST + (Math.PI - REST) * (1 - flap.value);
        const side = index === 0 ? 1 : -1, rest = (index === 0 ? 0.16 : -0.13) * flap.value;
        const wanted = rest + clamp(flap.speed * (Math.PI - REST) * 0.085, -0.62, 0.62) * side;
        flap.bendSpeed += ((wanted - flap.bend) * 150 - flap.bendSpeed * 11) * dt;
        flap.bend += flap.bendSpeed * dt;
        if (reduce) flap.bend = rest;
        const room = 1.5 * Math.max(0, Math.PI - angle - 0.04) / width;
        if (flap.bend * side > room) {
          flap.bend = room * side;
          if (flap.bendSpeed * side > 0) flap.bendSpeed = 0;
        }
        angles[index] = angle;
        bends[index] = flap.bend;
      });
      sheet.shape(angles, bends);
      const spread = (flaps[0].value + flaps[1].value) / 2, ease = 1 - Math.exp(-dt * 4.5);
      pose.x += ((pointer.inside && !reduce ? pointer.x : 0) - pose.x) * ease;
      pose.y += ((pointer.inside && !reduce ? pointer.y : 0) - pose.y) * ease;
      root.rotation.set(
        mix(0.12, 0.05, spread) + pose.y * 0.08 + Math.sin(clock * 0.37 + 1.3) * 0.01,
        mix(-0.3, -0.07, spread) + pose.x * 0.12 + Math.sin(clock * 0.5) * 0.012,
        Math.sin(clock * 0.43 + 0.6) * 0.006);
      root.position.set(mix(-width * 0.04, 0, spread), Math.sin(clock * 0.6) * 0.008, 0);
      const reach = Math.tan(camera.fov * Math.PI / 360) * 2;
      const wanted = Math.max(mix(1.42, 1.3, spread) / reach, mix(width * 1.5, total * 1.04, spread) / (reach * camera.aspect));
      pose.distance = pose.distance && !reduce ? pose.distance + (wanted - pose.distance) * (1 - Math.exp(-dt * 5)) : wanted;
      camera.position.set(0, 0, pose.distance);
      castShadow();
      renderer.render(scene, camera);
      awake -= dt;
      raf = awake > 0 ? requestAnimationFrame(frame) : 0;
    };

    const observer = new ResizeObserver(resize);
    observer.observe(host);
    const listeners = new AbortController(), options = { signal: listeners.signal };
    host.addEventListener("pointermove", onMove, options);
    host.addEventListener("pointerdown", onDown, options);
    host.addEventListener("pointerup", onUp, options);
    host.addEventListener("pointercancel", onUp, options);
    host.addEventListener("pointerleave", onLeave, options);
    host.addEventListener("keydown", onKey, options);
    host.setAttribute("aria-expanded", String(open));
    resize();
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(introTimer);
      window.clearTimeout(stagger);
      observer.disconnect();
      listeners.abort();
      host.classList.remove("is-over", "is-dragging");
      for (const mesh of [sheet.front, sheet.back, wall, blurQuad]) mesh.geometry.dispose();
      for (const material of materials) { material.map?.dispose(); material.dispose(); }
      for (const item of [wallMaterial, blurMaterial, flat, outline, softA, softB]) item.dispose();
      key.shadow.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [image, cover, paperColor, introDelay]);

  return <div ref={hostRef} className="foldout" role="button" tabIndex={0} aria-label={label}/>;
}
