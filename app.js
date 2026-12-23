/* 다이노 점프 — 웹캠 자세 인식(선택)으로 실제 점프하는 사막 러너 + Gemini 코스 디자이너·러닝 코치
 * 서버 없이 브라우저에서 Gemini REST API를 직접 호출합니다(키가 없어도 게임은 전부 플레이 가능).
 * 자세 인식은 MediaPipe Pose Landmarker를 버튼을 눌렀을 때만 동적으로 불러옵니다. */
(() => {
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const API = "https://generativelanguage.googleapis.com/v1beta/models/";
const Q = new URLSearchParams(location.search);
const DEMO = Q.has("demo");
const state = {
  lang: Q.get("lang") || localStorage.getItem("djump.lang") || "ko",
  key: localStorage.getItem("djump.key") || "",
  model: localStorage.getItem("djump.model") || "gemini-4-neon",
  sound: localStorage.getItem("djump.sound") !== "off",
  best: +localStorage.getItem("djump.best") || 0,
};
if (!I18N[state.lang]) state.lang = "ko";
const t = (k, v = {}) => String(I18N[state.lang][k] ?? k).replace(/\{(\w+)\}/g, (_, x) => v[x] ?? "");
const esc = (s = "") => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);
function toast(msg) { const el = $("#toast"); el.textContent = msg; el.classList.add("on"); clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.remove("on"), 2800); }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- Gemini ---------- */
async function gemini(text, schema, temperature = 0.8) {
  if (!state.key) throw new Error(t("needKey"));
  const body = { contents: [{ role: "user", parts: [{ text }] }], generationConfig: { temperature } };
  if (schema) Object.assign(body.generationConfig, { responseMimeType: "application/json", responseSchema: schema });
  const r = await fetch(API + encodeURIComponent(state.model) + ":generateContent", {
    method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": state.key }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || r.statusText);
  const out = j.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  return schema ? JSON.parse(out) : out;
}
const TYPES = ["cactus_s", "cactus_l", "cactus_double", "tumbleweed", "bird_low", "bird_high", "stars"];
const COURSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    name: { type: "STRING" },
    intro: { type: "STRING", description: "코스 소개 한 문장" },
    pattern: {
      type: "ARRAY", minItems: 12, maxItems: 30,
      items: { type: "OBJECT", properties: { type: { type: "STRING", enum: TYPES }, gap: { type: "NUMBER", description: "앞 장애물과의 간격(초) 0.7~2.6" } }, required: ["type", "gap"] },
    },
  },
  required: ["name", "intro", "pattern"],
};
const COACH_SCHEMA = {
  type: "OBJECT",
  properties: {
    grade: { type: "STRING", enum: ["S", "A", "B", "C"] },
    summary: { type: "STRING", description: "한두 문장 총평(숫자 인용)" },
    tips: { type: "ARRAY", minItems: 3, maxItems: 3, items: { type: "STRING" } },
    drill: { type: "STRING", description: "다음 판에 해 볼 연습 과제 한 문장" },
  },
  required: ["grade", "summary", "tips", "drill"],
};

/* ---------- 사운드 ---------- */
let AC = null;
function tone(f, d, type = "square", vol = 0.1, slide = 0, delay = 0) {
  if (!state.sound) return;
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    const t0 = AC.currentTime + delay, o = AC.createOscillator(), g = AC.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t0); if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, f + slide), t0 + d);
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
    o.connect(g).connect(AC.destination); o.start(t0); o.stop(t0 + d + 0.02);
  } catch { /* 오디오 미지원 */ }
}
const SFX = {
  jump: () => tone(330, 0.16, "square", 0.08, 330), duck: () => tone(220, 0.08, "triangle", 0.08, -80),
  star: () => { tone(988, 0.06, "square", 0.07); tone(1319, 0.1, "square", 0.07, 0, 0.06); },
  hit: () => { tone(160, 0.3, "sawtooth", 0.12, -100); tone(90, 0.4, "triangle", 0.12, 0, 0.1); },
  milestone: () => [523, 784, 1047].forEach((f, i) => tone(f, 0.1, "square", 0.07, 0, i * 0.08)),
  go: () => tone(660, 0.18, "square", 0.08), count: () => tone(440, 0.1, "square", 0.07),
};

/* ---------- 월드 ---------- */
const cv = $("#cv"), g = cv.getContext("2d");
const LH = 400; let LW = 960, VH = 400, GROUND = 330, DX = 150;
const G = { mode: "menu", t: 0, speed: 0, dist: 0, score: 0, coins: 0, obs: [], stars: [], parts: [], next: 1.2, patIdx: 0, course: null, input: "key",
  jumps: 0, ducks: 0, cleared: 0, nearMiss: 0, timing: [], cause: null, lastMilestone: 0, count: 0, runTime: 0 };
