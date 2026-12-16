// Transparent snow and lettering, clipped to the landing photo.
import { photoProfile, Snowfall } from "./home-snow";
import { loadLettering, neonFragment, prepareNeon } from "./neon-logo";

const vertex = `#version 300 es
out vec2 vUv;
void main() {
  vUv = vec2(gl_VertexID == 1 ? 2.0 : 0.0, gl_VertexID == 2 ? 2.0 : 0.0);
  gl_Position = vec4(2.0 * vUv - 1.0, 0.0, 1.0);
}`;

// SnowGlobe's soft point sprites, projected directly onto the photo rectangle.
const flakeVertex = `#version 300 es
layout(location=0) in vec3 aLocal;
layout(location=1) in vec3 aInfo;
uniform float uRatio;
out float vAlpha;
out float vSoft;
void main() {
  gl_Position = vec4(aLocal.xy * 2.0 - 1.0, 0.0, 1.0);
  float px = aInfo.x * uRatio;
  gl_PointSize = max(1.0, px);
  vAlpha = aInfo.y * min(1.0, px * px);
  vSoft = aInfo.z;
}`;

const flakeFragment = `#version 300 es
precision highp float;
in float vAlpha;
in float vSoft;
out vec4 outColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = (1.0 - smoothstep(1.0 - vSoft, 1.0, d)) * vAlpha;
  outColor = vec4(vec3(0.97, 0.98, 1.0) * a, a);
}`;

function program(gl: WebGL2RenderingContext, source: string, vert: string) {
  const result = gl.createProgram();
  if (!result) return null;
  for (const [type, text] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, source]] as const) {
    const shader = gl.createShader(type);
    if (!shader) { gl.deleteProgram(result); return null; }
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(result, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(result);
  if (gl.getProgramParameter(result, gl.LINK_STATUS)) return result;
  gl.deleteProgram(result);
  return null;
}

type GL = WebGL2RenderingContext;

function resources(gl: GL) {
  const cleanup: (() => void)[] = [];
  return {
    shader(source: string, vert = vertex) {
      const pipeline = program(gl, source, vert);
      if (!pipeline) throw new Error("Seasonal shader unavailable");
      cleanup.push(() => gl.deleteProgram(pipeline));
      return pipeline;
    },
    texture() {
      const tex = gl.createTexture();
      if (!tex) throw new Error("Texture unavailable");
      cleanup.push(() => gl.deleteTexture(tex));
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return tex;
    },
    buffer() {
      const buffer = gl.createBuffer();
      if (!buffer) throw new Error("Snow buffer unavailable");
      cleanup.push(() => gl.deleteBuffer(buffer));
      return buffer;
    },
    dispose() {
      gl.useProgram(null);
      for (const release of cleanup.reverse()) release();
      cleanup.length = 0;
    },
  };
}

type Draw = (now: number, dirty: boolean) => boolean;
type Init = (gl: GL, gpu: ReturnType<typeof resources>) => Draw;

// Lazily allocate once visible. A cold frame serves resize, font and theme
// changes. Only moving snow or a flare requests another frame.
function surface(host: HTMLElement, canvas: HTMLCanvasElement, init: Init, paused?: () => void) {
  let gl: GL | null = null;
  let gpu: ReturnType<typeof resources> | undefined;
  let draw: Draw | undefined;
  let frame = 0, visible = false, dirty = true, lost = false, disposed = false;
  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    paused?.();
  }
  function release() {
    stop();
    delete host.dataset.ready;
    draw = undefined;
    gpu?.dispose();
    gpu = undefined;
  }
  function render(now: number) {
    frame = 0;
    if (!visible || disposed || lost || document.hidden) return;
    if (dirty && (!host.clientWidth || !host.clientHeight)) return;
    try {
      if (!gl) gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
      if (!gl || gl.isContextLost()) return;
      if (!draw) {
        gpu = resources(gl);
        draw = init(gl, gpu);
      }
      const again = draw(now, dirty);
      // Detect allocation and upload failures during setup, never on the hot path.
      if (dirty && gl.getError() !== gl.NO_ERROR) throw new Error("Seasonal surface unavailable");
      dirty = false;
      if (!host.dataset.ready) host.dataset.ready = "true";
      if (again) wake();
    } catch {
      release();
      lost = true;
    }
  }
  function wake() {
    if (!frame && !disposed && !lost && visible && !document.hidden) frame = requestAnimationFrame(render);
  }
  function invalidate() { dirty = true; wake(); }
  function onLost(event: Event) { event.preventDefault(); lost = true; release(); }
  function restore() { lost = false; invalidate(); }
  function visibility() {
    if (document.hidden || !visible) stop();
    else wake();
  }
  const resize = new ResizeObserver(invalidate);
  const intersection = new IntersectionObserver(entries => {
    visible = entries[entries.length - 1]?.isIntersecting ?? false;
    visibility();
  });
  resize.observe(host);
  intersection.observe(host);
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", restore);
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("resize", invalidate, { passive: true });
  return {
    wake, invalidate,
    available: () => !!draw && visible && !document.hidden && !lost,
    destroy() {
      disposed = true;
      resize.disconnect();
      intersection.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("resize", invalidate);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", restore);
      release();
      // React can immediately reattach a mounted canvas in Strict Mode.
      queueMicrotask(() => {
        if (!canvas.isConnected && gl && !gl.isContextLost()) gl.getExtension("WEBGL_lose_context")?.loseContext();
      });
    },
  };
}

