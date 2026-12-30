"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { buildBulbParts, buildTwistedWires } from "./geometry";
import { createRope, MAX_SCROLL_IMPULSE, STEP } from "./rope";
import { STRING_LIGHTS_DEFAULTS as defaults, type StringLightsProps } from "./settings";
import { bulbOpacity, bulbPower, cableOpacity, strandTiming, type StrandSequence } from "./sequence";
import {
  BULB_VERT, COMPOSITE_FRAG, DOWN_FRAG, FILAMENT_FRAG, FULLSCREEN_VERT, GLASS_BACK_FRAG,
  GLASS_FRONT_FRAG, MAX_BULBS, PLASTIC_FRAG, PLASTIC_VERT, UP_FRAG,
} from "./shaders";

export type { StringLightsProps } from "./settings";
export type StringLightsStatus = "ready" | "lost" | "unavailable";

type LiveOptions = Required<Omit<StringLightsProps, "count" | "shape" | "className">> & {
  lit: boolean;
  mobile: boolean;
  animationEnabled: boolean;
  animationSeconds: number;
  onStatus?: (status: StringLightsStatus) => void;
};

const INTERACTION_SECONDS = 1.6;
const SETTLE_SECONDS = 2;
const LIGHT_SECONDS = 0.5;
const LAYOUT_SECONDS = 0.34;
const QUIET_STEPS = 30;
// A 120 Hz screen draws every second frame. Screens up to 100 Hz draw them all.
const MIN_FRAME_MS = 9.5;
const FOV = 30;

const hash = (n: number) => {
  const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
};

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

type SceneOptions = {
  host: HTMLDivElement;
  renderer: THREE.WebGLRenderer;
  count: number;
  shape: "c9" | "globe";
  landing: boolean;
  sequence?: StrandSequence;
  read: () => LiveOptions;
  arrival: { started: boolean; remaining: number };
};

