export const MAX_BULBS = 48;

export const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const LIGHTS_PARS = /* glsl */ `
uniform int uCount;
uniform vec3 uLightPos[${MAX_BULBS}];
uniform vec3 uLightCol[${MAX_BULBS}];
uniform float uFalloff;
uniform float uKey;
uniform float uAmbient;
uniform float uSpec;
uniform vec3 uBase;
uniform vec3 uEnvTop;
uniform vec3 uEnvBottom;
varying vec3 vW;
varying vec3 vN;

vec3 shadePlastic(vec3 base) {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vW);
  vec3 K = normalize(vec3(-0.45, 0.8, 0.55));
  float ndv = max(dot(N, V), 0.0);
  vec3 env = mix(uEnvBottom, uEnvTop, N.y * 0.5 + 0.5);
  vec3 col = base * env * uAmbient;
  float kd = max(dot(N, K), 0.0);
  col += base * uKey * (0.35 + 0.65 * kd);
  vec3 H = normalize(K + V);
  col += vec3(uKey) * (pow(max(dot(N, H), 0.0), 60.0) * 1.6 + pow(max(dot(N, H), 0.0), 8.0) * 0.06) * uSpec;
  float fres = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
  col += env * fres * uSpec * 0.6;
  for (int i = 0; i < ${MAX_BULBS}; i++) {
    if (i >= uCount) break;
    vec3 L = uLightPos[i] - vW;
    float d2 = dot(L, L);
    L *= inversesqrt(d2);
    vec3 E = uLightCol[i] / (1.0 + d2 * uFalloff);
    float nl = dot(N, L);
    float diff = max(nl, 0.0) * 0.8 + max(nl + 0.4, 0.0) * 0.14;
    float sp = pow(max(dot(N, normalize(L + V)), 0.0), 48.0);
    col += E * (base * diff + sp * uSpec * 1.8);
  }
  return col;
}
`;

export const PLASTIC_VERT = /* glsl */ `
uniform float uCableOpacity;
varying vec3 vW;
varying vec3 vN;
varying float vOpacity;
#ifdef USE_INSTANCING
attribute vec2 aAppearance;
#endif
void main() {
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
  m = m * instanceMatrix;
  vOpacity = aAppearance.x;
  #else
  vOpacity = uCableOpacity;
  #endif
  vec4 w = m * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(m) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const PLASTIC_FRAG = /* glsl */ `
${LIGHTS_PARS}
varying float vOpacity;
void main() {
  if (vOpacity <= 0.0) discard;
  gl_FragColor = vec4(shadePlastic(uBase) * vOpacity, vOpacity);
}
`;

export const BULB_VERT = /* glsl */ `
uniform vec3 uFilament;
attribute vec3 aColor;
attribute float aLevel;
attribute vec2 aAppearance;
varying vec3 vW;
varying vec3 vN;
varying vec3 vFil;
varying vec3 vColor;
varying float vLevel;
varying vec3 vLocal;
varying vec2 vAppearance;
void main() {
  vLocal = position;
  mat4 m = modelMatrix * instanceMatrix;
  vec4 w = m * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(m) * normal);
  vFil = (m * vec4(uFilament, 1.0)).xyz;
  vColor = aColor;
  vLevel = aLevel;
  vAppearance = aAppearance;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const GLASS_PARS = /* glsl */ `
uniform float uSize;
uniform float uBright;
uniform float uPower;
uniform float uClear;
uniform float uDay;
uniform float uLobe;
uniform vec3 uEnvTop;
uniform vec3 uEnvBottom;
varying vec3 vW;
varying vec3 vN;
varying vec3 vFil;
varying vec3 vColor;
varying float vLevel;
varying vec2 vAppearance;

vec3 envAt(vec3 R) {
  vec3 base = mix(uEnvBottom, uEnvTop, smoothstep(-0.5, 0.85, R.y)) * mix(1.0, 0.28, uDay);
  float a = exp((dot(R, normalize(vec3(-0.55, 0.62, 0.56))) - 1.0) * 26.0);
  float b = exp((dot(R, normalize(vec3(0.75, 0.3, 0.6))) - 1.0) * 12.0) * 0.4;
  float c = exp((dot(R, normalize(vec3(0.1, -0.9, 0.45))) - 1.0) * 6.0) * 0.12;
  return base + vec3(a + b + c) * uLobe;
}

float irradiance(vec3 p) {
  float d = length(vFil - p) / uSize;
  return 1.0 / (1.0 + d * d * 3.2);
}
`;