const P = { y: 0, vy: 0, air: false, duck: false, hold: 0, run: 0, dead: false };
const JUMP_V = 860, GRAV = 2700;
function resetRun() {
  Object.assign(G, { t: 0, speed: 360, dist: 0, score: 0, coins: 0, obs: [], stars: [], parts: [], next: 1.4, patIdx: 0, jumps: 0, ducks: 0, cleared: 0, nearMiss: 0, timing: [], cause: null, lastMilestone: 0, runTime: 0 });
  Object.assign(P, { y: 0, vy: 0, air: false, duck: false, hold: 0, dead: false });
}
function startRun(cam) {
  resetRun(); $("#menu").hidden = true; $("#over").hidden = true;
  G.input = cam ? "cam" : "key"; $("#hMode").textContent = cam ? "📷" : "⌨️";
  if (cam && !POSE.on) { startPose(true); return; }
  if (cam && POSE.on) { calibrate(); return; }
  countdown();
}
function countdown() { G.mode = "count"; G.count = 3.2; SFX.count(); }
function jump() {
  if (G.mode !== "run" || P.air || P.dead) return;
  P.vy = -JUMP_V; P.air = true; P.hold = 0.16; P.duck = false; G.jumps++; SFX.jump();
  const o = G.obs.find((o) => o.x + o.w > DX - 20); if (o) G.timing.push(Math.round(o.x - DX));
  for (let i = 0; i < 6; i++) G.parts.push({ x: DX - 10, y: GROUND, vx: rand(-120, -40), vy: rand(-90, -20), life: 0.5, t: 0, c: "#e8b07a" });
}
function setDuck(on) { if (G.mode !== "run") { P.duck = false; return; } if (on && !P.duck) { G.ducks++; SFX.duck(); if (P.air) P.vy = Math.max(P.vy, 600); } P.duck = on; }

/* ---------- 코스(패턴) ---------- */
function randomItem() {
  const sp = G.speed, r = Math.random();
  const type = r < 0.24 ? "cactus_s" : r < 0.42 ? "cactus_l" : r < 0.54 ? "cactus_double" : r < 0.66 ? "tumbleweed" : r < 0.78 ? (sp > 430 ? "bird_high" : "bird_low") : r < 0.88 ? "bird_low" : "stars";
  return { type, gap: rand(0.95, 1.7) * (520 / sp) ** 0.3 };
}
function nextItem() {
  if (G.course) { const it = G.course.pattern[G.patIdx % G.course.pattern.length]; G.patIdx++; return it; }
  return randomItem();
}
function spawn(type) {
  const x = LW + 40;
  switch (type) {
    case "cactus_s": G.obs.push({ type, x, w: 26, h: 46, y: GROUND - 46 }); break;
    case "cactus_l": G.obs.push({ type, x, w: 32, h: 72, y: GROUND - 72 }); break;
    case "cactus_double": G.obs.push({ type, x, w: 66, h: 52, y: GROUND - 52 }); break;
    case "tumbleweed": G.obs.push({ type, x, w: 36, h: 36, y: GROUND - 36, vx: 90, rot: 0, bounce: 0 }); break;
    case "bird_low": G.obs.push({ type, x, w: 46, h: 26, y: GROUND - 58, flap: 0 }); break;
    case "bird_high": G.obs.push({ type, x, w: 50, h: 26, y: GROUND - 92, flap: 0 }); break;
    case "stars": for (let i = 0; i < 5; i++) G.stars.push({ x: x + i * 34, y: GROUND - 60 - Math.sin((i / 4) * Math.PI) * 70, got: false }); break;
  }
}
function dinoBox() { return P.duck && !P.air ? { x: DX - 30, y: GROUND - 38 + P.y, w: 62, h: 36 } : { x: DX - 20, y: GROUND - 74 + P.y, w: 40, h: 72 }; }
const hit = (a, b, m = 6) => a.x + m < b.x + b.w && a.x + a.w - m > b.x && a.y + m < b.y + b.h && a.y + a.h - m > b.y;

