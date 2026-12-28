'use strict';
// The journey as a 3D model. It draws the same stops as the flat journey and follows the same marker,
// so replay, live updates and the details panel all work the same way. Plain WebGL, no libraries.
const Space = (() => {
  const GAPX = 4.3, GAPZ = 2.6, CLAUDE_Y = 1.7, GROUND = -1.5, BAR = 3.4, TALL = 3;
  const cam = { yaw: -0.42, pitch: 0.56, dist: 19 }, eye = { x: 0, y: 0, z: 0 }, focus = { x: 0, y: 0, z: 0 }, HOME = { ...cam };
  let gl, canvas, tags, prog, box, tube, orb, inst, nodes = [], tubeCount = 0, colours = {}, raf = 0, snap = true, drawn = '', forId = '', shape = '', size = [0, 0], wide0 = 0, hoverId = '', VP, failed = false;
  const labels = new Map(), lanes = [];
  // Two styles: 'sections' has a bar for each part of the journey. 'line' is one straight road, where files
  // and context join from the left and tools are called on the right, each as the prompt reaches it.
  let line = false, sides = [], run = 0, runSnap = true, solid = 2;
  const SIDE = 4.4, HOMELINE = { yaw: -0.62, pitch: 0.5, dist: 17 }, homeCam = () => (line ? HOMELINE : HOME);
  // Text in the model: 'now' says only what is happening, 'all' names everything, 'none' leaves just the suns and lines.
  // Without 'all', a name still appears when you point at something.
  let text3 = 'now', plain = true, words = true, caption = null;
  const setText3 = v => { text3 = ['all', 'none'].includes(v) ? v : 'now'; plain = text3 !== 'all'; words = text3 === 'now'; };
  const laneX = i => (i - (LANES.length - 1) / 2) * GAPX, laneY = i => (i === LANES.length - 1 ? CLAUDE_Y : LANES[i]?.[0] === 'proxy' && proxyOn()?.where !== 'local' ? CLAUDE_Y / 2 : 0);

  // ---- small maths helpers
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
  const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let i = 0; i < 4; i++) o[c * 4 + r] += a[i * 4 + r] * b[c * 4 + i]; return o; };
  const FOV = Math.tan(20 * Math.PI / 180);
  function camera() {
    const f = [focus.x, focus.y, focus.z], d = cam.dist, cp = Math.cos(cam.pitch);
    const e = [f[0] + d * cp * Math.sin(cam.yaw), f[1] + d * Math.sin(cam.pitch), f[2] + d * cp * Math.cos(cam.yaw)];
    const back = unit(sub(e, f)), right = unit(cross([0, 1, 0], back)), up = cross(back, right), far = d * 4 + 120, near = Math.max(0.2, d / 60), a = size[0] / size[1];
    const view = [right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, -dot(right, e), -dot(up, e), -dot(back, e), 1];
    const proj = [1 / (FOV * a), 0, 0, 0, 0, 1 / FOV, 0, 0, 0, 0, -(far + near) / (far - near), -1, 0, 0, -2 * far * near / (far - near), 0];
    return { e, back, right, up, m: mul(proj, view) };
  }
  // A point in the model as a place on the screen.
  function project(p) {
    const m = VP.m, w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
    return { x: ((m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w + 1) / 2 * size[0], y: (1 - (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w) / 2 * size[1], w };
  }

  // ---- drawing
  const LIGHT = 'const vec3 L = vec3(-0.42, 0.80, 0.43);';
  const FOG = 'uniform vec3 uFog; uniform vec2 uFar; vec3 fog(vec3 c, float d) { return mix(c, uFog, smoothstep(uFar.x, uFar.y, d)); }';
  const SHADERS = {
    // Glass: faint faces, bright edges, and light from the travelling sun as it passes.
    box: [`in vec3 p; in vec3 n; in vec3 iPos; in vec3 iSize; in vec4 iCol; in float iGlow; uniform mat4 uM; uniform vec3 uEye;
      out vec3 vL, vS, vN, vW; out vec4 vC; out float vG, vD;
      void main() { vec3 q = p * iSize, w = iPos + q; vL = q - vec3(0, iSize.y * .5, 0); vS = iSize * .5; vN = n; vC = iCol; vG = iGlow; vW = w; vD = distance(w, uEye); gl_Position = uM * vec4(w, 1); }`,
      `in vec3 vL, vS, vN, vW; in vec4 vC; in float vG, vD; uniform float uDark; uniform vec3 uEye, uP; ${LIGHT} ${FOG} out vec4 o;
      void main() { if (vC.a > .99) { o = vec4(fog(vC.rgb, vD), 1); return; }
        vec3 e = vS - abs(vL) + abs(vN) * 99., v = normalize(uEye - vW); float d = min(e.x, min(e.y, e.z)), px = fwidth(d), line = 1. - smoothstep(.015, .04 + px * 1.3, d), soft = exp(-d * 3.5);
        float facing = abs(dot(vN, v)), rim = pow(1. - facing, 3.), shine = pow(max(dot(vN, normalize(L + v)), 0.), 60.), near = exp(-dot(vW - uP, vW - uP) * .16);
        vec3 c = mix(vC.rgb, vec3(1), uDark * .35 * line + shine * .6); c = mix(c, vec3(1., .74, .35), near * .55);
        float a = vC.a * (.75 + .5 * vN.y) + .16 * soft + .22 * rim + .62 * line + .3 * shine + near * .2 + vG;
        o = vec4(c, clamp(a, 0., .95) * (1. - smoothstep(uFar.x, uFar.y, vD))); }`],
    tube: [`in vec3 p; in vec3 n; in float u; uniform mat4 uM; uniform vec3 uEye; out vec3 vN; out float vU, vD; void main() { vN = n; vU = u; vD = distance(p, uEye); gl_Position = uM * vec4(p, 1); }`,
      `in vec3 vN; in float vU, vD; uniform float uAt, uTime; uniform vec3 uInk, uDim; ${LIGHT} ${FOG} out vec4 o;
      void main() { float l = .72 + .4 * max(dot(normalize(vN), L), 0.); if (vU > uAt) { if (vU - uAt < .14 || fract(vU * 16.) > .4) discard; o = vec4(fog(uDim * l, vD), 1); return; }
        float t = uAt - vU, pulse = uTime < 0. ? 0. : .6 * exp(-24. * pow(fract(t * .35 + uTime * .6) - .5, 2.)) * exp(-t * .3); o = vec4(fog(uInk * l + pulse, vD), 1); }`],
    // Suns: always facing you, with a bright surface and a glow that fades outwards.
    orb: [`in vec2 q; in vec4 iP; in vec4 iK; uniform mat4 uM; uniform vec3 uR, uU, uB, uEye; out vec2 vQ; out vec4 vK; out float vD; void main() { vQ = q * 3.2; vK = iK; vec3 w = iP.xyz + (uR * q.x + uU * q.y) * iP.w * 3.2 + uB * iP.w * 1.05; vD = distance(iP.xyz, uEye); gl_Position = uM * vec4(w, 1); }`,
      `in vec2 vQ; in vec4 vK; in float vD; uniform float uTime, uDark; uniform vec3 uInk; ${FOG} out vec4 o;
      float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5); } float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + 1.), f.x), f.y); }
      void main() { // vK: lit, extra glow, seed, is the traveller
        float r = length(vQ); if (r > 3.2) discard; float px = fwidth(r), core = 1. - smoothstep(1. - px, 1. + px, r), z = sqrt(max(0., 1. - r * r)), t = max(uTime, 0.) * .5;
        vec2 s = vQ / (.55 + z) * 2.2 + vK.z * 17.; float grain = noise(s + t) * .6 + noise(s * 2.3 - t) * .4;
        vec3 hot = mix(vec3(1., .5, .08), vec3(1., .93, .62), clamp(z * 1.05 + grain * .45 - .28, 0., 1.)); hot = mix(hot, vec3(1.), pow(z, 5.) * .5 + vK.w * z * .5);
        vec3 cold = mix(vec3(.62, .55, .47), vec3(.42, .38, .36), uDark) * (.55 + .5 * z); vec3 c = mix(cold, hot, vK.x);
        float a = atan(vQ.y, vQ.x), ray = .8 + .4 * noise(vec2(a * 4. + vK.z * 9., t)); if (abs(a) > 2.9) ray = mix(ray, .95, (abs(a) - 2.9) / .24);
        float glow = exp(-(r - 1.) * (2.1 - vK.y)) * ray * (.62 + vK.y * .4) * vK.x * (1. - smoothstep(2.2, 3.2, r));
        vec3 g = mix(mix(vec3(1., .56, .08), vec3(1., .66, .24), uDark), uInk, vK.w * .75);
        float fade = 1. - smoothstep(uFar.x, uFar.y, vD); o = vec4(mix(g, c, core), max(core * mix(.75, 1., vK.x), glow) * fade); }`],
  };
  function program([vs, fs]) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, '#version 300 es\nprecision highp float;\n' + src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s); }
    gl.linkProgram(p);
    return { p, u: new Proxy({}, { get: (c, k) => c[k] ??= gl.getUniformLocation(p, k) }) };
  }
  function attributes(p, buffer, list, stride, each) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    let at = 0;
    for (const [name, n] of list) { const i = gl.getAttribLocation(p, name); if (i >= 0) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride * 4, at * 4); if (each) gl.vertexAttribDivisor(i, 1); } at += n; }
  }
  function setup() {
    prog = Object.fromEntries(Object.entries(SHADERS).map(([k2, s]) => [k2, program(s)]));
    const v = [];
    for (let axis = 0; axis < 3; axis++) for (const s of [-1, 1]) {
      const n = [0, 0, 0]; n[axis] = s;
      const c = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const q = [0, 0, 0]; q[axis] = s; q[(axis + 1) % 3] = a; q[(axis + 2) % 3] = b; return [q[0] / 2, (q[1] + 1) / 2, q[2] / 2, ...n]; });
      v.push(...c.flat());
    }
    const mesh = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, mesh); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    inst = gl.createBuffer();
    box = gl.createVertexArray(); gl.bindVertexArray(box);
    attributes(prog.box.p, mesh, [['p', 3], ['n', 3]], 6); attributes(prog.box.p, inst, [['iPos', 3], ['iSize', 3], ['iCol', 4], ['iGlow', 1]], 11, true);
    tube = { vao: gl.createVertexArray(), buf: gl.createBuffer() }; gl.bindVertexArray(tube.vao); attributes(prog.tube.p, tube.buf, [['p', 3], ['n', 3], ['u', 1]], 7);
    const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
    orb = { vao: gl.createVertexArray(), buf: gl.createBuffer() }; gl.bindVertexArray(orb.vao); attributes(prog.orb.p, quad, [['q', 2]], 2); attributes(prog.orb.p, orb.buf, [['iP', 4], ['iK', 4]], 8, true); gl.bindVertexArray(null);
    shape = '';
  }
  function theme() {
    const css = getComputedStyle(document.documentElement), hex = n => { const v = css.getPropertyValue(n).trim().replace('#', ''), f = v.length === 3 ? [...v].map(c => c + c).join('') : v; return [0, 2, 4].map(i => parseInt(f.slice(i, i + 2), 16) / 255); };
    colours = { sky: hex('--sky'), card: hex('--card'), grid: hex('--grid'), edge: hex('--edge'), accent: hex('--accent'), you: hex('--c4'), hooks: hex('--soft'), context: hex('--c3'), tools: hex('--c5'), request: hex('--c7'), proxy: hex('--c2'), claude: hex('--c6') };
    colours.dark = colours.sky[0] + colours.sky[1] < 1;
    drawn = ''; wake();
  }

  // ---- the model
  // How much text a stop added to the conversation. This sets how big its sun is.
  const added = s => (s.type === 'fold' ? s.turn.stats.output : s.type === 'request' ? s.items[0].made?.added.tokens : s.items.reduce((a, e) => a + (e.size || 0), 0)) || 0;
  const sizeOf = t => 0.36 + 0.62 * Math.min(1, t / 60000) ** 0.45;
  function build() {
    if (line) return buildLine();
    sides = [];
    let z = 0, turn = J.list[0]?.turn.n;
    nodes = J.list.map(s => {
      if (s.turn.n !== turn) { turn = s.turn.n; z += 1.6; }
      const lane = LANES.findIndex(l => l[0] === s.lane), n = { s, lane, x: laneX(lane), y: laneY(lane), z, r: sizeOf(added(s)) };
      z += GAPZ; return n;
    });
    const now = nodes.map(n => [n.x, n.y, n.r.toFixed(3), n.z.toFixed(1)].join()).join(';');
    if (now === shape) return;
    shape = now; drawTube();
  }
  // The line: from the middle of each sun to the next.
  function drawTube() {
    const SEG = line ? 1 : nodes.length > 400 ? 10 : 20, SIDES = 7, R = 0.085, v = [];
    for (let i = 1; i < nodes.length; i++) {
      const ring = [];
      for (let k2 = 0; k2 <= SEG; k2++) {
        const t = k2 / SEG, p = along(i - 1 + t), dir = unit(sub(along(Math.min(i, i - 1 + t + 0.02)), along(Math.max(i - 1, i - 1 + t - 0.02)))), a = unit(cross(dir, Math.abs(dir[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0])), b = cross(dir, a);
        ring.push(Array.from({ length: SIDES }, (_, j) => { const w = j / SIDES * 2 * Math.PI, n = a.map((q, m) => q * Math.cos(w) + b[m] * Math.sin(w)); return [p[0] + n[0] * R, p[1] + n[1] * R, p[2] + n[2] * R, ...n, line ? p[2] / GAPZ : i - 1 + t]; }));
      }
      for (let k2 = 0; k2 < SEG; k2++) for (let j = 0; j < SIDES; j++) { const q = (j + 1) % SIDES, A = ring[k2][j], B = ring[k2][q], C = ring[k2 + 1][j], D = ring[k2 + 1][q]; for (const x of [A, B, C, B, D, C]) v.push(...x); }
    }
    tubeCount = v.length / 7;
    gl.bindBuffer(gl.ARRAY_BUFFER, tube.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  }
  // The straight line. Stops sit on it, except tools and added context, which stand beside it one by one.
  const nameOf = p => String(p).split(/[\\/]/).filter(Boolean).pop() || String(p);
  function buildLine() {
    const was = new Map(sides.map(x => [x.id, x.a])), STEP = 2.3;
    let z = 0, turn = J.list[0]?.turn.n;
    sides = [];
    nodes = J.list.map((s, i) => {
      if (s.turn.n !== turn) { turn = s.turn.n; z += 1.6; }
      const beside = s.type === 'context' || s.type === 'tools';
      if (beside) s.items.forEach(e => {
        const add = (id, kind, o) => sides.push({ id, s, e, i, kind, z, y: 0, a: was.get(id) ?? 0, ...o });
        const page = (f, n, size) => add(e.id + '/' + n, 'page', { x: -SIDE, r: 0.5 + 0.35 * Math.min(1, (size || 0) / 20000) ** 0.5, icon: '📄', text: nameOf(f.path), extra: size ? '~' + k(size) : '', tint: s.type === 'tools' ? 'tools' : 'context' });
        if (s.type === 'tools') {
          const wait = e.asked && e.status === 'running' && J.live, what = toolWhat(e);
          add(e.id, 'tool', { x: SIDE, r: sizeOf(e.size || 0) * 0.85, icon: wait ? '✋' : e.agent ? '🤖' : ICONS.tools, text: (e.status === 'error' ? '✕ ' : '') + (wait ? 'Needs your permission' : e.agent ? 'Subagent: ' + e.agent.type : toolName(e.tool || e.label)), extra: wait ? '' : what.length > 30 ? what.slice(0, 29) + '…' : what, busy: e.status === 'running' });
          // A file joins the conversation once the tool that read it has finished.
          if (e.status === 'done') (e.files || []).filter(f => f.how === 'read').forEach((f, n) => page(f, n, e.size));
          z += STEP;
        } else if (e.files?.length) e.files.forEach((f, n) => { page(f, n, f.tokens ?? (e.files.length === 1 ? e.size : 0)); z += STEP; });
        else { add(e.id, 'page', { x: -SIDE, r: 0.5 + 0.35 * Math.min(1, (e.size || 0) / 20000) ** 0.5, icon: ICONS.context, text: e.label, extra: e.size ? '~' + k(e.size) : '', tint: 'context' }); z += STEP; }
      });
      const n = { s, i, beside, x: 0, y: 0, z: beside ? z - STEP : z, r: beside ? 0.3 : sizeOf(added(s)) * 0.85 };
      if (!beside) z += GAPZ * 0.85;
      return n;
    });
    const now = 'line' + nodes.map(n => n.z.toFixed(1) + n.r.toFixed(2)).join();
    if (now === shape) return;
    shape = now; drawTube();
  }
  // Everything that has a name and can be clicked.
  const marks = () => (line ? [...nodes.filter(n => !n.beside), ...sides] : nodes);
  const idOf = n => n.id || n.s.id;
  const chosen = n => (n.e ? n.e.id === S.sel : picked(n.s));
  const open3 = n => { if (!n.e) return pick(n.s); hoverId = ''; hideTip(); choose(n.s, n.e.id); };
  const reached = n => (line ? n.z <= run + 0.15 : nodes.indexOf(n) <= progress() + 0.35);
  // Moves the prompt along the straight line, and brings in each thing as the prompt gets to it.
  function travel3(dt) {
    const goal = along(progress())[2], gap = goal - run;
    if (runSnap || calm.matches) run = goal; else { const step = Math.max(5 * J.speed, Math.abs(gap) * 1.5) * dt; run = Math.abs(gap) <= step ? goal : run + Math.sign(gap) * step; }
    for (const x of sides) { const to = reached(x) ? 1 : 0; if (x.a !== to) { x.a = runSnap || calm.matches ? to : to ? Math.min(1, x.a + dt * 0.9 * Math.max(0.5, J.speed)) : Math.max(0, x.a - dt * 4); drawn = ''; } }
    runSnap = false;
  }
  // How freshly something joined the straight line: 1 as it arrives, fading to 0 as the prompt moves on.
  const recent = n => (words && n.e ? Math.max(0, Math.min(1, x01(n.a, 0.3, 0.6), 1 - x01(run - n.z, 4, 9))) : 0), x01 = (v, a, b) => Math.max(0, Math.min(1, (v - a) / (b - a)));
  const ease = t => 1 - (1 - Math.max(0, Math.min(1, t))) ** 3;
  const here3 = () => (line ? [0, 0, run] : along(progress()));
  // The pages, the tools and the arms that join everything to it. Returns the sparks that run along the arms.
  function drawSides(put, mix, C, time) {
    const sparks = [], near = sides.filter(x => x.a > 0.01 && Math.abs(x.z - focus.z) < cam.dist * 2.6 + 45), glass = [];
    for (const x of near) {
      const c = C[x.tint || 'tools'], side = Math.sign(x.x), tool = x.kind === 'tool';
      // A tool is called from the line outwards. A page flies in, then joins the line.
      const arm = tool ? ease(x.a / 0.4) : ease((x.a - 0.5) / 0.35), at = tool ? x.x : x.x - 9 * (1 - ease(x.a / 0.55)), from = tool ? 0 : at + 0.5, len = tool ? SIDE * arm : (SIDE - 0.5) * arm;
      if (len > 0.05) put(tool ? side * len / 2 : from + len / 2, -0.04, x.z, len, 0.08, 0.08, mix(C.sky, c, 0.85), 1, 0);
      x.px = at;
      if (!tool) glass.push([at, -x.r * 1.1, x.z, x.r * 1.7, x.r * 2.2, 0.14, c, 0.42, chosen(x) || hoverId === x.id ? 0.4 : 0.12]);
      const t = x.busy && J.live && time >= 0 ? 0.5 + 0.5 * Math.sin(time * 3) : tool ? 1 - (x.a - 0.55) / 0.45 : 1 - (x.a - 0.7) / 0.3;
      if ((x.busy && J.live) || (t > 0.01 && t < 1)) sparks.push([x.x * t, 0, x.z, 0.17, 1, 0.8, 0.5, 0]);
    }
    solid = data3.length / 11;
    const away = g => (g[0] - VP.e[0]) ** 2 + (g[1] - VP.e[1]) ** 2 + (g[2] - VP.e[2]) ** 2;
    glass.sort((a, b) => away(b) - away(a)).forEach(g => put(...g));
    return sparks;
  }
  let data3 = [];
  const topOf = n => [n.x, n.y, n.z];
  // Where the line is after u stops (2.5 is halfway from the third to the fourth).
  function along(u) {
    const i = Math.max(0, Math.min(nodes.length - 1, Math.floor(u))), a = nodes[i], b = nodes[i + 1];
    if (!b || u === i) return topOf(a);
    if (line) return [0, 0, a.z + (b.z - a.z) * (u - i)];
    const t = u - i, p = topOf(a), q = topOf(b), lift = p[0] === q[0] ? 0 : 1.3 + 0.16 * Math.abs(q[0] - p[0]), dz = q[2] - p[2], w = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
    const c1 = [p[0], Math.max(p[1], q[1]) + lift, p[2] + dz * 0.25], c2 = [q[0], Math.max(p[1], q[1]) + lift, q[2] - dz * 0.25];
    return [0, 1, 2].map(m => w[0] * p[m] + w[1] * c1[m] + w[2] * c2[m] + w[3] * q[m]);
  }
  // The flat journey measures progress in pixels along its line. Here it is counted in stops.
  function progress() {
    const i = Math.min(J.at, nodes.length - 1), a = J.len[i] || 0, b = J.len[i + 1];
    return b > a ? i + Math.max(0, Math.min(1, (J.L - a) / (b - a))) : i;
  }

  function draw(time) {
    const u = progress(), at = Math.min(J.at, nodes.length - 1), end = nodes.at(-1).z, C = colours, data = data3 = [];
    const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), put = (x, y, z, w, h2, d, c, a, g) => data.push(x, y, z, w, h2, d, ...c, a, g);
    // The ground and Claude Code's shared base are solid. Each section is a glass bar in its own colour, and the one in use is a little brighter.
    const front = end + 5, long = front + 5, mid = (front - 5) / 2, reach = cam.dist * 8 + long * 2, base = GROUND - 0.3;
    // From underneath, the ground would hide everything, so it is left out.
    const above = VP.e[1] > base;
    if (above) put(focus.x, base - 1, focus.z, reach, 0.9, reach, mix(C.sky, C.edge, C.dark ? 0.07 : 0.1), 1, 0);
    let sparks = [];
    if (line) sparks = drawSides(put, mix, C, time);
    else { if (above) put((laneX(1) + laneX(4)) / 2, base, mid, 3 * GAPX + BAR + 0.9, 0.2, long + 0.9, mix(C.sky, C.edge, C.dark ? 0.24 : 0.3), 1, 0);
    solid = data.length / 11;
    LANES.forEach(([id], i) => put(laneX(i), laneY(i) + GROUND, mid, BAR, TALL, long, C[id], C.dark ? 0.1 : 0.13, nodes[at].lane === i ? 0.07 : 0)); }
    const p = here3(), fog = [cam.dist * 1.5 + 12, cam.dist * 2.6 + 45];
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(...C.sky, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const use = q => { gl.useProgram(q.p); gl.uniformMatrix4fv(q.u.uM, false, VP.m); gl.uniform3fv(q.u.uEye, VP.e); gl.uniform3fv(q.u.uFog, C.sky); gl.uniform2fv(q.u.uFar, fog); gl.uniform1f(q.u.uDark, C.dark ? 1 : 0); };
    gl.bindBuffer(gl.ARRAY_BUFFER, inst); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    use(prog.box); gl.bindVertexArray(box); gl.uniform3fv(prog.box.u.uP, p); gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, solid);
    if (tubeCount) { use(prog.tube); gl.bindVertexArray(tube.vao); gl.uniform1f(prog.tube.u.uAt, line ? run / GAPZ : u); gl.uniform1f(prog.tube.u.uTime, J.live ? time : -1); gl.uniform3fv(prog.tube.u.uInk, C.accent); gl.uniform3fv(prog.tube.u.uDim, mix(C.edge, C.sky, 0.25)); gl.drawArrays(gl.TRIANGLES, 0, tubeCount); }
    gl.enable(gl.BLEND); gl.depthMask(false);
    // Glass, drawn through each bar's own far side as well as its near one.
    use(prog.box); gl.bindVertexArray(box); gl.bindBuffer(gl.ARRAY_BUFFER, inst);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(data.slice(solid * 11))); gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, data.length / 11 - solid);
    const suns = marks().filter(n => n.kind !== 'page' && (n.kind !== 'tool' || n.a > 0.3)).map((n, i) => { const on = !!n.e || (line ? reached(n) : i <= u + 0.35), sel = idOf(n) === hoverId || chosen(n), busy = J.live && on && (n.e ? n.busy : n === nodes.at(-1)); return [n.x, n.y, n.z, n.e ? n.r * ease((n.a - 0.3) / 0.3) : on ? n.r : n.r * 0.7, on ? 1 : 0, sel ? 0.9 : busy ? (time < 0 ? 0.4 : 0.4 + 0.35 * Math.sin(time * 4)) : 0, (i * 0.618) % 1, 0]; });
    suns.push(...sparks);
    suns.push([...p, travelR(u), 1, 0.75, 0.3, 1]);
    const far = s => (s[0] - VP.e[0]) ** 2 + (s[1] - VP.e[1]) ** 2 + (s[2] - VP.e[2]) ** 2; suns.sort((a, b) => a[7] - b[7] || far(b) - far(a));
    use(prog.orb); gl.bindVertexArray(orb.vao); gl.bindBuffer(gl.ARRAY_BUFFER, orb.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(suns.flat()), gl.DYNAMIC_DRAW);
    gl.uniform3fv(prog.orb.u.uR, VP.right); gl.uniform3fv(prog.orb.u.uU, VP.up); gl.uniform3fv(prog.orb.u.uB, VP.back); gl.uniform1f(prog.orb.u.uTime, time); gl.uniform3fv(prog.orb.u.uInk, C.accent);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, suns.length);
    gl.depthMask(true); gl.disable(gl.BLEND); gl.bindVertexArray(null);
    label(u, at, p);
  }
  // The travelling sun takes on the size of the one it is passing.
  function travelR(u) { if (line) return 0.5 + 0.55 * Math.min(1, (J.list[Math.min(J.at, nodes.length - 1)]?.ctx || 0) / 200000) ** 0.6; const i = Math.round(Math.min(u, nodes.length - 1)), f = Math.min(1, Math.abs(u - i) * 5); return (nodes[i].r * 1.06) * (1 - f) + 0.5 * f; }
  // Names over the suns. Nearest first, and any that would overlap are left out until you zoom, turn or point at them.
  function label(u, at, marker) {
    const taken = [], hits = (a, b) => a.x < b.r && a.r > b.x && a.y < b.b && a.b > b.y, keep = new Set();
    const o = project(marker), rad = travelR(u) * size[1] / FOV / 2 / o.w; taken.push({ x: o.x - rad, r: o.x + rad, y: o.y - rad, b: o.y + rad });
    for (const id of ['tools3', 'hint3']) { const e = $(id); if (!e.hidden) taken.push({ x: e.offsetLeft, r: e.offsetLeft + e.offsetWidth, y: e.offsetTop, b: e.offsetTop + e.offsetHeight }); }
    // Headings stay at the end nearest to you, whichever way you have turned the model.
    const turn = Math.cos(cam.yaw), zf = !J.camera && cam.dist > 45 ? (turn >= 0 ? nodes.at(-1).z + 4.3 : -4.3) : Math.max(-4.3, Math.min(nodes.at(-1).z + 4.3, focus.z + cam.dist * 0.24 * turn));
    lanes.forEach(({ el, x, y, wide, floor }) => { const p = project([x, wide || floor ? GROUND : y + GROUND + (J.camera ? TALL : 0), wide ? zf + 2.6 * Math.sign(turn) : floor && x < 0 && turn > 0 ? Math.min(zf, focus.z + cam.dist * 0.07) : zf]), w = el.offsetWidth, ht = el.offsetHeight, X = Math.max(4 + w / 2, Math.min(size[0] - w / 2 - 4, p.x)), off = (plain && !(words && !line)) || p.w < 0.5 || p.y < 0 || p.y > size[1] - 20 || Math.abs(X - p.x) > w || ((wide || floor) && taken.some(t => hits({ x: X - w / 2, r: X + w / 2, y: p.y - ht / 2, b: p.y + ht / 2 }, t))); el.classList.toggle('gone', !!off); el.style.transform = `translate(${X - w / 2}px, ${p.y - ht / 2}px)`; if (!off) taken.push({ x: X - w / 2, r: X + w / 2, y: p.y - ht / 2, b: p.y + ht / 2 }); });
    // On the straight line, the newest thing reached is the one that stands out.
    const all3 = marks(), latest = line ? all3.reduce((a, n) => (reached(n) && (!n.e || n.a > (n.kind === 'page' ? 0.75 : 0.4)) && (!a || n.z >= a.z) ? n : a), null) : nodes[at], lit = all3.map((n, i) => (line ? (n.e ? n.a > 0.4 : reached(n)) : i <= u + 0.35));
    const near = all3.map((n, i) => ({ n, id: idOf(n), on: lit[i], here: n === latest, p: project([(n.px ?? n.x) + VP.up[0] * n.r, n.y + VP.up[1] * n.r, n.z + VP.up[2] * n.r]) })).filter(q => (!plain || q.id === hoverId || recent(q.n) > 0) && (!q.n.e || q.on) && q.p.w > 1 && q.p.w < cam.dist * 2.4 && q.p.x > -60 && q.p.x < size[0] + 60 && q.p.y > 0 && q.p.y < size[1] && (q.on || q.id === hoverId || J.list[0].before != null));
    // One line of text under the prompt says what is happening.
    const told = words && latest ? sayOf(latest.s, latest) : null, sig3 = told ? told.join('|') : '';
    if (caption.dataset.sig !== sig3) { caption.dataset.sig = sig3; caption.replaceChildren(...(told ? [h('div', {}, h('b', {}, told[0]), told[1] ? h('small', {}, told[1]) : null)] : [])); caption.w = caption.offsetWidth; caption.h = caption.offsetHeight; }
    caption.hidden = !told || o.w < 0.5;
    if (told) { const w = caption.w || caption.offsetWidth, x = Math.max(8, Math.min(size[0] - w - 8, o.x - w / 2)), ch = caption.h || 20, under = o.y + rad + 8, y = taken.slice(1).some(t => hits({ x, r: x + w, y: under, b: under + ch }, t)) ? o.y - rad - 8 - ch : under; caption.style.transform = `translate(${x}px, ${y}px)`; taken.push({ x, r: x + w, y, b: y + (caption.h || 20) }); }
    const rank = q => (q.id === hoverId ? -2 : q.here ? -1 : q.n.s.type === 'prompt' ? 0.6 : 1) * (q.here || q.id === hoverId ? 1000 : q.p.w);
    for (const q of near.sort((a, b) => rank(a) - rank(b)).slice(0, 70)) {
      const s = q.n.s, id = q.id; let l = labels.get(id);
      if (!l) { l = { s, n: q.n, sig: '' }; l.el = h('button', { class: `tag3 l-${s.lane} s-${s.type}`, 'data-key': 'tag-' + id, onclick: () => open3(l.n) }); J.over(l.el, () => l.s); l.el.addEventListener('pointerenter', () => { hoverId = id; }); l.el.addEventListener('pointerleave', () => { hoverId = ''; }); labels.set(id, l); tags.append(l.el); }
      const word = words && !!q.n.e && id !== hoverId;
      l.s = s; l.n = q.n; const text = (word && q.n.kind === 'page' ? '+ ' : '') + (q.n.text ?? title(s)), extra2 = word && q.n.kind === 'tool' ? '' : q.n.e ? q.n.extra : (s.type === 'tools' && toolWhat(s.items[0]).slice(0, 30)) || aside(s), icon = q.n.icon || ICONS[s.type], sig = word + icon + text + (extra2?.dataset?.since || extra2 || '');
      if (sig !== l.sig) { l.sig = sig; l.el.classList.toggle('word', word); l.el.replaceChildren(word && icon !== '✋' ? '' : h('span', { 'aria-hidden': 'true' }, icon), h('b', {}, text), extra2 ? h('span', { class: 'jx num' }, extra2) : ''); l.w = l.el.offsetWidth; l.h = l.el.offsetHeight; }
      const here = q.here && !words, lift = here ? 14 : 9, r = { x: q.p.x - l.w / 2 - 3, r: q.p.x + l.w / 2 + 3, y: q.p.y - lift - l.h - 2, b: q.p.y - lift + 2 };
      // Beside the straight line, names go on the outside so that neighbours don't cover each other.
      if (q.n.e) { const c = project([q.n.px ?? q.n.x, q.n.y, q.n.z]), out = q.n.r * size[1] / FOV / 2 / c.w + 8, x0 = Math.max(4, Math.min(size[0] - l.w - 4, c.x >= project([0, 0, q.n.z]).x ? c.x + out : c.x - out - l.w)); q.p.x = x0 + l.w / 2; q.p.y = c.y + l.h / 2 + lift; Object.assign(r, { x: x0 - 3, r: x0 + l.w + 3, y: c.y - l.h / 2, b: c.y + l.h / 2 }); }
      if (!here && id !== hoverId && taken.some(t => hits(r, t))) continue;
      taken.push(r); keep.add(id);
      l.el.classList.toggle('here', here); l.el.classList.toggle('sel', chosen(q.n)); l.el.classList.toggle('dim', !q.on);
      l.el.style.transform = `translate(${q.p.x - l.w / 2}px, ${q.p.y - lift - l.h}px)`; l.el.style.zIndex = here || id === hoverId ? 9 : ''; l.el.style.opacity = word ? recent(q.n).toFixed(2) : '';
    }
    const known = new Set(all3.map(idOf));
    for (const [id, l] of labels) { l.el.classList.toggle('gone', !keep.has(id)); if (!keep.has(id) && !known.has(id)) { l.el.remove(); labels.delete(id); } }
  }
  const pick = s => { hoverId = ''; hideTip(); s.type === 'fold' ? unfold(s.turn.n, true) : choose(s); };

  let last = 0;
  function frame(now) {
    raf = 0;
    if (!J.space || J.view !== 'journey' || !nodes.length || !size[0] || gl.isContextLost()) return;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016); last = now;
    if (line) travel3(dt);
    const m = here3();
    if (J.camera) {
      const t = { x: m[0] * (size[0] < size[1] ? 0.85 : 0.3), y: 0.4, z: m[2] - cam.dist * 0.09 }, e = snap || calm.matches ? 1 : 1 - Math.exp(-4 * dt);
      for (const a of 'xyz') { focus[a] += (t[a] - focus[a]) * e; if (Math.abs(t[a] - focus[a]) < 0.002) focus[a] = t[a]; }
      snap = false;
    }
    const pulse = J.live && !calm.matches, sig = [focus.x, focus.y, focus.z, cam.yaw, cam.pitch, cam.dist, J.L, J.at, run, S.sel, hoverId, shape.length, ...size].join();
    if (pulse || sig !== drawn) { drawn = sig; VP = camera(); draw(pulse ? now / 1000 : -1); if (J.hover) placeTip(); }
    raf = requestAnimationFrame(frame);
  }
  function wake() { if (J.space && gl && !raf) { last = 0; raf = requestAnimationFrame(frame); } }

  // The same two choices are on the screen and in Settings.
  let home;
  function setLine(on) {
    store.set('path3', on ? 'line' : 'sections'); layoutButtons();
    if (!canvas || failed || line === on) return;
    line = on; for (const id of ['sections', 'line']) $('p3-' + id).setAttribute('aria-pressed', String(on === (id === 'line')));
    hoverId = ''; hideTip(); sides = []; shape = ''; runSnap = true; names(); if (nodes.length) build(); home(); drawn = '';
  }
  const TEXTS = { now: 'Now', all: 'Everything', none: 'None' };
  function setText(v) {
    store.set('text3', v); setText3(v); layoutButtons();
    if (!canvas || failed) return;
    $('text3').textContent = 'Text: ' + TEXTS[text3]; $('space3').classList.toggle('plain', text3 === 'none'); for (const l of labels.values()) l.sig = ''; hoverId = ''; hideTip(); drawn = ''; wake();
  }

  function start3d() {
    if (canvas) return !failed;
    canvas = h('canvas', { id: 'space', tabindex: 0, 'aria-label': '3D model of the journey. Arrow keys turn it, plus and minus zoom.' });
    gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
    if (!gl) { failed = true; return false; }
    tags = h('div', { id: 'tags' });
    setText3(store.get('text3', 'now')); caption = h('div', { id: 'say3', 'aria-hidden': 'true' }); tags.append(caption); line = store.get('path3', '') === 'line';
    const zoom = f => { cam.dist = Math.max(6, Math.min(Math.max(45, (nodes.at(-1)?.z || 0) * 1.5 + 25), cam.dist * f)); wake(); };
    const all = () => { const end = nodes.at(-1).z; Object.assign(cam, { yaw: -0.7, pitch: 0.75, dist: Math.max(26, end * 1.02 + 18) * Math.max(1, 1.2 * size[1] / size[0]) }); Object.assign(focus, { x: 0, y: 0, z: end * 0.7 }); loose(); };
    home = () => { Object.assign(cam, homeCam(), { dist: fit() }); J.camera = true; snap = true; $('recenter').hidden = true; wake(); };
    // All the way round, and from straight above to straight below.
    const orbit = (yaw, pitch) => { cam.yaw = (cam.yaw + yaw) % (2 * Math.PI); cam.pitch = Math.max(-1.5, Math.min(1.5, cam.pitch + pitch)); wake(); };
    const loose = () => { J.camera = false; $('recenter').hidden = false; wake(); };
    Object.assign(cam, homeCam());
    const styles = [['sections', 'Sections', 'A bar for each part of the journey'], ['line', 'Straight line', 'Files join from the left and tools are called on the right, as it happens']].map(([id, text, about]) => h('button', { id: 'p3-' + id, title: about, 'aria-pressed': String(line === (id === 'line')), onclick: () => setLine(id === 'line') }, text));
    const names3 = h('button', { id: 'text3', title: 'Text in the model: what is happening now, a name on everything, or none', onclick: () => setText({ now: 'all', all: 'none', none: 'now' }[text3]) }, 'Text: ' + TEXTS[text3]);
    $('view').after(h('div', { id: 'space3', class: text3 === 'none' ? 'plain' : '' }, canvas, tags, h('div', { id: 'tools3' }, h('span', { class: 'seg' }, styles), names3, h('button', { title: 'Zoom in', 'aria-label': 'Zoom in', onclick: () => zoom(0.8) }, '+'), h('button', { title: 'Zoom out', 'aria-label': 'Zoom out', onclick: () => zoom(1.25) }, '−'), h('button', { title: 'See the whole model', onclick: all }, 'See all'), h('button', { title: 'Back to the starting view', onclick: home }, 'Reset view')),
      h('p', { id: 'hint3' }, 'Drag to turn it any way · scroll to zoom · right-drag to move · bigger suns added more text')));
    if (store.get('hint3', '')) $('hint3').hidden = true;
    names();
    // Drag, pinch, wheel and keys.
    const down = new Map(); let moved = 0, spread = 0;
    const gapOf = () => { const [a, b] = [...down.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); down.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (down.size === 1) moved = 0; if (down.size === 2) spread = gapOf(); });
    canvas.addEventListener('pointermove', e => {
      const p = down.get(e.pointerId);
      if (!p) { const n = e.pointerType === 'mouse' && hit(e); const id = n ? idOf(n) : ''; if (id !== hoverId) { hoverId = id; canvas.style.cursor = id ? 'pointer' : ''; J.hover = null; hideTip(); wake(); if (id) requestAnimationFrame(() => requestAnimationFrame(() => { const l = labels.get(id); if (l && hoverId === id) { J.hover = { el: l.el, get: () => l.s }; placeTip(); } })); } return; }
      const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
      if (moved < 5) return;
      hideTip(); if (!$('hint3').hidden) { $('hint3').hidden = true; store.set('hint3', 'seen'); }
      const pan = () => { const s = 2 * FOV * cam.dist / size[1], v = camera(); [focus.x, focus.y, focus.z] = [focus.x, focus.y, focus.z].map((a, i) => a - v.right[i] * dx * s + v.up[i] * dy * s); focus.x = Math.max(-18, Math.min(18, focus.x)); focus.y = Math.max(-12, Math.min(12, focus.y)); focus.z = Math.max(-8, Math.min((nodes.at(-1)?.z || 0) + 8, focus.z)); loose(); };
      if (down.size === 2) { const g = gapOf(); if (spread && g) zoom(spread / g); spread = g; pan(); }
      else if (e.buttons & 2 || e.shiftKey) pan();
      else orbit(-dx * 0.006, dy * 0.005);
    });
    const up = e => { const click = e.type === 'pointerup' && down.size === 1 && moved < 5 && e.button === 0; down.delete(e.pointerId); spread = 0; if (click) { const n = hit(e); if (n) open3(n); } };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', () => { if (hoverId && !down.size) { hoverId = ''; hideTip(); wake(); } });
    $('space3').addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.0022)); }, { passive: false });
    canvas.addEventListener('keydown', e => { const k2 = { ArrowLeft: ['yaw', 0.12], ArrowRight: ['yaw', -0.12], ArrowUp: ['pitch', 0.09], ArrowDown: ['pitch', -0.09] }[e.key]; if (k2) orbit(k2[0] === 'yaw' ? k2[1] : 0, k2[0] === 'pitch' ? k2[1] : 0); else if ('+='.includes(e.key)) zoom(0.85); else if (e.key === '-') zoom(1.18); else return; e.preventDefault(); });
    canvas.addEventListener('webglcontextlost', e => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => { setup(); if (J.space) { build(); drawn = ''; wake(); } });
    new ResizeObserver(resize).observe($('space3'));
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme);
    setup(); theme();
    return true;
  }
  function names() {
    for (const l of lanes.splice(0)) l.el.remove();
    if (line) { for (const [x, id, icon, text, stage] of [[-SIDE, 'context', '📄', 'Files and context added', 'context'], [0, 'you', '💬', 'Your prompt', 'prompt'], [SIDE, 'tools', '🔧', 'Tools called', 'tools']]) { const el = h('button', { class: 'lane3 l-' + id, title: 'What happens here?', onclick: () => openLane(stage) }, h('span', { 'aria-hidden': 'true' }, icon), ' ' + text); tags.append(el); lanes.push({ el, x, y: 0, floor: true }); } return; }
    LANES.forEach((l, i) => { const el = h('button', { class: 'lane3 l-' + l[0], title: 'What happens here?', onclick: () => openLane(l[3]) }, h('span', { 'aria-hidden': 'true' }, l[2]), laneText(l), l[0] === 'you' ? myApps().map(([a]) => h('small', {}, a)) : null); tags.append(el); lanes.push({ el, x: laneX(i), y: laneY(i) }); });
    const el = h('div', { class: 'lane3 wide' }, '💻 Claude Code, on your computer'); tags.append(el); lanes.push({ el, x: (laneX(1) + laneX(4)) / 2, y: 0, wide: true });
  }
  // Far enough back for all the columns to fit.
  const fit = () => Math.min(34, Math.max(homeCam().dist, (line ? 3.4 * SIDE : LANES.length * GAPX - 1.3) * size[1] / Math.max(1, size[0]) / 0.72 + 6));
  function resize() {
    const r = $('space3').getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    if (!r.width || !r.height) return;
    const first = wide0 !== innerWidth; wide0 = innerWidth; size = [r.width, r.height]; canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    if (first) cam.dist = fit();
    drawn = ''; wake();
  }
  function hit(e) {
    if (!VP || !nodes.length) return null;
    const r = canvas.getBoundingClientRect(), nx = ((e.clientX - r.left) / size[0] * 2 - 1) * FOV * size[0] / size[1], ny = (1 - (e.clientY - r.top) / size[1] * 2) * FOV, d = [0, 1, 2].map(i => VP.right[i] * nx + VP.up[i] * ny - VP.back[i]);
    let best = null, dist = Infinity;
    marks().forEach(n => {
      if (n.e && n.a < 0.4) return;
      const c = sub([n.x, n.y, n.z], VP.e), dd = dot(d, d), a = dot(c, d) / dd, off = sub(c, d.map(v => v * a)), r = Math.max(n.r * 1.25, 0.6);
      if (a > 0 && a < dist && dot(off, off) < r * r) { dist = a; best = n; }
    });
    return best;
  }
  // Called after the flat journey has been worked out.
  function sync() {
    const on = !!J.space && J.view === 'journey' && J.list.length > 0 && start3d();
    $('journey').classList.toggle('in3d', on);
    if (!on) { if (J.space && failed) { J.space = false; store.set('dim', '2d'); layoutButtons(); $('v3').disabled = true; $('now').textContent = 'This browser can’t show 3D, so here is the flat view'; } return; }
    if (forId !== J.id) { forId = J.id; snap = runSnap = true; sides = []; }
    if (!size[0]) resize();
    build(); drawn = ''; wake();
  }
  return { lanes: () => { if (gl) { names(); if (size[0] && J.camera) cam.dist = fit(); shape = ''; } }, sync, wake, setLine, setText, theme: () => gl && theme(), look: () => ({ ...cam, focus: { ...focus }, nodes: nodes.length, line, run, sides: sides.map(x => [x.kind, x.text, +x.a.toFixed(2)]), labels: [...labels.values()].filter(l => !l.el.classList.contains('gone')).length, at: progress() }), spot: i => { const n = nodes[i], r = canvas.getBoundingClientRect(), p = project([n.x, n.y, n.z]); return [p.x + r.left, p.y + r.top]; } };
})();
