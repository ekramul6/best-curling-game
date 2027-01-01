// Frostline Curling — an original top-down curling game.
// You (crimson) vs the Aurora AI (gold) over 4 ends, 6 stones each per end.
// Aim with the mouse, pick the curl with Q/E, throw with a click, then sweep
// (hold Space / mouse, or rub the mouse) to carry the stone further and hold
// its line. Closest stone to the button scores; the hammer throws last.

const W = 1280, H = 720;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');           // start | play | end (screenshot scenes)
let seed = (parseInt(params.get('seed') || '7', 10) >>> 0) || 7;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }

// ---- sheet geometry (virtual 1280x720) ----
const SHEET = { x0: 64, x1: 1216, y0: 138, y1: 622 };
const CY = (SHEET.y0 + SHEET.y1) / 2;       // centre line y = 380
const HACK = { x: 168, y: CY };
const HOUSE = { x: 1006, y: CY };
const RINGS = [148, 98, 52, 19];            // 12ft, 8ft, 4ft, button
const HOG_X = 742, BACK_X = 1154, TEE_X = HOUSE.x;
const STONE_R = 17;
const STONES_PER_END = 6, ENDS = 4;
const FRICTION = 52;                        // px/s^2 on clean ice
const SWEPT_FRICTION = 30;                  // while sweeping hard
const TEAMS = [
  { name: 'YOU', color: '#d7263d', dark: '#8f1424', light: '#ff7a8a' },
  { name: 'AURORA AI', color: '#f2b705', dark: '#9a7203', light: '#ffe08a' },
];

// ---- audio (synthesised, no files) ----
let AC = null, muted = false, slideGain = null;
function audio() {
  if (AC) { if (AC.state === 'suspended') AC.resume(); return AC; }
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)();
    const len = AC.sampleRate * 1.2, buf = AC.createBuffer(1, len, AC.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = AC.createBufferSource(); src.buffer = buf; src.loop = true;
    const filt = AC.createBiquadFilter(); filt.type = 'bandpass'; filt.frequency.value = 900; filt.Q.value = 0.7;
    slideGain = AC.createGain(); slideGain.gain.value = 0;
    src.connect(filt).connect(slideGain).connect(AC.destination); src.start();
  } catch (e) { AC = null; }
  return AC;
}
function tone(freq, dur, type = 'sine', vol = 0.16, when = 0) {
  if (muted || !audio()) return;
  const t = AC.currentTime + when, o = AC.createOscillator(), g = AC.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(AC.destination); o.start(t); o.stop(t + dur + 0.02);
}
function clack(strength) {
  if (muted || !audio()) return;
  const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain();
  o.type = 'triangle'; o.frequency.setValueAtTime(2100 + strength * 900, t);
  o.frequency.exponentialRampToValueAtTime(700, t + 0.07);
  g.gain.setValueAtTime(Math.min(0.3, 0.05 + strength * 0.25), t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
  o.connect(g).connect(AC.destination); o.start(t); o.stop(t + 0.1);
}
const sfx = {
  click: () => tone(660, 0.07, 'sine', 0.1),
  throwStone: () => { tone(180, 0.25, 'sine', 0.12); tone(90, 0.35, 'triangle', 0.1); },
  score: () => { tone(523, 0.18, 'sine', 0.15); tone(659, 0.18, 'sine', 0.15, 0.12); tone(784, 0.3, 'sine', 0.16, 0.24); },
  lose: () => { tone(392, 0.2, 'sine', 0.13); tone(311, 0.32, 'sine', 0.13, 0.16); },
  sweep: () => tone(1400 + Math.random() * 500, 0.05, 'sawtooth', 0.015),
};

// ---- game state ----
const G = {
  mode: 'menu',            // menu | aim | sliding | aiWait | endScore | matchEnd
  paused: false,
  end: 1, hammer: 1,       // hammer team throws last; AI starts with it
  score: [0, 0], endScores: [],
  stones: [],              // {x,y,vx,vy,team,spin,angle,dead,moving}
  thrown: [0, 0], turn: 0, // team to throw
  aim: { x: HOUSE.x, y: CY }, curl: 1, powerTrim: 0, aimTrim: 0,
  sweep: 0, sweepHeld: false, mouseRub: 0,
  message: '', messageT: 0, aiTimer: 0, settleT: 0,
  difficulty: 1,           // 0 club, 1 pro, 2 champion
  trail: [], particles: [], shake: 0, time: 0,
  lastScoring: null, winner: -1,
};
const DIFF = [
  { name: 'CLUB', err: 26, powerErr: 14 },
  { name: 'PRO', err: 14, powerErr: 8 },
  { name: 'CHAMPION', err: 7, powerErr: 4 },
];
function say(msg) { G.message = msg; G.messageT = 3.2; statusEl.textContent = msg; }
function stonesLeft(team) { return STONES_PER_END - G.thrown[team]; }
function liveStones() { return G.stones.filter(s => !s.dead); }
function distToButton(s) { return Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y); }
function inHouse(s) { return distToButton(s) <= RINGS[0] + STONE_R * 0.4; }

// Who is counting right now, and how many? Returns {team, count} or null.
function counting() {
  const inH = liveStones().filter(inHouse).sort((a, b) => distToButton(a) - distToButton(b));
  if (!inH.length) return null;
  const team = inH[0].team;
  const oppBest = inH.find(s => s.team !== team);
  const limit = oppBest ? distToButton(oppBest) : Infinity;
  return { team, count: inH.filter(s => s.team === team && distToButton(s) < limit).length, best: inH[0] };
}

