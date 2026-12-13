/* Animated water background.
 * Intro: each screen-height of scrolling is one water type (and one correction filter).
 * Editor: the background follows the filter that is selected.
 * API: window.Ocean.follow(presetKey), window.Ocean.scroll(), window.Ocean.ZONES
 * Fires a window 'oceanzone' event ({detail: {key, index}}) when the intro zone changes. */
(() => {
  'use strict';
  const cv = document.getElementById('ocean');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const TAU = Math.PI * 2;

  const ZONES = [
    { key: 'gentle',   top: '#3aa7cc', bot: '#11698f', rays: 1.0 },
    { key: 'tropical', top: '#1eb3b0', bot: '#0a6a7a', rays: 0.8 },
    { key: 'blue',     top: '#1667aa', bot: '#06305c', rays: 0.45 },
    { key: 'green',    top: '#4c8653', bot: '#143822', rays: 0.35 },
    { key: 'murky',    top: '#6c6743', bot: '#27240f', rays: 0.08 },
    { key: 'deep',     top: '#0a2a55', bot: '#020916', rays: 0 },
  ];
  const ALIAS = { auto: 'blue' };
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  ZONES.forEach((z) => { z.topC = hex(z.top); z.botC = hex(z.bot); });

  let W = 0, H = 0, dpr = 1, U = 1;
  let pos = 0, target = 0, t = 0, last = performance.now(), raf = 0;
  let mode = 'scroll', zoneIdx = -1;
  let fish = [], snow = [], weeds = [];

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (x) => x * x * (3 - 2 * x);
  const near = (i, s = 0.8) => smooth(clamp(1 - Math.abs(pos - i) / s, 0, 1));
  function mixAt(field) {
    const i = clamp(Math.floor(pos), 0, ZONES.length - 1), j = Math.min(i + 1, ZONES.length - 1);
    const k = smooth(clamp(pos - i, 0, 1));
    const a = ZONES[i][field], b = ZONES[j][field];
    if (typeof a === 'number') return a + (b - a) * k;
    return `rgb(${a.map((v, n) => Math.round(v + (b[n] - v) * k)).join(',')})`;
  }
  const lane = (speed, offset, margin) => {
    const span = W + 2 * margin;
    return (((t * speed + offset) % span) + span) % span - margin;
  };

  function seed() {
    let s = 7;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const n = coarse ? 22 : 34;
    fish = Array.from({ length: n * 2 }, (_, i) => ({ school: i < n ? 0 : 1, ox: (rnd() - 0.5) * 2, oy: (rnd() - 0.5) * 2, ph: rnd() * TAU, size: 0.7 + rnd() * 0.6 }));
    snow = Array.from({ length: coarse ? 45 : 80 }, () => ({ x: rnd(), y: rnd(), r: 0.5 + rnd() * 1.6, s: 0.2 + rnd() * 0.8, p: rnd() }));
    const nw = coarse ? 9 : 16;
    weeds = Array.from({ length: nw }, (_, i) => ({ x: (i + rnd() * 0.8) / nw, h: 0.18 + rnd() * 0.3, ph: rnd() * TAU, w: 0.6 + rnd() * 0.8 }));
  }
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2);
    W = window.innerWidth; H = window.innerHeight; U = Math.min(W, H);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    if (!fish.length) seed();
    readScroll();
    if (reduce.matches) { pos = target; draw(); }
  }
  function readScroll() {
    if (mode !== 'scroll') return;
    target = clamp(window.scrollY / Math.max(1, window.innerHeight), 0, ZONES.length - 1);
    const idx = Math.round(target);
    if (idx !== zoneIdx) {
      zoneIdx = idx;
      window.dispatchEvent(new CustomEvent('oceanzone', { detail: { key: ZONES[idx].key, index: idx } }));
    }
  }

  // ---------- creatures (drawn facing +x around 0,0) ----------
  function drawFish(L, wag) {
    ctx.beginPath();
    ctx.ellipse(0, 0, L * 0.5, L * 0.18, 0, 0, TAU);
    ctx.moveTo(-L * 0.42, 0);
    ctx.lineTo(-L * 0.78, -L * 0.2 + wag); ctx.lineTo(-L * 0.7, 0); ctx.lineTo(-L * 0.78, L * 0.2 + wag);
    ctx.closePath(); ctx.fill();
  }
  function drawTurtle(S, ph) {
    const f = Math.sin(ph);
    ctx.fillStyle = '#0b3a3c';
    const flipper = (x, y, len, wid, ang) => {
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      ctx.beginPath(); ctx.ellipse(len * 0.5, 0, len * 0.5, wid, 0, 0, TAU); ctx.fill(); ctx.restore();
    };
    flipper(S * 0.18, -S * 0.26, S * 0.62, S * 0.1, -2.2 + f * 0.6);
    flipper(S * 0.18, S * 0.26, S * 0.62, S * 0.1, 2.2 - f * 0.6);
    flipper(-S * 0.32, -S * 0.2, S * 0.26, S * 0.07, -2.6 - f * 0.25);
    flipper(-S * 0.32, S * 0.2, S * 0.26, S * 0.07, 2.6 + f * 0.25);
    ctx.beginPath(); ctx.ellipse(S * 0.58, 0, S * 0.14, S * 0.11, 0, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.ellipse(0, 0, S * 0.5, S * 0.38, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(140,190,160,0.32)';
    for (const [x, y, r] of [[0.12, 0, 0.13], [-0.16, 0, 0.12], [0, -0.2, 0.1], [0, 0.2, 0.1], [-0.3, -0.13, 0.07], [-0.3, 0.13, 0.07], [0.3, -0.14, 0.07], [0.3, 0.14, 0.07]]) {
      ctx.beginPath(); ctx.ellipse(x * S, y * S, r * S, r * S * 0.85, 0, 0, TAU); ctx.fill();
    }
  }
  function drawManta(S, ph) {
    const span = 0.82 + 0.18 * Math.sin(ph), tip = S * 0.55 * span;
    ctx.fillStyle = '#06203a';
    ctx.beginPath();
    ctx.moveTo(S * 0.34, -S * 0.07);
    ctx.quadraticCurveTo(S * 0.2, -tip * 0.75, -S * 0.04, -tip);
    ctx.quadraticCurveTo(-S * 0.08, -S * 0.22, -S * 0.3, -S * 0.06);
    ctx.lineTo(-S * 0.3, S * 0.06);
    ctx.quadraticCurveTo(-S * 0.08, S * 0.22, -S * 0.04, tip);
    ctx.quadraticCurveTo(S * 0.2, tip * 0.75, S * 0.34, S * 0.07);
    ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.ellipse(S * 0.38, -S * 0.07, S * 0.07, S * 0.025, 0.3, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.ellipse(S * 0.38, S * 0.07, S * 0.07, S * 0.025, -0.3, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#06203a'; ctx.lineWidth = Math.max(1, S * 0.012); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-S * 0.3, 0);
    ctx.quadraticCurveTo(-S * 0.55, Math.sin(ph * 0.5) * S * 0.05, -S * 0.8, Math.sin(ph * 0.5 + 1) * S * 0.04);
    ctx.stroke();
  }
  function drawBass(L, ph) {
    const wag = Math.sin(ph) * L * 0.04;
    ctx.fillStyle = '#16301c';
    ctx.beginPath(); // dorsal fin
    ctx.moveTo(L * 0.16, -L * 0.15); ctx.lineTo(L * 0.04, -L * 0.28); ctx.lineTo(-L * 0.08, -L * 0.22);
    ctx.lineTo(-L * 0.22, -L * 0.24); ctx.lineTo(-L * 0.3, -L * 0.1); ctx.closePath(); ctx.fill();
    ctx.beginPath(); // body + tail
    ctx.moveTo(L * 0.5, L * 0.02);
    ctx.bezierCurveTo(L * 0.42, -L * 0.17, -L * 0.15, -L * 0.2, -L * 0.36, -L * 0.05);
    ctx.lineTo(-L * 0.52, -L * 0.16 + wag); ctx.quadraticCurveTo(-L * 0.47, wag * 0.5, -L * 0.52, L * 0.16 + wag);
    ctx.lineTo(-L * 0.36, L * 0.05);
    ctx.bezierCurveTo(-L * 0.15, L * 0.17, L * 0.36, L * 0.16, L * 0.5, L * 0.02);
    ctx.fill();
    ctx.beginPath(); ctx.moveTo(L * 0.05, L * 0.12); ctx.lineTo(-L * 0.02, L * 0.24); ctx.lineTo(-L * 0.12, L * 0.13); ctx.fill(); // pelvic fin
    ctx.fillStyle = 'rgba(160,200,150,0.35)';
    ctx.beginPath(); ctx.arc(L * 0.38, -L * 0.03, L * 0.022, 0, TAU); ctx.fill();
  }
  function drawCatfish(L, ph) {
    const wag = Math.sin(ph) * L * 0.035;
    ctx.fillStyle = '#211c0c';
    ctx.beginPath();
    ctx.moveTo(L * 0.5, 0);
    ctx.bezierCurveTo(L * 0.46, -L * 0.1, L * 0.2, -L * 0.11, -L * 0.1, -L * 0.07);
    ctx.lineTo(-L * 0.42, -L * 0.03);
    ctx.lineTo(-L * 0.55, -L * 0.1 + wag); ctx.quadraticCurveTo(-L * 0.5, wag * 0.4, -L * 0.55, L * 0.1 + wag);
    ctx.lineTo(-L * 0.42, L * 0.03);
    ctx.bezierCurveTo(-L * 0.1, L * 0.08, L * 0.3, L * 0.1, L * 0.5, 0);
    ctx.fill();
    ctx.beginPath(); ctx.moveTo(L * 0.18, -L * 0.09); ctx.lineTo(L * 0.1, -L * 0.18); ctx.lineTo(L * 0.02, -L * 0.08); ctx.fill();
    ctx.strokeStyle = '#211c0c'; ctx.lineWidth = Math.max(1, L * 0.008); ctx.lineCap = 'round';
    for (const [dy, len, k] of [[-0.02, 0.22, 0], [0.02, 0.2, 1.5], [0.03, 0.12, 3]]) {
      ctx.beginPath(); ctx.moveTo(L * 0.48, L * dy);
      ctx.quadraticCurveTo(L * (0.48 + len * 0.6), L * (dy + 0.04 + Math.sin(ph * 0.7 + k) * 0.03), L * (0.48 + len), L * (dy + 0.1 + Math.sin(ph * 0.6 + k) * 0.04));
      ctx.stroke();
    }
  }
  function drawWhale(L, ph) {
    const beat = Math.sin(ph) * L * 0.035;
    ctx.fillStyle = '#041427';
    ctx.beginPath();
    ctx.moveTo(L * 0.5, 0.01 * L);
    ctx.bezierCurveTo(L * 0.46, -L * 0.1, L * 0.12, -L * 0.13, -L * 0.22, -L * 0.07);
    ctx.bezierCurveTo(-L * 0.34, -L * 0.045, -L * 0.44, -L * 0.02, -L * 0.5, -L * 0.005 + beat * 0.3);
    ctx.lineTo(-L * 0.6, -L * 0.075 + beat);
    ctx.quadraticCurveTo(-L * 0.565, beat * 0.6, -L * 0.6, L * 0.07 + beat);
    ctx.lineTo(-L * 0.5, L * 0.012 + beat * 0.3);
    ctx.bezierCurveTo(-L * 0.32, L * 0.05, L * 0.06, L * 0.135, L * 0.4, L * 0.085);
    ctx.quadraticCurveTo(L * 0.5, L * 0.06, L * 0.5, 0.01 * L);
    ctx.closePath(); ctx.fill();
    const sway = Math.sin(ph * 0.7) * L * 0.02;
    ctx.beginPath();
    ctx.moveTo(L * 0.24, L * 0.07);
    ctx.quadraticCurveTo(L * 0.12, L * 0.2 + sway, -L * 0.06, L * 0.25 + sway);
    ctx.quadraticCurveTo(L * 0.1, L * 0.14, L * 0.16, L * 0.09);
    ctx.closePath(); ctx.fill();
  }
  function drawJelly(R, ph, hue) {
    const pulse = 1 + 0.12 * Math.sin(ph);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 2.6);
    glow.addColorStop(0, `hsla(${hue},90%,70%,0.35)`); glow.addColorStop(1, `hsla(${hue},90%,60%,0)`);
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(0, 0, R * 2.6, 0, TAU); ctx.fill();
    ctx.strokeStyle = `hsla(${hue},90%,75%,0.55)`; ctx.lineWidth = Math.max(1, R * 0.06); ctx.lineCap = 'round';
    for (let i = 0; i < 5; i++) {
      const x0 = (i - 2) * R * 0.32;
      ctx.beginPath(); ctx.moveTo(x0, 0);
      for (let k = 1; k <= 6; k++) ctx.lineTo(x0 + Math.sin(ph * 0.8 + k * 0.9 + i) * R * 0.15, k * R * 0.45);
      ctx.stroke();
    }
    ctx.fillStyle = `hsla(${hue},90%,78%,0.75)`;
    ctx.beginPath(); ctx.ellipse(0, 0, R * pulse, R * (1.1 - 0.1 * pulse), 0, Math.PI, TAU);
    ctx.quadraticCurveTo(0, R * 0.25, -R * pulse, 0); ctx.fill();
  }

  // ---------- frame ----------
  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, mixAt('topC')); g.addColorStop(1, mixAt('botC'));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const cy = H * (W > H ? 0.55 : 0.46);   // creatures swim in the open band between headline and card

    const rayA = mixAt('rays') * 0.12;
    if (rayA > 0.005) {
      for (let i = 0; i < 6; i++) {
        const x = W * (i + 0.5) / 6 + Math.sin(t * 0.15 + i * 1.7) * W * 0.06;
        const w = W * (0.03 + 0.02 * Math.sin(i * 2.3));
        const rg = ctx.createLinearGradient(0, 0, 0, H * 0.9);
        rg.addColorStop(0, `rgba(230,252,255,${rayA * (0.7 + 0.3 * Math.sin(t * 0.4 + i))})`);
        rg.addColorStop(1, 'rgba(230,252,255,0)');
        ctx.fillStyle = rg; ctx.beginPath();
        ctx.moveTo(x - w / 2, 0); ctx.lineTo(x + w / 2, 0);
        ctx.lineTo(x + w * 2.2 + W * 0.12, H * 0.9); ctx.lineTo(x + w * 0.2 + W * 0.12, H * 0.9);
        ctx.fill();
      }
    }

    // Particles; thicker in murky water
    const murk = near(4);
    ctx.fillStyle = murk > 0.3 ? 'rgba(220,210,170,0.6)' : 'rgba(220,240,255,0.5)';
    for (const p of snow) {
      const y = ((p.y * H - t * p.s * 12 - pos * H * 0.4 * p.s) % H + H) % H;
      const x = p.x * W + Math.sin(t * 0.3 + p.p * TAU) * 6;
      ctx.globalAlpha = (0.25 + 0.4 * p.s) * (1 + murk * 0.8);
      ctx.beginPath(); ctx.arc(x, y, p.r * (1 + murk), 0, TAU); ctx.fill();
    }

    // 0: snorkel / shallow: two fish schools
    let w = near(0);
    if (w > 0.01) {
      for (let s = 0; s < 2; s++) {
        const spread = Math.min(W, 800) * (s ? 0.16 : 0.22);
        const cx = lane(U * (s ? 0.05 : 0.07), s * W * 0.9, spread * 1.6);
        const yy = (s ? cy - H * 0.08 : cy + H * 0.04) + Math.sin(t * 0.25 + s * 2) * H * 0.04;
        ctx.fillStyle = s ? '#b5e3f2' : '#e6f8fd';
        for (const f of fish) {
          if (f.school !== s) continue;
          const L = U * 0.03 * f.size * (s ? 0.8 : 1);
          const x = cx + f.ox * spread + Math.sin(t * 1.1 + f.ph) * L * 0.8;
          const y = yy + f.oy * spread * 0.4 + Math.cos(t * 0.9 + f.ph) * L * 0.5;
          ctx.globalAlpha = w * (s ? 0.45 : 0.65);
          ctx.save(); ctx.translate(x, y); drawFish(L, Math.sin(t * 9 + f.ph * 3) * L * 0.08); ctx.restore();
        }
      }
    }
    // 1: tropical: sea turtle
    w = near(1);
    if (w > 0.01) {
      const S = U * 0.34;
      ctx.globalAlpha = w * 0.85;
      ctx.save(); ctx.translate(lane(U * 0.05, W * 0.3, S), cy + Math.sin(t * 0.35) * H * 0.03);
      ctx.rotate(Math.sin(t * 0.35 + 1) * 0.08); drawTurtle(S, t * 1.4); ctx.restore();
    }
    // 2: blue ocean: manta ray (right to left)
    w = near(2);
    if (w > 0.01) {
      const S = U * 0.62;
      ctx.globalAlpha = w * 0.85;
      ctx.save(); ctx.translate(W - lane(U * 0.055, W * 0.5, S), cy + Math.sin(t * 0.3) * H * 0.03);
      ctx.scale(-1, 1); ctx.rotate(Math.sin(t * 0.3 + 2) * 0.06); drawManta(S, t * 1.6); ctx.restore();
    }
    // 3: lake / green water: bass and weeds
    w = near(3);
    if (w > 0.01) {
      ctx.globalAlpha = w * 0.75;
      ctx.strokeStyle = '#1f4a22'; ctx.lineCap = 'round';
      for (const wd of weeds) {
        const bx = wd.x * W, len = wd.h * H;
        ctx.lineWidth = Math.max(3, U * 0.012 * wd.w);
        ctx.beginPath(); ctx.moveTo(bx, H + 4);
        ctx.quadraticCurveTo(bx + Math.sin(t * 0.7 + wd.ph) * U * 0.04, H - len * 0.5, bx + Math.sin(t * 0.6 + wd.ph + 1) * U * 0.07, H - len);
        ctx.stroke();
      }
      const L = U * 0.42;
      ctx.globalAlpha = w * 0.85;
      ctx.save(); ctx.translate(lane(U * 0.06, W * 0.1, L), cy + Math.sin(t * 0.4) * H * 0.03);
      drawBass(L, t * 3); ctx.restore();
    }
    // 4: murky: catfish in brown haze
    if (murk > 0.01) {
      const L = U * 0.5;
      ctx.globalAlpha = murk * 0.8;
      ctx.save(); ctx.translate(W - lane(U * 0.045, W * 0.4, L), cy + H * 0.05 + Math.sin(t * 0.3) * H * 0.02);
      ctx.scale(-1, 1); drawCatfish(L, t * 2.5); ctx.restore();
      ctx.globalAlpha = murk * 0.22; ctx.fillStyle = '#6b6440'; ctx.fillRect(0, 0, W, H);
    }
    // 5: deep blue: whale, then glowing jellyfish
    w = near(5);
    if (w > 0.01) {
      const L = Math.max(U * 1.1, W * 0.7);
      ctx.globalAlpha = w * 0.9;
      ctx.save(); ctx.translate(lane(U * 0.04, W * 0.5, L * 0.7), cy + Math.sin(t * 0.2) * H * 0.03);
      ctx.rotate(-0.04 + Math.sin(t * 0.2) * 0.03); drawWhale(L, t * 0.9); ctx.restore();
      ctx.globalCompositeOperation = 'lighter';
      [[0.15, 0.35, 190, 0.04], [0.82, 0.25, 300, 0.03], [0.62, 0.85, 175, 0.035], [0.3, 0.9, 260, 0.025]].forEach(([x, y, hue, r], i) => {
        const R = U * r, span = H + R * 6;
        const yy = ((y * H - t * U * 0.02 * (1 + i * 0.2)) % span + span) % span - R * 3;
        ctx.globalAlpha = w;
        ctx.save(); ctx.translate(x * W + Math.sin(t * 0.4 + i) * U * 0.03, yy); drawJelly(R, t * 2 + i, hue); ctx.restore();
      });
      ctx.globalCompositeOperation = 'source-over';
    }

    ctx.globalAlpha = 1;
    const v = ctx.createRadialGradient(W / 2, H * 0.45, U * 0.2, W / 2, H * 0.5, Math.max(W, H) * 0.8);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,8,16,0.4)');
    ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now; t += dt;
    pos += (target - pos) * Math.min(1, dt * (mode === 'scroll' ? 5 : 2.5));
    draw();
    raf = requestAnimationFrame(frame);
  }
  function start() {
    cancelAnimationFrame(raf);
    if (reduce.matches) { pos = target; draw(); return; }
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  const redrawIfStill = () => { if (reduce.matches) { pos = target; draw(); } };

  window.Ocean = {
    ZONES: ZONES.map((z) => z.key),
    follow(key) {
      mode = 'preset';
      const k = ALIAS[key] || key;
      const i = ZONES.findIndex((z) => z.key === k);
      if (i >= 0) target = i;
      redrawIfStill();
    },
    current() { return ZONES[Math.round(clamp(window.scrollY / Math.max(1, window.innerHeight), 0, ZONES.length - 1))].key; },
    scroll() { mode = 'scroll'; zoneIdx = -1; readScroll(); redrawIfStill(); },
  };

  window.addEventListener('scroll', () => { readScroll(); redrawIfStill(); }, { passive: true });
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelAnimationFrame(raf); else start(); });
  if (reduce.addEventListener) reduce.addEventListener('change', start);
  resize();
  start();
})();