function mountScene({ host, renderer, count, shape, landing, sequence, read, arrival }: SceneOptions) {
  const canvas = renderer.domElement;
  const surface = landing ? host.parentElement ?? host : host;
  const copy = landing ? surface.querySelector<HTMLElement>(".hero-copy") : null;
  const n = Math.max(2, Math.min(MAX_BULBS, Math.round(count)));
  const timing = strandTiming(n);
  const size = Math.max(8, read().bulbSize);
  const initialMobile = read().mobile;
  const wireRadius = Math.max(1.1, size * 0.044);
  const parts = buildBulbParts(shape, size, wireRadius);
  const clear = shape === "globe" ? 1 : 0;
  // Shorter spans need less downward acceleration to keep the first swing
  // inside the compact hero's copy mask, even with many rope constraints.
  const rope = createRope(n, parts.reach, landing && initialMobile ? .26 : 1);
  const { pos, tips, total, left, right, bulbNode, pinned } = rope;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 20000);
  const glassBlend = {
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  };
  // Keep depth writes for the wire, sockets and filaments while the glass
  // back and front surfaces blend in their existing order.
  const visibleBlend = sequence ? { ...glassBlend, depthWrite: true } : {};
  const lightUniforms = {
    uCount: { value: n },
    uCableOpacity: { value: sequence ? 0 : 1 },
    uLightPos: { value: Array.from({ length: MAX_BULBS }, () => new THREE.Vector3()) },
    uLightCol: { value: Array.from({ length: MAX_BULBS }, () => new THREE.Vector3()) },
    uFalloff: { value: 1 / (size * size * 1.6) },
    uKey: { value: 0.05 },
    uAmbient: { value: 1 },
    uSpec: { value: 1 },
    uBase: { value: new THREE.Color(read().wireColor) },
    uEnvTop: { value: new THREE.Color() },
    uEnvBottom: { value: new THREE.Color() },
  };
  const plastic = new THREE.ShaderMaterial({
    vertexShader: PLASTIC_VERT, fragmentShader: PLASTIC_FRAG, uniforms: lightUniforms, side: THREE.DoubleSide,
    ...visibleBlend,
    forceSinglePass: true,
  });
  const bulbUniforms = {
    uFilament: { value: parts.filamentLocal },
    uSize: { value: size },
    uLocalSize: { value: size },
    uBright: { value: 1 },
    uPower: { value: Number(read().lit) },
    uClear: { value: clear },
    uDay: { value: 0 },
    uLobe: { value: 0.5 },
    uTip: { value: parts.tip },
    uEnvTop: lightUniforms.uEnvTop,
    uEnvBottom: lightUniforms.uEnvBottom,
  };
  const glassBack = new THREE.ShaderMaterial({
    vertexShader: BULB_VERT, fragmentShader: GLASS_BACK_FRAG, uniforms: bulbUniforms, side: THREE.BackSide, ...glassBlend,
  });
  const glassFront = new THREE.ShaderMaterial({
    vertexShader: BULB_VERT, fragmentShader: GLASS_FRONT_FRAG, uniforms: bulbUniforms, side: THREE.FrontSide, ...glassBlend,
  });
  const filament = new THREE.ShaderMaterial({ vertexShader: BULB_VERT, fragmentShader: FILAMENT_FRAG, uniforms: bulbUniforms, ...visibleBlend });

  const colorAttr = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
  const levelAttr = new THREE.InstancedBufferAttribute(new Float32Array(n).fill(1), 1);
  const appearanceAttr = new THREE.InstancedBufferAttribute(new Float32Array(n * 2).fill(1), 2);
  colorAttr.setUsage(THREE.DynamicDrawUsage);
  levelAttr.setUsage(THREE.DynamicDrawUsage);
  appearanceAttr.setUsage(THREE.DynamicDrawUsage);
  parts.socket.setAttribute("aAppearance", appearanceAttr);
  for (const geometry of [parts.glass, parts.filament]) {
    geometry.setAttribute("aColor", colorAttr);
    geometry.setAttribute("aLevel", levelAttr);
    geometry.setAttribute("aAppearance", appearanceAttr);
  }
  const sockets = new THREE.InstancedMesh(parts.socket, plastic, n);
  const glasses = new THREE.InstancedMesh(parts.glass, glassFront, n);
  const glassBacks = new THREE.InstancedMesh(parts.glass, glassBack, n);
  const filaments = new THREE.InstancedMesh(parts.filament, filament, n);
  const bulbs = [sockets, glasses, glassBacks, filaments];
  for (const mesh of bulbs) {
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
  }
  glassBacks.renderOrder = 2;
  glasses.renderOrder = 3;
  if (sequence) filaments.renderOrder = 1;
  const wires = buildTwistedWires(total, wireRadius, plastic, scene);

  const down = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT, fragmentShader: DOWN_FRAG,
    uniforms: {
      tSrc: { value: null as THREE.Texture | null }, uTexel: { value: new THREE.Vector2() },
      uFirst: { value: 0 }, uThreshold: { value: 1 },
    },
    depthTest: false, depthWrite: false,
  });
  const up = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT, fragmentShader: UP_FRAG,
    uniforms: { tSrc: { value: null as THREE.Texture | null }, uTexel: { value: new THREE.Vector2() }, uWeight: { value: 1 } },
    depthTest: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending,
  });
  const composite = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT, fragmentShader: COMPOSITE_FRAG,
    uniforms: {
      tScene: { value: null as THREE.Texture | null }, tBloom: { value: null as THREE.Texture | null }, uBloom: { value: 1 },
    },
    depthTest: false, depthWrite: false,
  });
  const quadGeometry = new THREE.BufferGeometry();
  quadGeometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const quad = new THREE.Mesh(quadGeometry, down);
  quad.frustumCulled = false;
  const quadScene = new THREE.Scene();
  quadScene.add(quad);
  const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const supportedSamples: Int32Array = initialMobile
    ? new Int32Array(0)
    : gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) ?? new Int32Array(0);
  const samples = supportedSamples.reduce((best, supported) => Math.max(best, supported <= 4 ? supported : 0), 0);
  const sceneTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples });
  const mipLevels = landing ? 5 : 6;
  const mips = Array.from({ length: mipLevels }, () => new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
  }));
  let mipCount = 0;

  let width = 0;
  let height = 0;
  let pixelRatio = 0;
  let bufferMobile = initialMobile;
  let buffersDirty = true;
  let distance = 1;
  let copyStart = Infinity;
  let intersecting = false;
  let contextLost = gl.isContextLost();
  let checkFramebuffer = true;
  let presented = false;
  let failed = false;
  let raf = 0;
  let last: number | null = null;
  let accumulator = 0;
  let clock = 0;
  let arrivalUntil = read().animationEnabled && read().lit ? (arrival.started ? arrival.remaining : read().animationSeconds) : 0;
  let activeUntil = arrivalUntil;
  let settleUntil = activeUntil + SETTLE_SECONDS;
  let introPending = !arrival.started && read().intro && read().animationEnabled && read().lit;
  let introStart: number | null = null;
  let frozenIntroTime: number | null = null;
  let resting = activeUntil <= 0;
  let quietSteps = 0;
  let poseDirty = true;
  let power = Number(read().lit);
  let powerFrom = power;
  let powerTarget = power;
  let powerElapsed = LIGHT_SECONDS;
  let placed = false;
  let layoutElapsed = LAYOUT_SECONDS;
  let slack = 0;
  let bulbScale = 1;
  let lastScroll = window.scrollY;
  let scrollImpulse = 0;
  const from = { left: new THREE.Vector3(), right: new THREE.Vector3(), slack: 0, scale: 1, distance: 1 };
  const target = { left: new THREE.Vector3(), right: new THREE.Vector3(), slack: 0, scale: 1, distance: 1 };
  const nextLeft = new THREE.Vector3();
  const nextRight = new THREE.Vector3();
  let palette: string[] | undefined;
  const bulbColors = Array.from({ length: n }, () => new THREE.Color());
  const hover = new Float32Array(n);
  const phases = Array.from({ length: n }, (_, i) => hash(i + 11) * 6.283);
  const speeds = Array.from({ length: n }, (_, i) => 0.6 + hash(i + 29) * 0.9);
  const delays = Array.from({ length: n }, (_, i) => 0.55 + (i / (n - 1)) * 1.1 + hash(i + 3) * 0.12);

  const screenCable = new Float32Array(total * 2);
  const matrix = new THREE.Matrix4();
  const ax = new THREE.Vector3();
  const ay = new THREE.Vector3();
  const az = new THREE.Vector3();
  const scaleVector = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const screen = new THREE.Vector3();
  const world = new THREE.Vector3();
  const tempColor = new THREE.Color();
  const warm = new THREE.Color("#ffb066");
  function toScreen(x: number, y: number, z: number) {
    screen.set(x, y, z).project(camera);
    screen.x = (screen.x + 1) * 0.5 * width;
    screen.y = (1 - screen.y) * 0.5 * height;
    return screen;
  }
  function updatePose() {
    for (let i = 0; i < total; i++) {
      const k = i * 3;
      const p = toScreen(pos[k], pos[k + 1], pos[k + 2]);
      screenCable[i * 2] = p.x;
      screenCable[i * 2 + 1] = p.y;
    }
    for (let i = 0; i < n; i++) {
      const node = bulbNode(i) * 3;
      const t = i * 3;
      ay.set(pos[node] - tips[t], pos[node + 1] - tips[t + 1], pos[node + 2] - tips[t + 2]).normalize();
      const before = node - 3;
      const after = node + 3;
      tangent.set(pos[after] - pos[before], pos[after + 1] - pos[before + 1], pos[after + 2] - pos[before + 2]).normalize();
      ax.copy(tangent).addScaledVector(ay, -tangent.dot(ay)).normalize();
      az.crossVectors(ax, ay);
      matrix.makeBasis(ax, ay, az).scale(scaleVector.setScalar(bulbScale));
      matrix.setPosition(pos[node], pos[node + 1], pos[node + 2]);
      for (const mesh of bulbs) mesh.setMatrixAt(i, matrix);
      lightUniforms.uLightPos.value[i].copy(parts.filamentLocal).applyMatrix4(matrix);
    }
    for (const mesh of bulbs) mesh.instanceMatrix.needsUpdate = true;
    wires.update(pos);
    poseDirty = false;
  }

  function updateIllumination(playing: boolean, frame: number, progress: number, interactive: boolean) {
    const { colors, twinkle, brightness, theme, wireColor, glow } = read();
    if (palette !== colors) {
      palette = colors;
      const list = colors.length ? colors : defaults.colors;
      bulbColors.forEach((color, i) => {
        color.set(list[i % list.length]);
        colorAttr.setXYZ(i, color.r, color.g, color.b);
      });
      colorAttr.needsUpdate = true;
    }
    const day = theme === "light";
    const bright = Math.max(0, brightness);
    lightUniforms.uBase.value.set(wireColor || defaults.wireColor);
    lightUniforms.uKey.value = day ? 0.55 : 0.5;
    lightUniforms.uSpec.value = day ? 0.7 : 0.55;
    const elapsed = progress * timing.total;
    lightUniforms.uCableOpacity.value = sequence ? cableOpacity(timing, elapsed) : 1;
    lightUniforms.uEnvTop.value.setRGB(day ? 0.85 : 0.035, day ? 0.86 : 0.034, day ? 0.88 : 0.045);
    lightUniforms.uEnvBottom.value.setRGB(day ? 0.35 : 0.006, day ? 0.35 : 0.006, day ? 0.36 : 0.009);
    bulbUniforms.uDay.value = day ? 1 : 0;
    bulbUniforms.uLobe.value = day ? 3.2 : 0.9;
    bulbUniforms.uBright.value = bright * (day ? 0.3 : 1);
    bulbUniforms.uPower.value = power;

    const introTime = frozenIntroTime ?? (introStart === null ? 100 : clock - introStart);
    const motionWeight = playing && power > 0 ? (pinned.index > 0 ? 1 : smooth(0, 0.45, activeUntil - clock)) : 0;
    const scaledSize = bulbUniforms.uSize.value;
    let visibleCount = 0;
    let anyLit = false;
    for (let i = 0; i < n; i++) {
      const delay = delays[i];
      const ignition = introTime >= 100 ? 1 : smooth(delay, delay + 0.5, introTime);
      const flick = introTime > delay && introTime < delay + 0.32 ? 0.65 + 0.35 * Math.sin((introTime - delay) * 70 + i) : 1;
      let level = ignition * flick;
      if (twinkle && motionWeight > 0) {
        const phase = phases[i];
        const speed = speeds[i];
        const breathe = 0.86 + 0.14 * Math.sin(clock * speed + phase);
        const dipWave = Math.sin(clock * 0.31 * speed + phase * 2.3) * 0.5 + 0.5;
        const dip = 1 - 0.62 * smooth(0.9, 1, dipWave);
        level *= 1 + (breathe * dip - 1) * motionWeight;
      }
      hover[i] *= motionWeight > 0 ? 0.92 ** (frame * 60) : 0;
      level *= 1 + hover[i] * 0.35 * motionWeight;
      // Pause the existing interaction twinkle at its current value while
      // the electrical sequence runs. Reversing changes only the playhead.
      if (interactive) levelAttr.setX(i, level);
      else level = levelAttr.getX(i);
      const opacity = sequence ? bulbOpacity(timing, elapsed, i) : 1;
      const powered = sequence ? bulbPower(timing, elapsed, i) : 1;
      appearanceAttr.setXY(i, opacity, powered);
      if (opacity > 0) visibleCount++;
      if (powered > 0) anyLit = true;
      const color = bulbColors[i];
      const tint = clear ? tempColor.copy(warm).lerp(color, 0.45) : color;
      const strength = level * bright * (day ? 0.55 : 1) * (clear ? 1.1 : 1.35) * scaledSize * scaledSize * 0.0042 * power * powered;
      lightUniforms.uLightCol.value[i].set(tint.r * strength, tint.g * strength, tint.b * strength);
    }
    levelAttr.needsUpdate = true;
    appearanceAttr.needsUpdate = true;
    for (const mesh of bulbs) mesh.count = visibleCount;
    lightUniforms.uCount.value = power > 0 && anyLit ? visibleCount : 0;
    composite.uniforms.uBloom.value = anyLit ? Math.max(0, glow) * (day ? 0.32 : 0.95) * power : 0;
  }

  function pass(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null, clearFirst: boolean) {
    quad.material = material;
    renderer.setRenderTarget(target);
    if (clearFirst) renderer.clear();
    renderer.render(quadScene, quadCamera);
  }

  function render() {
    renderer.setRenderTarget(sceneTarget);
    if (checkFramebuffer) {
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error("String light render target unavailable");
      }
      checkFramebuffer = false;
    }
    renderer.clear();
    renderer.render(scene, camera);
    const used = composite.uniforms.uBloom.value > 0 ? mipCount : 0;
    let source = sceneTarget;
    for (let i = 0; i < used; i++) {
      down.uniforms.tSrc.value = source.texture;
      down.uniforms.uTexel.value.set(1 / source.width, 1 / source.height);
      down.uniforms.uFirst.value = i === 0 ? 1 : 0;
      pass(down, mips[i], true);
      source = mips[i];
    }
    for (let i = used - 1; i > 0; i--) {
      up.uniforms.tSrc.value = mips[i].texture;
      up.uniforms.uTexel.value.set(1 / mips[i].width, 1 / mips[i].height);
      pass(up, mips[i - 1], false);
    }
    composite.uniforms.tScene.value = sceneTarget.texture;
    composite.uniforms.tBloom.value = used > 0 ? mips[0].texture : null;
    pass(composite, null, true);
  }

  function setBulbScale(scale: number) {
    bulbScale = scale;
    bulbUniforms.uSize.value = size * scale;
    lightUniforms.uFalloff.value = 1 / (bulbUniforms.uSize.value ** 2 * 1.6);
  }

  function frameCamera(viewDistance: number) {
    distance = viewDistance;
    camera.aspect = width / height;
    // Keep the focal plane at one world unit per CSS pixel as the camera moves.
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(height / (2 * distance)));
    camera.position.set(0, 0, distance);
    camera.near = distance * 0.1;
    camera.far = Math.max(distance * 4, width * 2);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  function arrange() {
    if (!width || !height) return;
    const { animationEnabled, bulbSize, depth, sag } = read();
    const zl = -Math.max(0, depth) * width * 0.4;
    const zr = Math.max(0, depth) * width * 0.06;
    const inset = landing ? 11 : Math.max(12, height * 0.05);
    const anchorY = height / 2 - inset;
    const insetX = landing ? 2 * wireRadius : size * 2.5;
    const reachX = width / 2 + insetX;
    const referenceDistance = height / (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)));
    target.distance = landing ? Math.max(referenceDistance, width * 1.25) : referenceDistance;
    const leftScale = (target.distance - zl) / target.distance;
    const rightScale = (target.distance - zr) / target.distance;
    target.left.set(-reachX * leftScale, anchorY * leftScale, zl);
    target.right.set(reachX * rightScale, anchorY * rightScale, zr);
    target.scale = Math.max(8, bulbSize) / size;

    const sagAmount = THREE.MathUtils.clamp(sag, 0, 1);
    target.slack = 0.02 + sagAmount * 0.2;
    if (landing) {
      // Keep the original cable length as the hero gains vertical clearance for the drop.
      const span = target.left.distanceTo(target.right);
      const dip = Math.min(width * (0.04 + sagAmount * 0.12), height * 0.24);
      target.slack = Math.min(target.slack, Math.hypot(span, 2 * dip) / span - 1);
    }
    // A strand scaled for twice this span can fall outside the new canvas during interpolation.
    const reframe = landing && placed && target.distance * 2 <= distance;
    if (!placed || !animationEnabled || reframe || sequence) {
      left.copy(target.left);
      right.copy(target.right);
      slack = target.slack;
      frameCamera(target.distance);
      setBulbScale(target.scale);
      rope.place(!placed && introPending && !landing, slack, parts.reach * bulbScale);
      placed = true;
      layoutElapsed = LAYOUT_SECONDS;
      poseDirty = true;
      if (reframe && animationEnabled && !sequence) wakePhysics();
      return;
    }
    from.left.copy(left);
    from.right.copy(right);
    from.slack = slack;
    from.scale = bulbScale;
    from.distance = distance;
    frameCamera(distance);
    layoutElapsed = 0;
    wakePhysics();
  }

  function stepLayout(frame: number) {
    layoutElapsed = Math.min(LAYOUT_SECONDS, layoutElapsed + frame);
    const t = 1 - (1 - layoutElapsed / LAYOUT_SECONDS) ** 3;
    slack = THREE.MathUtils.lerp(from.slack, target.slack, t);
    if (from.distance !== target.distance) frameCamera(THREE.MathUtils.lerp(from.distance, target.distance, t));
    setBulbScale(THREE.MathUtils.lerp(from.scale, target.scale, t));
    rope.moveAnchors(nextLeft.lerpVectors(from.left, target.left, t), nextRight.lerpVectors(from.right, target.right, t), slack, parts.reach * bulbScale);
    poseDirty = true;
  }

  function resize() {
    const rect = host.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    const { mobile } = read();
    const maxDpr = mobile ? 1.25 : 2;
    const referenceHeight = mobile ? 82 : 112;
    const stageDpr = landing && h > referenceHeight ? Math.max(1, maxDpr * Math.sqrt(referenceHeight / h)) : maxDpr;
    const dpr = Math.min(stageDpr, window.devicePixelRatio || 1, renderer.capabilities.maxTextureSize / Math.max(1, w, h));
    const areaChanged = w !== width || h !== height;
    if (!areaChanged && dpr === pixelRatio && mobile === bufferMobile) return;
    width = w;
    height = h;
    pixelRatio = dpr;
    bufferMobile = mobile;
    // Match the hero's copy mask when picking through the transparent stage.
    if (copy) {
      copyStart = (parseFloat(getComputedStyle(surface).paddingTop) || 0) + (parseFloat(getComputedStyle(copy).paddingTop) || 0);
    }
    finishGesture();
    if (!width || !height) {
      stopFrames();
      return;
    }
    buffersDirty = true;
    if (areaChanged) arrange();
    start();
  }

  function resizeBuffers() {
    buffersDirty = false;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    sceneTarget.setSize(canvas.width, canvas.height);
    checkFramebuffer = true;
    let mw = canvas.width;
    let mh = canvas.height;
    mipCount = 0;
    const levels = bufferMobile ? (landing && size <= 16 ? 3 : 4) : mipLevels;
    for (let i = 0; i < levels; i++) {
      const divisor = i === 0 && bufferMobile ? 3 : 2;
      mw = Math.max(1, Math.floor(mw / divisor));
      mh = Math.max(1, Math.floor(mh / divisor));
      mips[i].setSize(mw, mh);
      if (mw >= 4 && mh >= 4) mipCount++;
    }
  }

  function canRender() {
    return !failed && !contextLost && intersecting && !document.hidden && width > 0 && height > 0;
  }

  function canMoveStrand(now = performance.now()) {
    return !sequence || (sequence.target === 1 && sequence.progress(now) === 1);
  }

  function stopFrames() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    last = null;
    accumulator = 0;
  }

  function start() {
    if (!raf && canRender()) raf = requestAnimationFrame(loop);
  }

  function wakePhysics() {
    settleUntil = Math.max(activeUntil, clock) + SETTLE_SECONDS;
    resting = false;
    quietSteps = 0;
    start();
  }

  function wake(seconds = INTERACTION_SECONDS) {
    activeUntil = Math.max(activeUntil, clock + seconds);
    wakePhysics();
  }

  function loop(now: number) {
    raf = 0;
    if (!canRender()) return;
    if (last !== null && now - last < MIN_FRAME_MS) {
      start();
      return;
    }
    try {
      if (!arrival.started) {
        arrival.started = true;
        if (introPending) introStart = clock;
        introPending = false;
      }
      const { animationEnabled, swing } = read();
      const frame = last === null ? 1 / 60 : Math.max(0, (now - last) / 1000);
      const progress = sequence?.progress(now) ?? 1;
      const interactive = canMoveStrand(now);
      last = now;
      if (buffersDirty) resizeBuffers();
      if (power !== powerTarget) {
        powerElapsed = Math.min(LIGHT_SECONDS, powerElapsed + frame);
        power = powerElapsed === LIGHT_SECONDS ? powerTarget : THREE.MathUtils.lerp(powerFrom, powerTarget, smooth(0, LIGHT_SECONDS, powerElapsed));
      }
      if (interactive && animationEnabled && (pinned.index > 0 || clock < activeUntil || (!resting && clock < settleUntil))) {
        clock += frame;
        arrival.remaining = Math.max(0, arrivalUntil - clock);
        if (layoutElapsed < LAYOUT_SECONDS) stepLayout(frame);
        if (!resting) {
          accumulator += Math.min(0.05, frame);
          while (accumulator >= STEP) {
            if (scrollImpulse) {
              rope.pushByScroll(scrollImpulse);
              scrollImpulse = 0;
            }
            rope.step(swing);
            accumulator -= STEP;
            poseDirty = true;
            quietSteps = layoutElapsed === LAYOUT_SECONDS && pinned.index < 0 && rope.energy() < 0.02 * total ? quietSteps + 1 : 0;
            if (quietSteps >= QUIET_STEPS) {
              resting = true;
              break;
            }
          }
        }
      }
      const playing = interactive && animationEnabled && (pinned.index > 0 || clock < activeUntil);
      const settling = interactive && animationEnabled && !resting && clock < settleUntil;
      if (interactive && !playing && !settling) {
        resting = true;
        if (power === powerTarget) {
          introStart = null;
          frozenIntroTime = null;
        }
        rope.freeze();
      }
      if (poseDirty) updatePose();
      updateIllumination(playing, frame, progress, interactive);
      render();
      if (gl.isContextLost()) {
        onContextLost();
        return;
      }
      if (!presented) {
        presented = true;
        host.dataset.lightsReady = "";
        canvas.style.visibility = "";
        read().onStatus?.("ready");
      }
      const outstanding = sequence && (sequence.remaining(now) > 0 || sequence.progress(now) !== progress);
      if (playing || settling || power !== powerTarget || outstanding) start();
      else stopFrames();
    } catch {
      if (gl.isContextLost()) onContextLost();
      else {
        failed = true;
        stopFrames();
        finishGesture();
        delete host.dataset.lightsReady;
        canvas.style.visibility = "hidden";
        read().onStatus?.("unavailable");
      }
    }
  }

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hitGlass = new THREE.Mesh(parts.glass, plastic);
  const hitSocket = new THREE.Mesh(parts.socket, plastic);
  const hits: THREE.Intersection[] = [];
  const cursor = (value?: "grab" | "grabbing") => {
    if (value) surface.dataset.lightsCursor = value;
    else delete surface.dataset.lightsCursor;
  };
  const local = (event: PointerEvent) => {
    const rect = host.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const inLights = (event: PointerEvent, x: number, y: number) => (
    presented && canRender() && canMoveStrand() && read().animationEnabled && x >= 0 && x < width && y >= 0 && y < height
    && (y < copyStart || (!read().mobile && x > width * 0.49))
    && !(event.target instanceof Element && event.target.closest("a, button, input, select, textarea, label, [contenteditable], [role='button'], .hero-copy > *, .hero-search, .hero-note, .hero-photo-label"))
  );

  function pick(x: number, y: number) {
    raycaster.setFromCamera(ndc.set(x / width * 2 - 1, 1 - y / height * 2), camera);
    let closest = Infinity;
    let bulb = -1;
    for (let i = 0; i < n; i++) {
      glasses.getMatrixAt(i, hitGlass.matrixWorld);
      hitSocket.matrixWorld.copy(hitGlass.matrixWorld);
      hits.length = 0;
      hitGlass.raycast(raycaster, hits);
      hitSocket.raycast(raycaster, hits);
      for (const hit of hits) {
        if (hit.distance < closest) {
          closest = hit.distance;
          bulb = i;
        }
      }
    }
    if (bulb >= 0) return bulbNode(bulb);

    let best = -1;
    let bestDistance = Infinity;
    for (let i = 0; i < total - 1; i++) {
      const a = i * 2;
      const ax = screenCable[a];
      const ay = screenCable[a + 1];
      const dx = screenCable[a + 2] - ax;
      const dy = screenCable[a + 3] - ay;
      const t = THREE.MathUtils.clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      const separation = Math.hypot(x - ax - dx * t, y - ay - dy * t);
      const scale = distance / (distance - pos[i * 3 + 2]);
      if (separation < Math.max(3, wireRadius * 2.3 * scale) && separation < bestDistance) {
        best = THREE.MathUtils.clamp(Math.round(i + t), 1, total - 2);
        bestDistance = separation;
      }
    }
    return best;
  }

  function toWorld(x: number, y: number, z: number) {
    world.set(x / width * 2 - 1, 1 - y / height * 2, 0.5).unproject(camera).sub(camera.position);
    return world.multiplyScalar((z - camera.position.z) / world.z).add(camera.position);
  }

  let pointerId: number | null = null;
  let lastPointer: { x: number; y: number } | null = null;
  let offsetX = 0;
  let offsetY = 0;

  function finishGesture() {
    const id = pointerId;
    pointerId = null;
    pinned.index = -1;
    lastPointer = null;
    cursor();
    if (id !== null && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    return id !== null;
  }

  function onDown(event: PointerEvent) {
    if (pointerId !== null) {
      if (event.pointerId !== pointerId && event.pointerType === "touch") onBlur();
      return;
    }
    if (!event.isPrimary || event.button !== 0) return;
    const p = local(event);
    if (!inLights(event, p.x, p.y)) return;
    const index = pick(p.x, p.y);
    if (index <= 0) return;
    try { canvas.setPointerCapture(event.pointerId); }
    catch { return; }
    const k = index * 3;
    const hit = toWorld(p.x, p.y, pos[k + 2]);
    offsetX = pos[k] - hit.x;
    offsetY = pos[k + 1] - hit.y;
    Object.assign(pinned, { index, x: pos[k], y: pos[k + 1], z: pos[k + 2] });
    pointerId = event.pointerId;
    cursor("grabbing");
    wake();
  }

  function onMove(event: PointerEvent) {
    if (pointerId === null ? event.pointerType !== "mouse" : pointerId !== event.pointerId) return;
    const p = local(event);
    if (pointerId === event.pointerId) {
      if (event.pointerType === "mouse" && event.buttons === 0) {
        onBlur();
        return;
      }
      const target = toWorld(p.x, p.y, pinned.z);
      pinned.x = target.x + offsetX;
      pinned.y = target.y + offsetY;
      wake();
      return;
    }
    if (!inLights(event, p.x, p.y)) {
      lastPointer = null;
      cursor();
      return;
    }
    cursor(pick(p.x, p.y) > 0 ? "grab" : undefined);
    const previous = lastPointer;
    lastPointer = p;
    if (!previous) return;
    const vx = p.x - previous.x;
    const vy = p.y - previous.y;
    const speed = Math.hypot(vx, vy);
    if (speed <= 0.5) return;
    const push = 0.16 * Math.max(0.2, read().swing);
    const radius = Math.max(70, size * 3.5);
    let moved = false;
    for (let i = 1; i < total - 1; i++) {
      const k = i * 3;
      const d = Math.hypot(screenCable[i * 2] - p.x, screenCable[i * 2 + 1] - p.y);
      if (d > radius) continue;
      const f = (1 - d / radius) ** 2 * push;
      pos[k] += vx * f;
      pos[k + 1] -= vy * f;
      pos[k + 2] -= speed * f * 0.5;
      moved = true;
    }
    for (let i = 0; i < n; i++) {
      const t = i * 3;
      const s = toScreen(tips[t], tips[t + 1], tips[t + 2]);
      const d = Math.hypot(s.x - p.x, s.y - p.y);
      if (d > radius) continue;
      const f = (1 - d / radius) ** 2;
      tips[t] += vx * f * push * 1.6;
      tips[t + 1] -= vy * f * push * 1.6;
      hover[i] = Math.max(hover[i], f);
      moved = true;
    }
    if (moved) {
      poseDirty = true;
      wake();
    }
  }

  function onBlur() {
    if (finishGesture() && read().animationEnabled) wake();
  }

  function onUp(event: PointerEvent) {
    if (pointerId === event.pointerId) onBlur();
  }

  function onLeave() {
    if (pointerId === null) finishGesture();
  }

  function onScroll() {
    const next = window.scrollY;
    const delta = next - lastScroll;
    lastScroll = next;
    if (!delta || !presented || !canRender() || !canMoveStrand() || pinned.index >= 0 || !read().animationEnabled) return;
    scrollImpulse = THREE.MathUtils.clamp(scrollImpulse + delta * 0.018, -MAX_SCROLL_IMPULSE, MAX_SCROLL_IMPULSE);
    wakePhysics();
  }

  function updateVisibility() {
    if (canRender()) start();
    else {
      stopFrames();
      finishGesture();
      power = powerTarget;
      scrollImpulse = 0;
    }
  }

  function onContextLost(event?: Event) {
    event?.preventDefault();
    contextLost = true;
    presented = false;
    delete host.dataset.lightsReady;
    canvas.style.visibility = "hidden";
    updateVisibility();
    read().onStatus?.("lost");
  }

  function onContextRestored() {
    contextLost = false;
    checkFramebuffer = true;
    start();
  }

  const observer = new ResizeObserver(resize);
  const intersection = new IntersectionObserver(([entry]) => {
    intersecting = entry.isIntersecting;
    updateVisibility();
  });
  observer.observe(host);
  intersection.observe(host);
  window.addEventListener("resize", resize, { passive: true });
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("blur", onBlur);
  document.addEventListener("visibilitychange", updateVisibility);
  surface.addEventListener("pointerdown", onDown, { passive: true });
  surface.addEventListener("pointermove", onMove, { passive: true });
  surface.addEventListener("pointerup", onUp);
  surface.addEventListener("pointercancel", onUp);
  surface.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("lostpointercapture", onUp);
  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);
  const unsubscribe = sequence?.subscribe(() => {
    if (sequence.target === 0) {
      finishGesture();
      scrollImpulse = 0;
      rope.freeze();
    }
    start();
  });
  resize();

  return {
    update(previous: LiveOptions) {
      const options = read();
      if (previous.lit !== options.lit) {
        powerFrom = power;
        powerTarget = Number(options.lit);
        powerElapsed = 0;
        if (!options.lit) {
          if (introStart !== null) frozenIntroTime = clock - introStart;
          introPending = false;
          activeUntil = arrivalUntil = clock;
          arrival.remaining = 0;
          if (!resting) wakePhysics();
        } else {
          introStart = null;
          frozenIntroTime = null;
        }
      }
      if (!options.animationEnabled) {
        power = powerTarget;
        if (previous.animationEnabled) {
          finishGesture();
          const midLayout = introPending || layoutElapsed < LAYOUT_SECONDS;
          introPending = false;
          introStart = frozenIntroTime = null;
          activeUntil = settleUntil = arrivalUntil = clock;
          arrival.remaining = scrollImpulse = 0;
          resting = true;
          rope.freeze();
          if (midLayout) arrange();
        }
      } else if (!canRender()) power = powerTarget;
      if (previous.mobile !== options.mobile) resize();
      if (previous.sag !== options.sag || previous.depth !== options.depth || previous.bulbSize !== options.bulbSize) arrange();
      start();
    },
    dispose() {
      stopFrames();
      unsubscribe?.();
      finishGesture();
      observer.disconnect();
      intersection.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", updateVisibility);
      surface.removeEventListener("pointerdown", onDown);
      surface.removeEventListener("pointermove", onMove);
      surface.removeEventListener("pointerup", onUp);
      surface.removeEventListener("pointercancel", onUp);
      surface.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("lostpointercapture", onUp);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      renderer.setRenderTarget(null);
      renderer.renderLists.dispose();
      [parts.socket, parts.glass, parts.filament, quadGeometry].forEach(geometry => geometry.dispose());
      wires.dispose();
      bulbs.forEach(mesh => mesh.dispose());
      [plastic, glassBack, glassFront, filament, down, up, composite].forEach(material => material.dispose());
      [sceneTarget, ...mips].forEach(target => target.dispose());
    },
  };
}