// ---- physics: one stone set, stepped; also used to preview & for AI search ----
function stepStones(stones, dt, sweepAmt, events) {
  for (const s of stones) {
    if (s.dead) continue;
    const sp = Math.hypot(s.vx, s.vy);
    if (sp > 0) {
      // curl: sideways bend grows as the stone slows, eased by sweeping
      const lat = s.spin * (620 / (sp + 55)) * (1 - 0.55 * sweepAmt);
      const px = -s.vy / sp, py = s.vx / sp;
      s.vx += px * lat * dt; s.vy += py * lat * dt;
      const fr = FRICTION - (FRICTION - SWEPT_FRICTION) * sweepAmt;
      const nsp = Math.max(0, sp - fr * dt);
      const k = sp > 0 ? nsp / sp : 0;
      s.vx *= k; s.vy *= k;
      if (nsp < 2.2) { s.vx = 0; s.vy = 0; }
      s.angle += s.spin * dt * (0.4 + sp / 260);
    }
    s.x += s.vx * dt; s.y += s.vy * dt;
    if (s.x > BACK_X + STONE_R || s.y < SHEET.y0 - 6 || s.y > SHEET.y1 + 6 || s.x < SHEET.x0 - 30) {
      if (!s.dead && events) events.push({ type: 'out', stone: s });
      s.dead = true; s.vx = 0; s.vy = 0;
    }
  }
  // stone-stone collisions: equal mass, near-elastic
  for (let i = 0; i < stones.length; i++) for (let j = i + 1; j < stones.length; j++) {
    const a = stones[i], b = stones[j];
    if (a.dead || b.dead) continue;
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), min = STONE_R * 2;
    if (d > 0 && d < min) {
      const nx = dx / d, ny = dy / d, overlap = (min - d) / 2;
      a.x -= nx * overlap; a.y -= ny * overlap; b.x += nx * overlap; b.y += ny * overlap;
      const rvx = b.vx - a.vx, rvy = b.vy - a.vy, vn = rvx * nx + rvy * ny;
      if (vn < 0) {
        const rest = 0.92, imp = -(1 + rest) * vn / 2;
        a.vx -= imp * nx; a.vy -= imp * ny; b.vx += imp * nx; b.vy += imp * ny;
        if (events && -vn > 14) events.push({ type: 'hit', strength: Math.min(1, -vn / 260), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      }
    }
  }
}
function anyMoving(stones) { return stones.some(s => !s.dead && (s.vx !== 0 || s.vy !== 0)); }
function cloneStones() { return G.stones.map(s => ({ ...s })); }

// Simulate a throw on a clone; returns final stones + the thrown stone's path.
function simulate(angle, power, spin, team, wantPath) {
  const stones = cloneStones();
  const s = { x: HACK.x, y: HACK.y, vx: Math.cos(angle) * power, vy: Math.sin(angle) * power, team, spin, angle: 0, dead: false, fresh: true };
  stones.push(s);
  const path = [];
  for (let i = 0; i < 1400 && anyMoving(stones); i++) {
    stepStones(stones, 1 / 60, 0, null);
    if (wantPath && i % 7 === 0) path.push({ x: s.x, y: s.y });
  }
  return { stones, stone: s, path };
}
// Power that carries a stone `dist` px on clean ice.
function powerFor(dist) { return Math.sqrt(Math.max(0, 2 * FRICTION * dist)); }

// ---- match flow ----
function newMatch() {
  G.end = 1; G.score = [0, 0]; G.endScores = []; G.hammer = 1; G.winner = -1;
  startEnd();
}
function startEnd() {
  G.stones = []; G.thrown = [0, 0]; G.trail = []; G.particles = [];
  G.turn = 1 - G.hammer;               // non-hammer throws first
  G.mode = G.turn === 0 ? 'aim' : 'aiWait';
  G.aiTimer = 1.1; G.aim = { x: HOUSE.x, y: CY }; G.powerTrim = 0; G.aimTrim = 0;
  say(`End ${G.end} — ${G.hammer === 0 ? 'you hold' : 'Aurora holds'} the hammer`);
}
function throwStone(team, angle, power, spin) {
  const s = { x: HACK.x, y: HACK.y, vx: Math.cos(angle) * power, vy: Math.sin(angle) * power, team, spin, angle: 0, dead: false, fresh: true };
  G.stones.push(s); G.thrown[team]++;
  G.mode = 'sliding'; G.settleT = 0; G.trail = [];
  sfx.throwStone();
  return s;
}
function playerAim() {
  const dx = G.aim.x - HACK.x, dy = G.aim.y - HACK.y;
  const angle = Math.atan2(dy, dx) + G.aimTrim;
  const dist = Math.hypot(dx, dy);
  const power = Math.max(150, Math.min(560, powerFor(dist) + G.powerTrim));
  return { angle, power };
}
function afterThrow() {
  // free-guard / hog-line flavour: a stone that never crosses the hog line is removed
  for (const s of G.stones) {
    if (s.fresh && !s.dead && s.x < HOG_X && !liveStones().some(o => o !== s && Math.hypot(o.x - s.x, o.y - s.y) < STONE_R * 2 + 2)) {
      s.dead = true; say('Hogged — stone removed');
    }
    s.fresh = false;
  }
  if (G.thrown[0] >= STONES_PER_END && G.thrown[1] >= STONES_PER_END) return scoreEnd();
  G.turn = 1 - G.turn;
  if (stonesLeft(G.turn) <= 0) G.turn = 1 - G.turn;
  G.mode = G.turn === 0 ? 'aim' : 'aiWait';
  G.aiTimer = 0.9; G.aim = { x: HOUSE.x, y: CY }; G.powerTrim = 0; G.aimTrim = 0;
  const c = counting();
  if (c) say(`${TEAMS[c.team].name} counting ${c.count}`);
}
function scoreEnd() {
  const c = counting();
  const gained = [0, 0];
  if (c) { gained[c.team] = c.count; G.score[c.team] += c.count; G.hammer = 1 - c.team; }
  G.endScores.push(gained); G.lastScoring = c;
  G.mode = 'endScore';
  if (c && c.team === 0) sfx.score(); else if (c) sfx.lose();
  say(c ? `End ${G.end}: ${TEAMS[c.team].name} scores ${c.count}` : `End ${G.end}: blank — hammer stays`);
}
function nextAfterEnd() {
  if (G.end >= ENDS && G.score[0] !== G.score[1]) {
    G.mode = 'matchEnd'; G.winner = G.score[0] > G.score[1] ? 0 : 1;
    if (G.winner === 0) sfx.score(); else sfx.lose();
    return;
  }
  G.end++; startEnd();
}

// ---- AI: search angle/power/spin by simulation, judge the resting sheet ----
function judgeSheet(stones, team) {
  const inH = stones.filter(s => !s.dead && Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y) <= RINGS[0] + STONE_R * 0.4)
    .sort((a, b) => Math.hypot(a.x - HOUSE.x, a.y - HOUSE.y) - Math.hypot(b.x - HOUSE.x, b.y - HOUSE.y));
  let v = 0;
  if (inH.length) {
    const t = inH[0].team, opp = inH.find(s => s.team !== t);
    const lim = opp ? Math.hypot(opp.x - HOUSE.x, opp.y - HOUSE.y) : Infinity;
    const n = inH.filter(s => s.team === t && Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y) < lim).length;
    v += (t === team ? 1 : -1) * (60 + n * 34);
    v += (t === team ? 1 : -1) * Math.max(0, 40 - Math.hypot(inH[0].x - HOUSE.x, inH[0].y - HOUSE.y) * 0.35);
  }
  for (const s of stones) {
    if (s.dead) continue;
    const d = Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y);
    const guard = s.x > HOG_X && s.x < HOUSE.x - RINGS[0] && Math.abs(s.y - CY) < 90;
    const val = d <= RINGS[0] ? 9 : guard ? 4.5 : d < 260 ? 1.5 : 0;
    v += (s.team === team ? 1 : -1) * val;
  }
  return v;
}
function aiChoose() {
  const team = 1, diff = DIFF[G.difficulty];
  const c = counting();
  const targets = [];
  // draw targets around the button, takeout targets on counting stones, guards
  for (const [tx, ty] of [[HOUSE.x, CY], [HOUSE.x - 34, CY - 30], [HOUSE.x - 34, CY + 30], [HOUSE.x + 40, CY], [HOUSE.x - 70, CY]])
    targets.push({ x: tx, y: ty, boost: 0 });
  for (const s of liveStones().filter(s => s.team === 0 && inHouse(s)))
    targets.push({ x: s.x, y: s.y, boost: 46 });               // takeout weight
  if (c && c.team === 1) targets.push({ x: HOUSE.x - 205, y: CY + (rnd() < 0.5 ? -46 : 46), boost: 0 }); // guard
  let best = null;
  for (const t of targets) for (const spin of [1, -1]) for (const trim of [-16, 0, 16]) {
    const angle = Math.atan2(t.y - HACK.y, t.x - HACK.x) - spin * 0.028;
    const power = powerFor(Math.hypot(t.x - HACK.x, t.y - HACK.y)) + t.boost + trim;
    const { stones } = simulate(angle, power, spin, team, false);
    const v = judgeSheet(stones, team) + rnd() * 3;
    if (!best || v > best.v) best = { v, angle, power, spin };
  }
  // human error by difficulty
  best.angle += (rnd() * 2 - 1) * diff.err / 2600;
  best.power += (rnd() * 2 - 1) * diff.powerErr;
  return best;
}