/* ---------- 업데이트 ---------- */
function update(dt) {
  G.t += dt;
  if (G.mode === "count") {
    const before = Math.ceil(G.count); G.count -= dt;
    if (Math.ceil(G.count) !== before && G.count > 0.2) SFX.count();
    showMsg(G.count > 0.4 ? String(Math.ceil(G.count - 0.4)) : t("go"));
    if (G.count <= 0) { G.mode = "run"; showMsg(""); SFX.go(); }
    P.run += dt * 6;
    return;
  }
  if (G.mode === "calib") { updatePose(); return; }
  if (G.mode !== "run") { if (G.mode === "menu" || G.mode === "dead") P.run += dt * (G.mode === "menu" ? 4 : 0); updatePose(); return; }
  updatePose();
  G.runTime += dt;
  G.speed = Math.min(760, 360 + G.runTime * 7);
  const dx = G.speed * dt; G.dist += dx; G.score = Math.floor(G.dist / 10) + G.coins * 50;
  const ms = Math.floor(G.score / 500); if (ms > G.lastMilestone) { G.lastMilestone = ms; SFX.milestone(); }
  // 플레이어
  if (P.air) {
    const holding = (keys.has("jump") || G.input === "cam") && P.hold > 0; P.hold -= dt;
    P.vy += GRAV * (holding ? 0.45 : P.duck ? 1.8 : 1) * dt; P.y += P.vy * dt;
    if (P.y >= 0) { P.y = 0; P.vy = 0; P.air = false; for (let i = 0; i < 4; i++) G.parts.push({ x: DX, y: GROUND, vx: rand(-80, 80), vy: rand(-60, -10), life: 0.4, t: 0, c: "#e8b07a" }); }
  }
  P.run += dt * G.speed / 40;
  // 생성
  if ((G.next -= dt) <= 0) { const it = nextItem(); spawn(it.type); G.next = clamp(+it.gap || 1.2, 0.7, 2.8) * (G.course ? Math.max(0.75, 420 / G.speed) : 1); }
  const me = dinoBox();
  for (const o of G.obs) {
    o.x -= dx + (o.vx || 0) * dt;
    if (o.type === "tumbleweed") { o.rot -= dt * 8; o.bounce += dt * 7; o.y = GROUND - 36 - Math.abs(Math.sin(o.bounce)) * 22; }
    if (o.flap != null) o.flap += dt * 10;
    if (!o.passed && o.x + o.w < DX - 20) { o.passed = true; G.cleared++; const gap = me.y + me.h - o.y; if (gap > -14 && gap < 4) G.nearMiss++; }
    if (hit(me, o)) return die(o.type);
  }
  G.obs = G.obs.filter((o) => o.x > -120);
  for (const s of G.stars) { s.x -= dx; if (!s.got && Math.hypot(s.x - DX, s.y - (me.y + me.h / 2)) < 34) { s.got = true; G.coins++; SFX.star(); for (let i = 0; i < 6; i++) G.parts.push({ x: s.x, y: s.y, vx: rand(-120, 120), vy: rand(-120, 40), life: 0.5, t: 0, c: "#ffd23f" }); } }
  G.stars = G.stars.filter((s) => s.x > -40 && !s.got);
  for (const q of G.parts) { q.t += dt; q.x += q.vx * dt; q.y += q.vy * dt; q.vy += 400 * dt; }
  G.parts = G.parts.filter((q) => q.t < q.life);
  hud();
}
function die(cause) {
  G.mode = "dead"; P.dead = true; G.cause = cause; SFX.hit(); keys.clear();
  if (G.score > state.best) { state.best = G.score; localStorage.setItem("djump.best", state.best); }
  hud();
  setTimeout(() => {
    $("#overKick").textContent = t("cause_" + cause);
    $("#overScore").textContent = G.score.toLocaleString() + (state.lang === "ko" ? "점" : " pts");
    $("#kpis").innerHTML = [[t("kDist"), Math.floor(G.dist / 100) + "m"], [t("kCleared"), G.cleared], [t("kJumps"), G.jumps], ["⭐", G.coins]].map(([k, v]) => `<div class="kpi"><span>${k}</span><b>${v}</b></div>`).join("");
    $("#over").hidden = false;
  }, 700);
}
function stats() {
  const avg = G.timing.length ? Math.round(G.timing.reduce((a, b) => a + b, 0) / G.timing.length) : null;
  return { score: G.score, distanceM: Math.floor(G.dist / 100), seconds: Math.round(G.runTime), topSpeed: Math.round(G.speed), obstaclesCleared: G.cleared, jumps: G.jumps, ducks: G.ducks, stars: G.coins,
    nearMisses: G.nearMiss, avgJumpDistancePx: avg, earlyJumps: G.timing.filter((d) => d > 230).length, lateJumps: G.timing.filter((d) => d < 60).length, deathCause: G.cause, input: G.input === "cam" ? "webcam body jump" : "keyboard/touch", course: G.course?.name || "random" };
}