export function mountPhoto(host: HTMLElement, canvas: HTMLCanvasElement, label: HTMLSpanElement) {
  const photo = host.parentElement!;
  let snow: Snowfall | undefined;
  let art: HTMLImageElement | undefined;
  let dark = false, reduced = false, lit = false;
  let last: number | null = null, nextFrame = 0;
  let ignition: number | null = null;

  const view = surface(host, canvas, (gl, gpu) => {
    const flakes = gpu.shader(flakeFragment, flakeVertex);
    const text = gpu.shader(neonFragment);
    const neon = prepareNeon(gl, text, gpu.texture(), gpu.texture());
    const ratio = gl.getUniformLocation(flakes, "uRatio");
    const limit = Math.min(2400, gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
    const buffer = gpu.buffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (let i = 0; i < 2; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, i * 12);
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    let profile = photoProfile(window.innerWidth);
    let capacity = 0, fieldKey = "";

    function sync() {
      profile = photoProfile(window.innerWidth);
      const w = host.clientWidth, h = host.clientHeight;
      const dpr = Math.min(devicePixelRatio || 1, profile.maxDpr, limit / Math.max(w, h));
      const width = Math.max(1, Math.round(w * dpr)), height = Math.max(1, Math.round(h * dpr));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      if (!snow || snow.data.length !== profile.count * 6) snow = new Snowfall(profile.count);
      if (capacity !== snow.data.byteLength) {
        capacity = snow.data.byteLength;
        gl.bufferData(gl.ARRAY_BUFFER, snow.data, gl.DYNAMIC_DRAW);
      }
      gl.useProgram(flakes);
      gl.uniform1f(ratio, dpr * Math.max(.8, Math.min(1.15, h / 480)));
      const key = [width, height, w, h, profile.radius, !!art].join(":");
      if (key !== fieldKey) {
        neon.build(label, art, w, h, dpr, profile);
        fieldKey = key;
        // The CSS keeps the DOM artwork visible until the field holds it.
        if (art) host.dataset.lettering = "drawn";
      }
      gl.useProgram(text);
      neon.configure(profile, dark);
    }

    return (now, dirty) => {
      if (dirty) sync();
      if (!snow) return false;
      if (!dirty && now + .5 < nextFrame) return true;
      if (dirty || now - nextFrame >= profile.frameMs) nextFrame = now;
      nextFrame += profile.frameMs;
      if (!reduced && snow.moving && last !== null) {
        snow.step((now - last) / 1000);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, snow.data);
      }
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(flakes);
      gl.drawArrays(gl.POINTS, 0, profile.count);
      gl.useProgram(text);
      // Start on the first visible frame with the lettering, even if the photo
      // loads below the fold. Keep this clock across theme, size and WebGL
      // context changes. Switching the light back on restarts it.
      if (!lit || reduced) ignition = -Infinity;
      if (art) ignition ??= now;
      const wave = neon.draw(canvas.width, canvas.height, lit, now - (ignition ?? Infinity), profile.speed);
      const active = !reduced && (snow.moving || wave);
      last = active ? now : null;
      return active;
    };
  }, () => { last = null; nextFrame = 0; });

  // Ambient movement and taps can stir the flakes. Never capture a pointer,
  // move the photo, or block native scrolling, pinch zoom or foreground UI.
  function stir(event: MouseEvent) {
    if (reduced || !view.available() || !snow) return;
    if (event.target instanceof Element && event.target.closest("button,a,.hero-note,.hero-photo-label")) return;
    const tap = event.type === "click";
    if (!tap && ((event as PointerEvent).pointerType !== "mouse" || Math.abs(event.movementX) + Math.abs(event.movementY) < 2)) return;
    snow.stir(Math.sign(event.movementX || 0), tap);
    view.wake();
  }
  photo.addEventListener("pointermove", stir, { passive: true });
  photo.addEventListener("click", stir, { passive: true });
  loadLettering().then(image => { art = image; view.invalidate(); }, () => {});
  return {
    configure(nextDark: boolean, nextReduced: boolean, nextLit: boolean) {
      if (!nextLit) ignition = -Infinity;
      else if (!lit) ignition = null;
      dark = nextDark;
      reduced = nextReduced;
      lit = nextLit;
      view.invalidate();
    },
    destroy() {
      photo.removeEventListener("pointermove", stir);
      photo.removeEventListener("click", stir);
      view.destroy();
      delete host.dataset.lettering;
    },
  };
}
