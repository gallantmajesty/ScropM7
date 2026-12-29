/* Vanilla JS port of React Bits <GridScan /> WebGL2 background
 * Runs behind ToxicVein UI with zero React/bundler overhead.
 */
(function () {
  "use strict";

  var MAX_PINGS = 4;
  var PING_LIFE = 2.4;
  var INTRO_SECONDS = 2.2;
  var EYE_DISTANCE = 1.25;
  var STYLES = { solid: 0, dashed: 1, dotted: 2 };

  var VERTEX = [
    "#version 300 es",
    "out vec2 vUv;",
    "void main() {",
    "  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));",
    "  vUv = p;",
    "  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);",
    "}"
  ].join("\n");

  var ROOM = [
    "#version 300 es",
    "precision highp float;",
    "precision highp int;",
    "uniform float uAspect;",
    "uniform float uPixel;",
    "uniform vec3 uEye;",
    "uniform float uDepth;",
    "uniform vec3 uCell;",
    "uniform float uThick;",
    "uniform float uDot;",
    "uniform int uStyle;",
    "uniform vec3 uLineColor;",
    "uniform vec3 uScanColor;",
    "uniform vec3 uCoreColor;",
    "uniform float uFade;",
    "uniform float uScanZ;",
    "uniform float uScanDir;",
    "uniform float uScanAlpha;",
    "uniform float uScanWidth;",
    "uniform float uTrail;",
    "uniform float uReveal;",
    "uniform float uPoints;",
    "uniform float uReflect;",
    "uniform float uHaze;",
    "uniform float uShade;",
    "uniform float uLight;",
    "uniform vec4 uPing[4];",
    "uniform float uPingAlpha[4];",
    "uniform vec4 uHover;",
    "uniform float uTime;",
    "in vec2 vUv;",
    "layout(location = 0) out vec4 outColor;",
    "layout(location = 1) out vec4 outGlow;",
    "struct Light { float grid; float fade; float core; float trail; float spill; float ping; float wake; float reveal; };",
    "float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }",
    "vec2 hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.103, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }",
    "float lines(float across, float along, float period, float dash, float fa, float fb) {",
    "  float u = across / period; float du = fa / period;",
    "  float d = abs(fract(u + 0.5) - 0.5) / max(du, 1e-5);",
    "  float dense = smoothstep(0.1, 0.4, du);",
    "  if (uStyle == 2) {",
    "    float c = along / dash * 5.0; float dc = fb / dash * 5.0;",
    "    float e = abs(fract(c + 0.5) - 0.5) / max(dc, 1e-5);",
    "    float cov = clamp(uThick + 1.0 - length(vec2(d, e)), 0.0, 1.0);",
    "    float mean = min(1.0, 3.1416 * (uThick + 0.5) * (uThick + 0.5) * du * dc);",
    "    return mix(cov, mean, max(dense, smoothstep(0.1, 0.4, dc)));",
    "  }",
    "  float cov = clamp(uThick + 0.5 - d, 0.0, 1.0);",
    "  float mean = min(1.0, 2.0 * uThick * du);",
    "  if (uStyle == 1) {",
    "    float c = along / dash * 4.0; float dc = fb / dash * 4.0;",
    "    float e = abs(fract(c + 0.5) - 0.5);",
    "    float m = clamp((0.25 - e) / max(dc, 1e-5) + 0.5, 0.0, 1.0);",
    "    cov *= mix(m, 0.5, smoothstep(0.1, 0.4, dc)); mean *= 0.5;",
    "  }",
    "  return mix(cov, mean, dense);",
    "}",
    "float depthFade(float z) { float n = clamp(z / uDepth, 0.0, 1.0); return mix(1.0, (exp(-3.0 * n) - 0.0497871) / 0.9502129, uFade); }",
    "vec3 project(vec3 eye, vec3 o, int face, float plane) {",
    "  vec3 d = o - eye;",
    "  float t = face == 0 ? (plane - o.x) / d.x : (face == 1 ? (plane - o.y) / d.y : (plane - o.z) / d.z);",
    "  return o + d * t;",
    "}",
    "void trace(vec3 o, vec3 d, out int face, out float plane, out vec3 h) {",
    "  float sx = d.x > 0.0 ? 0.5 * uAspect : -0.5 * uAspect;",
    "  float sy = d.y > 0.0 ? 0.5 : -0.5;",
    "  float tx = abs(d.x) > 1e-6 ? (sx - o.x) / d.x : 1e9;",
    "  float ty = abs(d.y) > 1e-6 ? (sy - o.y) / d.y : 1e9;",
    "  float t = (uDepth - o.z) / d.z;",
    "  face = 2; plane = uDepth;",
    "  if (tx < t) { face = 0; plane = sx; t = tx; }",
    "  if (ty < t) { face = 1; plane = sy; t = ty; }",
    "  h = o + d * t;",
    "}",
    "vec2 faceUv(vec3 h, int face) {",
    "  if (face == 0) return vec2(h.z, h.y + 0.5);",
    "  if (face == 1) return vec2(h.x + 0.5 * uAspect, h.z);",
    "  return vec2(h.x + 0.5 * uAspect, h.y + 0.5);",
    "}",
    "Light illuminate(vec3 h, int face, vec2 uv, vec2 foot, float blur) {",
    "  Light l;",
    "  vec2 cell = face == 0 ? uCell.zy : (face == 1 ? uCell.xz : uCell.xy);",
    "  vec2 f = foot * blur;",
    "  float minor = max(lines(uv.x, uv.y, cell.x, cell.y, f.x, f.y), lines(uv.y, uv.x, cell.y, cell.x, f.y, f.x));",
    "  float major = max(lines(uv.x, uv.y, cell.x * 4.0, cell.y, f.x, f.y), lines(uv.y, uv.x, cell.y * 4.0, cell.x, f.y, f.x));",
    "  l.grid = max(minor * 0.75, major) / blur;",
    "  float z = h.z; l.fade = depthFade(z);",
    "  l.reveal = smoothstep(uReveal, uReveal - 0.2, z);",
    "  float zFoot = face == 0 ? f.x : (face == 1 ? f.y : 0.0);",
    "  float width = max(uScanWidth, zFoot * 1.1);",
    "  float dz = z - uScanZ;",
    "  l.core = exp(-dz * dz / (width * width)) * (face == 2 ? 0.45 : 1.0) * uScanAlpha;",
    "  float behind = -dz * uScanDir;",
    "  l.trail = exp(-max(behind, 0.0) / uTrail) * smoothstep(-width, width * 0.5, behind) * uScanAlpha;",
    "  l.spill = exp(-dz * dz / 0.05) * uScanAlpha;",
    "  l.ping = 0.0; l.wake = 0.0;",
    "  for (int i = 0; i < 4; i++) {",
    "    float alpha = uPingAlpha[i]; if (alpha <= 0.0) continue;",
    "    float dist = length(h - uPing[i].xyz) - uPing[i].w;",
    "    l.ping += exp(-dist * dist / 0.0012) * alpha;",
    "    l.wake += exp(min(dist, 0.0) / 0.22) * smoothstep(0.03, -0.03, dist) * alpha;",
    "  }",
    "  return l;",
    "}",
    "void over(inout vec4 acc, vec3 color, float alpha) { alpha = clamp(alpha, 0.0, 1.0); acc = vec4(color * alpha, alpha) + acc * (1.0 - alpha); }",
    "void paint(inout vec4 color, inout float energy, Light l, float gain, float lift, float hover) {",
    "  float base = l.grid * l.fade * l.reveal * lift;",
    "  float far = l.fade * l.reveal * gain;",
    "  float lit = l.grid * (l.core * 1.2 + l.trail * 0.75 + l.ping * 1.4 + l.wake * 0.5 + hover * 0.5) * far;",
    "  float sheen = (l.core * 0.14 + l.spill * 0.05 + l.trail * 0.03 + l.ping * 0.2 + l.wake * 0.04) * far;",
    "  float laser = (l.core + l.ping * 0.35) * far;",
    "  over(color, uLineColor, base); over(color, uScanColor, sheen); over(color, uScanColor, lit); over(color, uCoreColor, laser * 0.9);",
    "  energy += laser * 0.9 + lit * 0.5;",
    "}",
    "void main() {",
    "  vec3 p = vec3((vUv.x - 0.5) * uAspect, vUv.y - 0.5, 0.0);",
    "  vec3 d = p - uEye; int face; float plane; vec3 h;",
    "  trace(p, d, face, plane, h);",
    "  vec3 hx = project(uEye, p + vec3(uPixel, 0.0, 0.0), face, plane);",
    "  vec3 hy = project(uEye, p + vec3(0.0, uPixel, 0.0), face, plane);",
    "  vec2 uv = faceUv(h, face); vec2 ux = faceUv(hx, face) - uv; vec2 uy = faceUv(hy, face) - uv;",
    "  vec2 foot = vec2(length(vec2(ux.x, uy.x)), length(vec2(ux.y, uy.y)));",
    "  Light l = illuminate(h, face, uv, foot, 1.0);",
    "  vec4 color = vec4(0.0); float energy = 0.0;",
    "  if (uShade > 0.0) {",
    "    vec2 gaps = face == 0 ? vec2(0.5 - abs(h.y), uDepth - h.z) : (face == 1 ? vec2(0.5 * uAspect - abs(h.x), uDepth - h.z) : vec2(0.5 * uAspect - abs(h.x), 0.5 - abs(h.y)));",
    "    vec2 crease = 1.0 - exp(-max(gaps, 0.0) / 0.16); float occlusion = crease.x * crease.y;",
    "    float lamp = 1.0 / (1.0 + h.z * h.z * 0.9);",
    "    float tilt = face == 1 ? (plane < 0.0 ? 1.1 : 0.85) : (face == 2 ? 0.8 : 1.0);",
    "    float glowSpill = (l.spill * 0.5 + l.trail * 0.12) * l.reveal * l.fade;",
    "    over(color, vec3(1.0), lamp * tilt * occlusion * 0.11 * uShade * l.reveal * l.fade);",
    "    over(color, uScanColor, glowSpill * uShade * occlusion * 0.35);",
    "  }",
    "  if (face == 1 && plane < 0.0 && uReflect > 0.0) {",
    "    vec3 mirror = vec3(uEye.x, -1.0 - uEye.y, uEye.z); vec3 r = h - mirror;",
    "    int face2; float plane2; vec3 h2; trace(h, r, face2, plane2, h2);",
    "    vec2 uv2 = faceUv(h2, face2);",
    "    vec2 ux2 = faceUv(project(mirror, hx, face2, plane2), face2) - uv2;",
    "    vec2 uy2 = faceUv(project(mirror, hy, face2, plane2), face2) - uv2;",
    "    vec2 foot2 = vec2(length(vec2(ux2.x, uy2.x)), length(vec2(ux2.y, uy2.y)));",
    "    float travel = length(h2 - h);",
    "    Light m = illuminate(h2, face2, uv2, foot2, 1.0 + travel * 4.0); m.reveal *= l.reveal;",
    "    float grazing = 1.0 - normalize(r).y;",
    "    float gain = (0.3 + 0.7 * grazing * grazing * grazing * grazing) * uReflect * exp(-travel * 1.1);",
    "    float reflected = 0.0; paint(color, reflected, m, gain, 0.0, 0.0); energy += reflected * 0.6;",
    "  }",
    "  vec3 near = h - uHover.xyz; float hover = exp(-dot(near, near) / 0.08) * uHover.w;",
    "  paint(color, energy, l, 1.0, 1.0, hover);",
    "  if (uPoints > 0.5) {",
    "    vec2 cell = face == 0 ? uCell.zy : (face == 1 ? uCell.xz : uCell.xy);",
    "    vec2 spacing = cell / 2.5; vec2 q = uv / spacing; vec2 id = floor(q);",
    "    vec2 seed = id + vec2(float(face) * 13.7 + plane * 5.3, float(face) * 3.1);",
    "    vec2 delta = (q - id - (0.2 + 0.6 * hash2(seed))) * spacing;",
    "    float det = ux.x * uy.y - ux.y * uy.x;",
    "    vec2 s = vec2(delta.x * uy.y - delta.y * uy.x, ux.x * delta.y - ux.y * delta.x) / det;",
    "    float radius = uDot * mix(1.0, 0.55, clamp(h.z / uDepth, 0.0, 1.0));",
    "    float spot = clamp(radius + 0.5 - length(s), 0.0, 1.0);",
    "    float gap = min(spacing.x / foot.x, spacing.y / foot.y);",
    "    float r = hash(seed + 7.7); float flicker = 0.75 + 0.25 * sin(uTime * (3.0 + r * 5.0) + r * 40.0);",
    "    float dots = spot * smoothstep(5.0, 10.0, gap) * smoothstep(0.25, 0.6, r) * (0.3 + 0.7 * r * r) * flicker;",
    "    float hot = l.core * 2.5 + l.ping * 1.6; float warm = l.trail * l.trail * 1.3 + l.wake * 0.6 + hover * 1.3;",
    "    float spark = dots * (hot + warm) * l.fade * l.reveal;",
    "    over(color, mix(uScanColor, uCoreColor, clamp(hot / max(hot + warm, 1e-4), 0.0, 1.0)), spark); energy += spark * 0.9;",
    "  }",
    "  if (uHaze > 0.0 && uScanAlpha > 0.0 && uScanZ > 0.0 && h.z > uScanZ) {",
    "    vec3 c = p + d * (uScanZ / d.z);",
    "    float grain = hash(floor(c.xy * 180.0) + floor(uTime * 24.0) * 7.0);",
    "    float edge = min(0.5 * uAspect - abs(c.x), 0.5 - abs(c.y)); float rim = exp(-edge / 0.06);",
    "    float veil = uHaze * uScanAlpha * (0.45 + 0.9 * grain) * (0.55 + rim * 1.6);",
    "    over(color, uScanColor, veil * depthFade(uScanZ) * l.reveal);",
    "  }",
    "  energy = clamp(energy, 0.0, 1.0); outColor = color; outGlow = vec4(uScanColor * energy, energy);",
    "}"
  ].join("\n");

  var DOWN = [
    "#version 300 es",
    "precision highp float;",
    "uniform sampler2D uSource; uniform vec2 uTexel; in vec2 vUv; out vec4 outColor;",
    "void main() {",
    "  vec2 o = uTexel;",
    "  outColor = 0.25 * (texture(uSource, vUv + vec2(-o.x, -o.y)) + texture(uSource, vUv + vec2(o.x, -o.y)) + texture(uSource, vUv + vec2(-o.x, o.y)) + texture(uSource, vUv + vec2(o.x, o.y)));",
    "}"
  ].join("\n");

  var BLUR = [
    "#version 300 es",
    "precision highp float;",
    "uniform sampler2D uSource; uniform vec2 uStep; in vec2 vUv; out vec4 outColor;",
    "void main() {",
    "  vec4 sum = texture(uSource, vUv) * 0.1964825501511404;",
    "  sum += (texture(uSource, vUv + uStep * 1.411764705882353) + texture(uSource, vUv - uStep * 1.411764705882353)) * 0.2969069646728344;",
    "  sum += (texture(uSource, vUv + uStep * 3.2941176470588234) + texture(uSource, vUv - uStep * 3.2941176470588234)) * 0.09447039785044732;",
    "  sum += (texture(uSource, vUv + uStep * 5.176470588235294) + texture(uSource, vUv - uStep * 5.176470588235294)) * 0.010381362401148057;",
    "  outColor = sum;",
    "}"
  ].join("\n");

  var COMPOSITE = [
    "#version 300 es",
    "precision highp float;",
    "uniform sampler2D uScene; uniform sampler2D uBloom; uniform float uGlow; in vec2 vUv; out vec4 outColor;",
    "float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }",
    "void main() {",
    "  vec4 scene = texture(uScene, vUv);",
    "  vec4 bloom = texture(uBloom, vUv) * uGlow;",
    "  bloom.a = min(bloom.a, 1.0); bloom.rgb = min(bloom.rgb, vec3(bloom.a));",
    "  vec4 color = scene + bloom * (1.0 - scene.a);",
    "  float noise = (hash(gl_FragCoord.xy) - 0.5) / 255.0;",
    "  color.a = clamp(color.a + noise, 0.0, 1.0);",
    "  color.rgb = clamp(color.rgb + noise, vec3(0.0), vec3(color.a));",
    "  outColor = color;",
    "}"
  ].join("\n");

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function hexRgb(hex) {
    hex = String(hex).replace("#", "");
    return [parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255];
  }
  function compile(gl, type, src) {
    var sh = gl.createShader(type); if (!sh) return null;
    gl.shaderSource(sh, src); gl.compileShader(sh);
    if (gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return sh;
    gl.deleteShader(sh); return null;
  }
  function link(gl, fragSrc) {
    var v = compile(gl, gl.VERTEX_SHADER, VERTEX);
    var f = compile(gl, gl.FRAGMENT_SHADER, fragSrc);
    var prog = gl.createProgram();
    if (!v || !f || !prog) return null;
    gl.attachShader(prog, v); gl.attachShader(prog, f); gl.linkProgram(prog);
    gl.deleteShader(v); gl.deleteShader(f);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { gl.deleteProgram(prog); return null; }
    var u = {}, count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < count; i++) {
      var info = gl.getActiveUniform(prog, i);
      if (info) { var n = info.name.replace(/\[0\]$/, ""); u[n] = gl.getUniformLocation(prog, n); }
    }
    return { program: prog, uniforms: u };
  }
  function makeTarget(gl) {
    var tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { texture: tex, width: 0, height: 0 };
  }
  function sizeTarget(gl, t, w, h) {
    if (t.width === w && t.height === h) return;
    t.width = w; t.height = h;
    gl.bindTexture(gl.TEXTURE_2D, t.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  }

  function initGridScan() {
    var container = document.getElementById("gridScanBg");
    if (!container) return;
    var canvas = container.querySelector("canvas");
    if (!canvas) return;
    var gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
    if (!gl) return;

    var room = link(gl, ROOM), down = link(gl, DOWN), blur = link(gl, BLUR), comp = link(gl, COMPOSITE);
    if (!room || !down || !blur || !comp) return;

    var cfg = {
      lineRgb: hexRgb("#343c4a"),
      scanRgb: hexRgb("#7dd3fc"),
      cells: 8,
      thickness: 1.0,
      style: STYLES.solid,
      depth: 3,
      depthFade: 0.72,
      parallax: 0.8,
      points: true,
      reflection: 0.28,
      shading: 0.68,
      duration: 3.4,
      delay: 2.6,
      scanWidth: 1.0,
      trail: 0.45,
      glow: 0.42
    };
    var coreRgb = cfg.scanRgb.map(function (c) { return c + (1 - c) * 0.65; });

    var vao = gl.createVertexArray();
    var scene = makeTarget(gl), light = makeTarget(gl), bloomA = makeTarget(gl), bloomB = makeTarget(gl);
    var sceneFb = gl.createFramebuffer(), bloomFbA = gl.createFramebuffer(), bloomFbB = gl.createFramebuffer();
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var view = { width: 1, height: 1, ratio: 1 };
    var eye = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, f: EYE_DISTANCE };
    var look = { x: 0, y: 0, held: false };
    var pointer = { x: 0, y: 0, inside: false };
    var hover = { x: 0, y: 0, z: 0, strength: 0, ready: false };
    var scan = { z: 0, dir: 1, alpha: 0, start: 0, sweeps: 0, waiting: false };
    var pings = [], pingData = new Float32Array(MAX_PINGS * 4), pingAlpha = new Float32Array(MAX_PINGS);
    var time = 0, introClock = reduce ? 1 : 0, raf = 0, last = 0;

    function roomSize() {
      var aspect = view.width / view.height;
      var cy = 1 / Math.round(cfg.cells);
      var cx = aspect / Math.max(1, Math.round(aspect / cy));
      var roomDepth = Math.max(cy, Math.round(cfg.depth / cy) * cy);
      return { aspect: aspect, cx: cx, cy: cy, roomDepth: roomDepth };
    }
    function castRay(u, v) {
      var rs = roomSize();
      var px = (u - 0.5) * rs.aspect, py = v - 0.5;
      var dx = px - eye.x, dy = py - eye.y, dz = eye.f;
      var sx = dx > 0 ? 0.5 * rs.aspect : -0.5 * rs.aspect;
      var sy = dy > 0 ? 0.5 : -0.5;
      var t = rs.roomDepth / dz;
      if (Math.abs(dx) > 1e-6) t = Math.min(t, (sx - px) / dx);
      if (Math.abs(dy) > 1e-6) t = Math.min(t, (sy - py) / dy);
      return { x: px + dx * t, y: py + dy * t, z: dz * t };
    }
    function resize() {
      view.width = Math.max(1, window.innerWidth);
      view.height = Math.max(1, window.innerHeight);
      view.ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.max(1, Math.round(view.width * view.ratio));
      canvas.height = Math.max(1, Math.round(view.height * view.ratio));
      sizeTarget(gl, scene, canvas.width, canvas.height);
      sizeTarget(gl, light, canvas.width, canvas.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scene.texture, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, light.texture, 0);
      var bw = Math.max(1, Math.round(canvas.width / 4)), bh = Math.max(1, Math.round(canvas.height / 4));
      sizeTarget(gl, bloomA, bw, bh); sizeTarget(gl, bloomB, bw, bh);
      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomFbA); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bloomA.texture, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomFbB); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bloomB.texture, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    function draw() {
      var rs = roomSize(), ru = room.uniforms;
      gl.bindVertexArray(vao); gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFb);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(room.program);
      gl.uniform1f(ru.uAspect, rs.aspect); gl.uniform1f(ru.uPixel, 1 / canvas.height);
      gl.uniform3f(ru.uEye, eye.x, eye.y, -eye.f); gl.uniform1f(ru.uDepth, rs.roomDepth);
      gl.uniform3f(ru.uCell, rs.cx, rs.cy, rs.cy); gl.uniform1f(ru.uThick, cfg.thickness * view.ratio * 0.5);
      gl.uniform1f(ru.uDot, 1.6 * view.ratio); gl.uniform1i(ru.uStyle, cfg.style);
      gl.uniform3fv(ru.uLineColor, cfg.lineRgb); gl.uniform3fv(ru.uScanColor, cfg.scanRgb); gl.uniform3fv(ru.uCoreColor, coreRgb);
      gl.uniform1f(ru.uFade, cfg.depthFade); gl.uniform1f(ru.uScanZ, scan.z); gl.uniform1f(ru.uScanDir, scan.dir);
      gl.uniform1f(ru.uScanAlpha, scan.alpha); gl.uniform1f(ru.uScanWidth, 0.006 * cfg.scanWidth);
      gl.uniform1f(ru.uTrail, 0.04 + cfg.trail * 1.1); gl.uniform1f(ru.uReveal, introClock < 1 ? scan.z + 0.05 : 1e4);
      gl.uniform1f(ru.uPoints, cfg.points ? 1 : 0); gl.uniform1f(ru.uReflect, cfg.reflection);
      gl.uniform1f(ru.uHaze, 0.035); gl.uniform1f(ru.uShade, cfg.shading); gl.uniform1f(ru.uLight, 0);
      gl.uniform4fv(ru.uPing, pingData); gl.uniform1fv(ru.uPingAlpha, pingAlpha);
      gl.uniform4f(ru.uHover, hover.x, hover.y, hover.z, hover.strength); gl.uniform1f(ru.uTime, time);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomFbA); gl.viewport(0, 0, bloomA.width, bloomA.height);
      gl.useProgram(down.program); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, light.texture);
      gl.uniform1i(down.uniforms.uSource, 0); gl.uniform2f(down.uniforms.uTexel, 1 / light.width, 1 / light.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      var spread = (2.2 * view.ratio) / 2;
      gl.useProgram(blur.program); gl.uniform1i(blur.uniforms.uSource, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomFbB); gl.bindTexture(gl.TEXTURE_2D, bloomA.texture);
      gl.uniform2f(blur.uniforms.uStep, spread / bloomA.width, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomFbA); gl.bindTexture(gl.TEXTURE_2D, bloomB.texture);
      gl.uniform2f(blur.uniforms.uStep, 0, spread / bloomA.height); gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(comp.program); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, scene.texture);
      gl.uniform1i(comp.uniforms.uScene, 0); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, bloomA.texture);
      gl.uniform1i(comp.uniforms.uBloom, 1); gl.uniform1f(comp.uniforms.uGlow, cfg.glow * 1.4);
      gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0);
    }
    function frame(now) {
      raf = 0; if (document.hidden) return;
      var dt = last ? clamp((now - last) / 1000, 0.001, 0.05) : 1 / 60;
      last = now; time += dt;
      if (introClock < 1) introClock = Math.min(1, introClock + dt / INTRO_SECONDS);
      var rs = roomSize();
      if (introClock < 1) {
        scan.dir = 1; scan.z = introClock * (rs.roomDepth + 0.4) - 0.2;
        scan.alpha = Math.min(1, introClock * 6) * (1 - Math.max(0, introClock - 0.85) / 0.15);
      } else if (scan.sweeps === 0 && !scan.waiting) {
        scan.waiting = true; scan.start = time; scan.alpha = 0;
      } else if (scan.waiting) {
        scan.alpha = 0;
        if (!reduce && time - scan.start >= cfg.delay) { scan.waiting = false; scan.start = time; scan.sweeps++; }
      } else {
        var k = (time - scan.start) / cfg.duration;
        if (k >= 1) { scan.waiting = true; scan.start = time; scan.alpha = 0; }
        else { scan.z = k * (rs.roomDepth + 0.3) - 0.15; scan.alpha = Math.min(1, k / 0.12) * Math.min(1, (1 - k) / 0.12); }
      }
      var drift = reduce ? 0 : 1;
      var nx = look.held ? look.x : (Math.sin(time * 0.21) * 0.2 + Math.sin(time * 0.083 + 1.3) * 0.12) * drift;
      var ny = look.held ? look.y : Math.sin(time * 0.17 + 2.1) * 0.16 * drift;
      eye.tx = nx * cfg.parallax * 0.2 * rs.aspect; eye.ty = ny * cfg.parallax * 0.2;
      eye.vx += ((eye.tx - eye.x) * 40 - eye.vx * 11) * dt; eye.vy += ((eye.ty - eye.y) * 40 - eye.vy * 11) * dt;
      eye.x += eye.vx * dt; eye.y += eye.vy * dt;

      var aim = pointer.inside && !reduce ? 1 : 0;
      if (aim) {
        var tg = castRay(pointer.x, pointer.y);
        if (!hover.ready) { hover.x = tg.x; hover.y = tg.y; hover.z = tg.z; hover.ready = true; }
        var fl = 1 - Math.exp(-dt / 0.08);
        hover.x += (tg.x - hover.x) * fl; hover.y += (tg.y - hover.y) * fl; hover.z += (tg.z - hover.z) * fl;
      }
      hover.strength += (aim - hover.strength) * (1 - Math.exp(-dt / 0.25));

      for (var i = pings.length - 1; i >= 0; i--) { pings[i].age += dt; if (pings[i].age > PING_LIFE) pings.splice(i, 1); }
      for (var j = 0; j < MAX_PINGS; j++) {
        var pg = pings[j];
        if (!pg) { pingAlpha[j] = 0; continue; }
        var kp = pg.age / PING_LIFE;
        pingData.set([pg.x, pg.y, pg.z, pg.age * 1.15], j * 4);
        pingAlpha[j] = Math.min(1, pg.age / 0.05) * (1 - kp) * (1 - kp);
      }
      draw();
      raf = requestAnimationFrame(frame);
    }
    function wake() { if (!raf && !document.hidden) raf = requestAnimationFrame(frame); }

    window.addEventListener("resize", function () { resize(); wake(); });
    window.addEventListener("pointermove", function (e) {
      var u = e.clientX / Math.max(1, window.innerWidth), v = 1 - e.clientY / Math.max(1, window.innerHeight);
      pointer.x = u; pointer.y = v; pointer.inside = true;
      if (!reduce) { look.x = clamp(u * 2 - 1, -1, 1); look.y = clamp(v * 2 - 1, -1, 1); look.held = true; }
    }, { passive: true });
    window.addEventListener("pointerdown", function (e) {
      if (reduce) return;
      var u = e.clientX / Math.max(1, window.innerWidth), v = 1 - e.clientY / Math.max(1, window.innerHeight);
      var hit = castRay(u, v);
      pings.unshift({ x: hit.x, y: hit.y, z: hit.z, age: 0 });
      if (pings.length > MAX_PINGS) pings.pop();
    }, { passive: true });
    document.addEventListener("visibilitychange", function () { last = 0; wake(); });

    resize();
    wake();
  }

  if (document.documentElement.classList.contains("mode-web")) {
    return;
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initGridScan);
  } else {
    initGridScan();
  }
})();