/* ---------- 그리기 ---------- */
function resize() {
  const r = cv.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
  LW = Math.round((LH * r.width) / Math.max(1, r.height)); VH = LH;
  if (LW < 560) { VH = (560 * r.height) / Math.max(1, r.width); LW = 560; } // 세로로 긴 화면: 위쪽에 하늘을 더 보여 줌(비율 유지)
  cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
  DX = Math.round(Math.min(170, LW * 0.2));
}
function layer(color, base, amp, freq, speed, off = 0) {
  g.fillStyle = color; g.beginPath(); g.moveTo(0, LH);
  const shift = (G.dist * speed + off) % 2000;
  for (let x = 0; x <= LW; x += 8) { const X = x + shift; g.lineTo(x, base - Math.abs(Math.sin(X * freq)) * amp - Math.sin(X * freq * 2.7) * amp * 0.25); }
  g.lineTo(LW, LH); g.fill();
}
function drawWorld() {
  const sky = g.createLinearGradient(0, 0, 0, GROUND); sky.addColorStop(0, "#ff9a62"); sky.addColorStop(0.55, "#ffc483"); sky.addColorStop(1, "#ffe2b0");
  g.fillStyle = sky; g.fillRect(0, 0, LW, LH);
  g.fillStyle = "rgba(255,247,214,.9)"; g.beginPath(); g.arc(LW * 0.72, 120, 46, 0, 7); g.fill();
  g.fillStyle = "rgba(255,247,214,.35)"; g.beginPath(); g.arc(LW * 0.72, 120, 66, 0, 7); g.fill();
  // 메사(먼 바위산)
  g.fillStyle = "#e58a5a"; const ms = (G.dist * 0.05) % 900;
  for (let k = -1; k < LW / 300 + 2; k++) { const x = k * 300 - ms; g.beginPath(); g.moveTo(x, 260); g.lineTo(x + 30, 190); g.lineTo(x + 120, 190); g.lineTo(x + 150, 260); g.fill(); g.fillRect(x + 160, 220, 60, 40); }
  layer("#f0a46c", 285, 26, 0.006, 0.18);
  layer("#e9b37d", 305, 16, 0.011, 0.4, 300);
  // 땅
  g.fillStyle = "#f2c38d"; g.fillRect(0, GROUND, LW, LH - GROUND);
  g.fillStyle = "#d99a62"; g.fillRect(0, GROUND, LW, 3);
  g.fillStyle = "#e0a872"; const gs = G.dist % 80;
  for (let x = -gs; x < LW; x += 80) { g.fillRect(x, GROUND + 18, 22, 3); g.fillRect(x + 40, GROUND + 42, 12, 3); }
  g.fillStyle = "#c98a55"; const ps = G.dist % 230; for (let x = -ps; x < LW; x += 230) { g.beginPath(); g.ellipse(x + 50, GROUND + 30, 7, 4, 0, 0, 7); g.fill(); }
}
function drawCactus(o) {
  const c = "#3fa66a", d = "#2d7d4f";
  const trunk = (x, w, h) => { g.fillStyle = c; g.beginPath(); g.roundRect(x, GROUND - h, w, h, w / 2); g.fill(); g.fillStyle = d; g.fillRect(x + w * 0.45, GROUND - h + 6, 2, h - 10); };
  const arm = (x, y, dir, len) => { g.fillStyle = c; g.beginPath(); g.roundRect(dir > 0 ? x : x - 12, y, 12, 8, 4); g.fill(); g.beginPath(); g.roundRect(dir > 0 ? x + 6 : x - 12, y - len, 8, len + 6, 4); g.fill(); };
  if (o.type === "cactus_s") { trunk(o.x + 6, 16, o.h); arm(o.x + 22, GROUND - 30, 1, 10); g.fillStyle = "#ff6f91"; g.beginPath(); g.arc(o.x + 14, GROUND - o.h + 2, 4, 0, 7); g.fill(); }
  else if (o.type === "cactus_l") { trunk(o.x + 8, 18, o.h); arm(o.x + 26, GROUND - 44, 1, 16); arm(o.x + 8, GROUND - 34, -1, 14); }
  else { trunk(o.x + 4, 16, 52); arm(o.x + 20, GROUND - 34, 1, 10); trunk(o.x + 40, 18, 40); arm(o.x + 40, GROUND - 26, -1, 8); g.fillStyle = "#ffd23f"; g.beginPath(); g.arc(o.x + 49, GROUND - 40, 4, 0, 7); g.fill(); }
}
function drawTumble(o) {
  const cx = o.x + 18, cy = o.y + 18; g.save(); g.translate(cx, cy); g.rotate(o.rot);
  g.strokeStyle = "#a8743f"; g.lineWidth = 2.5; g.beginPath(); g.arc(0, 0, 17, 0, 7); g.stroke();
  for (let k = 0; k < 6; k++) { g.beginPath(); g.ellipse(0, 0, 16, 7, k * 0.52, 0, 7); g.stroke(); }
  g.restore();
}
function drawBird(o) {
  const cx = o.x + o.w / 2, cy = o.y + 13, f = Math.sin(o.flap) * 12;
  g.fillStyle = "#2a9d8f"; g.beginPath(); g.ellipse(cx, cy, 20, 9, 0, 0, 7); g.fill();
  g.fillStyle = "#3cc4b2"; g.beginPath(); g.moveTo(cx - 6, cy - 2); g.lineTo(cx + 6, cy - 2); g.lineTo(cx, cy - 16 - f); g.fill();
  g.beginPath(); g.moveTo(cx - 6, cy + 2); g.lineTo(cx + 6, cy + 2); g.lineTo(cx + 2, cy + 8 + f * 0.6); g.fill();
  g.fillStyle = "#ffb703"; g.beginPath(); g.moveTo(cx - 20, cy - 2); g.lineTo(cx - 30, cy + 1); g.lineTo(cx - 20, cy + 4); g.fill();
  g.fillStyle = "#fff"; g.beginPath(); g.arc(cx - 12, cy - 3, 3.5, 0, 7); g.fill(); g.fillStyle = "#222"; g.beginPath(); g.arc(cx - 13, cy - 3, 1.8, 0, 7); g.fill();
}
function drawStar(s) {
  g.save(); g.translate(s.x, s.y); g.rotate(G.t * 2); g.fillStyle = "#ffd23f"; g.strokeStyle = "#e09a00"; g.lineWidth = 2;
  g.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 6 : 13, a = (i * Math.PI) / 5 - Math.PI / 2; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); g.fill(); g.stroke(); g.restore();
}
function drawDino() {
  const x = DX, base = GROUND + P.y, duck = P.duck && !P.air, run = P.run, dead = P.dead;
  g.save(); g.translate(x, base);
  g.fillStyle = "rgba(120,60,20,.18)"; g.beginPath(); g.ellipse(0, -P.y + 2, 30 - Math.min(20, -P.y * 0.1), 5, 0, 0, 7); g.fill();
  if (dead) g.rotate(-0.25);
  const body = "#ff8a3d", belly = "#ffd9a8", dark = "#d9662a";
  if (duck) {
    g.fillStyle = body; g.beginPath(); g.ellipse(-4, -18, 34, 16, 0, 0, 7); g.fill();
    g.beginPath(); g.moveTo(-34, -20); g.lineTo(-56, -14); g.lineTo(-32, -10); g.fill();
    g.fillStyle = belly; g.beginPath(); g.ellipse(2, -12, 22, 8, 0, 0, 7); g.fill();
    g.fillStyle = body; g.beginPath(); g.ellipse(28, -22, 16, 13, 0, 0, 7); g.fill();
    eye(32, -26); legs(true);
  } else {
    g.fillStyle = body; g.beginPath(); g.moveTo(-14, -34); g.quadraticCurveTo(-46, -30, -52, -16); g.quadraticCurveTo(-36, -22, -10, -20); g.fill();
    g.beginPath(); g.ellipse(-2, -32, 22, 24, 0, 0, 7); g.fill();
    g.fillStyle = belly; g.beginPath(); g.ellipse(4, -28, 13, 16, 0, 0, 7); g.fill();
    g.fillStyle = body; g.beginPath(); g.ellipse(10, -62, 20, 17, 0, 0, 7); g.fill();
    g.fillStyle = dark; for (const [sx, sy] of [[-8, -74], [2, -79], [-16, -64]]) { g.beginPath(); g.moveTo(sx - 5, sy + 6); g.lineTo(sx, sy - 5); g.lineTo(sx + 5, sy + 6); g.fill(); }
    eye(16, -66);
    g.strokeStyle = "#7a3a12"; g.lineWidth = 2; g.beginPath(); if (dead) { g.moveTo(14, -52); g.lineTo(24, -52); } else g.arc(20, -56, 5, 0.1, Math.PI * 0.7); g.stroke();
    g.fillStyle = "#e63946"; g.fillRect(-12, -46, 30, 6); g.beginPath(); g.moveTo(-12, -44); g.lineTo(-26 - Math.sin(G.t * 14) * 4, -38); g.lineTo(-12, -38); g.fill();
    g.fillStyle = body; g.beginPath(); g.ellipse(16, -34, 5, 8, 0.6 + (P.air ? -0.8 : Math.sin(run) * 0.3), 0, 7); g.fill();
    legs(false);
  }
  g.restore();
  function eye(ex, ey) {
    g.fillStyle = "#4a3a8a"; g.fillRect(ex - 12, ey - 2, 24, 4);
    g.fillStyle = "#bde0fe"; g.beginPath(); g.arc(ex, ey, 7, 0, 7); g.fill(); g.strokeStyle = "#4a3a8a"; g.lineWidth = 3; g.stroke();
    g.fillStyle = "#222"; if (dead) { g.font = "bold 11px system-ui"; g.textAlign = "center"; g.fillText("×", ex, ey + 4); } else { g.beginPath(); g.arc(ex + 2, ey, 2.8, 0, 7); g.fill(); g.fillStyle = "#fff"; g.fillRect(ex - 3, ey - 4, 2, 2); }
  }
  function legs(low) {
    g.fillStyle = dark;
    if (P.air) { g.beginPath(); g.roundRect(-12, -14, 10, 10, 4); g.roundRect(4, -12, 10, 10, 4); g.fill(); return; }
    const a = Math.sin(run) * 9, b = -a;
    g.beginPath(); g.roundRect(-12 + a, low ? -8 : -12, 10, low ? 8 : 12, 4); g.roundRect(4 + b, low ? -8 : -12, 10, low ? 8 : 12, 4); g.fill();
  }
}
function render() {
  g.setTransform(cv.width / LW, 0, 0, cv.height / VH, 0, 0);
  if (VH > LH) { g.fillStyle = "#ff9a62"; g.fillRect(0, 0, LW, VH); g.translate(0, VH - LH); }
  drawWorld();
  for (const s of G.stars) drawStar(s);
  for (const o of G.obs) { if (o.type.startsWith("cactus")) drawCactus(o); else if (o.type === "tumbleweed") drawTumble(o); else drawBird(o); }
  drawDino();
  for (const q of G.parts) { g.globalAlpha = 1 - q.t / q.life; g.fillStyle = q.c; g.fillRect(q.x, q.y, 4, 4); } g.globalAlpha = 1;
  if (G.mode === "run" && G.course) { /* 코스 진행도 */ g.fillStyle = "rgba(58,35,22,.25)"; g.fillRect(0, LH - 6, LW, 6); g.fillStyle = "#ff7a2f"; g.fillRect(0, LH - 6, (LW * (G.patIdx % G.course.pattern.length)) / G.course.pattern.length, 6); }
  drawSkel();
}
function showMsg(s) { const m = $("#msg"); m.hidden = !s; m.textContent = s; }
function hud() { $("#hScore").textContent = G.score.toLocaleString(); $("#hBest").textContent = state.best.toLocaleString(); $("#hCoins").textContent = G.coins; $("#hCourse").textContent = G.course ? "🗺️ " + G.course.name : ""; }