type StringLightsOptions = StringLightsProps & Partial<Pick<LiveOptions, "lit" | "animationEnabled" | "animationSeconds" | "onStatus">> & {
  landing?: boolean;
  mobile?: boolean;
  sequence?: StrandSequence;
};

export default function StringLights({
  colors = defaults.colors,
  count = defaults.count,
  shape = defaults.shape,
  bulbSize = defaults.bulbSize,
  sag = defaults.sag,
  depth = defaults.depth,
  swing = defaults.swing,
  brightness = defaults.brightness,
  glow = defaults.glow,
  twinkle = defaults.twinkle,
  wireColor = defaults.wireColor,
  intro = defaults.intro,
  theme = defaults.theme,
  className = defaults.className,
  lit = true, animationEnabled = true, animationSeconds = 10, landing = false, mobile = false, sequence, onStatus,
}: StringLightsOptions) {
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<ReturnType<typeof mountScene> | null>(null);
  const arrival = useRef({ started: false, remaining: 0 });
  const live = useRef<LiveOptions>({ colors, bulbSize, sag, depth, swing, brightness, glow, twinkle, wireColor, intro, theme, lit, mobile, animationEnabled, animationSeconds, onStatus });

  useEffect(() => {
    const previous = live.current;
    live.current = { colors, bulbSize, sag, depth, swing, brightness, glow, twinkle, wireColor, intro, theme, lit, mobile, animationEnabled, animationSeconds, onStatus };
    sceneRef.current?.update(previous);
  }, [colors, bulbSize, sag, depth, swing, brightness, glow, twinkle, wireColor, intro, theme, lit, mobile, animationEnabled, animationSeconds, onStatus]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (typeof ResizeObserver === "undefined" || typeof IntersectionObserver === "undefined") {
      live.current.onStatus?.("unavailable");
      return;
    }
    let renderer: THREE.WebGLRenderer | undefined;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: "default" });
      if (!renderer.extensions.has("EXT_color_buffer_float")) throw new Error("Floating point render targets unavailable");
      renderer.debug.onShaderError = () => { throw new Error("String light shaders unavailable"); };
    } catch {
      renderer?.dispose();
      renderer?.forceContextLoss();
      live.current.onStatus?.("unavailable");
      return;
    }
    rendererRef.current = renderer;
    renderer.autoClear = false;
    renderer.setClearColor(0x000000, 0);
    const canvas = renderer.domElement;
    canvas.className = "absolute inset-0 block h-full w-full";
    canvas.style.cssText = "position:absolute;inset:0;display:block;width:100%;height:100%;pointer-events:none";
    host.appendChild(canvas);

    return () => {
      delete host.dataset.lightsReady;
      sceneRef.current?.dispose();
      sceneRef.current = null;
      rendererRef.current = null;
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    const renderer = rendererRef.current;
    if (!host || !renderer) return;
    let scene: ReturnType<typeof mountScene>;
    try {
      scene = mountScene({ host, renderer, count, shape, landing, sequence, read: () => live.current, arrival: arrival.current });
    } catch {
      live.current.onStatus?.("unavailable");
      return;
    }
    sceneRef.current = scene;
    return () => {
      if (sceneRef.current === scene) {
        scene.dispose();
        sceneRef.current = null;
      }
    };
  }, [count, shape, landing, sequence]);

  return <div aria-hidden="true" ref={hostRef} className={`relative h-full w-full overflow-hidden ${className}`.trim()}/>;
}
