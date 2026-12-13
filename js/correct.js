/* Undertone color-correction engine.
 * Every correction is reduced to one 3x4 affine color matrix, so applying it to a
 * full-size photo is a single cheap pass over the pixels.
 * Pipeline: rebuild the red channel from green/blue -> per-channel auto levels ->
 * partial gray-world balance -> preset look (contrast, saturation, warmth) ->
 * strength blend -> user fine-tune.
 * Works in the page (window.Correct) and in a Web Worker (self.Correct). */
(function (root) {
  'use strict';

  // mix: [green, blue] weights used to rebuild red (null = detect from the photo)
  // redTarget: how much red to rebuild, relative to the green/blue average
  // maxK: cap on how much green/blue is mixed into red
  // lo/hi: percentiles used for auto levels; maxGain caps noise amplification
  const PRESETS = {
    auto:     { name: 'Auto',        hint: 'Detects the water color for each photo.', swatch: ['#1f78b4', '#1fae8e'],
                mix: null,         redTarget: 0.80, maxK: 1.3, lo: 0.5, hi: 99.5, maxGain: 4.0, balance: 0.5, sat: 1.12, contrast: 1.04, warmth: 0.00 },
    blue:     { name: 'Blue ocean',  hint: 'Open ocean and blue reef water.', swatch: ['#0b5fa5', '#2b8fd6'],
                mix: [0.45, 0.55], redTarget: 0.82, maxK: 1.3, lo: 0.5, hi: 99.5, maxGain: 4.0, balance: 0.55, sat: 1.15, contrast: 1.05, warmth: 0.05 },
    tropical: { name: 'Tropical',    hint: 'Shallow, bright turquoise water.', swatch: ['#11a3b8', '#46d3c5'],
                mix: [0.55, 0.45], redTarget: 0.78, maxK: 1.0, lo: 0.3, hi: 99.7, maxGain: 3.5, balance: 0.5, sat: 1.18, contrast: 1.03, warmth: 0.00 },
    deep:     { name: 'Deep blue',   hint: 'Deeper dives, below about 15 m / 50 ft.', swatch: ['#06275c', '#0f4f9c'],
                mix: [0.30, 0.70], redTarget: 0.90, maxK: 1.8, lo: 1.0, hi: 99.3, maxGain: 5.0, balance: 0.6, sat: 1.22, contrast: 1.08, warmth: 0.08 },
    green:    { name: 'Lake & green', hint: 'Lakes, quarries, rivers and green coastal water.', swatch: ['#2f7d4a', '#6fae4c'],
                mix: [0.85, 0.15], redTarget: 0.82, maxK: 1.4, lo: 0.7, hi: 99.5, maxGain: 4.0, balance: 0.55, sat: 1.10, contrast: 1.06, warmth: 0.02 },
    murky:    { name: 'Murky',       hint: 'Brownish water or low visibility.', swatch: ['#5b5a3a', '#7d7a4e'],
                mix: [0.65, 0.35], redTarget: 0.70, maxK: 0.9, lo: 2.0, hi: 98.5, maxGain: 3.0, balance: 0.45, sat: 1.08, contrast: 1.14, warmth: 0.00 },
    gentle:   { name: 'Snorkel',     hint: 'Snorkeling or near the surface. A light, natural fix.', swatch: ['#5fb6e0', '#a7dcef'],
                mix: null,         redTarget: 0.60, maxK: 0.6, lo: 0.3, hi: 99.8, maxGain: 2.2, balance: 0.35, sat: 1.06, contrast: 1.02, warmth: 0.00 },
  };
  const ORDER = ['auto', 'gentle', 'tropical', 'blue', 'green', 'murky', 'deep'];
  const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // Compose affine matrices: result(x) = A(B(x))
  function mul(A, B) {
    const R = new Array(12);
    for (let i = 0; i < 3; i++) {
      const a0 = A[i * 4], a1 = A[i * 4 + 1], a2 = A[i * 4 + 2];
      for (let j = 0; j < 3; j++) R[i * 4 + j] = a0 * B[j] + a1 * B[4 + j] + a2 * B[8 + j];
      R[i * 4 + 3] = a0 * B[3] + a1 * B[7] + a2 * B[11] + A[i * 4 + 3];
    }
    return R;
  }
  const diag = (r, g, b, or = 0, og = 0, ob = 0) => [r, 0, 0, or, 0, g, 0, og, 0, 0, b, ob];
  const lerp = (A, B, t) => A.map((a, i) => a + (B[i] - a) * t);
  function satM(s) {
    const lr = 0.2126 * (1 - s), lg = 0.7152 * (1 - s), lb = 0.0722 * (1 - s);
    return [lr + s, lg, lb, 0, lr, lg + s, lb, 0, lr, lg, lb + s, 0];
  }
  const contrastM = (c) => { const o = 128 * (1 - c); return diag(c, c, c, o, o, o); };
  const warmthM = (w) => diag(1 + 0.12 * w, 1 + 0.02 * w, 1 - 0.12 * w);

  function percentile(hist, n, p) {
    const target = (n * p) / 100;
    let acc = 0;
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= target) return i; }
    return 255;
  }

  // Photo-specific correction for a preset, measured on a small sample (ImageData-like).
  function analyze(sample, presetKey) {
    const p = PRESETS[presetKey] || PRESETS.auto;
    const d = sample.data;
    let n = 0, mr = 0, mg = 0, mb = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue;
      mr += d[i]; mg += d[i + 1]; mb += d[i + 2]; n++;
    }
    if (!n) return IDENTITY.slice();
    mr /= n; mg /= n; mb /= n;

    let wg, wb;
    if (p.mix) { wg = p.mix[0]; wb = p.mix[1]; }
    else { const ratio = mg / (mg + mb + 1e-6); wg = clamp(0.4 + 2 * (ratio - 0.45), 0.2, 0.9); wb = 1 - wg; }
    const mixMean = wg * mg + wb * mb;
    const k = clamp((p.redTarget * (mg + mb) / 2 - mr) / Math.max(mixMean, 1), 0, p.maxK);
    const rg = k * wg, rb = k * wb;

    const hr = new Uint32Array(256), hg = new Uint32Array(256), hb = new Uint32Array(256);
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue;
      const r = d[i] + rg * d[i + 1] + rb * d[i + 2];
      hr[r > 255 ? 255 : r | 0]++; hg[d[i + 1]]++; hb[d[i + 2]]++;
    }
    const lo = [percentile(hr, n, p.lo), percentile(hg, n, p.lo), percentile(hb, n, p.lo)];
    const hi = [percentile(hr, n, p.hi), percentile(hg, n, p.hi), percentile(hb, n, p.hi)];
    const minRange = 255 / p.maxGain;
    const gains = lo.map((l, i) => 255 / Math.max(hi[i] - l, minRange));

    const mixM = [1, rg, rb, 0, 0, 1, 0, 0, 0, 0, 1, 0];
    const stretchM = diag(gains[0], gains[1], gains[2], -lo[0] * gains[0], -lo[1] * gains[1], -lo[2] * gains[2]);

    // Partial gray-world: nudge channel averages toward each other to remove leftover cast.
    const means = [
      (mr + rg * mg + rb * mb - lo[0]) * gains[0],
      (mg - lo[1]) * gains[1],
      (mb - lo[2]) * gains[2],
    ];
    const avg = (means[0] + means[1] + means[2]) / 3;
    const bal = means.map((m) => clamp(Math.pow(avg / Math.max(m, 1), p.balance), 0.8, 1.3));

    return mul(diag(bal[0], bal[1], bal[2]), mul(stretchM, mixM));
  }

  // settings: { preset, strength 0..100, warmth/brightness/contrast/saturation -100..100 }
  function finish(base, s) {
    const p = PRESETS[s.preset] || PRESETS.auto;
    const look = mul(warmthM(p.warmth), mul(satM(p.sat), mul(contrastM(p.contrast), base)));
    const M = lerp(IDENTITY, look, clamp(s.strength / 100, 0, 1));
    const b = 1 + (s.brightness / 100) * 0.4;
    const user = mul(diag(b, b, b), mul(warmthM(s.warmth / 100),
      mul(satM(1 + (s.saturation / 100) * 0.8), contrastM(1 + (s.contrast / 100) * 0.5))));
    return mul(user, M);
  }

  function buildMatrix(sample, s) { return finish(analyze(sample, s.preset), s); }

  // Apply in place to RGBA bytes (Uint8ClampedArray clamps and rounds for us).
  function apply(d, M) {
    const m0 = M[0], m1 = M[1], m2 = M[2], m3 = M[3], m4 = M[4], m5 = M[5],
      m6 = M[6], m7 = M[7], m8 = M[8], m9 = M[9], m10 = M[10], m11 = M[11];
    for (let i = 0, n = d.length; i < n; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      d[i] = m0 * r + m1 * g + m2 * b + m3;
      d[i + 1] = m4 * r + m5 * g + m6 * b + m7;
      d[i + 2] = m8 * r + m9 * g + m10 * b + m11;
    }
  }

  // Output size: cap by long edge and by total pixels (phone browsers limit canvas area).
  function fitSize(w, h, maxLong, maxPixels) {
    let s = Math.min(1, maxLong / Math.max(w, h), Math.sqrt(maxPixels / (w * h)));
    return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
  }

  root.Correct = { PRESETS, ORDER, IDENTITY, analyze, finish, buildMatrix, apply, fitSize };
})(typeof self !== 'undefined' ? self : this);
