/* ============================================================
   COSMIC SURVIVOR
   A 45-second neon space-survival arcade game.
   Vanilla canvas + CSS. No build step, no dependencies.
   ============================================================ */
(() => {
  'use strict';

  const GAME_DURATION = 45;
  const START_LIVES = 3;
  const CRYSTAL_POINTS = 20;
  const MAX_PARTICLES = 700;
  const STICK_RADIUS = 58;
  const STORAGE_KEY = 'cosmicSurvivor.v1';
  const TAU = Math.PI * 2;
  const RING_C = 2 * Math.PI * 42;
  const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (min = 0, max = 1) => min + Math.random() * (max - min);
  const randInt = (min, max) => Math.floor(rand(min, max + 1));
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];
  const dist2 = (ax, ay, bx, by) => {
    const dx = ax - bx, dy = ay - by;
    return dx * dx + dy * dy;
  };

  /* ---------------- storage ---------------- */
  function readStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) || {} : {};
    } catch {
      return {};
    }
  }

  const saved = readStore();
  const settings = {
    best: Math.max(0, Number(saved.best) || 0),
    muted: Boolean(saved.muted),
  };

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ best: settings.best, muted: settings.muted }));
    } catch {
      /* storage unavailable — ignore */
    }
  }

  /* ---------------- synthesized audio ---------------- */
  const AudioFX = (() => {
    let ac = null;
    let master = null;

    function ensure() {
      if (ac) {
        if (ac.state === 'suspended') ac.resume().catch(() => {});
        return ac;
      }
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      try {
        ac = new Ctor();
        master = ac.createGain();
        master.gain.value = settings.muted ? 0 : 0.5;
        master.connect(ac.destination);
      } catch {
        ac = null;
      }
      return ac;
    }

    function envelope(gain, t0, dur, peak, attack = 0.01) {
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    }

    function tone(freq, dur, opts = {}) {
      const c = ensure();
      if (!c || settings.muted) return;
      const { type = 'sine', vol = 0.3, slide = null, delay = 0 } = opts;
      const t0 = c.currentTime + delay;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, freq), t0);
      if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t0 + dur);
      envelope(gain, t0, dur, vol);
      osc.connect(gain).connect(master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    }

    function noise(dur, opts = {}) {
      const c = ensure();
      if (!c || settings.muted) return;
      const { vol = 0.35, from = 1600, to = 120, delay = 0 } = opts;
      const t0 = c.currentTime + delay;
      const frames = Math.max(1, Math.floor(c.sampleRate * dur));
      const buffer = c.createBuffer(1, frames, c.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
      const src = c.createBufferSource();
      src.buffer = buffer;
      const filter = c.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(from, t0);
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, to), t0 + dur);
      const gain = c.createGain();
      envelope(gain, t0, dur, vol, 0.005);
      src.connect(filter).connect(gain).connect(master);
      src.start(t0);
    }

    return {
      init: ensure,
      setMuted(m) {
        if (!master || !ac) return;
        master.gain.setTargetAtTime(m ? 0 : 0.5, ac.currentTime, 0.02);
      },
      launch() {
        tone(220, 0.35, { type: 'sine', vol: 0.14, slide: 880 });
        tone(440, 0.3, { type: 'triangle', vol: 0.08, delay: 0.09, slide: 1320 });
      },
      collect() {
        tone(1046.5, 0.08, { type: 'triangle', vol: 0.18 });
        tone(1568, 0.16, { type: 'sine', vol: 0.14, delay: 0.04, slide: 2093 });
      },
      hit() {
        noise(0.4, { vol: 0.3, from: 900, to: 80 });
        tone(190, 0.35, { type: 'sawtooth', vol: 0.16, slide: 55 });
      },
      explode() {
        noise(0.65, { vol: 0.36, from: 1400, to: 60 });
        tone(90, 0.5, { type: 'sine', vol: 0.18, slide: 30 });
      },
      win() {
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
          tone(f, 0.45, { type: 'triangle', vol: 0.13, delay: i * 0.12 }));
      },
      lose() {
        [392, 329.63, 261.63, 174.61].forEach((f, i) =>
          tone(f, 0.5, { type: 'sawtooth', vol: 0.1, delay: 0.15 + i * 0.14 }));
      },
      blip() {
        tone(720, 0.06, { type: 'square', vol: 0.05 });
      },
    };
  })();

  /* ---------------- dom ---------------- */
  const $ = (id) => document.getElementById(id);
  const canvas = $('gameCanvas');
  const ctx = canvas.getContext('2d', { alpha: false });

  const els = {
    hud: $('hud'),
    scoreValue: $('scoreValue'),
    bestValue: $('bestValue'),
    timer: $('timer'),
    timeValue: $('timeValue'),
    ringProgress: $('ringProgress'),
    lives: $('lives'),
    pauseBtn: $('pauseBtn'),
    muteBtn: $('muteBtn'),
    flash: $('flash'),
    startScreen: $('startScreen'),
    pauseScreen: $('pauseScreen'),
    endScreen: $('endScreen'),
    startBtn: $('startBtn'),
    resumeBtn: $('resumeBtn'),
    restartBtn: $('restartBtn'),
    menuBtn: $('menuBtn'),
    replayBtn: $('replayBtn'),
    startBest: $('startBest'),
    endKicker: $('endKicker'),
    endTitle: $('endTitle'),
    endSub: $('endSub'),
    finalScore: $('finalScore'),
    finalTime: $('finalTime'),
    finalBest: $('finalBest'),
    recordBadge: $('recordBadge'),
  };

  /* ---------------- view / canvas ---------------- */
  const view = { w: 0, h: 0, dpr: 1, bg: null };

  els.ringProgress.style.strokeDasharray = String(RING_C);
  els.ringProgress.style.strokeDashoffset = '0';
  els.bestValue.textContent = String(settings.best);
  els.startBest.textContent = String(settings.best);
  if (settings.muted) els.muteBtn.classList.add('is-muted');

  /* ---------------- glow sprites ---------------- */
  function makeGlow(rgb, size = 128) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const r = size / 2;
    const grd = g.createRadialGradient(r, r, 0, r, r, r);
    grd.addColorStop(0, `rgba(${rgb},0.95)`);
    grd.addColorStop(0.3, `rgba(${rgb},0.35)`);
    grd.addColorStop(0.65, `rgba(${rgb},0.08)`);
    grd.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
    return c;
  }

  const glows = {
    cyan: makeGlow('94,231,255'),
    violet: makeGlow('124,92,255'),
    magenta: makeGlow('255,79,216'),
    warm: makeGlow('255,150,90'),
    white: makeGlow('235,250,255'),
    mint: makeGlow('110,255,210'),
  };

  function drawGlow(sprite, x, y, radius, alpha) {
    if (alpha <= 0.01) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
    ctx.restore();
  }

  /* ---------------- background nebula ---------------- */
  function buildBackground() {
    const { w, h, dpr } = view;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.floor(w * dpr));
    c.height = Math.max(1, Math.floor(h * dpr));
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    const base = g.createLinearGradient(0, 0, 0, h);
    base.addColorStop(0, '#03000c');
    base.addColorStop(0.45, '#07031b');
    base.addColorStop(0.8, '#050213');
    base.addColorStop(1, '#020009');
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);

    const max = Math.max(w, h);
    const blobs = [
      [w * 0.18, h * 0.12, max * 0.58, '109,52,214', 0.22],
      [w * 0.88, h * 0.3, max * 0.46, '23,112,197', 0.17],
      [w * 0.55, h * 1.02, max * 0.5, '168,30,142', 0.13],
      [w * 0.02, h * 0.72, max * 0.42, '42,197,214', 0.09],
      [w * 0.62, h * 0.5, max * 0.3, '76,40,160', 0.1],
    ];

    for (const [x, y, r, rgb, a] of blobs) {
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, `rgba(${rgb},${a})`);
      grd.addColorStop(0.55, `rgba(${rgb},${a * 0.33})`);
      grd.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = grd;
      g.fillRect(0, 0, w, h);
    }

    g.save();
    g.translate(w * 0.5, h * 0.5);
    g.rotate(-0.45);
    const band = g.createLinearGradient(0, -h * 0.16, 0, h * 0.16);
    band.addColorStop(0, 'rgba(130,100,255,0)');
    band.addColorStop(0.5, 'rgba(130,100,255,0.055)');
    band.addColorStop(1, 'rgba(130,100,255,0)');
    g.fillStyle = band;
    g.fillRect(-w, -h * 0.16, w * 2, h * 0.32);
    g.restore();

    for (let i = 0; i < 170; i++) {
      const x = Math.random() * w;
      const y = Math.random() * h;
      const a = rand(0.04, 0.3);
      const s = Math.random() < 0.88 ? 1 : 1.7;
      g.fillStyle = Math.random() < 0.18 ? `rgba(190,160,255,${a})` : `rgba(205,225,255,${a})`;
      g.fillRect(x, y, s, s);
    }

    view.bg = c;
  }

  /* ---------------- planets ---------------- */
  function makePlanet(radius, palette, ringed) {
    const half = Math.ceil(radius * (ringed ? 1.85 : 1.2));
    const size = half * 2;
    const res = 2;
    const c = document.createElement('canvas');
    c.width = c.height = Math.ceil(size * res);
    const g = c.getContext('2d');
    g.scale(res, res);
    const cx = half;
    const cy = half;

    function drawRing(alpha, lift) {
      g.save();
      g.translate(cx, cy - lift);
      g.rotate(-0.42);
      g.beginPath();
      g.ellipse(0, 0, radius * 1.5, radius * 0.4, 0, 0, TAU);
      g.strokeStyle = `rgba(${palette.ring},${alpha})`;
      g.lineWidth = radius * 0.13;
      g.stroke();
      g.beginPath();
      g.ellipse(0, 0, radius * 1.28, radius * 0.32, 0, 0, TAU);
      g.strokeStyle = `rgba(${palette.ring},${alpha * 0.5})`;
      g.lineWidth = radius * 0.04;
      g.stroke();
      g.restore();
    }

    const halo = g.createRadialGradient(cx, cy, radius * 0.75, cx, cy, half);
    halo.addColorStop(0, `rgba(${palette.glow},0.32)`);
    halo.addColorStop(0.55, `rgba(${palette.glow},0.1)`);
    halo.addColorStop(1, `rgba(${palette.glow},0)`);
    g.fillStyle = halo;
    g.beginPath();
    g.arc(cx, cy, half, 0, TAU);
    g.fill();

    if (ringed) drawRing(0.42, 0);

    const body = g.createRadialGradient(
      cx - radius * 0.42, cy - radius * 0.45, radius * 0.05,
      cx, cy, radius * 1.08
    );
    body.addColorStop(0, palette.light);
    body.addColorStop(0.52, palette.mid);
    body.addColorStop(1, palette.dark);
    g.fillStyle = body;
    g.beginPath();
    g.arc(cx, cy, radius, 0, TAU);
    g.fill();

    g.save();
    g.beginPath();
    g.arc(cx, cy, radius, 0, TAU);
    g.clip();
    for (let i = 0; i < 5; i++) {
      const y = cy - radius * 0.62 + i * radius * 0.28;
      g.beginPath();
      g.ellipse(cx, y, radius * 1.2, radius * (0.1 + Math.random() * 0.1), 0.09, 0, TAU);
      g.strokeStyle = `rgba(255,255,255,${0.025 + Math.random() * 0.035})`;
      g.lineWidth = radius * (0.08 + Math.random() * 0.14);
      g.stroke();
    }
    const shade = g.createRadialGradient(
      cx - radius * 0.4, cy - radius * 0.4, radius * 0.15,
      cx, cy, radius * 1.18
    );
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(0.62, 'rgba(0,0,0,0.16)');
    shade.addColorStop(1, 'rgba(0,0,0,0.76)');
    g.fillStyle = shade;
    g.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
    g.restore();

    if (ringed) drawRing(0.16, 0);

    return { canvas: c, half };
  }

  const planets = [];

  function initPlanets() {
    const { w, h } = view;
    const base = Math.min(w, h);
    planets.length = 0;

    const big = makePlanet(base * 0.2, {
      glow: '150,90,255',
      light: '#9b74ff',
      mid: '#4b2a86',
      dark: '#160a33',
      ring: '196,168,255',
    }, true);
    planets.push({
      x: w * 0.84,
      y: h * 0.16,
      drift: -3.2,
      size: big.half,
      sprite: big.canvas,
      alpha: 0.75,
    });

    const small = makePlanet(base * 0.09, {
      glow: '80,220,255',
      light: '#9ff5ff',
      mid: '#1f7494',
      dark: '#07172b',
      ring: '150,240,255',
    }, false);
    planets.push({
      x: w * 0.12,
      y: h * 0.86,
      drift: 2.1,
      size: small.half,
      sprite: small.canvas,
      alpha: 0.62,
    });
  }

  function updatePlanets(dt) {
    for (const p of planets) {
      p.x += p.drift * dt;
      if (p.drift < 0 && p.x + p.size < 0) p.x = view.w + p.size;
      if (p.drift > 0 && p.x - p.size > view.w) p.x = -p.size;
    }
  }

  /* ---------------- starfield ---------------- */
  let stars = [];
  let renderTime = 0;

  function initStars(oldW, oldH) {
    const { w, h } = view;
    const count = Math.min(200, Math.max(80, Math.round((w * h) / 9000)));
    if (stars.length && oldW && oldH) {
      const sx = w / oldW;
      const sy = h / oldH;
      for (const s of stars) {
        s.x *= sx;
        s.y *= sy;
      }
      return;
    }
    stars = [];
    for (let i = 0; i < count; i++) {
      stars.push({
        x: Math.random() * w,
        y: Math.random() * h,
        z: rand(0.2, 1),
        s: rand(0.7, 1.9),
        phase: rand(0, TAU),
        tw: rand(1.2, 4.2),
        tint: Math.random() < 0.14 ? 1 : 0,
      });
    }
  }

  function updateStars(dt) {
    const slow = state.phase === 'menu' ? 0.55 : 1;
    for (const s of stars) {
      s.y += (10 + s.z * 56) * dt * slow;
      s.x -= s.z * 8 * dt * slow;
      if (s.y > view.h + 4) {
        s.y = -4;
        s.x = Math.random() * view.w;
      }
      if (s.x < -4) s.x = view.w + 4;
    }
  }

  function drawStars() {
    for (const s of stars) {
      const twinkle = 0.62 + Math.sin(renderTime * s.tw + s.phase) * 0.38;
      const alpha = clamp((0.12 + s.z * 0.55) * twinkle, 0, 0.95);
      ctx.fillStyle = s.tint
        ? `rgba(190,160,255,${alpha})`
        : `rgba(210,232,255,${alpha})`;
      const size = s.s * (0.7 + s.z * 0.6);
      ctx.fillRect(s.x, s.y, size, size);
      if (s.z > 0.82) {
        ctx.fillStyle = `rgba(160,210,255,${alpha * 0.16})`;
        ctx.fillRect(s.x + size * 0.35, s.y, size * 0.35, 14 * s.z);
      }
    }
  }

  /* ---------------- shooting stars ---------------- */
  const shootingStars = [];
  let shootingTimer = rand(1.5, 4);

  function updateShootingStars(dt) {
    shootingTimer -= dt;
    if (shootingTimer <= 0) {
      shootingTimer = rand(4, 9);
      const speed = rand(480, 780);
      shootingStars.push({
        x: rand(-view.w * 0.1, view.w * 0.55),
        y: rand(-view.h * 0.05, view.h * 0.3),
        vx: speed,
        vy: rand(180, 330),
        life: rand(0.55, 1),
        maxLife: 1,
        violet: Math.random() < 0.3,
      });
    }
    for (let i = shootingStars.length - 1; i >= 0; i--) {
      const s = shootingStars[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.life -= dt;
      if (s.life <= 0 || s.x > view.w + 200 || s.y > view.h + 200) {
        shootingStars.splice(i, 1);
      }
    }
  }

  function drawShootingStars() {
    for (const s of shootingStars) {
      const a = clamp(s.life / s.maxLife, 0, 1);
      const tailX = s.x - s.vx * 0.09;
      const tailY = s.y - s.vy * 0.09;
      const grd = ctx.createLinearGradient(tailX, tailY, s.x, s.y);
      const rgb = s.violet ? '200,160,255' : '210,240,255';
      grd.addColorStop(0, `rgba(${rgb},0)`);
      grd.addColorStop(1, `rgba(${rgb},${a * 0.85})`);
      ctx.strokeStyle = grd;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.lineTo(s.x, s.y);
      ctx.stroke();
      ctx.fillStyle = `rgba(255,255,255,${a})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 1.5, 0, TAU);
      ctx.fill();
    }
  }

  /* ---------------- game state ---------------- */
  const state = {
    phase: 'menu',      // menu | playing | paused | dying | victory | over
    win: false,
    time: 0,
    remaining: GAME_DURATION,
    score: 0,
    lives: START_LIVES,
    best: settings.best,
    shake: 0,
    endTimer: 0,
    lastSecond: -1,
    newRecord: false,
  };

  const player = {
    x: 0, y: 0, vx: 0, vy: 0,
    radius: 12,
    maxSpeed: 480,
    accel: 2900,
    angle: 0,
    invuln: 0,
    thrust: 0,
    emit: 0,
    alive: true,
  };

  const asteroids = [];
  const crystals = [];
  const particles = [];
  const shocks = [];
  const floaters = [];

  /* ---------------- asteroid types ---------------- */
  const ASTEROID_TYPES = [
    {
      light: '#544d72', base: '#302b4a', dark: '#0d0b1b',
      crater: 'rgba(5,3,14,0.5)', rim: 'rgba(170,155,235,0.5)',
      soft: 'rgba(124,92,255,0.14)', spark: '170,150,240',
    },
    {
      light: '#7fe9ff', base: '#1c4a68', dark: '#071523',
      crater: 'rgba(3,18,32,0.55)', rim: 'rgba(130,235,255,0.55)',
      soft: 'rgba(94,231,255,0.15)', spark: '140,230,255',
    },
    {
      light: '#ff9ad8', base: '#4a1c4e', dark: '#160516',
      crater: 'rgba(18,2,16,0.55)', rim: 'rgba(255,120,220,0.5)',
      soft: 'rgba(255,79,216,0.14)', spark: '255,130,225',
    },
  ];

  function makeAsteroidShape(r) {
    const pts = [];
    const n = randInt(9, 13);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rand(-0.08, 0.08);
      const d = r * rand(0.76, 1.08);
      pts.push({ x: Math.cos(a) * d, y: Math.sin(a) * d });
    }
    return pts;
  }

  function difficulty() {
    return clamp(state.time / GAME_DURATION, 0, 1);
  }

  function spawnAsteroid(p = difficulty()) {
    if (asteroids.length >= 42) return;

    const bigChance = lerp(0.14, 0.5, p);
    const r = Math.random() < bigChance ? rand(30, 50) : rand(14, 29);
    const type = Math.random() < 0.55
      ? ASTEROID_TYPES[0]
      : Math.random() < 0.62 ? ASTEROID_TYPES[1] : ASTEROID_TYPES[2];

    const m = r + 26;
    const edge = randInt(0, 3);
    let x, y;
    if (edge === 0) { x = rand(0, view.w); y = -m; }
    else if (edge === 1) { x = view.w + m; y = rand(0, view.h); }
    else if (edge === 2) { x = rand(0, view.w); y = view.h + m; }
    else { x = -m; y = rand(0, view.h); }

    const tx = rand(view.w * 0.12, view.w * 0.88);
    const ty = rand(view.h * 0.18, view.h * 0.88);
    const dx = tx - x, dy = ty - y;
    const len = Math.hypot(dx, dy) || 1;
    const speed = lerp(95, 305, p) * rand(0.82, 1.2);

    const craters = [];
    const craterCount = randInt(2, 5);
    for (let i = 0; i < craterCount; i++) {
      const ca = rand(0, TAU);
      const cd = rand(0.12, 0.55) * r;
      craters.push({
        x: Math.cos(ca) * cd,
        y: Math.sin(ca) * cd,
        r: rand(0.1, 0.24) * r,
      });
    }

    asteroids.push({
      x, y,
      vx: (dx / len) * speed,
      vy: (dy / len) * speed,
      r,
      rot: rand(0, TAU),
      vr: rand(-1.15, 1.15),
      shape: makeAsteroidShape(r),
      craters,
      type,
    });
  }

  function spawnCrystal() {
    const pad = 72;
    let x = view.w / 2;
    let y = view.h / 2;
    for (let attempt = 0; attempt < 16; attempt++) {
      x = rand(pad, Math.max(pad + 1, view.w - pad));
      y = rand(pad + 46, Math.max(pad + 47, view.h - pad));
      if (dist2(x, y, player.x, player.y) < 160 * 160) continue;
      let blocked = false;
      for (const a of asteroids) {
        if (dist2(x, y, a.x, a.y) < (a.r + 34) * (a.r + 34)) { blocked = true; break; }
      }
      if (!blocked) break;
    }
    crystals.push({
      x, y,
      r: 13,
      rot: rand(0, TAU),
      seed: rand(0, TAU),
      life: 9,
      maxLife: 9,
    });
  }

  /* ---------------- particles & effects ---------------- */
  function addParticle(p) {
    if (particles.length >= MAX_PARTICLES) particles.shift();
    particles.push(p);
  }

  function explode(x, y, rgb, count = 24, power = 280) {
    const n = REDUCED_MOTION ? Math.ceil(count * 0.45) : count;
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU);
      const sp = rand(power * 0.12, power);
      const life = rand(0.3, 0.85);
      addParticle({
        x, y,
        vx: Math.cos(a) * sp + player.vx * 0.06,
        vy: Math.sin(a) * sp + player.vy * 0.06,
        life,
        maxLife: life,
        size: rand(1.2, 4.4),
        rgb,
        drag: rand(1.5, 3.4),
      });
    }
    shocks.push({
      x, y,
      maxR: power * 0.7,
      life: 0.45,
      maxLife: 0.45,
      rgb,
      width: 2.4,
    });
  }

  function addShake(amount) {
    state.shake = Math.max(state.shake, amount);
  }

  function flashScreen() {
    els.flash.classList.remove('is-active');
    void els.flash.offsetWidth;
    els.flash.classList.add('is-active');
  }

  /* ---------------- player update ---------------- */
  function emitThruster(dt, speed) {
    const speedFactor = speed / player.maxSpeed;
    player.emit += dt * (16 + speedFactor * 70 + player.thrust * 55);
    const cos = Math.cos(player.angle);
    const sin = Math.sin(player.angle);
    const bx = player.x - 14 * sin;
    const by = player.y + 14 * cos;

    while (player.emit >= 1) {
      player.emit -= 1;
      const life = rand(0.18, 0.42);
      const sp = 50 + speedFactor * 90;
      addParticle({
        x: bx + rand(-2.5, 2.5),
        y: by + rand(-2.5, 2.5),
        vx: -sin * sp + rand(-28, 28) + player.vx * 0.08,
        vy: cos * sp + rand(-28, 28) + player.vy * 0.08,
        life,
        maxLife: life,
        size: rand(1.1, 2.8),
        rgb: Math.random() < 0.2 ? '255,255,255' : Math.random() < 0.35 ? '124,92,255' : '94,231,255',
        drag: 2.6,
      });
    }
  }

  function updatePlayer(dt) {
    let ix = 0, iy = 0;

    if (keys.has('left')) ix -= 1;
    if (keys.has('right')) ix += 1;
    if (keys.has('up')) iy -= 1;
    if (keys.has('down')) iy += 1;

    if (pointer.active && state.phase === 'playing') {
      if (pointer.mode === 'stick') {
        const dx = pointer.x - pointer.bx;
        const dy = pointer.y - pointer.by;
        const len = Math.hypot(dx, dy);
        const dead = 6;
        if (len > dead) {
          const mag = Math.min(1, (len - dead) / (STICK_RADIUS - dead));
          ix = (dx / len) * mag;
          iy = (dy / len) * mag;
        }
      } else {
        const dx = pointer.x - player.x;
        const dy = pointer.y - player.y;
        const d = Math.hypot(dx, dy);
        if (d > 6) {
          const mag = Math.min(1, d / 70);
          ix = (dx / d) * mag;
          iy = (dy / d) * mag;
        }
      }
    }

    const ilen = Math.hypot(ix, iy);
    if (ilen > 1) { ix /= ilen; iy /= ilen; }
    player.thrust = Math.min(1, ilen);

    player.vx += ix * player.accel * dt;
    player.vy += iy * player.accel * dt;

    const damping = Math.pow(0.0022, dt);
    player.vx *= damping;
    player.vy *= damping;

    const speed = Math.hypot(player.vx, player.vy);
    if (speed > player.maxSpeed) {
      const s = player.maxSpeed / speed;
      player.vx *= s;
      player.vy *= s;
    }

    player.x += player.vx * dt;
    player.y += player.vy * dt;

    const margin = player.radius + 10;
    if (player.x < margin) { player.x = margin; player.vx = 0; }
    if (player.x > view.w - margin) { player.x = view.w - margin; player.vx = 0; }
    if (player.y < margin + 72) { player.y = margin + 72; player.vy = 0; }
    if (player.y > view.h - margin) { player.y = view.h - margin; player.vy = 0; }

    const targetAngle = clamp(player.vx / player.maxSpeed, -1, 1) * 0.42;
    player.angle = lerp(player.angle, targetAngle, Math.min(1, dt * 9));
    player.invuln = Math.max(0, player.invuln - dt);

    emitThruster(dt, speed);
  }

  /* ---------------- world updates ---------------- */
  function updateSpawning(dt) {
    const p = difficulty();

    asteroidTimer -= dt;
    if (asteroidTimer <= 0) {
      spawnAsteroid(p);
      if (p > 0.5 && Math.random() < lerp(0, 0.32, p)) spawnAsteroid(p);
      asteroidTimer = lerp(0.92, 0.34, p) * rand(0.75, 1.3);
    }

    crystalTimer -= dt;
    if (crystalTimer <= 0) {
      if (crystals.length < 5) spawnCrystal();
      crystalTimer = rand(1, 1.7) * lerp(1.2, 0.85, p);
    }
  }

  function updateAsteroids(dt) {
    const margin = 120;
    for (let i = asteroids.length - 1; i >= 0; i--) {
      const a = asteroids[i];
      a.x += a.vx * dt;
      a.y += a.vy * dt;
      a.rot += a.vr * dt;
      if (a.x < -margin || a.x > view.w + margin || a.y < -margin || a.y > view.h + margin) {
        asteroids[i] = asteroids[asteroids.length - 1];
        asteroids.pop();
      }
    }
  }

  function updateCrystals(dt) {
    for (let i = crystals.length - 1; i >= 0; i--) {
      const c = crystals[i];
      c.life -= dt;
      if (c.life <= 0) {
        crystals[i] = crystals[crystals.length - 1];
        crystals.pop();
        continue;
      }
      if (player.alive) {
        const dx = player.x - c.x;
        const dy = player.y - c.y;
        const d = Math.hypot(dx, dy);
        if (d < 125 && d > 1) {
          const pull = (1 - d / 125) * 300;
          c.x += (dx / d) * pull * dt;
          c.y += (dy / d) * pull * dt;
        }
      }
    }
  }

  function collectCrystal(index) {
    const c = crystals[index];
    crystals[index] = crystals[crystals.length - 1];
    crystals.pop();

    state.score += CRYSTAL_POINTS;
    updateScore(true);
    AudioFX.collect();
    explode(c.x, c.y, '120,240,255', 12, 170);
    floaters.push({
      x: c.x,
      y: c.y - 14,
      text: '+' + CRYSTAL_POINTS,
      rgb: '150,245,255',
      life: 0.9,
      maxLife: 0.9,
    });
  }

  function hitPlayer(a, index) {
    asteroids[index] = asteroids[asteroids.length - 1];
    asteroids.pop();

    state.lives -= 1;
    updateLives(true);
    AudioFX.hit();
    flashScreen();
    addShake(9);
    explode(a.x, a.y, a.type.spark, 20, 230);
    explode(player.x, player.y, '255,120,90', 26, 330);
    explode(player.x, player.y, '150,220,255', 18, 250);

    if (state.lives <= 0) {
      player.alive = false;
      player.emit = 0;
      state.phase = 'dying';
      state.endTimer = 1.25;
      state.win = false;
      addShake(20);
      explode(player.x, player.y, '255,255,255', 34, 470);
      explode(player.x, player.y, '255,120,90', 40, 380);
      AudioFX.explode();
      return;
    }

    player.invuln = 2;
    player.vx *= 0.2;
    player.vy *= 0.2;

    // clear nearby hazards so the respawn is fair
    for (let i = asteroids.length - 1; i >= 0; i--) {
      const other = asteroids[i];
      if (dist2(other.x, other.y, player.x, player.y) < 150 * 150) {
        explode(other.x, other.y, other.type.spark, 8, 150);
        asteroids[i] = asteroids[asteroids.length - 1];
        asteroids.pop();
      }
    }
  }

  function checkCollisions() {
    for (let i = crystals.length - 1; i >= 0; i--) {
      const c = crystals[i];
      if (dist2(c.x, c.y, player.x, player.y) < (player.radius + 20) * (player.radius + 20)) {
        collectCrystal(i);
      }
    }

    if (player.invuln > 0 || state.phase !== 'playing') return;

    for (let i = asteroids.length - 1; i >= 0; i--) {
      const a = asteroids[i];
      const rr = player.radius + a.r * 0.82;
      if (dist2(a.x, a.y, player.x, player.y) < rr * rr) {
        hitPlayer(a, i);
        break;
      }
    }
  }

  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles[i] = particles[particles.length - 1];
        particles.pop();
        continue;
      }
      const drag = Math.exp(-p.drag * dt);
      p.vx *= drag;
      p.vy *= drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }

  function updateShocks(dt) {
    for (let i = shocks.length - 1; i >= 0; i--) {
      const s = shocks[i];
      s.life -= dt;
      if (s.life <= 0) {
        shocks[i] = shocks[shocks.length - 1];
        shocks.pop();
      }
    }
  }

  function updateFloaters(dt) {
    for (let i = floaters.length - 1; i >= 0; i--) {
      const f = floaters[i];
      f.life -= dt;
      f.y -= 30 * dt;
      if (f.life <= 0) {
        floaters[i] = floaters[floaters.length - 1];
        floaters.pop();
      }
    }
  }

  /* ---------------- game flow updates ---------------- */
  function updatePlay(dt) {
    state.time += dt;
    if (state.time >= GAME_DURATION) {
      state.time = GAME_DURATION;
      state.remaining = 0;
      updateTimerUI(true);
      triggerVictory();
      return;
    }
    state.remaining = GAME_DURATION - state.time;
    updateTimerUI();
    updatePlayer(dt);
    updateSpawning(dt);
    updateAsteroids(dt);
    updateCrystals(dt);
    checkCollisions();
  }

  function updateEndSequence(dt) {
    updateAsteroids(dt);
    updateCrystals(dt);
    state.endTimer -= dt;
    if (state.endTimer <= 0) showEnd(state.phase === 'victory');
  }

  function triggerVictory() {
    if (state.phase !== 'playing') return;
    state.phase = 'victory';
    state.win = true;
    state.endTimer = 1.15;
    player.invuln = 99;
    AudioFX.win();
    addShake(4);

    for (const a of asteroids) {
      explode(a.x, a.y, a.type.spark, 9, 170);
    }
    asteroids.length = 0;
    crystals.length = 0;

    for (let i = 0; i < (REDUCED_MOTION ? 18 : 46); i++) {
      const life = rand(0.8, 1.8);
      addParticle({
        x: rand(view.w * 0.1, view.w * 0.9),
        y: rand(view.h * 0.3, view.h * 0.95),
        vx: rand(-70, 70),
        vy: rand(-260, -90),
        life,
        maxLife: life,
        size: rand(1.5, 3.6),
        rgb: pick(['94,231,255', '124,92,255', '255,79,216', '150,255,220']),
        drag: 0.7,
      });
    }
    floaters.push({
      x: view.w / 2,
      y: view.h * 0.44,
      text: 'SECTOR SECURED',
      rgb: '150,255,220',
      life: 1.6,
      maxLife: 1.6,
      big: true,
    });
  }

  /* ---------------- rendering ---------------- */
  function asteroidPath(a) {
    const pts = a.shape;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
  }

  function drawAsteroids() {
    for (const a of asteroids) {
      ctx.save();
      ctx.translate(a.x, a.y);
      ctx.rotate(a.rot);

      asteroidPath(a);
      ctx.strokeStyle = a.type.soft;
      ctx.lineWidth = 7;
      ctx.stroke();

      const grad = ctx.createRadialGradient(-a.r * 0.34, -a.r * 0.4, a.r * 0.08, 0, 0, a.r * 1.08);
      grad.addColorStop(0, a.type.light);
      grad.addColorStop(0.5, a.type.base);
      grad.addColorStop(1, a.type.dark);
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.fillStyle = a.type.crater;
      for (const c of a.craters) {
        ctx.beginPath();
        ctx.arc(c.x, c.y, c.r, 0, TAU);
        ctx.fill();
      }

      asteroidPath(a);
      ctx.strokeStyle = a.type.rim;
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.restore();
    }
  }

  function drawCrystals() {
    for (const c of crystals) {
      const bob = Math.sin(renderTime * 2.4 + c.seed) * 3;
      const pulse = 1 + Math.sin(renderTime * 3 + c.seed * 1.7) * 0.07;
      const x = c.x;
      const y = c.y + bob;
      let alpha = 1;
      if (c.life < 1.6) alpha = 0.3 + 0.7 * Math.abs(Math.sin(c.life * 9));

      drawGlow(glows.cyan, x, y, 40 * pulse, 0.55 * alpha);
      drawGlow(glows.mint, x, y, 22 * pulse, 0.4 * alpha);

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(c.rot + renderTime * 0.45);
      ctx.scale(pulse, pulse);
      ctx.globalAlpha = alpha;

      ctx.beginPath();
      ctx.moveTo(0, -16);
      ctx.lineTo(10, -2);
      ctx.lineTo(0, 16);
      ctx.lineTo(-10, -2);
      ctx.closePath();
      const grd = ctx.createLinearGradient(0, -16, 0, 16);
      grd.addColorStop(0, '#eaffff');
      grd.addColorStop(0.45, '#6ff4ff');
      grd.addColorStop(1, '#1e8dff');
      ctx.fillStyle = grd;
      ctx.fill();

      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(0, -16);
      ctx.lineTo(0, 16);
      ctx.moveTo(-10, -2);
      ctx.lineTo(10, -2);
      ctx.stroke();

      ctx.restore();

      const sa = renderTime * 2 + c.seed * 3;
      ctx.globalAlpha = alpha * 0.85;
      ctx.fillStyle = '#eaffff';
      ctx.beginPath();
      ctx.arc(x + Math.cos(sa) * 24, y + Math.sin(sa) * 13, 1.4, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  function shipHullPath() {
    ctx.beginPath();
    ctx.moveTo(0, -20);
    ctx.bezierCurveTo(4, -14, 6, -8, 7, -2);
    ctx.lineTo(16, 7);
    ctx.lineTo(14, 12);
    ctx.lineTo(5, 9);
    ctx.lineTo(4, 15);
    ctx.lineTo(-4, 15);
    ctx.lineTo(-5, 9);
    ctx.lineTo(-14, 12);
    ctx.lineTo(-16, 7);
    ctx.lineTo(-7, -2);
    ctx.bezierCurveTo(-6, -8, -4, -14, 0, -20);
    ctx.closePath();
  }

  function drawShip() {
    if (!player.alive) return;
    if (state.phase === 'menu' || state.phase === 'over') return;

    const speed = Math.hypot(player.vx, player.vy);
    const flick = 0.72 + Math.random() * 0.55;
    const flameLen = (9 + player.thrust * 18 + (speed / player.maxSpeed) * 13) * flick;
    const blink = player.invuln > 0
      ? 0.42 + 0.58 * Math.abs(Math.sin(renderTime * 11))
      : 1;

    drawGlow(glows.cyan, player.x, player.y, 34, 0.3 * blink);
    drawGlow(glows.violet, player.x, player.y, 52, 0.14 * blink);

    ctx.save();
    ctx.globalAlpha = blink;
    ctx.translate(player.x, player.y);
    ctx.rotate(player.angle);

    // engine flame
    ctx.globalCompositeOperation = 'lighter';
    const fg = ctx.createLinearGradient(0, 10, 0, 12 + flameLen);
    fg.addColorStop(0, 'rgba(200,250,255,0.95)');
    fg.addColorStop(0.35, 'rgba(94,200,255,0.72)');
    fg.addColorStop(1, 'rgba(90,60,255,0)');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(-4.6, 11);
    ctx.quadraticCurveTo(0, 12 + flameLen, 4.6, 11);
    ctx.closePath();
    ctx.fill();

    const fg2 = ctx.createLinearGradient(0, 11, 0, 11 + flameLen * 0.55);
    fg2.addColorStop(0, 'rgba(255,255,255,0.9)');
    fg2.addColorStop(1, 'rgba(120,230,255,0)');
    ctx.fillStyle = fg2;
    ctx.beginPath();
    ctx.moveTo(-2.2, 11);
    ctx.quadraticCurveTo(0, 11 + flameLen * 0.6, 2.2, 11);
    ctx.closePath();
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';

    // hull
    const hull = ctx.createLinearGradient(0, -20, 0, 16);
    hull.addColorStop(0, '#eafcff');
    hull.addColorStop(0.34, '#74dcff');
    hull.addColorStop(0.72, '#2b6dff');
    hull.addColorStop(1, '#15276e');
    shipHullPath();
    ctx.fillStyle = hull;
    ctx.fill();
    ctx.strokeStyle = 'rgba(160,245,255,0.92)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // spine + wing accents
    ctx.strokeStyle = 'rgba(255,255,255,0.42)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, -14);
    ctx.lineTo(0, 7);
    ctx.moveTo(7, -1);
    ctx.lineTo(13, 8);
    ctx.moveTo(-7, -1);
    ctx.lineTo(-13, 8);
    ctx.stroke();

    // wing tip lights
    ctx.fillStyle = '#ff7ae0';
    ctx.beginPath();
    ctx.arc(15, 7.5, 1.5, 0, TAU);
    ctx.arc(-15, 7.5, 1.5, 0, TAU);
    ctx.fill();

    // cockpit
    ctx.fillStyle = 'rgba(210,252,255,0.96)';
    ctx.beginPath();
    ctx.ellipse(0, -6, 2.6, 5.6, 0, 0, TAU);
    ctx.fill();

    // engine ports
    ctx.fillStyle = 'rgba(140,240,255,0.9)';
    ctx.beginPath();
    ctx.arc(-2.6, 12, 1.3, 0, TAU);
    ctx.arc(2.6, 12, 1.3, 0, TAU);
    ctx.fill();

    ctx.restore();

    if (player.invuln > 0.05) {
      ctx.save();
      ctx.translate(player.x, player.y);
      ctx.rotate(renderTime * 1.7);
      ctx.strokeStyle = `rgba(94,231,255,${0.28 + 0.26 * Math.sin(renderTime * 6)})`;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([7, 9]);
      ctx.beginPath();
      ctx.arc(0, 0, 23, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawParticles() {
    if (!particles.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of particles) {
      const t = clamp(p.life / p.maxLife, 0, 1);
      const alpha = t * 0.9;
      ctx.fillStyle = `rgba(${p.rgb},${alpha})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.55 + t * 0.6), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawShocks() {
    for (const s of shocks) {
      const t = clamp(s.life / s.maxLife, 0, 1);
      const r = s.maxR * (1 - t * t * 0.7);
      ctx.strokeStyle = `rgba(${s.rgb},${t * 0.5})`;
      ctx.lineWidth = 0.6 + t * s.width;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, TAU);
      ctx.stroke();
    }
  }

  function drawFloaters() {
    for (const f of floaters) {
      const t = clamp(f.life / f.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = t;
      ctx.font = `700 ${f.big ? 22 : 17}px Orbitron, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = `rgba(${f.rgb},1)`;
      ctx.shadowColor = `rgba(${f.rgb},0.9)`;
      ctx.shadowBlur = 14;
      ctx.fillText(f.text, f.x, f.y);
      ctx.restore();
    }
  }

  function drawJoystick() {
    const dx = pointer.x - pointer.bx;
    const dy = pointer.y - pointer.by;
    const len = Math.hypot(dx, dy) || 1;
    const mag = Math.min(len, STICK_RADIUS) / len;
    const kx = pointer.bx + dx * mag;
    const ky = pointer.by + dy * mag;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = 'rgba(94,231,255,0.28)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(pointer.bx, pointer.by, STICK_RADIUS, 0, TAU);
    ctx.stroke();

    ctx.fillStyle = 'rgba(94,231,255,0.1)';
    ctx.beginPath();
    ctx.arc(kx, ky, 22, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(160,245,255,0.6)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  function render() {
    const { w, h, dpr } = view;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (view.bg) ctx.drawImage(view.bg, 0, 0, w, h);
    else {
      ctx.fillStyle = '#03000c';
      ctx.fillRect(0, 0, w, h);
    }

    let ox = 0, oy = 0;
    if (state.shake > 0.1) {
      ox = rand(-1, 1) * state.shake;
      oy = rand(-1, 1) * state.shake;
    }

    ctx.save();
    ctx.translate(ox, oy);

    for (const p of planets) {
      ctx.globalAlpha = p.alpha;
      ctx.drawImage(p.sprite, p.x - p.size, p.y - p.size, p.size * 2, p.size * 2);
    }
    ctx.globalAlpha = 1;

    drawStars();
    drawShootingStars();
    drawCrystals();
    drawAsteroids();
    drawShip();
    drawParticles();
    drawShocks();
    drawFloaters();

    ctx.restore();

    if (pointer.active && pointer.mode === 'stick' && state.phase === 'playing') {
      drawJoystick();
    }
  }

  /* ---------------- HUD ---------------- */
  function buildLives() {
    els.lives.innerHTML = '';
    for (let i = 0; i < START_LIVES; i++) {
      const span = document.createElement('span');
      span.className = 'life';
      span.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.4 19.2 20l-7.2-3.7L4.8 20z"/></svg>';
      els.lives.appendChild(span);
    }
  }

  function updateLives(animate) {
    const nodes = els.lives.children;
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].classList.toggle('lost', i >= state.lives);
    }
    els.lives.setAttribute('aria-label', `${state.lives} ${state.lives === 1 ? 'life' : 'lives'} remaining`);
    if (animate && nodes[state.lives]) {
      const node = nodes[state.lives];
      node.classList.remove('pop');
      void node.offsetWidth;
      node.classList.add('pop');
    }
  }

  function updateScore(bump) {
    els.scoreValue.textContent = String(state.score);
    if (bump) {
      els.scoreValue.classList.remove('bump');
      void els.scoreValue.offsetWidth;
      els.scoreValue.classList.add('bump');
    }
  }

  function updateTimerUI(force) {
    const secs = Math.ceil(Math.max(0, state.remaining));
    if (force || secs !== state.lastSecond) {
      els.timeValue.textContent = String(secs).padStart(2, '0');
      state.lastSecond = secs;
    }
    const frac = clamp(state.remaining / GAME_DURATION, 0, 1);
    els.ringProgress.style.strokeDashoffset = String(RING_C * (1 - frac));
    els.timer.classList.toggle('urgent', state.remaining <= 10 && state.remaining > 0 && state.phase === 'playing');
  }

  function setScreen(screen, active) {
    screen.classList.toggle('is-active', active);
    screen.setAttribute('aria-hidden', active ? 'false' : 'true');
  }

  function hideScreens() {
    setScreen(els.startScreen, false);
    setScreen(els.pauseScreen, false);
    setScreen(els.endScreen, false);
  }

  /* ---------------- input ---------------- */
  const keys = new Set();
  let asteroidTimer = 0.9;
  let crystalTimer = 0.7;

  const pointer = {
    active: false,
    id: null,
    x: 0,
    y: 0,
    bx: 0,
    by: 0,
    mode: 'follow',
  };

  const KEY_MAP = {
    ArrowLeft: 'left', KeyA: 'left',
    ArrowRight: 'right', KeyD: 'right',
    ArrowUp: 'up', KeyW: 'up',
    ArrowDown: 'down', KeyS: 'down',
  };

  function handlePrimary() {
    if (state.phase === 'menu' || state.phase === 'over') startGame();
    else if (state.phase === 'paused') resumeGame();
  }

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' || e.code === 'Enter') {
      if (!e.repeat) handlePrimary();
      if (e.code === 'Space') e.preventDefault();
      return;
    }
    if (e.code === 'KeyP' || e.code === 'Escape') {
      e.preventDefault();
      togglePause();
      return;
    }
    if (e.code === 'KeyM') {
      if (!e.repeat) toggleMute();
      return;
    }
    const mapped = KEY_MAP[e.code];
    if (mapped) {
      keys.add(mapped);
      e.preventDefault();
    }
  });

  window.addEventListener('keyup', (e) => {
    const mapped = KEY_MAP[e.code];
    if (mapped) keys.delete(mapped);
  });

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  function localPoint(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (state.phase !== 'playing') return;
    const pt = localPoint(e);
    pointer.active = true;
    pointer.id = e.pointerId;
    pointer.x = pt.x;
    pointer.y = pt.y;
    pointer.bx = pt.x;
    pointer.by = pt.y;
    pointer.mode = e.pointerType === 'touch' ? 'stick' : 'follow';
    if (canvas.setPointerCapture) {
      try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    e.preventDefault();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!pointer.active || e.pointerId !== pointer.id) return;
    const pt = localPoint(e);
    pointer.x = pt.x;
    pointer.y = pt.y;
  });

  function releasePointer(e) {
    if (pointer.id !== null && e.pointerId !== pointer.id) return;
    pointer.active = false;
    pointer.id = null;
  }

  canvas.addEventListener('pointerup', releasePointer);
  canvas.addEventListener('pointercancel', releasePointer);

  /* ---------------- game flow ---------------- */
  function resetGame() {
    state.phase = 'playing';
    state.win = false;
    state.time = 0;
    state.remaining = GAME_DURATION;
    state.score = 0;
    state.lives = START_LIVES;
    state.shake = 0;
    state.endTimer = 0;
    state.lastSecond = -1;
    state.newRecord = false;

    asteroids.length = 0;
    crystals.length = 0;
    particles.length = 0;
    shocks.length = 0;
    floaters.length = 0;

    player.x = view.w / 2;
    player.y = view.h * 0.72;
    player.vx = 0;
    player.vy = 0;
    player.angle = 0;
    player.invuln = 1;
    player.thrust = 0;
    player.emit = 0;
    player.alive = true;

    asteroidTimer = 0.9;
    crystalTimer = 0.7;

    pointer.active = false;
    pointer.id = null;
    keys.clear();

    els.hud.classList.add('is-visible');
    els.pauseBtn.classList.remove('is-paused');
    els.pauseBtn.setAttribute('aria-label', 'Pause game');
    els.endScreen.classList.remove('is-win', 'is-lose');
    els.recordBadge.hidden = true;

    updateLives(false);
    updateScore(false);
    updateTimerUI(true);
    hideScreens();
  }

  function startGame() {
    if (state.phase === 'playing' || state.phase === 'paused' ||
        state.phase === 'dying' || state.phase === 'victory') return;
    AudioFX.init();
    AudioFX.launch();
    resetGame();
  }

  function requestRestart() {
    if (state.phase === 'paused') state.phase = 'menu';
    startGame();
  }

  function pauseGame() {
    if (state.phase !== 'playing') return;
    state.phase = 'paused';
    state.shake = 0;
    pointer.active = false;
    pointer.id = null;
    keys.clear();
    els.pauseBtn.classList.add('is-paused');
    els.pauseBtn.setAttribute('aria-label', 'Resume game');
    els.timer.classList.remove('urgent');
    setScreen(els.pauseScreen, true);
    AudioFX.blip();
  }

  function resumeGame() {
    if (state.phase !== 'paused') return;
    state.phase = 'playing';
    els.pauseBtn.classList.remove('is-paused');
    els.pauseBtn.setAttribute('aria-label', 'Pause game');
    setScreen(els.pauseScreen, false);
    lastFrame = performance.now();
    AudioFX.blip();
  }

  function togglePause() {
    if (state.phase === 'playing') pauseGame();
    else if (state.phase === 'paused') resumeGame();
  }

  function toggleMute() {
    settings.muted = !settings.muted;
    AudioFX.setMuted(settings.muted);
    els.muteBtn.classList.toggle('is-muted', settings.muted);
    els.muteBtn.setAttribute('aria-label', settings.muted ? 'Unmute sound' : 'Mute sound');
    persist();
    if (!settings.muted) AudioFX.blip();
  }

  function showEnd(win) {
    if (state.phase !== 'dying' && state.phase !== 'victory') return;
    state.phase = 'over';
    state.win = win;
    state.newRecord = false;

    const survived = win ? GAME_DURATION : Math.min(state.time, GAME_DURATION);
    state.remaining = win ? 0 : Math.max(0, GAME_DURATION - state.time);

    if (state.score > settings.best) {
      settings.best = state.score;
      state.best = settings.best;
      state.newRecord = true;
      persist();
    }

    els.endKicker.textContent = win ? 'Sector 07 · Secured' : 'Run Terminated';
    els.endTitle.textContent = win ? 'You Survived' : 'Ship Destroyed';
    els.endSub.textContent = win
      ? 'Forty-five seconds in the field. The sector is clear.'
      : 'The field claims another pilot. Try again?';
    els.finalScore.textContent = String(state.score);
    els.finalTime.textContent = survived.toFixed(1) + 's';
    els.finalBest.textContent = String(settings.best);
    els.bestValue.textContent = String(settings.best);
    els.startBest.textContent = String(settings.best);
    els.recordBadge.hidden = !state.newRecord;

    els.endScreen.classList.toggle('is-win', win);
    els.endScreen.classList.toggle('is-lose', !win);
    els.timer.classList.remove('urgent');
    els.pauseBtn.classList.remove('is-paused');
    els.pauseBtn.setAttribute('aria-label', 'Pause game');

    updateTimerUI(true);
    setScreen(els.endScreen, true);

    if (!win) AudioFX.lose();

    window.setTimeout(() => {
      if (state.phase === 'over') {
        try { els.replayBtn.focus({ preventScroll: true }); } catch { /* ignore */ }
      }
    }, 250);
  }

  function showMenu() {
    state.phase = 'menu';
    state.win = false;
    state.time = 0;
    state.remaining = GAME_DURATION;
    state.score = 0;
    state.lives = START_LIVES;
    state.shake = 0;
    state.endTimer = 0;
    state.lastSecond = -1;
    state.newRecord = false;

    asteroids.length = 0;
    crystals.length = 0;
    particles.length = 0;
    shocks.length = 0;
    floaters.length = 0;

    player.x = view.w / 2;
    player.y = view.h * 0.72;
    player.vx = 0;
    player.vy = 0;
    player.angle = 0;
    player.invuln = 0;
    player.alive = true;

    pointer.active = false;
    pointer.id = null;
    keys.clear();

    els.hud.classList.remove('is-visible');
    els.pauseBtn.classList.remove('is-paused');
    els.recordBadge.hidden = true;
    els.endScreen.classList.remove('is-win', 'is-lose');
    els.bestValue.textContent = String(settings.best);
    els.startBest.textContent = String(settings.best);

    updateLives(false);
    updateScore(false);
    updateTimerUI(true);
    hideScreens();
    setScreen(els.startScreen, true);
  }

  /* ---------------- wiring ---------------- */
  els.startBtn.addEventListener('click', startGame);
  els.replayBtn.addEventListener('click', startGame);
  els.resumeBtn.addEventListener('click', resumeGame);
  els.restartBtn.addEventListener('click', requestRestart);
  els.menuBtn.addEventListener('click', showMenu);
  els.pauseBtn.addEventListener('click', togglePause);
  els.muteBtn.addEventListener('click', toggleMute);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.phase === 'playing') pauseGame();
  });

  window.addEventListener('blur', () => {
    if (state.phase === 'playing') pauseGame();
  });

  window.addEventListener('resize', () => resize());
  window.addEventListener('orientationchange', () => {
    window.setTimeout(resize, 160);
  });

  /* ---------------- resize & loop ---------------- */
  function resize() {
    const oldW = view.w;
    const oldH = view.h;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelBudget = 7000000;
    if (w * h * dpr * dpr > pixelBudget) {
      dpr = Math.max(1, Math.sqrt(pixelBudget / (w * h)));
    }

    view.w = w;
    view.h = h;
    view.dpr = dpr;

    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    buildBackground();
    initPlanets();
    initStars(oldW, oldH);

    player.x = clamp(player.x, 24, w - 24);
    player.y = clamp(player.y, 96, h - 24);
  }

  let lastFrame = performance.now();

  function update(dt) {
    if (state.phase === 'paused') return;

    renderTime += dt;
    updatePlanets(dt);
    updateStars(dt);
    updateShootingStars(dt);

    if (state.phase === 'playing') {
      updatePlay(dt);
    } else if (state.phase === 'dying' || state.phase === 'victory') {
      updateEndSequence(dt);
    }

    updateParticles(dt);
    updateShocks(dt);
    updateFloaters(dt);
    state.shake = Math.max(0, state.shake - dt * 55);
  }

  function loop(ts) {
    let dt = (ts - lastFrame) / 1000;
    lastFrame = ts;
    if (!Number.isFinite(dt) || dt < 0) dt = 0;
    dt = Math.min(dt, 0.05);

    update(dt);
    render();
    requestAnimationFrame(loop);
  }

  buildLives();
  resize();
  showMenu();
  requestAnimationFrame(loop);
})();