/* ---------- 입력: 키보드 · 터치 ---------- */
const keys = new Set();
addEventListener("keydown", (e) => {
  if (e.target.matches("input,textarea,select")) return;
  if (["Space", "ArrowUp", "KeyW"].includes(e.code)) { e.preventDefault(); if (!e.repeat) { if (G.mode === "menu") return startRun(false); if (G.mode === "dead" && G.t > 0) return; keys.add("jump"); jump(); } }
  if (["ArrowDown", "KeyS"].includes(e.code)) { e.preventDefault(); setDuck(true); }
  if (e.code === "Enter" && (G.mode === "dead" || G.mode === "menu")) startRun(G.input === "cam" && POSE.on);
});
addEventListener("keyup", (e) => { if (["Space", "ArrowUp", "KeyW"].includes(e.code)) keys.delete("jump"); if (["ArrowDown", "KeyS"].includes(e.code)) setDuck(false); });
cv.addEventListener("pointerdown", (e) => { e.preventDefault(); keys.add("jump"); jump(); });
cv.addEventListener("pointerup", () => keys.delete("jump"));
const db = $("#duckBtn");
db.addEventListener("pointerdown", (e) => { e.preventDefault(); setDuck(true); });
for (const ev of ["pointerup", "pointerleave", "pointercancel"]) db.addEventListener(ev, () => setDuck(false));