// ---- input ----
const mouse = { x: HOUSE.x, y: CY, down: false, lastX: 0, lastY: 0, lastT: 0 };
let view = { scale: 1, ox: 0, oy: 0 };
function toVirtual(e) {
  const r = canvas.getBoundingClientRect();
  const cx = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
  const cy = (e.touches ? e.touches[0].clientY : e.clientY) - r.top;
  return { x: (cx - view.ox) / view.scale, y: (cy - view.oy) / view.scale };
}
const buttons = [];   // {x,y,w,h,label,action,primary} rebuilt each frame
function hitButton(p) { return buttons.find(b => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h); }

canvas.addEventListener('pointermove', e => {
  const p = toVirtual(e);
  const now = performance.now();
  const moved = Math.hypot(p.x - mouse.lastX, p.y - mouse.lastY);
  if (G.mode === 'sliding' && moved > 6) G.mouseRub = Math.min(1, G.mouseRub + moved / 160);
  mouse.lastX = p.x; mouse.lastY = p.y; mouse.lastT = now;
  mouse.x = p.x; mouse.y = p.y;
  if (G.mode === 'aim' && !G.paused) {
    G.aim.x = Math.max(HACK.x + 120, Math.min(SHEET.x1 - 8, p.x));
    G.aim.y = Math.max(SHEET.y0 + 14, Math.min(SHEET.y1 - 14, p.y));
  }
});
canvas.addEventListener('pointerdown', e => {
  audio();
  const p = toVirtual(e); mouse.down = true;
  const b = hitButton(p);
  if (b) { sfx.click(); b.action(); return; }
  if (G.paused) return;
  if (G.mode === 'aim') { const a = playerAim(); throwStone(0, a.angle, a.power, G.curl); }
  else if (G.mode === 'sliding') G.sweepHeld = true;
});
window.addEventListener('pointerup', () => { mouse.down = false; G.sweepHeld = false; });
window.addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if (k === ' ') { e.preventDefault(); audio(); if (G.mode === 'sliding') G.sweepHeld = true; else if (G.mode === 'aim' && !G.paused) { const a = playerAim(); throwStone(0, a.angle, a.power, G.curl); } }
  else if (k === 'q') G.curl = -1;
  else if (k === 'e') G.curl = 1;
  else if (k === 'a' || k === 'arrowleft') G.aimTrim -= 0.0035;
  else if (k === 'd' || k === 'arrowright') G.aimTrim += 0.0035;
  else if (k === 'w' || k === 'arrowup') G.powerTrim = Math.min(60, G.powerTrim + 4);
  else if (k === 's' || k === 'arrowdown') G.powerTrim = Math.max(-60, G.powerTrim - 4);
  else if (k === 'm') { muted = !muted; say(muted ? 'Sound off' : 'Sound on'); }
  else if (k === 'p' || k === 'escape') { if (G.mode !== 'menu') G.paused = !G.paused; }
  else if (k === 'r') { if (G.mode !== 'menu') { newMatch(); say('New match'); } }
  else if (k === 'enter') {
    if (G.mode === 'menu') newMatch();
    else if (G.mode === 'endScore') nextAfterEnd();
    else if (G.mode === 'matchEnd') { G.mode = 'menu'; }
  }
});
window.addEventListener('keyup', e => { if (e.key === ' ') G.sweepHeld = false; });

