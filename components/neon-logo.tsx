"use client";

// The supplied NeonLogo's field and wave share a context with the snow.
// The DOM text stays accessible. Its masked artwork is the non-WebGL fallback.
import type { CSSProperties, Ref } from "react";
import type { photoProfile } from "./home-snow";

const FLARE_MS = 2200;
// The tube catches before it holds: [until ms after switch-on, brightness].
// Keep to three flashes in any one second.
const STRIKE = [[70, 1], [180, 0], [240, 1], [400, 0], [460, .7], [620, 0]] as const;
const strike = (ms: number) => STRIKE.find(([until]) => ms < until)?.[1] ?? 1;
type Profile = ReturnType<typeof photoProfile>;
// White strokes on transparency. The field and the CSS mask supply the colour.
const LETTERING = "/images/seasonal/merry-xmas-lettering.webp";
// The unlit tube, also shown while the light is switched off.
const BASE = "#8E8E8E";
// From the faint edge of the glow to the glint. White suits the dusk photo; the bright daytime one needs gold.
const DUSK = ["#C9D3DD", "#DDE4EB", "#ECF1F5", "#F6F9FB", "#FFFFFF", "#FFFFFF", "#FFFFFF", "#FFFFFF"];
const DAY = ["#F08A1D", "#FF9F32", "#FFB84D", "#FFD080", "#FFE9BC", "#FFF1CF", "#FFF7E3", "#FFFFFF"];
const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

export function NeonLogo({ labelRef }: { labelRef: Ref<HTMLSpanElement> }) {
  return <span ref={labelRef} className="hero-neon-message" lang="en" style={{
    color: `var(--greeting-color, ${BASE})`,
    "--greeting-art": `url(${LETTERING})`,
  } as CSSProperties}>Merry Xmas</span>;
}

export function loadLettering() {
  const image = new Image();
  image.src = LETTERING;
  return image.decode().then(() => image);
}

// Sample the cached lettering only inside its padded bounds. Green contains
// the antialiased pen strokes. Red also includes their soft halo.
export const neonFragment = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uField;
uniform sampler2D uPalette;
uniform vec2 uBox;
uniform vec4 uFlare;
uniform vec3 uBase;
uniform vec3 uNeon;
uniform float uLit;
vec3 palette(float value) {
  return texture(uPalette, vec2((value * 7.0 + 0.5) / 8.0, 0.5)).rgb;
}
void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  vec2 p = uv * uBox;
  vec2 field = texture(uField, uv).rg;
  float core = field.g;
  float front = 1.0, wave = 0.0, glint = 0.0;
  if (uFlare.z > 0.0) {
    float d = length(p - uFlare.xy);
    float width = max(uBox.y * 0.38 * uNeon.y, 1.0);
    front = smoothstep(d - width, d + width, uFlare.z);
    float trail = smoothstep(d - width, d + width, uFlare.w);
    wave = front * (1.0 - trail);
    glint = 4.0 * front * (1.0 - front);
  }
  // A solid glyph has field.r == 1. Using that as its palette coordinate
  // would pin every stroke to the top stop, leaving the glint nothing brighter.
  float power = uLit * (.45 + .45 * front + .1 * wave);
  vec3 ink = mix(uBase, palette(0.39 + 0.22 * core + 0.39 * glint), power);
  float halo = 1.0 - exp(-4.5 * field.r * (1.0 + uNeon.z * wave));
  float glow = halo * power * uNeon.x * (1.0 - core);
  outColor = vec4(ink * core + palette(0.59 * halo) * glow, core + glow);
}`;

export function prepareNeon(gl: WebGL2RenderingContext, program: WebGLProgram, field: WebGLTexture, palette: WebGLTexture) {
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const box = uniform("uBox"), flare = uniform("uFlare"), neon = uniform("uNeon"), lit = uniform("uLit");
  gl.useProgram(program);
  gl.uniform3fv(uniform("uBase"), rgb(BASE).map(c => c / 255));
  gl.uniform1i(uniform("uField"), 2);
  gl.uniform1i(uniform("uPalette"), 3);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Lettering canvas unavailable");
  let w = 1, h = 1;

  return {
    build(label: HTMLSpanElement, art: HTMLImageElement | undefined, width: number, height: number, dpr: number, profile: Profile) {
      const fontSize = parseFloat(getComputedStyle(label).fontSize);
      const pad = Math.ceil(fontSize * .42);
      const aw = label.offsetWidth, ah = label.offsetHeight;
      // Fit the DOM artwork box, with enough space for the glow.
      w = Math.min(width, aw + 2 * pad);
      h = Math.min(height, ah + 2 * pad);
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, h);
      if (art) {
        ctx.shadowColor = "#f00";
        ctx.shadowBlur = (6 + profile.softness * 16) * profile.radius * fontSize * dpr / 64;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(art, (w - aw) / 2, (h - ah) / 2, aw, ah);
      }
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, field);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      gl.useProgram(program);
      gl.uniform2f(box, w, h);
    },
    configure(profile: Profile, dark: boolean) {
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, palette);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, 8, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array((dark ? DUSK : DAY).flatMap(rgb)));
      gl.uniform3f(neon, profile.heat * (dark ? .9 : 1), profile.radius, profile.swell);
    },
    // Restrict the fragment pass to the padded text field.
    draw(width: number, height: number, on: boolean, elapsed: number, speed: number) {
      gl.viewport(Math.round((width - canvas.width) / 2), Math.round((height - canvas.height) / 2), canvas.width, canvas.height);
      gl.uniform1f(lit, on ? strike(elapsed) : 0);
      const age = elapsed / FLARE_MS;
      const flashing = on && age >= 0 && age < 1;
      if (flashing) {
        const reach = Math.hypot(w, h * .5) + h * 1.3;
        const lead = Math.min(1, age * speed * 2.8);
        const trail = Math.max(0, (age - .4) / .6);
        gl.uniform4f(flare, 0, h / 2, Math.max(.001, reach * (1 - (1 - lead) ** 2)), reach * trail * trail * (3 - 2 * trail) - h * .65);
      } else gl.uniform4f(flare, 0, 0, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return flashing;
    },
  };
}