/* ---------- 웹캠 자세 인식(선택): 어깨 높이 변화로 점프·숙이기 판정 ---------- */
const POSE = { on: false, lm: null, video: $("#cam"), base: null, torso: 0.25, last: -1, pts: null, state: "stand", cool: 0, samples: [] };
async function startPose(thenCalibrate) {
  if (POSE.on) { stopPose(); return; }
  try {
    toast(t("camLoading"));
    const V = "0.10.14";
    const vision = await import(`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${V}/vision_bundle.mjs`);
    const files = await vision.FilesetResolver.forVisionTasks(`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${V}/wasm`);
    POSE.lm = await vision.PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task", delegate: "GPU" },
      runningMode: "VIDEO", numPoses: 1,
    });
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: "user" } });
    POSE.video.srcObject = stream; await POSE.video.play(); POSE.on = true; $("#skel").hidden = false;
    $("#camBtn").classList.add("on"); $("#camBtn").textContent = t("camOff");
    if (thenCalibrate) calibrate(); else toast(t("camReady"));
  } catch (e) {
    console.warn("pose:", e.message); toast(t("camFail")); stopPose();
    if (thenCalibrate) { G.input = "key"; $("#hMode").textContent = "⌨️"; countdown(); }
  }
}
function stopPose() {
  POSE.on = false; POSE.video.srcObject?.getTracks().forEach((tr) => tr.stop()); POSE.video.srcObject = null; $("#skel").hidden = true; POSE.pts = null;
  $("#camBtn").classList.remove("on"); $("#camBtn").textContent = t("camOn");
}
function calibrate() { G.mode = "calib"; POSE.samples = []; POSE.base = null; showMsg(t("calib")); }
function updatePose() {
  if (!POSE.on || !POSE.lm || POSE.video.readyState < 2 || POSE.video.currentTime === POSE.last) return;
  POSE.last = POSE.video.currentTime;
  const res = POSE.lm.detectForVideo(POSE.video, performance.now());
  const lm = res.landmarks?.[0];
  POSE.pts = lm || null;
  if (!lm) return;
  const sh = (lm[11].y + lm[12].y) / 2, hip = (lm[23].y + lm[24].y) / 2, torso = Math.max(0.08, hip - sh);
  if (G.mode === "calib") {
    POSE.samples.push({ sh, torso });
    if (POSE.samples.length > 40) {
      POSE.base = POSE.samples.reduce((a, s) => a + s.sh, 0) / POSE.samples.length; POSE.torso = POSE.samples.reduce((a, s) => a + s.torso, 0) / POSE.samples.length;
      showMsg(""); toast(t("calibDone")); countdown();
    }
    return;
  }
  if (POSE.base == null) { POSE.base = sh; POSE.torso = torso; }
  const up = (POSE.base - sh) / POSE.torso;
  POSE.cool -= 1 / 30;
  if (up > 0.2 && POSE.cool <= 0) { jump(); POSE.cool = 0.35; POSE.state = "jump"; }
  else if (up < -0.32) { if (POSE.state !== "duck") setDuck(true); POSE.state = "duck"; }
  else { if (POSE.state === "duck") setDuck(false); POSE.state = "stand"; if (Math.abs(up) < 0.1) POSE.base += (sh - POSE.base) * 0.02; }
}
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];
function drawSkel() {
  if (!POSE.on) return;
  const c = $("#skel").getContext("2d"); c.fillStyle = "#2a1a10"; c.fillRect(0, 0, 160, 120);
  if (POSE.video.readyState >= 2) { c.save(); c.globalAlpha = 0.45; c.translate(160, 0); c.scale(-1, 1); c.drawImage(POSE.video, 0, 0, 160, 120); c.restore(); }
  if (POSE.base != null) { c.strokeStyle = "rgba(255,210,63,.7)"; c.setLineDash([4, 4]); c.beginPath(); c.moveTo(0, POSE.base * 120); c.lineTo(160, POSE.base * 120); c.stroke(); c.setLineDash([]); }
  if (!POSE.pts) return;
  c.strokeStyle = POSE.state === "jump" ? "#ffd23f" : POSE.state === "duck" ? "#3cc4b2" : "#ff8a3d"; c.lineWidth = 3;
  for (const [a, b] of BONES) { const p = POSE.pts[a], q = POSE.pts[b]; c.beginPath(); c.moveTo((1 - p.x) * 160, p.y * 120); c.lineTo((1 - q.x) * 160, q.y * 120); c.stroke(); }
}