export const GLASS_BACK_FRAG = /* glsl */ `
${GLASS_PARS}
void main() {
  vec3 Nin = -normalize(vN);
  vec3 V = normalize(cameraPosition - vW);
  float ndv = abs(dot(Nin, V));
  float rim = pow(1.0 - ndv, 2.0);
  vec3 toF = normalize(vFil - vW);
  float facing = max(dot(Nin, toF), 0.0);
  float lvl = vLevel * uBright;
  vec3 c = vColor;
  vec3 col;
  float alpha;
  if (uClear < 0.5) {
    vec3 absorb = pow(max(c, vec3(0.001)), vec3(1.4));
    float k = mix(0.08, 0.3, rim) * mix(0.4, 1.0, uDay);
    col = absorb * k * mix(0.2, 1.0, uDay);
    col += c * irradiance(vW) * facing * lvl * 0.28;
    alpha = k;
  } else {
    vec3 tint = mix(vec3(1.0), c, 0.4);
    col = tint * irradiance(vW) * facing * lvl * 0.06;
    alpha = mix(0.02, 0.08, rim) * mix(0.5, 1.0, uDay);
    col += tint * alpha * uDay;
  }
  float clearAlpha = mix(0.006, 0.06, rim);
  gl_FragColor = mix(vec4(vec3(clearAlpha * 0.14), clearAlpha), vec4(col, alpha), uPower * vAppearance.y) * vAppearance.x;
}
`;

export const GLASS_FRONT_FRAG = /* glsl */ `
${GLASS_PARS}
uniform float uTip;
uniform float uLocalSize;
varying vec3 vLocal;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vW);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fres = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
  float rim = pow(1.0 - ndv, 2.2);
  vec3 c = vColor;
  float lvl = vLevel * uBright;
  vec3 dir = -V;
  float t = dot(vFil - cameraPosition, dir);
  float dist = length(cameraPosition + dir * t - vFil) / uSize;
  float core = exp(-dist * dist * 40.0);
  float halo = exp(-dist * dist * 9.0);
  float irr = irradiance(vW);
  vec3 env = envAt(reflect(-V, N));
  vec3 col;
  float alpha;
  if (uClear < 0.5) {
    vec3 absorb = pow(max(c, vec3(0.001)), vec3(1.0 + mix(1.3, 2.2, uDay) * rim));
    float k = mix(mix(0.1, 0.3, uDay), mix(0.72, 0.9, uDay), rim) * mix(0.35, 1.0, uDay);
    col = absorb * k * mix(0.18, mix(0.95, 0.7, rim), uDay);
    float tip = exp(-pow((vLocal.y - uTip) / uLocalSize, 2.0) * 9.0);
    vec3 emit = c * halo * 0.7 + mix(c, vec3(1.0), 0.7) * core * 1.6;
    emit += c * irr * rim * 1.5 + c * tip * 0.55 * (0.4 + rim);
    col += emit * lvl;
    col += env * fres * 1.5;
    alpha = clamp(k + fres * 0.9, 0.0, 1.0);
  } else {
    vec3 tint = mix(vec3(1.0), c, 0.45);
    float k = mix(0.02, 0.12, rim) * mix(0.5, 1.0, uDay);
    col = tint * k * uDay;
    col += (tint * halo * 0.22 + tint * irr * rim * 0.14) * lvl;
    col += env * fres * 2.2;
    alpha = clamp(k + fres, 0.0, 1.0);
  }
  float clearAlpha = mix(0.016, 0.22, fres);
  vec3 reflection = vec3(dot(env, vec3(0.2126, 0.7152, 0.0722))) * fres;
  // Unpowered daylight glass has a pale blue centre and a denser blue rim.
  float iceEdge = mix(1.0 - ndv, rim, 0.5);
  float dayAlpha = mix(0.48, 0.9, iceEdge);
  vec3 dayTint = mix(vec3(0.23, 0.40, 0.59), vec3(0.075, 0.35, 1.05), iceEdge);
  vec3 dayGlass = dayTint * dayAlpha + reflection * (0.6 * ndv);
  vec4 unlit = mix(vec4(reflection, clearAlpha), vec4(dayGlass, dayAlpha), uDay);
  gl_FragColor = mix(unlit, vec4(col, alpha), uPower * vAppearance.y) * vAppearance.x;
}
`;

