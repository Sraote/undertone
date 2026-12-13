(() => {
  'use strict';
  const C = window.Correct, Z = window.Zip;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  const ua = navigator.userAgent;
  const isMobile = /iPhone|iPad|iPod|Android/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
  const MAX_PIXELS = isMobile ? 16e6 : 40e6;     // iOS Safari caps canvas area near 16.7 MP
  const PREVIEW_LONG = isMobile ? 1400 : 1800;
  const THUMB = 240, SAMPLE = 160, SHARE_CHUNK = 20, ZIP_PART = 1.8e9;
  const DEFAULTS = { preset: 'auto', strength: 100, warmth: 0, brightness: 0, contrast: 0, saturation: 0 };
  const FINE = ['warmth', 'brightness', 'contrast', 'saturation'];

  const state = {
    photos: [], sel: null, nextId: 1,
    global: { ...DEFAULTS },
    out: { format: 'jpeg', size: 'full', custom: 3000, quality: '0.95' },
    processing: false, cancel: false, shareIndex: 0,
  };

  // ---------- persistence ----------
  try {
    const saved = JSON.parse(localStorage.getItem('undertone:v1') || 'null');
    if (saved) { Object.assign(state.global, saved.global || {}); Object.assign(state.out, saved.out || {}); }
    if (!['full', '4096', '2048', '1080', 'custom'].includes(state.out.size)) state.out.size = 'full';
    if (!C.PRESETS[state.global.preset]) state.global.preset = 'auto';
  } catch (_) {}
  const savePrefs = () => { try { localStorage.setItem('undertone:v1', JSON.stringify({ global: state.global, out: state.out })); } catch (_) {} };

  // ---------- helpers ----------
  const fileInput = $('#file-input');
  function toast(msg, ms = 3500) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
  }
  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve({ img, url });
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
  }
  const canvasToBlob = (cv, type, q) => new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('encode'))), type, q));
  function fit(w, h, long) { const s = Math.min(1, long / Math.max(w, h)); return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))]; }
  const FORMATS = {
    jpeg: { label: 'JPEG', mime: 'image/jpeg', ext: 'jpg',  hint: 'Works everywhere. Good quality with small files.' },
    png:  { label: 'PNG', mime: 'image/png',  ext: 'png',  hint: 'No quality loss, but files are about 5 to 10 times bigger.' },
  };
  const fmt0 = () => FORMATS[state.out.format] || FORMATS.jpeg;
  function outName(photo) {
    const base = photo.file.name.replace(/\.[^.]+$/, '') || 'photo';
    return `${base}-fixed.${fmt0().ext}`;
  }
  function maxLongEdge() {
    const o = state.out;
    if (o.size === 'full') return Infinity;
    if (o.size === 'custom') return clampInt(o.custom, 256, 12000);
    return +o.size;
  }
  const clampInt = (v, a, b) => Math.min(b, Math.max(a, Math.round(+v || 0)));
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  const canShareFiles = (() => {
    try { return isMobile && !!navigator.canShare && navigator.canShare({ files: [new File([new Blob(['x'], { type: 'image/jpeg' })], 'x.jpg', { type: 'image/jpeg' })] }); }
    catch (_) { return false; }
  })();
  const settingsOf = (p) => (p && p.override) || state.global;
  const editing = () => settingsOf(state.sel);

  function matrixFor(p) {
    const s = settingsOf(p);
    if (!p._an || p._an.preset !== s.preset) p._an = { preset: s.preset, base: C.analyze(p.sample, s.preset) };
    return C.finish(p._an.base, s);
  }

  // ---------- adding photos ----------
  const isImage = (f) => (f.type && f.type.startsWith('image/')) || /\.(jpe?g|png|webp|heic|heif|avif|gif|bmp|tiff?)$/i.test(f.name);
  const prepQueue = [];
  let preparing = 0;

  function addFiles(list) {
    const files = Array.from(list || []).filter(isImage);
    if (!files.length) { if (list && list.length) toast('Those files are not photos.'); return; }
    if (!state.photos.length && !$('#intro').hidden) {
      state.global.preset = state.introPreset || (window.Ocean ? Ocean.current() : 'auto');
      state.introPreset = null;
      savePrefs();
    }
    for (const file of files) {
      const p = { id: state.nextId++, file, status: 'loading', override: null, result: null, ver: 0 };
      p.ready = new Promise((r) => (p._resolve = r));
      state.photos.push(p);
      p.el = makeTile(p);
      $('#grid').appendChild(p.el);
      prepQueue.push(p);
    }
    if (!$('#intro').hidden) {
      $('#intro').hidden = true;
      document.documentElement.classList.remove('snap');
      document.body.classList.add('editing');
      window.scrollTo(0, 0);
      syncControls();
    }
    $('#workspace').hidden = false;
    $('#actionbar').hidden = false;
    if (!state.sel) select(state.photos.find((p) => p.status !== 'error'));
    pumpPrep();
    updateCount(); updateActions();
  }

  function pumpPrep() {
    const limit = isMobile ? 1 : 2;
    while (preparing < limit && prepQueue.length) {
      const p = prepQueue.shift();
      if (p.removed) continue;
      preparing++;
      prepare(p).finally(() => { preparing--; pumpPrep(); });
    }
  }

  async function prepare(p) {
    let url;
    try {
      const r = await loadImage(p.file); url = r.url;
      const img = r.img;
      p.w = img.naturalWidth; p.h = img.naturalHeight;
      const [tw, th] = fit(p.w, p.h, THUMB);
      const cv = document.createElement('canvas'); cv.width = tw; cv.height = th;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'medium';
      ctx.drawImage(img, 0, 0, tw, th);
      const [sw, sh] = fit(tw, th, SAMPLE);
      const sc = document.createElement('canvas'); sc.width = sw; sc.height = sh;
      const sctx = sc.getContext('2d', { willReadFrequently: true });
      sctx.drawImage(cv, 0, 0, sw, sh);
      p.sample = sctx.getImageData(0, 0, sw, sh);
      p.thumbUrl = URL.createObjectURL(await canvasToBlob(cv, 'image/jpeg', 0.8));
      p.status = 'ready';
    } catch (e) {
      p.status = 'error';
    } finally {
      if (url) URL.revokeObjectURL(url);
      p._resolve();
      renderTile(p);
      updateActions();
      if (state.sel === p) { loadPreview(p); syncExport(); }
      if (p.status === 'error' && state.sel === p) select(state.photos.find((q) => q.status !== 'error'));
    }
  }

  // ---------- tiles ----------
  function makeTile(p) {
    const el = document.createElement('div');
    el.className = 'tile';
    el.innerHTML = '<button type="button" class="tile-main"></button><button type="button" class="tile-x" aria-label="Remove photo">×</button><span class="badge"></span>';
    el.querySelector('.tile-main').addEventListener('click', () => { if (p.status !== 'error') select(p); });
    el.querySelector('.tile-x').addEventListener('click', (e) => { e.stopPropagation(); removePhoto(p); });
    renderTile(p, el);
    return el;
  }
  function renderTile(p, el = p.el) {
    if (!el) return;
    const main = el.querySelector('.tile-main');
    main.setAttribute('aria-label', p.file.name);
    el.classList.toggle('selected', state.sel === p);
    el.classList.toggle('error', p.status === 'error');
    if (p.status === 'loading') main.innerHTML = '<span class="spinner"></span>';
    else if (p.status === 'error') main.textContent = "Can't open this file";
    else if (!main.querySelector('img')) { main.innerHTML = ''; const img = new Image(); img.alt = ''; img.src = p.thumbUrl; main.appendChild(img); }
    const badge = el.querySelector('.badge');
    badge.innerHTML = (p.result ? '<i class="b-done" title="Fixed">✓</i>' : '') +
      (p.override ? '<i class="b-own" title="Own settings">•</i>' : '') +
      (p.failed ? '<i class="b-err" title="Could not save">!</i>' : '');
  }
  function removePhoto(p) {
    p.removed = true;
    clearResult(p);
    if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl);
    p.el.remove();
    state.photos = state.photos.filter((q) => q !== p);
    if (state.sel === p) { state.sel = null; select(state.photos.find((q) => q.status !== 'error')); }
    if (!state.photos.length) resetAll();
    updateCount(); updateActions();
  }
  function resetAll() {
    state.photos.forEach((p) => { p.removed = true; clearResult(p); if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl); });
    state.photos = []; state.sel = null; prepQueue.length = 0; state.shareIndex = 0;
    $('#grid').innerHTML = '';
    preview.orig = null;
    $('#workspace').hidden = true; $('#actionbar').hidden = true; $('#intro').hidden = false;
    document.documentElement.classList.add('snap');
    document.body.classList.remove('editing');
    window.scrollTo(0, 0);
    if (window.Ocean) Ocean.scroll();
  }
  function updateCount() { $('#count').textContent = state.photos.length ? `(${state.photos.length})` : ''; syncScope(); }

  // ---------- selection + preview ----------
  const preview = { orig: null, buf: null, token: 0, raf: 0 };
  const beforeCv = $('#before-canvas'), afterCv = $('#after-canvas'), stage = $('#stage');
  const beforeCtx = beforeCv.getContext('2d', { willReadFrequently: true });
  const afterCtx = afterCv.getContext('2d');

  function select(p) {
    const prev = state.sel;
    state.sel = p || null;
    if (prev) renderTile(prev);
    if (!p) return;
    renderTile(p);
    $('#photo-name').textContent = p.file.name;
    syncControls();
    loadPreview(p);
  }

  async function loadPreview(p) {
    const token = ++preview.token;
    $('#stage-msg').hidden = false;
    await p.ready;
    if (token !== preview.token || p.status !== 'ready') return;
    let url;
    try {
      const r = await loadImage(p.file); url = r.url;
      if (token !== preview.token) return;
      const [w, h] = fit(p.w, p.h, PREVIEW_LONG);
      beforeCv.width = afterCv.width = w; beforeCv.height = afterCv.height = h;
      beforeCtx.imageSmoothingQuality = 'high';
      beforeCtx.drawImage(r.img, 0, 0, w, h);
      preview.orig = beforeCtx.getImageData(0, 0, w, h);
      preview.buf = new ImageData(w, h);
      layoutStage();
      renderPreview();
    } catch (_) {
      toast("Couldn't open that photo.");
    } finally {
      if (url) URL.revokeObjectURL(url);
      if (token === preview.token) $('#stage-msg').hidden = true;
    }
  }

  function renderPreview() {
    const p = state.sel;
    if (!p || !preview.orig || p.status !== 'ready') return;
    preview.buf.data.set(preview.orig.data);
    C.apply(preview.buf.data, matrixFor(p));
    afterCtx.putImageData(preview.buf, 0, 0);
    if (typeof scheduleTotal === 'function') scheduleTotal();
  }
  const schedulePreview = () => { if (!preview.raf) preview.raf = requestAnimationFrame(() => { preview.raf = 0; renderPreview(); }); };

  function layoutStage() {
    if (!beforeCv.width) return;
    const wrap = $('#stage-wrap');
    const wide = window.matchMedia('(min-width: 900px)').matches;
    const maxW = wrap.clientWidth;
    const maxH = wide ? window.innerHeight - 140 : Math.max(220, window.innerHeight * 0.52);
    const s = Math.min(maxW / beforeCv.width, maxH / beforeCv.height);
    stage.style.width = Math.round(beforeCv.width * s) + 'px';
    stage.style.height = Math.round(beforeCv.height * s) + 'px';
  }
  new ResizeObserver(layoutStage).observe($('#stage-wrap'));
  window.addEventListener('resize', layoutStage);

  // Compare slider: drag sideways across the photo. With compare off, press and hold to peek.
  let compareOn = true, dragging = false;
  function setPos(e) {
    const r = stage.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    stage.style.setProperty('--pos', (x * 100).toFixed(2) + '%');
  }
  stage.addEventListener('pointerdown', (e) => {
    if (compareOn) { dragging = true; setPos(e); }
    else stage.classList.add('peek');
    try { stage.setPointerCapture(e.pointerId); } catch (_) {}
  });
  stage.addEventListener('pointermove', (e) => { if (dragging) setPos(e); });
  const endDrag = () => { dragging = false; stage.classList.remove('peek'); };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  $('#compare-btn').addEventListener('click', () => {
    compareOn = !compareOn;
    $('#compare-btn').setAttribute('aria-pressed', compareOn);
    stage.classList.toggle('no-compare', !compareOn);
    $('#compare-hint').textContent = compareOn ? 'Drag across the photo to compare.' : 'Press and hold the photo to see the original.';
  });

  // ---------- controls ----------
  const presetsEl = $('#presets');
  for (const key of C.ORDER) {
    const pr = C.PRESETS[key];
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'preset'; b.dataset.preset = key;
    b.setAttribute('role', 'radio');
    b.innerHTML = `<span class="sw" style="background:linear-gradient(135deg,${pr.swatch[0]},${pr.swatch[1]})"></span><span>${pr.name}</span>`;
    b.addEventListener('click', () => change('preset', key));
    presetsEl.appendChild(b);
  }
  presetsEl.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const i = C.ORDER.indexOf(editing().preset);
    const n = C.ORDER[(i + (e.key === 'ArrowRight' ? 1 : C.ORDER.length - 1)) % C.ORDER.length];
    change('preset', n);
    presetsEl.querySelector(`[data-preset="${n}"]`).focus();
    e.preventDefault();
  });

  const fmt = (key, v) => (key === 'strength' ? `${v}%` : v > 0 ? `+${v}` : `${v}`);
  function paintRange(input) {
    const min = +input.min, max = +input.max;
    input.style.setProperty('--fill', ((input.value - min) / (max - min)) * 100 + '%');
  }
  function syncControls() {
    const s = editing();
    $$('.preset').forEach((b) => {
      const on = b.dataset.preset === s.preset;
      b.setAttribute('aria-checked', on);
      b.tabIndex = on ? 0 : -1;
    });
    $('#preset-hint').textContent = C.PRESETS[s.preset].hint;
    if (window.Ocean && $('#intro').hidden) Ocean.follow(s.preset);
    const chip = presetsEl.querySelector('[aria-checked="true"]');
    if (chip && presetsEl.scrollWidth > presetsEl.clientWidth) {
      const l = chip.offsetLeft - presetsEl.offsetLeft, r = l + chip.offsetWidth;
      if (l < presetsEl.scrollLeft || r > presetsEl.scrollLeft + presetsEl.clientWidth)
        presetsEl.scrollTo({ left: l - (presetsEl.clientWidth - chip.offsetWidth) / 2, behavior: 'smooth' });
    }
    for (const key of ['strength', ...FINE]) {
      const input = $('#s-' + key);
      input.value = s[key];
      $('#o-' + key).textContent = fmt(key, s[key]);
      paintRange(input);
    }
    syncScope();
    syncExport();
  }

  // With several photos, edits go to the selected photo only. It gets its own copy of the
  // shared settings the first time it is changed. With one photo, edit the shared settings.
  function editTarget() {
    const p = state.sel;
    if (p && state.photos.length > 1) {
      if (!p.override) { p.override = { ...state.global }; p._an = null; renderTile(p); }
      return p.override;
    }
    return state.global;
  }
  function syncScope() {
    const many = state.photos.length > 1, p = state.sel;
    $('#scope').hidden = !many;
    if (!many) return;
    const own = !!(p && p.override);
    const anyOwn = state.photos.some((q) => q.override);
    $('#scope-note').innerHTML = own
      ? '<b>This photo has its own settings.</b> Changes only affect this photo.'
      : 'Changes only affect the selected photo. Tap another photo to edit it.';
    $('#apply-all').textContent = `Apply to all ${state.photos.length} photos`;
    $('#apply-all').disabled = !anyOwn;
    $('#use-shared').hidden = !own;
  }

  function change(key, value) {
    if (editing()[key] === value) return;
    const s = editTarget();
    s[key] = value;
    invalidate();
    syncControls();
    schedulePreview();
    if (s === state.global) savePrefs();
  }
  $$('input[type=range][data-key]').forEach((input) => {
    input.addEventListener('input', () => change(input.dataset.key, +input.value));
    input.addEventListener('dblclick', () => change(input.dataset.key, DEFAULTS[input.dataset.key]));
  });
  $('#reset-btn').addEventListener('click', () => {
    const s = editTarget();
    FINE.forEach((k) => (s[k] = 0));
    invalidate(); syncControls(); schedulePreview(); savePrefs();
  });
  // Copy the selected photo's settings to every photo (and to photos added later).
  $('#apply-all').addEventListener('click', () => {
    const p = state.sel; if (!p) return;
    state.global = { ...settingsOf(p) };
    state.photos.forEach((q) => { if (q.override) { q.override = null; renderTile(q); } });
    invalidateAll(); syncControls(); schedulePreview(); savePrefs();
    toast(`Applied to all ${state.photos.length} photos`);
  });
  // Drop this photo's own settings and go back to the shared ones.
  $('#use-shared').addEventListener('click', () => {
    const p = state.sel; if (!p) return;
    p.override = null; clearResult(p); renderTile(p);
    syncControls(); schedulePreview(); updateActions();
  });
  // ---------- export options ----------
  const SIZE_LABEL = { full: 'Original', 4096: 'Large', 2048: 'Medium', 1080: 'Small' };
  function syncExport() {
    const o = state.out, f = fmt0();
    $$('input[name=format]').forEach((r) => (r.checked = FORMATS[r.value] === f));
    $$('input[name=size]').forEach((r) => (r.checked = r.value === o.size));
    $$('input[name=quality]').forEach((r) => (r.checked = r.value === o.quality));
    $('#format-hint').textContent = f.hint;
    $('#quality-opt').hidden = f.ext === 'png';
    $('#custom-size').hidden = o.size !== 'custom';
    if (document.activeElement !== $('#custom-px')) $('#custom-px').value = o.custom;
    const sizeName = o.size === 'custom' ? `${clampInt(o.custom, 256, 12000)} px` : SIZE_LABEL[o.size];
    $('#export-sum').dataset.base = `${f.label} · ${sizeName}`;
    scheduleTotal();
    // Exact output size for the selected photo, including the browser's own limit
    const p = state.sel, info = $('#size-info');
    if (!p || !p.w) { info.textContent = ''; return; }
    const want = C.fitSize(p.w, p.h, maxLongEdge(), Infinity);
    const got = C.fitSize(p.w, p.h, maxLongEdge(), MAX_PIXELS);
    info.innerHTML = `This photo: ${p.w} × ${p.h} → <b>${got.w} × ${got.h}</b>` +
      (got.w < want.w ? `<br><span class="warn">Reduced to fit this ${isMobile ? 'phone' : 'browser'}'s limit of about ${Math.round(MAX_PIXELS / 1e6)} megapixels.</span>` : '');
  }
  // ---------- total file size ----------
  // Exact once photos are fixed; before that, estimated from the selected photo's corrected
  // preview encoded with the chosen format, scaled by every photo's output pixel count.
  const fmtBytes = (b) => b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';
  // Bytes grow a bit slower than pixel count (bigger photos compress better), hence the exponent.
  const FALLBACK_BPP = { jpeg: { '0.95': 0.55, '0.9': 0.4, '0.8': 0.25 }, png: 2.2 };
  const REF_PX = 1.5e6, EXP = 0.85;
  const sampleCache = new Map();
  let totalTimer = 0, totalToken = 0;
  const scheduleTotal = () => { clearTimeout(totalTimer); totalTimer = setTimeout(updateTotal, 250); };
  // Bytes the chosen format needs for a reference-size image, measured on the selected photo's preview.
  async function sampleBytes() {
    const f = fmt0(), q = state.out.quality, p = state.sel;
    const key = `${p && p.id}|${f.ext}|${q}|${p && p.ver}`;
    if (sampleCache.has(key)) return sampleCache.get(key);
    let ref = REF_PX * (f.ext === 'png' ? FALLBACK_BPP.png : FALLBACK_BPP.jpeg[q] || 0.4);
    if (p && preview.orig && afterCv.width > 1) {
      try {
        const blob = await canvasToBlob(afterCv, f.mime, +q);
        ref = blob.size * Math.pow(REF_PX / (afterCv.width * afterCv.height), EXP);
      } catch (_) {}
    }
    sampleCache.set(key, ref);
    return ref;
  }
  async function updateTotal() {
    const token = ++totalToken;
    const ready = state.photos.filter((p) => p.status === 'ready' && p.w);
    const el = $('#size-total'), sum = $('#export-sum');
    if (!ready.length) { el.textContent = ''; sum.textContent = sum.dataset.base || ''; return; }
    const ref = await sampleBytes();
    if (token !== totalToken) return;
    const model = (p) => { const d = C.fitSize(p.w, p.h, maxLongEdge(), MAX_PIXELS); return ref * Math.pow((d.w * d.h) / REF_PX, EXP); };
    let actual = 0, modelDone = 0, modelPending = 0, pendingCount = 0;
    for (const p of ready) {
      if (p.result) { actual += p.result.blob.size; modelDone += model(p); }
      else { modelPending += model(p); pendingCount++; }
    }
    // Once some photos are fixed, correct the estimate for the rest by how far off it was for those.
    const factor = actual && modelDone ? actual / modelDone : 1;
    const total = actual + modelPending * factor;
    const n = ready.length, photos = `${n} photo${n === 1 ? '' : 's'}`;
    if (!pendingCount) el.innerHTML = `Total: <b>${fmtBytes(total)}</b> for ${photos}`;
    else el.innerHTML = `Estimated total: <b>about ${fmtBytes(total)}</b> for ${photos}<br><span class="muted small">The exact size shows after you fix the photos.</span>`;
    sum.textContent = `${sum.dataset.base} · ${pendingCount ? '~' : ''}${fmtBytes(total)}`;
  }

  function setOut(key, value) {
    if (state.out[key] === value) return;
    state.out[key] = value;
    invalidateAll(); syncExport(); savePrefs();
  }
  $$('input[name=format]').forEach((r) => r.addEventListener('change', () => setOut('format', r.value)));
  $$('input[name=size]').forEach((r) => r.addEventListener('change', () => {
    setOut('size', r.value);
    if (r.value === 'custom') $('#custom-px').focus();
  }));
  $$('input[name=quality]').forEach((r) => r.addEventListener('change', () => setOut('quality', r.value)));
  $('#custom-px').addEventListener('change', (e) => { setOut('custom', clampInt(e.target.value, 256, 12000)); e.target.value = state.out.custom; });

  // ---------- results bookkeeping ----------
  function clearResult(p) { p.ver++; p.failed = false; if (p.result) { p.result = null; renderTile(p); } }
  function invalidate() {
    if (state.sel && state.sel.override) clearResult(state.sel);
    else state.photos.forEach((p) => { if (!p.override) clearResult(p); });
    syncScope();
    state.shareIndex = 0;
    updateActions();
  }
  function invalidateAll() { state.photos.forEach(clearResult); state.shareIndex = 0; updateActions(); }

  // ---------- full-size rendering ----------
  const pool = { workers: [], ok: null, jobId: 0 };
  async function initPool() {
    if (pool.ok !== null) return pool.ok;
    try {
      if (typeof OffscreenCanvas === 'undefined' || !('convertToBlob' in OffscreenCanvas.prototype)) throw 0;
      const n = isMobile ? 1 : Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
      const ws = Array.from({ length: n }, () => new Worker('js/worker.js'));
      const oks = await Promise.all(ws.map((w) => new Promise((res) => {
        const t = setTimeout(() => res(false), 4000);
        w.addEventListener('message', function on(e) { if (e.data.type === 'pong') { clearTimeout(t); w.removeEventListener('message', on); res(e.data.ok); } });
        w.addEventListener('error', () => { clearTimeout(t); res(false); });
        w.postMessage({ type: 'ping' });
      })));
      if (!oks.every(Boolean)) { ws.forEach((w) => w.terminate()); throw 0; }
      pool.workers = ws; pool.ok = true;
    } catch (_) { pool.ok = false; }
    return pool.ok;
  }
  function runWorker(w, msg) {
    return new Promise((resolve, reject) => {
      const id = ++pool.jobId;
      const on = (e) => {
        if (e.data.id !== id) return;
        w.removeEventListener('message', on);
        e.data.ok ? resolve(e.data) : reject(new Error(e.data.error));
      };
      w.addEventListener('message', on);
      w.postMessage({ ...msg, id });
    });
  }
  async function renderMain(file, matrix, maxLong, quality, type) {
    const { img, url } = await loadImage(file);
    try {
      const { w, h } = C.fitSize(img.naturalWidth, img.naturalHeight, maxLong, MAX_PIXELS);
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h);
      C.apply(data.data, matrix);
      ctx.putImageData(data, 0, 0);
      const blob = await canvasToBlob(cv, type, quality);
      if (blob.type !== type) throw new Error('format');
      const crc = Z.crc32(new Uint8Array(await blob.arrayBuffer()));
      cv.width = cv.height = 1;
      return { blob, crc, w, h };
    } finally { URL.revokeObjectURL(url); }
  }
  async function renderFull(p, slot) {
    const matrix = matrixFor(p);
    const maxLong = maxLongEdge();
    const quality = +state.out.quality;
    const type = fmt0().mime;
    if (await initPool()) {
      try { return await runWorker(pool.workers[slot % pool.workers.length], { file: p.file, matrix, maxLong, maxPixels: MAX_PIXELS, quality, type }); }
      catch (_) { /* fall back below, e.g. a format the worker can't decode */ }
    }
    return renderMain(p.file, matrix, maxLong, quality, type);
  }

  async function ensureResult(p, slot = 0) {
    if (p.result) return p.result;
    const ver = p.ver;
    const r = await renderFull(p, slot);
    if (p.ver !== ver || p.removed) return null;   // settings changed while rendering
    p.result = { blob: r.blob, crc: r.crc, name: outName(p) };
    p.failed = false;
    renderTile(p);
    return p.result;
  }

  // ---------- batch ----------
  async function processAll() {
    if (state.processing) return;
    await Promise.all(state.photos.map((p) => p.ready));
    const todo = state.photos.filter((p) => p.status === 'ready' && !p.result);
    if (!todo.length) { updateActions(); return; }
    state.processing = true; state.cancel = false;
    const total = todo.length; let done = 0, failed = 0;
    const progress = () => {
      $('#bar').style.width = (done / total) * 100 + '%';
      $('#status').textContent = `Fixing ${Math.min(done + 1, total)} of ${total}…`;
    };
    updateActions(); progress();
    const slots = (await initPool()) ? pool.workers.length : 1;
    const queue = todo.slice();
    await Promise.all(Array.from({ length: slots }, async (_, slot) => {
      while (queue.length && !state.cancel) {
        const p = queue.shift();
        if (p.removed) { done++; continue; }
        try { await ensureResult(p, slot); }
        catch (e) { p.failed = true; failed++; renderTile(p); }
        done++; progress();
      }
    }));
    state.processing = false;
    const ok = state.photos.filter((p) => p.result).length;
    updateActions();
    if (state.cancel) $('#status').textContent = `Stopped. ${ok} photo${ok === 1 ? '' : 's'} fixed so far.`;
    else if (failed) $('#status').textContent = `${failed} photo${failed === 1 ? '' : 's'} couldn't be saved (maybe too large).`;
    if (!state.cancel && ok && !failed) toast(`${ok} photo${ok === 1 ? '' : 's'} ready to save`);
  }

  function updateActions() {
    scheduleTotal();
    const ready = state.photos.filter((p) => p.status === 'ready');
    const loading = state.photos.some((p) => p.status === 'loading');
    const todo = ready.filter((p) => !p.result);
    const done = ready.filter((p) => p.result);
    const proc = state.processing;
    $('#progress').hidden = !proc;
    $('#cancel-btn').hidden = !proc;
    $('#process-btn').hidden = proc || (todo.length === 0 && done.length > 0);
    $('#process-btn').disabled = !todo.length && !loading;
    $('#process-btn').textContent = loading && !todo.length ? 'Loading photos…'
      : done.length ? `Fix ${todo.length} more` : todo.length === 1 ? 'Fix photo' : `Fix all ${todo.length} photos`;
    const showSave = !proc && done.length > 0 && todo.length === 0;
    $('#share-btn').hidden = !(showSave && canShareFiles);
    $('#zip-btn').hidden = !showSave;
    $('#zip-btn').textContent = done.length === 1 ? 'Download' : 'Download ZIP';
    if (showSave && canShareFiles) {
      const n = done.length, s = state.shareIndex;
      $('#share-btn').textContent = n <= SHARE_CHUNK ? 'Save to Photos' : `Save photos ${s + 1}–${Math.min(s + SHARE_CHUNK, n)} of ${n}`;
    }
    if (!proc) {
      const bytes = done.reduce((a, p) => a + p.result.blob.size, 0);
      $('#status').textContent = showSave ? `${done.length} photo${done.length === 1 ? '' : 's'} fixed · ${fmtBytes(bytes)}` + (state.photos.some((p) => p.failed) ? ' (some failed)' : '') : '';
    }
  }

  // ---------- saving ----------
  async function shareFiles(results) {
    const files = results.map((r) => new File([r.blob], r.name, { type: r.blob.type }));
    await navigator.share({ files });
  }
  $('#share-btn').addEventListener('click', async () => {
    const done = state.photos.filter((p) => p.result);
    const chunk = done.slice(state.shareIndex, state.shareIndex + SHARE_CHUNK).map((p) => p.result);
    try {
      await shareFiles(chunk);
      state.shareIndex += chunk.length;
      if (state.shareIndex >= done.length) { state.shareIndex = 0; toast('All photos saved'); }
    } catch (e) {
      if (e.name !== 'AbortError') toast('Saving through the share menu failed. Try Download ZIP instead.');
    }
    updateActions();
  });

  function uniqueNames(results) {
    const seen = new Map();
    return results.map((r) => {
      let name = r.name, n = seen.get(name) || 0;
      seen.set(name, n + 1);
      if (n) name = name.replace(/(\.[a-z]+)$/, `-${n + 1}$1`);
      return { ...r, name };
    });
  }
  $('#zip-btn').addEventListener('click', () => {
    const results = uniqueNames(state.photos.filter((p) => p.result).map((p) => p.result));
    if (results.length === 1) { download(results[0].blob, results[0].name); return; }
    const parts = []; let cur = [], size = 0;
    for (const r of results) {
      if (size + r.blob.size > ZIP_PART && cur.length) { parts.push(cur); cur = []; size = 0; }
      cur.push(r); size += r.blob.size;
    }
    if (cur.length) parts.push(cur);
    const stamp = new Date().toISOString().slice(0, 10);
    parts.forEach((entries, i) => {
      const name = parts.length > 1 ? `undertone-${stamp}-part${i + 1}.zip` : `undertone-${stamp}.zip`;
      setTimeout(() => download(Z.make(entries), name), i * 800);
    });
  });

  $('#save-one').addEventListener('click', async () => {
    const p = state.sel; if (!p || p.status !== 'ready') return;
    const btn = $('#save-one');
    const had = !!p.result;
    btn.disabled = true;
    try {
      const r = await ensureResult(p);
      if (!r) return;
      updateActions();
      if (canShareFiles) {
        try { await shareFiles([r]); }
        catch (e) {
          if (e.name === 'NotAllowedError' && !had) toast('Ready. Tap "Save this one" again.');
          else if (e.name !== 'AbortError') download(r.blob, r.name);
        }
      } else download(r.blob, r.name);
    } catch (_) {
      toast("Couldn't save this photo.");
    } finally { btn.disabled = false; }
  });

  $('#process-btn').addEventListener('click', processAll);
  $('#cancel-btn').addEventListener('click', () => { state.cancel = true; $('#status').textContent = 'Stopping…'; });
  $('#clear-btn').addEventListener('click', () => {
    if (state.photos.length > 1 && !confirm(`Remove all ${state.photos.length} photos?`)) return;
    state.cancel = true; resetAll();
  });

  // ---------- intro: one water type per screen ----------
  const ZONE_INFO = {
    gentle:   ['Snorkel & shallow', 'Near the surface. A light, natural fix.'],
    tropical: ['Tropical water', 'Bright turquoise reefs and shallows.'],
    blue:     ['Blue ocean', 'Open ocean and blue reef dives.'],
    green:    ['Lake & green water', 'Lakes, quarries, rivers and green coasts.'],
    murky:    ['Murky water', 'Brownish water or low visibility.'],
    deep:     ['Deep blue', 'Deeper dives, below about 15 m / 50 ft.'],
  };
  const zoneKeys = window.Ocean ? Ocean.ZONES : Object.keys(ZONE_INFO);
  const dots = $('#zone-dots');
  zoneKeys.forEach((key, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', ZONE_INFO[key][0]);
    b.style.setProperty('--c', C.PRESETS[key].swatch[1]);
    b.addEventListener('click', () => window.scrollTo({ top: i * window.innerHeight, behavior: reduceMotion() ? 'auto' : 'smooth' }));
    dots.appendChild(b);
  });
  function reduceMotion() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  function showZone(key) {
    const [name, hint] = ZONE_INFO[key] || ZONE_INFO.blue;
    const sw = C.PRESETS[key].swatch;
    $('#zone-name').textContent = name;
    $('#zone-hint').textContent = hint;
    $('#zone-sw').style.background = `linear-gradient(135deg, ${sw[0]}, ${sw[1]})`;
    Array.from(dots.children).forEach((d, i) => d.setAttribute('aria-current', zoneKeys[i] === key));
    $('#dive-cue').classList.toggle('done', key !== zoneKeys[0]);
  }
  window.addEventListener('oceanzone', (e) => { if (!$('#intro').hidden) showZone(e.detail.key); });
  showZone(window.Ocean ? Ocean.current() : 'gentle');
  document.documentElement.classList.add('snap');
  $('[data-add-zone]').addEventListener('click', () => { state.introPreset = null; fileInput.click(); });
  $('[data-add-auto]').addEventListener('click', () => { state.introPreset = 'auto'; fileInput.click(); });

  // ---------- file picking + drag and drop ----------
  $$('[data-add]').forEach((b) => b.addEventListener('click', () => fileInput.click()));
  fileInput.addEventListener('change', () => { addFiles(fileInput.files); fileInput.value = ''; });
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging');
    addFiles(e.dataTransfer.files);
  });
  window.addEventListener('paste', (e) => { if (e.clipboardData && e.clipboardData.files.length) addFiles(e.clipboardData.files); });
  window.addEventListener('beforeunload', (e) => { if (state.processing) { e.preventDefault(); e.returnValue = ''; } });

  syncControls();

  // Offline support once installed / revisited.
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  window.__undertone = state; // handy for debugging
})();