/* ---------- Gemini: 코스 디자이너 · 러닝 코치 ---------- */
const ICON = { cactus_s: "🌵", cactus_l: "🌵", cactus_double: "🌵🌵", tumbleweed: "🟤", bird_low: "🐦", bird_high: "🦅", stars: "⭐" };
function renderCourse() {
  const c = G.course;
  $("#courseInfo").innerHTML = c ? `<b>🗺️ ${esc(c.name)}</b> <span class="muted">· ${esc(c.src || "")}</span><br>${esc(c.intro)}<div class="seq">${c.pattern.map((p) => ICON[p.type] || "·").join(" ")}</div>` : `<span class="muted">${t("courseRandom")}</span>`;
  hud();
}
async function designCourse(theme) {
  theme = theme.trim(); if (!theme) { toast(t("courseEmpty")); return; }
  if (!DEMO && !state.key) { toast(t("needKey")); openKey(); return; }
  const btn = $("#courseBtn"); btn.disabled = true; btn.textContent = t("designing");
  try {
    let c;
    if (DEMO) { await wait(800); const D = I18N[state.lang].demoCourses; c = /새|bird|하늘|sky/.test(theme.toLowerCase()) ? D[0] : /초보|easy|느긋|slow/.test(theme.toLowerCase()) ? D[2] : D[1]; c = { ...c, src: t("srcDemo") }; }
    else {
      const r = await gemini(`너는 사막 러너 게임의 레벨 디자이너다. 요청 테마: "${theme}".
장애물 종류: cactus_s(작은 선인장, 점프), cactus_l(큰 선인장, 높게 점프), cactus_double(쌍둥이 선인장, 긴 점프), tumbleweed(굴러오는 회전초, 튀어 오르니 타이밍 주의), bird_low(낮게 나는 새, 점프), bird_high(높이 나는 새, 숙이기), stars(별 5개 아치, 점프해서 먹기).
gap은 앞 장애물 다음까지의 시간(초) 0.7~2.6. 1초 미만은 연속 점프 구간이니 아껴 쓰고, 리듬이 느껴지게 구성. 16~26개.
name과 intro는 ${t("lang")}로, 실존 게임·브랜드 이름 금지.`, COURSE_SCHEMA, 0.9);
      const pattern = (r.pattern || []).filter((p) => TYPES.includes(p.type)).map((p) => ({ type: p.type, gap: clamp(+p.gap || 1.2, 0.7, 2.6) }));
      if (pattern.length < 6) throw new Error("bad course");
      c = { name: String(r.name || theme).slice(0, 30), intro: r.intro || "", pattern, src: "Gemini · " + state.model };
    }
    G.course = c; renderCourse(); toast(t("courseDone", { name: c.name })); $("#courseIn").value = "";
  } catch (e) { toast(`${t("fail")}: ${e.message}`); }
  btn.disabled = false; btn.textContent = t("design");
}
async function coach() {
  if (!G.runTime) { toast(t("runFirst")); return; }
  if (!DEMO && !state.key) { toast(t("needKey")); openKey(); return; }
  const box = $("#coach"); box.classList.add("muted"); box.textContent = t("coaching");
  $("#over").hidden = true;
  try {
    const s = stats(); let r;
    if (DEMO) {
      await wait(800);
      const grade = s.score >= 1500 ? "A" : s.score >= 700 ? "B" : "C";
      r = { grade, summary: t("demoSummary", { m: s.distanceM, n: s.obstaclesCleared, cause: t("cause_" + s.deathCause), j: s.jumps }),
        tips: [t(s.earlyJumps > s.lateJumps ? "tipEarly" : s.lateJumps ? "tipLate" : "tipGood", { e: s.earlyJumps, l: s.lateJumps }), t(s.deathCause === "bird_high" ? "tipDuck" : s.deathCause === "tumbleweed" ? "tipTumble" : "tipHold"), t("tipStars", { s: s.stars })],
        drill: t("demoDrill") };
    } else {
      r = await gemini(`너는 몸으로 하는 러너 게임의 열정적인 러닝 코치다. 아래 한 판의 기록(JSON)을 보고 코칭하라.
avgJumpDistancePx는 점프 순간 가장 가까운 장애물까지의 거리(픽셀, 이상적 120~200), earlyJumps는 230px 이상 멀리서 뛴 횟수, lateJumps는 60px 미만에서 뛴 횟수, deathCause는 부딪힌 장애물.
input이 webcam이면 실제 몸 동작(무릎 반동, 착지, 시선) 팁을, keyboard면 손가락 타이밍 팁을 줘라.
기록: ${JSON.stringify(s)}
summary는 숫자를 인용해 1~2문장, tips 3개는 각각 한 문장, drill은 다음 판 연습 과제. 모든 텍스트는 ${t("lang")}로.`, COACH_SCHEMA, 0.7);
    }
    box.classList.remove("muted");
    box.innerHTML = `<b class="grade">${esc(r.grade)}</b>${esc(r.summary)}<ol>${r.tips.map((x) => `<li>${esc(x)}</li>`).join("")}</ol><div>🎯 ${esc(r.drill)}</div><small class="muted">${DEMO ? t("srcDemo") : "Gemini · " + esc(state.model)}</small>`;
    box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (e) { box.textContent = `${t("fail")}: ${e.message}`; }
}

/* ---------- UI ---------- */
function applyLang() {
  document.documentElement.lang = state.lang;
  $$("[data-i18n]").forEach((el) => { el.innerHTML = t(el.dataset.i18n); });
  $$("[data-i18n-ph]").forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  $("#langBtn").textContent = state.lang === "ko" ? "EN" : "한국어";
  $("#soundBtn").textContent = state.sound ? "🔊" : "🔇";
  if (POSE.on) $("#camBtn").textContent = t("camOff");
  renderCourse(); hud();
}
$("#runBtn").onclick = () => startRun(false);
$("#runCamBtn").onclick = () => startRun(true);
$("#againBtn").onclick = () => startRun(G.input === "cam" && POSE.on);
$("#camBtn").onclick = () => startPose(false);
$("#coachBtn").onclick = coach; $("#coachBtn2").onclick = coach;
$("#courseForm").onsubmit = (e) => { e.preventDefault(); designCourse($("#courseIn").value); };
const MODELS = ["gemini-4-neon", "gemini-4-carbon", "gemini-helium"];
function openKey() {
  $("#keyIn").value = state.key; const known = MODELS.includes(state.model);
  $("#modelSel").value = known ? state.model : "custom"; $("#modelCustom").hidden = known; $("#modelCustom").value = known ? "" : state.model; $("#keyDlg").showModal();
}
$("#modelSel").onchange = () => { $("#modelCustom").hidden = $("#modelSel").value !== "custom"; };
$("#keyBtn").onclick = openKey;
$("#keySave").onclick = () => {
  state.key = $("#keyIn").value.trim();
  state.model = $("#modelSel").value === "custom" ? $("#modelCustom").value.trim() || "gemini-4-neon" : $("#modelSel").value;
  localStorage.setItem("djump.key", state.key); localStorage.setItem("djump.model", state.model); toast(t("saved"));
};
$("#langBtn").onclick = () => { state.lang = state.lang === "ko" ? "en" : "ko"; localStorage.setItem("djump.lang", state.lang); applyLang(); };
$("#soundBtn").onclick = () => { state.sound = !state.sound; localStorage.setItem("djump.sound", state.sound ? "on" : "off"); applyLang(); };
addEventListener("resize", resize);

let last = performance.now();
function loop(now) { const dt = Math.min(0.05, (now - last) / 1000); last = now; update(dt); render(); requestAnimationFrame(loop); }
// 스크린샷·녹화·테스트용 훅
window.__djump = { get DX() { return DX; }, G, P, jump, setDuck, startRun, designCourse, coach, stats, keys, die };

resize(); applyLang();
if (DEMO) $("#demoBadge").hidden = false;
requestAnimationFrame(loop);
})();