export const FILAMENT_FRAG = /* glsl */ `
uniform float uBright;
uniform float uPower;
uniform float uClear;
varying vec3 vW;
varying vec3 vN;
varying vec3 vFil;
varying vec3 vColor;
varying float vLevel;
varying vec2 vAppearance;
void main() {
  vec3 hot = mix(vec3(1.0, 0.55, 0.22), vColor, uClear > 0.5 ? 0.25 : 0.5);
  float lvl = vLevel * uBright;
  float power = uPower * vAppearance.y;
  vec3 col = mix(vec3(0.025), vec3(0.05, 0.045, 0.04), power) + hot * lvl * power * mix(6.0, 9.0, uClear);
  gl_FragColor = vec4(col * vAppearance.x, vAppearance.x);
}
`;

export const DOWN_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uFirst;
uniform float uThreshold;
varying vec2 vUv;
vec3 s(vec2 o) { return texture2D(tSrc, vUv + uTexel * o).rgb; }
void main() {
  vec3 a = s(vec2(-2.0, 2.0)), b = s(vec2(0.0, 2.0)), c = s(vec2(2.0, 2.0));
  vec3 d = s(vec2(-2.0, 0.0)), e = s(vec2(0.0)), f = s(vec2(2.0, 0.0));
  vec3 g = s(vec2(-2.0, -2.0)), h = s(vec2(0.0, -2.0)), i = s(vec2(2.0, -2.0));
  vec3 j = s(vec2(-1.0, 1.0)), k = s(vec2(1.0, 1.0)), l = s(vec2(-1.0, -1.0)), m = s(vec2(1.0, -1.0));
  vec3 col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  if (uFirst > 0.5) {
    float br = max(col.r, max(col.g, col.b));
    float knee = uThreshold * 0.5;
    float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
    soft = soft * soft / (4.0 * knee + 1e-4);
    col *= max(soft, br - uThreshold) / max(br, 1e-4);
    col = min(col, vec3(40.0));
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

export const UP_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uWeight;
varying vec2 vUv;
vec3 s(vec2 o) { return texture2D(tSrc, vUv + uTexel * o).rgb; }
void main() {
  vec3 col = s(vec2(0.0)) * 4.0;
  col += (s(vec2(-1.0, 0.0)) + s(vec2(1.0, 0.0)) + s(vec2(0.0, -1.0)) + s(vec2(0.0, 1.0))) * 2.0;
  col += s(vec2(-1.0, -1.0)) + s(vec2(-1.0, 1.0)) + s(vec2(1.0, -1.0)) + s(vec2(1.0, 1.0));
  gl_FragColor = vec4(col / 16.0 * uWeight, 1.0);
}
`;

export const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uBloom;
varying vec2 vUv;
vec3 toSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
void main() {
  vec4 sc = texture2D(tScene, vUv);
  vec3 col = sc.rgb;
  if (uBloom > 0.0) col += texture2D(tBloom, vUv).rgb * uBloom;
  float m = max(col.r, max(col.g, col.b));
  float t = min(1.0, m * (1.0 + m / 9.0) / (1.0 + m));
  vec3 hue = col / max(m, 1e-5);
  float white = smoothstep(1.4, 7.0, m);
  vec3 mapped = mix(hue, vec3(1.0), white * 0.8) * t;
  vec3 disp = toSrgb(mapped);
  float a = clamp(max(sc.a, max(disp.r, max(disp.g, disp.b))), 0.0, 1.0);
  gl_FragColor = vec4(min(disp, vec3(a)), a);
}
`;