// ---- drawing helpers ----
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function text(str, x, y, size, color, align = 'left', weight = 700) {
  ctx.font = `${weight} ${size}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
// pebble texture: fixed pseudo-random dots so the ice looks pebbled, not flat
const pebbles = [];
{ let s = 12345; const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < 2600; i++) pebbles.push({ x: SHEET.x0 + r() * (SHEET.x1 - SHEET.x0), y: SHEET.y0 + r() * (SHEET.y1 - SHEET.y0), r: 0.8 + r() * 1.7, a: 0.05 + r() * 0.12 }); }
const aurora = [];
{ let s = 999; const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < 130; i++) aurora.push({ x: r() * W, y: r() * 120, r: 0.6 + r() * 1.6, tw: r() * 6.28 }); }

function drawBackdrop() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0a1a30'); g.addColorStop(0.55, '#0d2440'); g.addColorStop(1, '#081426');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // aurora ribbons over the rink
  for (let band = 0; band < 3; band++) {
    ctx.beginPath();
    for (let x = 0; x <= W; x += 32) {
      const y = 26 + band * 22 + Math.sin(x / 210 + G.time * 0.35 + band * 1.7) * 15;
      x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.strokeStyle = ['rgba(64,224,178,0.20)', 'rgba(84,160,255,0.16)', 'rgba(176,110,255,0.12)'][band];
    ctx.lineWidth = 17 - band * 4; ctx.lineCap = 'round'; ctx.stroke();
  }
  for (const st of aurora) {
    ctx.globalAlpha = 0.35 + 0.3 * Math.sin(G.time * 1.6 + st.tw);
    ctx.fillStyle = '#dff4ff'; ctx.beginPath(); ctx.arc(st.x, st.y, st.r, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawSheet() {
  // boards + ice
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 26; ctx.shadowOffsetY = 10;
  rr(SHEET.x0 - 14, SHEET.y0 - 14, SHEET.x1 - SHEET.x0 + 28, SHEET.y1 - SHEET.y0 + 28, 22);
  ctx.fillStyle = '#173a5e'; ctx.fill(); ctx.restore();
  const ice = ctx.createLinearGradient(SHEET.x0, 0, SHEET.x1, 0);
  ice.addColorStop(0, '#dceefb'); ice.addColorStop(0.5, '#eef7ff'); ice.addColorStop(1, '#d7e9fa');
  rr(SHEET.x0, SHEET.y0, SHEET.x1 - SHEET.x0, SHEET.y1 - SHEET.y0, 14);
  ctx.fillStyle = ice; ctx.fill();
  ctx.save(); rr(SHEET.x0, SHEET.y0, SHEET.x1 - SHEET.x0, SHEET.y1 - SHEET.y0, 14); ctx.clip();
  for (const p of pebbles) { ctx.globalAlpha = p.a; ctx.fillStyle = '#9fc4e4'; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.29); ctx.fill(); }
  ctx.globalAlpha = 1;
  // house rings
  const ringCols = ['#2f6fd0', '#ffffff', '#d7263d', '#ffffff'];
  for (let i = 0; i < 4; i++) {
    ctx.beginPath(); ctx.arc(HOUSE.x, HOUSE.y, RINGS[i], 0, 6.29);
    ctx.fillStyle = ringCols[i]; ctx.fill();
    ctx.strokeStyle = 'rgba(20,50,90,0.35)'; ctx.lineWidth = 2; ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(HOUSE.x, HOUSE.y, 5, 0, 6.29); ctx.fillStyle = '#123a68'; ctx.fill();
  // lines: centre, tee, hog, back, hack
  ctx.strokeStyle = 'rgba(35,80,140,0.5)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(SHEET.x0, CY); ctx.lineTo(SHEET.x1, CY); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(TEE_X, SHEET.y0); ctx.lineTo(TEE_X, SHEET.y1); ctx.stroke();
  ctx.strokeStyle = '#d7263d'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(HOG_X, SHEET.y0); ctx.lineTo(HOG_X, SHEET.y1); ctx.stroke();
  ctx.strokeStyle = 'rgba(35,80,140,0.65)'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(BACK_X, SHEET.y0); ctx.lineTo(BACK_X, SHEET.y1); ctx.stroke();
  text('HOG LINE', HOG_X, SHEET.y0 + 16, 13, 'rgba(160,25,45,0.85)', 'center', 800);
  text('BACK LINE', BACK_X, SHEET.y0 + 16, 13, 'rgba(35,80,140,0.8)', 'center', 800);
  // hack
  ctx.fillStyle = '#33475e'; rr(HACK.x - 26, CY - 20, 12, 40, 4); ctx.fill();
  ctx.fillStyle = '#5b7a99'; rr(HACK.x - 26, CY - 20, 12, 9, 4); ctx.fill();
  // sheet branding on the ice
  ctx.save(); ctx.translate(430, CY + 118); ctx.rotate(0);
  ctx.font = '800 30px "Segoe UI", system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(47,111,208,0.16)'; ctx.fillText('F R O S T L I N E', 0, 0); ctx.restore();
  ctx.restore();
  // counting highlight
  const c = counting();
  if (c && G.mode !== 'menu') {
    ctx.beginPath(); ctx.arc(c.best.x, c.best.y, STONE_R + 9 + Math.sin(G.time * 4) * 2, 0, 6.29);
    ctx.strokeStyle = TEAMS[c.team].color; ctx.lineWidth = 3; ctx.setLineDash([7, 6]); ctx.stroke(); ctx.setLineDash([]);
  }
}

function drawStone(s) {
  const t = TEAMS[s.team];
  ctx.save(); ctx.translate(s.x, s.y);
  ctx.beginPath(); ctx.ellipse(3, 6, STONE_R, STONE_R * 0.82, 0, 0, 6.29);
  ctx.fillStyle = 'rgba(15,40,75,0.30)'; ctx.fill();
  const body = ctx.createRadialGradient(-6, -7, 3, 0, 0, STONE_R + 2);
  body.addColorStop(0, '#fdfdfd'); body.addColorStop(0.55, '#c9d4de'); body.addColorStop(1, '#7e93a6');
  ctx.beginPath(); ctx.arc(0, 0, STONE_R, 0, 6.29); ctx.fillStyle = body; ctx.fill();
  ctx.strokeStyle = 'rgba(30,55,85,0.55)'; ctx.lineWidth = 1.6; ctx.stroke();
  // running band + coloured top + handle (rotates with the stone's spin)
  ctx.beginPath(); ctx.arc(0, 0, STONE_R - 4.5, 0, 6.29);
  ctx.strokeStyle = 'rgba(90,115,140,0.7)'; ctx.lineWidth = 2.4; ctx.stroke();
  const top = ctx.createRadialGradient(-4, -5, 2, 0, 0, 12);
  top.addColorStop(0, t.light); top.addColorStop(1, t.color);
  ctx.beginPath(); ctx.arc(0, 0, 11.5, 0, 6.29); ctx.fillStyle = top; ctx.fill();
  ctx.rotate(s.angle);
  ctx.fillStyle = t.dark; rr(-10, -3.4, 20, 6.8, 3.4); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.75)'; rr(-10, -3.4, 20, 2.2, 1.1); ctx.fill();
  ctx.beginPath(); ctx.arc(0, 0, 3.1, 0, 6.29); ctx.fillStyle = '#eef4fa'; ctx.fill();
  ctx.restore();
}

function drawBroom(x, y, ang, sweepAmt) {
  // brush head ahead of the stone, scrubbing side to side; leaves the trail
  const wig = Math.sin(G.time * 34) * 13 * sweepAmt;
  const bx = x + Math.cos(ang) * 34 - Math.sin(ang) * wig;
  const by = y + Math.sin(ang) * 34 + Math.cos(ang) * wig;
  ctx.save(); ctx.translate(bx, by); ctx.rotate(ang + Math.PI / 2);
  ctx.strokeStyle = '#8a5a2b'; ctx.lineWidth = 5; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(26, -64); ctx.stroke();
  const head = ctx.createLinearGradient(-24, 0, 24, 0);
  head.addColorStop(0, '#0e7d8c'); head.addColorStop(0.5, '#17b6c9'); head.addColorStop(1, '#0e7d8c');
  ctx.fillStyle = head; rr(-25, -7, 50, 14, 6); ctx.fill();
  ctx.strokeStyle = 'rgba(230,250,255,0.9)'; ctx.lineWidth = 2;
  for (let i = -20; i <= 20; i += 5) { ctx.beginPath(); ctx.moveTo(i, 7); ctx.lineTo(i + Math.sin(G.time * 34) * 3, 13); ctx.stroke(); }
  ctx.restore();
  return { x: bx, y: by };
}

function drawTrailAndParticles() {
  for (const p of G.trail) {
    ctx.globalAlpha = Math.max(0, p.life) * 0.5;
    ctx.fillStyle = '#bfe9ff';
    ctx.beginPath(); ctx.ellipse(p.x, p.y, 15, 6.5, p.ang, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (const p of G.particles) {
    ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawAimGuide() {
  const a = playerAim();
  const { path } = simulate(a.angle, a.power, G.curl, 0, true);
  const show = Math.floor(path.length * 0.62);
  for (let i = 2; i < show; i += 2) {
    const f = i / show;
    ctx.globalAlpha = 0.85 * (1 - f) + 0.15;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(path[i].x, path[i].y, 4.2 - f * 2.2, 0, 6.29); ctx.fill();
    ctx.strokeStyle = 'rgba(20,70,130,0.6)'; ctx.lineWidth = 1; ctx.stroke();
  }
  ctx.globalAlpha = 1;
  // target marker
  ctx.strokeStyle = TEAMS[0].color; ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.arc(G.aim.x, G.aim.y, 13 + Math.sin(G.time * 5) * 2, 0, 6.29); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(G.aim.x - 19, G.aim.y); ctx.lineTo(G.aim.x - 7, G.aim.y);
  ctx.moveTo(G.aim.x + 7, G.aim.y); ctx.lineTo(G.aim.x + 19, G.aim.y);
  ctx.moveTo(G.aim.x, G.aim.y - 19); ctx.lineTo(G.aim.x, G.aim.y - 7);
  ctx.moveTo(G.aim.x, G.aim.y + 7); ctx.lineTo(G.aim.x, G.aim.y + 19);
  ctx.stroke();
  drawStone({ x: HACK.x, y: HACK.y, team: 0, angle: G.curl * 0.5 });
}

// ---- HUD & panels ----
function button(x, y, w, h, label, action, primary = false, size = 19) {
  buttons.push({ x, y, w, h, label, action });
  const hover = mouse.x >= x && mouse.x <= x + w && mouse.y >= y && mouse.y <= y + h;
  ctx.save();
  if (primary) { ctx.shadowColor = 'rgba(23,182,201,0.55)'; ctx.shadowBlur = hover ? 22 : 12; }
  rr(x, y, w, h, 13);
  const g = ctx.createLinearGradient(x, y, x, y + h);
  if (primary) { g.addColorStop(0, hover ? '#22cfe4' : '#17b6c9'); g.addColorStop(1, '#0d7d94'); }
  else { g.addColorStop(0, hover ? 'rgba(70,110,160,0.95)' : 'rgba(38,68,108,0.92)'); g.addColorStop(1, 'rgba(24,48,80,0.92)'); }
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(190,230,255,0.55)'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.restore();
  text(label, x + w / 2, y + h / 2 + 1, size, '#ffffff', 'center', 800);
}
function stonePips(x, y, team) {
  for (let i = 0; i < STONES_PER_END; i++) {
    ctx.beginPath(); ctx.arc(x + i * 21, y, 7.5, 0, 6.29);
    if (i < stonesLeft(team)) { ctx.fillStyle = TEAMS[team].color; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.8)'; }
    else { ctx.fillStyle = 'rgba(255,255,255,0.10)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.28)'; }
    ctx.lineWidth = 1.4; ctx.stroke();
  }
}
function drawHUD() {
  // top bar
  ctx.fillStyle = 'rgba(8,22,42,0.88)'; ctx.fillRect(0, 0, W, 104);
  ctx.fillStyle = 'rgba(23,182,201,0.85)'; ctx.fillRect(0, 104, W, 3);
  text('FROSTLINE CURLING', 34, 34, 27, '#ffffff', 'left', 900);
  text('aurora sheet · 4 ends · 6 stones', 35, 66, 15, '#9fc7e8', 'left', 600);
  // end + hammer
  rr(392, 16, 196, 72, 14); ctx.fillStyle = 'rgba(255,255,255,0.07)'; ctx.fill();
  ctx.strokeStyle = 'rgba(160,210,250,0.35)'; ctx.stroke();
  text(`END ${Math.min(G.end, ENDS)}${G.end > ENDS ? ' (extra)' : ''} / ${ENDS}`, 490, 38, 21, '#ffffff', 'center', 900);
  const ham = TEAMS[G.hammer];
  ctx.beginPath(); ctx.arc(416, 68, 8, 0, 6.29); ctx.fillStyle = ham.color; ctx.fill();
  text(`HAMMER: ${ham.name}`, 508, 69, 15, '#ffd97a', 'center', 800);
  // scoreboard
  rr(606, 16, 402, 72, 14); ctx.fillStyle = 'rgba(255,255,255,0.07)'; ctx.fill();
  ctx.strokeStyle = 'rgba(160,210,250,0.35)'; ctx.stroke();
  text('YOU', 632, 34, 17, TEAMS[0].light, 'left', 900);
  stonePips(634, 66, 0);
  text(`${G.score[0]} — ${G.score[1]}`, 807, 52, 34, '#ffffff', 'center', 900);
  text('AURORA AI', 982, 34, 17, TEAMS[1].light, 'right', 900);
  stonePips(874, 66, 1);
  // turn indicator
  const turnTxt = G.mode === 'aim' ? 'YOUR THROW' : G.mode === 'aiWait' ? 'AURORA THINKING…' :
    G.mode === 'sliding' ? (G.turn === 0 ? 'SWEEP! HOLD SPACE / RUB MOUSE' : 'AURORA STONE SLIDING') : '';
  if (turnTxt) text(turnTxt, 807, 122, 16, G.turn === 0 ? '#8ef0c9' : '#ffd97a', 'center', 800);
  button(1032, 22, 104, 38, muted ? 'SOUND OFF' : 'SOUND ON', () => { muted = !muted; }, false, 14);
  button(1148, 22, 104, 38, G.paused ? 'RESUME' : 'PAUSE', () => { if (G.mode !== 'menu') G.paused = !G.paused; }, false, 14);
  if (G.mode !== 'menu') button(1090, 68, 162, 34, 'RESTART (R)', () => { newMatch(); say('New match'); }, false, 14);

  // bottom bar: message + controls / power
  ctx.fillStyle = 'rgba(8,22,42,0.88)'; ctx.fillRect(0, 640, W, 80);
  ctx.fillStyle = 'rgba(23,182,201,0.85)'; ctx.fillRect(0, 637, W, 3);
  if (G.messageT > 0 && G.message) text(G.message, 34, 664, 20, '#eaf6ff', 'left', 700);
  if (G.mode === 'aim') {
    const a = playerAim();
    const f = (a.power - 150) / (560 - 150);
    text('POWER', 34, 696, 14, '#9fc7e8', 'left', 800);
    rr(104, 686, 300, 18, 9); ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fill();
    const pg = ctx.createLinearGradient(104, 0, 404, 0);
    pg.addColorStop(0, '#2fd08c'); pg.addColorStop(0.62, '#f2b705'); pg.addColorStop(1, '#d7263d');
    rr(104, 686, Math.max(18, 300 * f), 18, 9); ctx.fillStyle = pg; ctx.fill();
    text(G.curl > 0 ? 'CURL ↷ bends right (Q/E)' : 'CURL ↶ bends left (Q/E)', 440, 696, 16, '#cfe9ff', 'left', 700);
    text('Mouse aims · click throws · W/S power · A/D fine aim', 1246, 696, 15, '#9fc7e8', 'right', 600);
    button(1046, 652, 200, 40, 'THROW STONE', () => { const t = playerAim(); throwStone(0, t.angle, t.power, G.curl); }, true, 17);
  } else if (G.mode === 'sliding' && G.turn === 0) {
    text('SWEEP', 34, 696, 14, '#9fc7e8', 'left', 800);
    rr(104, 686, 300, 18, 9); ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fill();
    rr(104, 686, Math.max(4, 300 * G.sweep), 18, 9); ctx.fillStyle = '#17b6c9'; ctx.fill();
    text('Sweeping carries the stone further and holds its line', 440, 696, 16, '#cfe9ff', 'left', 700);
  } else {
    text('Q/E curl · Space sweep · P pause · M mute · R restart', 1246, 696, 15, '#9fc7e8', 'right', 600);
  }
}

function panel(w, h) {
  const x = (W - w) / 2, y = (H - h) / 2;
  ctx.fillStyle = 'rgba(5,14,28,0.62)'; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 34;
  rr(x, y, w, h, 24);
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, 'rgba(18,44,78,0.97)'); g.addColorStop(1, 'rgba(10,28,52,0.97)');
  ctx.fillStyle = g; ctx.fill(); ctx.restore();
  ctx.strokeStyle = 'rgba(120,205,245,0.55)'; ctx.lineWidth = 2; rr(x, y, w, h, 24); ctx.stroke();
  return { x, y };
}
function drawMenu() {
  const { x, y } = panel(760, 520);
  text('FROSTLINE', W / 2, y + 66, 58, '#ffffff', 'center', 900);
  text('C U R L I N G', W / 2, y + 116, 30, '#5fd6e8', 'center', 800);
  text('Out-draw the Aurora AI on a sheet of light.', W / 2, y + 158, 19, '#cfe9ff', 'center', 600);
  const lines = [
    'Mouse aims at where the stone should stop — click to throw.',
    'Q / E chooses the curl: the stone bends as it slows.',
    'Sweep with Space, mouse hold, or a fast mouse rub to carry it further.',
    'Closest stone to the button scores. The hammer throws last.',
    '4 ends · 6 stones each · guards, takeouts and freezes all count.',
  ];
  lines.forEach((l, i) => text(l, W / 2, y + 202 + i * 30, 17.5, '#e6f3ff', 'center', 600));
  text('DIFFICULTY', W / 2, y + 366, 14, '#9fc7e8', 'center', 800);
  DIFF.forEach((d, i) => {
    const bx = W / 2 - 252 + i * 176;
    button(bx, y + 384, 160, 44, d.name, () => { G.difficulty = i; }, G.difficulty === i, 16);
  });
  button(W / 2 - 150, y + 444, 300, 56, '▶  START MATCH', () => newMatch(), true, 22);
}
function drawEndScore() {
  const c = G.lastScoring;
  const { y } = panel(620, 400);
  text(`END ${G.end} COMPLETE`, W / 2, y + 58, 34, '#ffffff', 'center', 900);
  text(c ? `${TEAMS[c.team].name} scores ${c.count}` : 'Blank end — no score', W / 2, y + 106, 23,
    c ? TEAMS[c.team].light : '#cfe9ff', 'center', 800);
  // per-end table
  let tx = W / 2 - (G.endScores.length * 74) / 2;
  G.endScores.forEach((g, i) => {
    rr(tx, y + 142, 64, 92, 12); ctx.fillStyle = 'rgba(255,255,255,0.07)'; ctx.fill();
    ctx.strokeStyle = 'rgba(160,210,250,0.35)'; ctx.stroke();
    text(`E${i + 1}`, tx + 32, y + 162, 15, '#9fc7e8', 'center', 800);
    text(String(g[0]), tx + 32, y + 192, 24, TEAMS[0].light, 'center', 900);
    text(String(g[1]), tx + 32, y + 220, 24, TEAMS[1].light, 'center', 900);
    tx += 74;
  });
  text(`YOU ${G.score[0]}  —  ${G.score[1]} AURORA AI`, W / 2, y + 272, 27, '#ffffff', 'center', 900);
  const last = G.end >= ENDS && G.score[0] !== G.score[1];
  text(last ? 'That decides the match.' : `${TEAMS[G.hammer].name} holds the hammer next end`, W / 2, y + 306, 17, '#cfe9ff', 'center', 600);
  button(W / 2 - 140, y + 330, 280, 52, last ? 'SEE RESULT' : 'NEXT END  ▶', () => nextAfterEnd(), true, 20);
}
function drawMatchEnd() {
  const won = G.winner === 0;
  const { y } = panel(660, 420);
  text(won ? '🏆 YOU WIN THE SHEET' : 'AURORA TAKES THE SHEET', W / 2, y + 70, 38, won ? '#ffd97a' : '#ffffff', 'center', 900);
  text(`Final score  YOU ${G.score[0]} — ${G.score[1]} AURORA AI`, W / 2, y + 126, 24, '#e6f3ff', 'center', 800);
  let tx = W / 2 - (G.endScores.length * 74) / 2;
  G.endScores.forEach((g, i) => {
    rr(tx, y + 160, 64, 92, 12); ctx.fillStyle = 'rgba(255,255,255,0.07)'; ctx.fill();
    ctx.strokeStyle = 'rgba(160,210,250,0.35)'; ctx.stroke();
    text(`E${i + 1}`, tx + 32, y + 180, 15, '#9fc7e8', 'center', 800);
    text(String(g[0]), tx + 32, y + 210, 24, TEAMS[0].light, 'center', 900);
    text(String(g[1]), tx + 32, y + 238, 24, TEAMS[1].light, 'center', 900);
    tx += 74;
  });
  text(won ? 'Shot of the day: yours. The ice remembers.' : 'So close — one more end would have done it.', W / 2, y + 290, 18, '#cfe9ff', 'center', 600);
  button(W / 2 - 262, y + 322, 252, 54, '▶  REMATCH', () => newMatch(), true, 20);
  button(W / 2 + 10, y + 322, 252, 54, 'MENU', () => { G.mode = 'menu'; }, false, 20);
}

// ---- update ----
function burst(x, y, color, n, speed) {
  for (let i = 0; i < n; i++) {
    const a = rnd() * 6.28, v = (0.3 + rnd() * 0.7) * speed;
    G.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 26, r: 1.6 + rnd() * 2.6, life: 0.5 + rnd() * 0.6, color });
  }
}
function update(dt) {
  G.time += dt;
  if (G.messageT > 0) G.messageT -= dt;
  G.mouseRub = Math.max(0, G.mouseRub - dt * 1.7);
  for (const p of G.trail) p.life -= dt * 0.55;
  G.trail = G.trail.filter(p => p.life > 0);
  for (const p of G.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 130 * dt; p.life -= dt; }
  G.particles = G.particles.filter(p => p.life > 0);
  if (G.shake > 0) G.shake = Math.max(0, G.shake - dt * 26);
  if (G.paused) return;

  if (G.mode === 'aiWait') {
    G.aiTimer -= dt;
    if (G.aiTimer <= 0) { const c = aiChoose(); throwStone(1, c.angle, c.power, c.spin); }
  } else if (G.mode === 'sliding') {
    const fresh = G.stones[G.stones.length - 1];
    const wantSweep = G.turn === 0 && fresh && !fresh.dead && Math.hypot(fresh.vx, fresh.vy) > 26;
    const target = wantSweep ? Math.max(G.sweepHeld ? 1 : 0, G.mouseRub) : 0;
    G.sweep += (target - G.sweep) * Math.min(1, dt * 7);
    const events = [];
    const steps = 3;
    for (let i = 0; i < steps; i++) stepStones(G.stones, dt / steps, G.sweep, events);
    for (const ev of events) {
      if (ev.type === 'hit') { clack(ev.strength); G.shake = Math.min(5, ev.strength * 6); burst(ev.x, ev.y, '#eaf6ff', 10, 90); }
      if (ev.type === 'out') burst(Math.min(ev.stone.x, SHEET.x1), ev.stone.y, '#bfe9ff', 8, 60);
    }
    // brush trail + spray while the stone runs
    if (fresh && !fresh.dead) {
      const sp = Math.hypot(fresh.vx, fresh.vy);
      if (sp > 30) {
        const ang = Math.atan2(fresh.vy, fresh.vx);
        G.trail.push({ x: fresh.x + Math.cos(ang) * 30, y: fresh.y + Math.sin(ang) * 30, ang, life: 1 });
        if (G.trail.length > 90) G.trail.shift();
        if (G.sweep > 0.25 && rnd() < 0.75) {
          burst(fresh.x + Math.cos(ang) * 34, fresh.y + Math.sin(ang) * 34, '#dff4ff', 2, 55);
          if (rnd() < 0.3) sfx.sweep();
        }
      }
      if (slideGain) slideGain.gain.value = muted ? 0 : Math.min(0.11, sp / 2600);
    }
    if (!anyMoving(G.stones)) {
      G.settleT += dt;
      if (slideGain) slideGain.gain.value = 0;
      if (G.settleT > 0.55) { G.sweep = 0; afterThrow(); }
    } else G.settleT = 0;
  }
}

// ---- render ----
function render() {
  buttons.length = 0;
  ctx.setTransform(view.scale, 0, 0, view.scale, view.ox, view.oy);
  if (G.shake > 0) ctx.translate((rnd() - 0.5) * G.shake, (rnd() - 0.5) * G.shake);
  drawBackdrop();
  drawSheet();
  drawTrailAndParticles();
  for (const s of G.stones) if (!s.dead) drawStone(s);
  if (G.mode === 'aim' && !G.paused) drawAimGuide();
  if (G.mode === 'sliding') {
    const fresh = G.stones[G.stones.length - 1];
    if (fresh && !fresh.dead && Math.hypot(fresh.vx, fresh.vy) > 24) {
      const ang = Math.atan2(fresh.vy, fresh.vx);
      drawBroom(fresh.x, fresh.y, ang, Math.max(0.25, G.sweep));
      if (G.sweep > 0.3) text('SWEEPING!', fresh.x, fresh.y - 52, 17, '#0d7d94', 'center', 900);
    }
  }
  if (G.mode === 'aiWait') drawStone({ x: HACK.x, y: HACK.y, team: 1, angle: -0.5 });
  drawHUD();
  if (G.mode === 'menu') drawMenu();
  else if (G.mode === 'endScore') drawEndScore();
  else if (G.mode === 'matchEnd') drawMatchEnd();
  if (G.paused && G.mode !== 'menu') {
    const { y } = panel(440, 300);
    text('PAUSED', W / 2, y + 70, 38, '#ffffff', 'center', 900);
    button(W / 2 - 130, y + 118, 260, 52, '▶  RESUME', () => { G.paused = false; }, true, 20);
    button(W / 2 - 130, y + 186, 260, 52, 'RESTART MATCH', () => { G.paused = false; newMatch(); }, false, 18);
  }
}
function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.floor(innerWidth * dpr); canvas.height = Math.floor(innerHeight * dpr);
  view.scale = Math.min(canvas.width / W, canvas.height / H);
  view.ox = (canvas.width - W * view.scale) / 2;
  view.oy = (canvas.height - H * view.scale) / 2;
  ctx.fillStyle = '#0a1626'; ctx.fillRect(0, 0, canvas.width, canvas.height);
}
window.addEventListener('resize', resize);
resize();

// ---- screenshot scenes (?shot=start|play|end): real game state, staged ----
function stageShot() {
  const put = (team, x, y, angle = 0.4) => G.stones.push({ x, y, vx: 0, vy: 0, team, spin: 1, angle, dead: false, fresh: false });
  if (SHOT === 'start') {
    G.mode = 'menu'; G.end = 1; G.score = [0, 0]; G.hammer = 1; G.thrown = [0, 0];
    put(0, HOUSE.x - 26, CY - 34, 0.7); put(1, HOUSE.x + 44, CY + 30, -0.4);
    put(0, HOUSE.x - 196, CY + 52, 1.2); put(1, HOUSE.x - 88, CY - 76, 0.2);
  } else if (SHOT === 'play') {
    G.mode = 'sliding'; G.end = 2; G.score = [2, 1]; G.hammer = 0; G.turn = 0;
    G.thrown = [4, 4]; G.endScores = [[2, 0]];
    put(1, HOUSE.x - 18, CY + 22, -0.6); put(0, HOUSE.x + 58, CY - 48, 0.9);
    put(1, HOUSE.x - 120, CY - 66, 0.3); put(0, HOUSE.x - 210, CY + 40, 1.4);
    put(1, HOUSE.x + 96, CY + 74, -1.1); put(0, HOUSE.x - 64, CY + 88, 0.5);
    const s = { x: 618, y: CY - 58, vx: 210, vy: 26, team: 0, spin: 1, angle: 0.8, dead: false, fresh: true };
    G.stones.push(s); G.sweep = 0.92;
    for (let i = 0; i < 46; i++) {
      const t = i / 46;
      G.trail.push({ x: 300 + t * 330, y: CY - 96 + t * 40 + Math.sin(t * 9) * 7, ang: 0.12, life: 0.25 + t * 0.75 });
    }
    for (let i = 0; i < 26; i++) G.particles.push({ x: 636 + rnd() * 60 - 10, y: CY - 70 + rnd() * 46, vx: 20 + rnd() * 40, vy: -30 + rnd() * 40, r: 1.6 + rnd() * 2.4, life: 0.6 + rnd() * 0.5, color: '#dff4ff' });
    say('Aurora counting 1 — sweep it home!');
  } else if (SHOT === 'end') {
    G.mode = 'endScore'; G.end = 3; G.score = [5, 3]; G.hammer = 1; G.turn = 1;
    G.thrown = [6, 6]; G.endScores = [[2, 0], [0, 2], [3, 1]];
    put(0, HOUSE.x - 14, CY - 10, 0.6); put(0, HOUSE.x + 40, CY + 34, -0.8);
    put(0, HOUSE.x - 66, CY + 52, 1.1); put(1, HOUSE.x + 84, CY - 62, 0.2);
    put(1, HOUSE.x - 130, CY - 30, -1.3); put(1, HOUSE.x - 238, CY + 66, 0.9);
    G.lastScoring = counting();
    say('End 3: YOU scores 3');
  }
}
if (SHOT) stageShot();

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (!SHOT) update(dt); else G.time += dt * 0.25;   // staged scenes hold still for the camera
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
