/* Masks and layers of the bone (Mimics' Threshold, Region Grow and Split Mask): the threshold mask can join bones
   that touch (closed teeth, the jaw joint). The surgeon marks each bone in its own colour on a few slices (or on the
   3D model) and the mask is split along the contact surface into Layer A, Layer B, ... One or more layers are the
   planning bone: cuts, resection, screws and the guide are computed from them only. The other layers are never
   deleted; they stay hidden and can be shown as context. Marks are part of the plan and survive a new threshold. */
'use strict';
var xl = s => (window.I18N ? I18N.t(s) : s);
window.Masks = (function () {
  const St = window.Studio; if (!St) return null;
  const { S, fmt, bus } = St, $ = id => document.getElementById(id);
  // up to 8 layers: a trimalleolar ankle has tibia, fibula, talus and three or more fragments (plan M1.7)
  const PALETTE = [0x46c98b, 0x4f8fe6, 0xe0a03a, 0x9b6ad6, 0x2bb0b0, 0xd46a9a, 0xc9a227, 0x7fb3d5], OTHER = 0x9aa5b1, BASE = 100000, MAXL = 8;
  const hex = c => '#' + c.toString(16).padStart(6, '0');
  let layers = defaults(), cur = 1, tool = null, radius = 3, seeds = null, seedRed = null, stroke = null, lastPaint = null;
  // done: the marks the bone on screen was split by. Marks painted after it are a draft until "Ayır" is pressed: they
  // are stored as such, and neither reopening, undo nor a new threshold applies them (Denetim 9 B7)
  let done = null, commit = false;
  let planIdx = new Set([1]), active = false, msg = '', shown = '';
  const ctxOn = new Set(); let ctxLabels = null;
  function defaults() { return [{ name: 'Kemik A', color: PALETTE[0] }, { name: 'Kemik B', color: PALETTE[1] }]; }

  const N = () => S.red ? S.red.nx * S.red.ny * S.red.nz : 0;
  function ensure() { if (!seeds || seedRed !== S.red || seeds.length !== N()) { seeds = new Uint8Array(N()); seedRed = S.red; } }
  const counts = () => { const c = new Array(MAXL + 1).fill(0); if (seeds && seedRed === S.red) for (let v = 0; v < seeds.length; v++) if (seeds[v]) c[seeds[v]]++; return c; };
  const hasSeeds = () => counts().some((x, i) => i && x);
  // a split needs two bones marked: with one label the whole touching mask becomes that one layer (nothing is separated)
  const markedN = () => counts().filter((x, i) => i && x).length;
  const isSplit = l => l >= BASE;

  // ---------- marking: a disc in the slice, a ball on the 3D model ----------
  function stamp(world, axis, erase) {
    ensure();
    const r = S.red, c = G.indexOf(r, world), dim = [r.nx, r.ny, r.nz], rad = r.sp.map(s => Math.ceil(radius / s));
    if (axis != null) rad[axis] = 0;
    const lo = c.map((x, a) => Math.max(0, Math.round(x) - rad[a])), hi = c.map((x, a) => Math.min(dim[a] - 1, Math.round(x) + rad[a]));
    const thr = +$('thr').value - 100; let changed = 0;
    for (let k = lo[2]; k <= hi[2]; k++) for (let j = lo[1]; j <= hi[1]; j++) for (let i = lo[0]; i <= hi[0]; i++) {
      const d = [(i - c[0]) * r.sp[0], (j - c[1]) * r.sp[1], (k - c[2]) * r.sp[2]]; if (axis != null) d[axis] = 0;
      if (d[0] * d[0] + d[1] * d[1] + d[2] * d[2] > radius * radius) continue;
      const v = i + r.nx * (j + r.ny * k);
      if (erase) { if (seeds[v]) { seeds[v] = 0; changed++; } }
      else if (r.hu[v] >= thr && seeds[v] !== cur) { seeds[v] = cur; changed++; }
    }
    return changed;
  }
  function paint(world, axis, first) {
    if (!tool || !S.red) return;
    if (tool === 'pick') { if (first) pickAt(world, false); return; }
    if (first) stroke = { n: 0 };
    if (!stroke) return;
    stroke.n += stamp(world, axis, tool === 'erase'); lastPaint = { p: world, axis };
    if (window.MPR) MPR.redraw();
  }
  function strokeEnd() { stroke = null; lastPaint = null; status(); if (window.MPR) MPR.redraw(); }

  // ---------- region grow by click: the piece under the click becomes the planning bone (Shift adds it) ----------
  async function pickAt(world, add) {
    const r = S.red, c = G.indexOf(r, world).map(Math.round), votes = new Map();
    for (let dk = -2; dk <= 2; dk++) for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      const i = c[0] + di, j = c[1] + dj, k = c[2] + dk;
      if (i < 0 || j < 0 || k < 0 || i >= r.nx || j >= r.ny || k >= r.nz) continue;
      const l = S.labels[i + r.nx * (j + r.ny * k)]; if (l > 0) votes.set(l, (votes.get(l) || 0) + 1);
    }
    if (!votes.size) { msg = 'Tıklanan yerde kemik yok.'; status(); return; }
    let label = [...votes.entries()].sort((a, b) => b[1] - a[1])[0][0];
    if (!S.comps.find(c => c.label === label)) {
      // a small piece outside the list: take it in as its own structure
      let size = 0; for (let v = 0; v < S.labels.length; v++) if (S.labels[v] === label) size++;
      S.comps.push({ label, size, centroid: c });
    }
    if (add) { if (S.selected.has(label) && S.selected.size > 1) S.selected.delete(label); else S.selected.add(label); }
    else S.selected = new Set([label]);
    msg = `${xl('Planlama kemiği:')} ${nameOf(label)}.`;
    await selectionChanged();
  }
  async function selectionChanged() {
    planIdx = new Set([...S.selected].filter(isSplit).map(l => l - BASE));
    if (St.unapproveAll) St.unapproveAll();
    await St.rebuildBone(false);
    renderList(); status(); St.emit('changed');
  }

  // ---------- the split ----------
  const live = () => (seeds && seedRed === S.red && hasSeeds() ? seeds : null);
  // called by Studio.segment() right after the threshold mask is labelled (S.labels holds the plain components)
  function relabel() {
    active = false;
    const seeds = commit ? live() : done && done.red === S.red ? done.seeds : null; commit = false; done = null;
    if (!seeds || !S.labels) return false;
    const r = S.red, base = S.labels, touched = new Set();
    for (let v = 0; v < seeds.length; v++) if (seeds[v] && base[v] > 0) touched.add(base[v]);
    if (!touched.size) { msg = 'İşaretler eşiğin üstündeki kemiğe değmiyor.'; return false; }
    const dom = new Uint8Array(base.length); for (let v = 0; v < base.length; v++) if (base[v] > 0 && touched.has(base[v])) dom[v] = 1;
    const { lab } = G.splitSeeds(r, dom, seeds, +$('thr').value);
    const L = new Int32Array(base), acc = Array.from({ length: MAXL + 1 }, () => [0, 0, 0, 0]);
    for (let k = 0, v = 0; k < r.nz; k++) for (let j = 0; j < r.ny; j++) for (let i = 0; i < r.nx; i++, v++) {
      const s = lab[v]; if (!s) continue;
      L[v] = BASE + s; const a = acc[s]; a[0] += i; a[1] += j; a[2] += k; a[3]++;
    }
    const split = [];
    acc.forEach((a, s) => { if (s && a[3] && layers[s - 1]) split.push({ label: BASE + s, size: a[3], centroid: [a[0] / a[3], a[1] / a[3], a[2] / a[3]] }); });
    if (!split.length) return false;
    const rest = S.comps.filter(c => !touched.has(c.label));
    S.labels = L; S.compsAll = { labels: L, comps: split.concat(rest) }; S.comps = S.compsAll.comps.slice(0, 12);
    S.compNames = {}; split.forEach(c => { S.compNames[c.label] = layers[c.label - BASE - 1].name; });
    rest.forEach((c, i) => { S.compNames[c.label] = `Diğer yapı ${i + 1}`; });
    S.segMethod += ' + katmanlara ayırma';
    let want = [...planIdx].map(i => BASE + i).filter(l => split.find(c => c.label === l));
    if (!want.length) want = [split[0].label];
    S.selected = new Set(want); planIdx = new Set(want.map(l => l - BASE));
    active = true; done = { red: S.red, seeds: seeds.slice() }; msg = `${split.length} katmana ayrıldı.`;
    return true;
  }
  async function run() {
    if (!S.red) return;
    if (!hasSeeds()) { msg = 'Önce kesitlerde ya da 3B modelde her kemiği kendi renginde işaretleyin.'; status(); return; }
    if (markedN() < 2) { msg = 'Ayırmak için en az iki kemiği kendi renginde işaretleyin; şu an yalnız bir etiket işaretli.'; status(); return; }
    if (St.unapproveAll) St.unapproveAll();
    if ($('segMode').value !== 'thr') { $('segMode').value = 'thr'; $('aiBox').hidden = true; $('thrBox').hidden = false; }
    commit = true; await St.segment(false);
    status(); St.emit('changed'); if (window.MPR) MPR.redraw();
  }
  async function clearAll() {
    seeds = null; done = null; msg = 'İşaretler temizlendi.';
    if (active) await St.segment(false); else { status(); if (window.MPR) MPR.redraw(); }
    St.emit('changed');
  }

  // ---------- hidden layers as context in 3D ----------
  const nameOf = l => (S.compNames && S.compNames[l]) || `Yapı ${S.comps.findIndex(c => c.label === l) + 1}`;
  const colorOf = l => isSplit(l) ? (layers[l - BASE - 1] || {}).color || OTHER : OTHER;
  function buildCtx(label) {
    const r = S.red, m = new Uint8Array(S.labels.length);
    let b = [r.nx, r.ny, r.nz, -1, -1, -1];
    for (let k = 0, v = 0; k < r.nz; k++) for (let j = 0; j < r.ny; j++) for (let i = 0; i < r.nx; i++, v++) if (S.labels[v] === label) {
      m[v] = 1; if (i < b[0]) b[0] = i; if (j < b[1]) b[1] = j; if (k < b[2]) b[2] = k; if (i > b[3]) b[3] = i; if (j > b[4]) b[4] = j; if (k > b[5]) b[5] = k;
    }
    if (b[3] < 0) return;
    const bb = [b[0] - 2, b[1] - 2, b[2] - 2, b[3] + 2, b[4] + 2, b[5] + 2].map((x, a) => Math.max(0, Math.min([r.nx, r.ny, r.nz][a % 3] - 1, x)));
    const mat = new THREE.MeshStandardMaterial({ color: colorOf(label), roughness: 0.75, side: THREE.DoubleSide, transparent: true, opacity: 0.45, depthWrite: false });
    const mesh = St.meshFromNets(G.surfaceNets(G.blur(m, r.nx, r.ny, r.nz), r.nx, r.ny, r.nz, 0.5, bb), St.toWorldRed, mat);
    mesh.renderOrder = 2;
    St.setPart('ctx_' + label, nameOf(label) + ' (gizli katman)', mesh, colorOf(label));
  }
  function dropCtx() { Object.keys(St.parts).filter(k => k.startsWith('ctx_')).forEach(k => St.setPart(k, null, null)); }
  async function showCtx(label, on) {
    if (on) ctxOn.add(label); else ctxOn.delete(label);
    const pt = St.parts['ctx_' + label];
    if (on && !pt) { St.busy(true, `${nameOf(label)} ${xl('gösteriliyor…')}`); await St.sleep(); try { buildCtx(label); } finally { St.busy(false); } }
    else if (pt) { pt.visible = on; pt.obj.visible = on; }
    St.renderParts(); St.render(); renderList();
  }
  // after every bone rebuild: labels may have changed; keep the shown context layers, never one that is planning bone
  bus.addEventListener('bone', () => {
    if (ctxLabels !== S.labels) { dropCtx(); ctxLabels = S.labels; [...ctxOn].forEach(l => { if (!S.comps.find(c => c.label === l)) ctxOn.delete(l); }); }
    [...ctxOn].forEach(l => { if (S.selected.has(l)) { ctxOn.delete(l); St.setPart('ctx_' + l, null, null); } else if (!St.parts['ctx_' + l]) buildCtx(l); });
    St.renderParts(); renderList();
  });

  // ---------- 3D marking / picking (while marking the model does not turn, hold Alt to turn it; picking is a click, so it turns as usual) ----------
  const cv = St.renderer.domElement, mouse = new THREE.Vector2();
  function hit3D(e) {
    const rect = cv.getBoundingClientRect(), rw = S.split ? rect.width / 2 : rect.width;
    if (e.clientX - rect.left > rw) return null;
    mouse.set(((e.clientX - rect.left) / rw) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    St.ray.setFromCamera(mouse, St.camera);
    const t = Object.values(St.parts).filter(pt => pt.visible && (pt.id === 'bone' || pt.id === 'resected' || pt.id.startsWith('ctx_'))).map(pt => pt.obj);
    const h = St.ray.intersectObjects(t, false)[0]; if (!h) return null;
    const nrm = h.face.normal.clone().transformDirection(h.object.matrixWorld); if (nrm.dot(St.ray.ray.direction) > 0) nrm.negate();
    return h.point.clone().addScaledVector(nrm, -Math.min(1.5, radius * 0.5));
  }
  let down3 = false, pickDown = null;
  cv.addEventListener('pointerdown', e => {
    if (!tool || e.altKey || e.button !== 0) return;
    // a pick is taken on release without a drag, so dragging still turns the model
    if (tool === 'pick') { pickDown = [e.clientX, e.clientY]; return; }
    const p = hit3D(e); if (!p) return;
    down3 = true; cv.setPointerCapture(e.pointerId); paint(p.toArray(), null, true);
  });
  cv.addEventListener('pointermove', e => { if (!down3) return; const p = hit3D(e); if (p) paint(p.toArray(), null, false); });
  cv.addEventListener('pointerup', e => {
    const d = pickDown; pickDown = null;
    if (d && tool === 'pick' && Math.hypot(e.clientX - d[0], e.clientY - d[1]) <= 4) { const p = hit3D(e); if (p) pickAt(p.toArray(), e.shiftKey); return; }
    if (!down3) return; down3 = false; strokeEnd();
  });
  const rotOk = () => !tool || tool === 'pick';
  document.addEventListener('keydown', e => { if (e.key === 'Alt' && tool) St.controls.enableRotate = true; if (e.key === 'Escape' && tool) setTool(tool); });
  document.addEventListener('keyup', e => { if (e.key === 'Alt' && tool) St.controls.enableRotate = rotOk(); });
  St.onEndModes(() => { if (tool) setTool(tool); });

  // ---------- slices: split layers tinted, marks strong (the brush outline follows the pointer, mpr.js) ----------
  const rgba = (c, a) => `rgba(${c >> 16 & 255},${c >> 8 & 255},${c & 255},${a})`;
  (window.SliceOverlays = window.SliceOverlays || []).push((v, ctx, T, dpr, A) => {
    const r = S.red; if (!r) return;
    const hasS = seeds && seedRed === r, showL = active && S.labels;
    if (!hasS && !showL && !lastPaint) return;
    const k = Math.round(G.indexOf(r, G.worldOf(S.vol, ...A.st.cur))[v.axis]);
    if (k >= 0 && k < [r.nx, r.ny, r.nz][v.axis] && (hasS || showL)) {
      const a1 = v.ix, a2 = v.iy, d1 = [r.nx, r.ny, r.nz][a1], d2 = [r.nx, r.ny, r.nz][a2], ix = [0, 0, 0]; ix[v.axis] = k;
      const sx = r.sp[a1] / S.vol.sp[a1] * T.sx * T.s, sy = r.sp[a2] / S.vol.sp[a2] * T.sy * T.s;
      const fillL = layers.map(L => rgba(L.color, 0.28)), fillS = layers.map(L => rgba(L.color, 0.8));
      for (let b = 0; b < d2; b++) for (let a = 0; a < d1; a++) {
        ix[a1] = a; ix[a2] = b; const vv = ix[0] + r.nx * (ix[1] + r.ny * ix[2]);
        const s = hasS ? seeds[vv] : 0, l = showL ? S.labels[vv] : 0;
        if (!s && !(l >= BASE)) continue;
        const f = s ? fillS[s - 1] : fillL[l - BASE - 1]; if (!f) continue;
        const im = A.idxToImg(v, A.toIdx(G.worldOf(r, ...ix)));
        ctx.fillStyle = f; ctx.fillRect(T.fx(im[0]) - sx / 2, T.fy(im[1]) - sy / 2, sx + 0.5, sy + 0.5);
      }
    }
  });

  // ---------- panels ----------
  function setTool(t, force) {
    tool = force ? t : tool === t ? null : t;
    if (tool && St.mandibleView) St.mandibleView();
    if (tool) {
      if (S.mode !== 'orbit') St.setMode('orbit');
      if (window.SegEdit) SegEdit.off();
      if (window.Lesion) Lesion.off();
      if (window.Measure && Measure.active()) $('toolMeasure').click();
      if (tool !== 'pick' && $('vm3d') && $('vm3d').getAttribute('aria-pressed') === 'true') $('vmStrip').click();
    }
    St.controls.enableRotate = rotOk(); cv.style.cursor = tool ? 'crosshair' : ''; if (window.MPR) MPR.redraw();
    document.querySelectorAll('#mkTools [data-t]').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === tool));
    const b = $('modeBadge');
    if (tool) {
      b.hidden = false;
      b.textContent = tool === 'pick' ? 'Planlama kemiğini seç: 3B modelde ya da kesitte kemiğe tıklayın (Shift: ekle/çıkar) · Esc ile bitir'
        : tool === 'erase' ? 'İşaret silgisi: kesitlerde ya da 3B modelde sürükleyin · döndürmek için Alt · Esc ile bitir'
          : `${layers[cur - 1].name} ${xl('işaretleniyor: kesitlerde ya da 3B modelde sürükleyin · döndürmek için Alt · Esc ile bitir')}`;
      shown = b.textContent;
    } else if (/^(Planlama kemiğini|İşaret silgisi|Katman|.* işaretleniyor)/.test(b.textContent) || (shown && (b.textContent === shown || b.textContent === xl(shown)))) b.hidden = true;
  }
  function renderLayers() {
    const c = counts(), vox = S.red ? S.red.sp[0] * S.red.sp[1] * S.red.sp[2] / 1000 : 0;
    $('mkLayers').innerHTML = layers.map((L, i) => `<li class="lay${cur === i + 1 ? ' on' : ''}">
      <label><input type="radio" name="mkCur" value="${i + 1}" ${cur === i + 1 ? 'checked' : ''} aria-label="İşaretle: ${St.esc(L.name)}"><i style="background:${hex(L.color)}"></i>
      <input type="text" class="mk-name" data-n="${i + 1}" value="${St.esc(L.name)}" maxlength="40" aria-label="Kemik etiketi adı"></label>
      <span class="hu">${c[i + 1] ? xl(`${fmt(c[i + 1] * vox, 2)} cm³ işaret`) : xl('işaret yok')}</span>
      ${layers.length > 1 ? `<button class="x" data-del="${i + 1}" title="Etiketi kaldır" aria-label="${St.esc(L.name)} etiketini kaldır">×</button>` : ''}</li>`).join('');
    // choosing a label only switches the colour; marking starts from the "İşaretle" button (a marking tool already on keeps marking, now in this colour)
    $('mkLayers').querySelectorAll('input[type=radio]').forEach(el => el.addEventListener('change', () => { cur = +el.value; if (tool && tool !== 'pick') setTool('paint', true); renderLayers(); }));
    $('mkLayers').querySelectorAll('.mk-name').forEach(el => el.addEventListener('change', () => {
      const i = +el.dataset.n, nm = el.value.trim().slice(0, 40) || `Kemik ${String.fromCharCode(64 + i)}`;
      layers[i - 1].name = nm; if (S.compNames && S.compNames[BASE + i] !== undefined) S.compNames[BASE + i] = nm;
      renderList(); St.emit('changed');
    }));
    $('mkLayers').querySelectorAll('[data-del]').forEach(el => el.addEventListener('click', () => {
      const i = +el.dataset.del; layers.splice(i - 1, 1);
      if (seeds) for (let v = 0; v < seeds.length; v++) { if (seeds[v] === i) seeds[v] = 0; else if (seeds[v] > i) seeds[v]--; }
      planIdx = new Set([...planIdx].filter(x => x !== i).map(x => (x > i ? x - 1 : x)));
      cur = Math.min(cur, layers.length); status(); if (window.MPR) MPR.redraw();
    }));
    $('mkAdd').disabled = layers.length >= MAXL;
  }
  function status() {
    renderLayers();
    const c = counts();
    const n = c.filter((x, i) => i && x).length;
    $('mkStat').textContent = msg || (active ? 'Katmanlara ayrıldı.' : n >= 2 ? xl('İşaretler hazır; "Ayır"a basın.') : n ? 'Bir etiket işaretli; ayırmak için ikinci kemiği başka bir etiketle işaretleyin.' : '');
    $('mkRun').disabled = n < 2; $('mkClear').disabled = !hasSeeds() && !active;
    msg = '';
  }
  function renderList() {
    if (!S.red || !S.comps) { $('comps').innerHTML = ''; return; }
    const vox = S.red.sp[0] * S.red.sp[1] * S.red.sp[2] / 1000;
    $('comps').innerHTML = `<h3 class="sub">Planlama kemiği</h3>
      <p class="hint more">İşaretli parçalar planlama kemiğidir: kesi, rezeksiyon, vida ve guide yalnız bunlardan hesaplanır. Diğerleri silinmez, gizlenir; göz düğmesiyle açılıp kapanır.</p>
      <ul class="layers">` + (S.comps.map(c => { const sel = S.selected.has(c.label), on = ctxOn.has(c.label);
      return `<li class="lay"><label><input type="checkbox" data-l="${c.label}" ${sel ? 'checked' : ''}><i style="background:${hex(sel ? St.COLORS.bone : colorOf(c.label))}"></i>${St.esc(nameOf(c.label))}</label>
        <span class="hu">${fmt(c.size * vox)} cm³ <button class="eye" data-eye="${c.label}" aria-pressed="${sel || on}" ${sel ? 'disabled title="Planlama kemiği her zaman görünür"' : `title="${on ? 'Gizle' : 'Göster'}"`} aria-label="${on ? 'Gizle' : 'Göster'}: ${St.esc(nameOf(c.label))}"><svg class="i"><use href="#i-eye"/></svg></button></span></li>`; }).join('')
      || '<li class="hint">Eşiğin üstünde yapı bulunamadı.</li>') + '</ul>';
    $('comps').querySelectorAll('input[data-l]').forEach(el => el.addEventListener('change', async () => {
      const l = +el.dataset.l;
      if (el.checked) S.selected.add(l); else if (S.selected.size > 1) S.selected.delete(l); else { el.checked = true; return; }
      if (el.checked) { ctxOn.delete(l); St.setPart('ctx_' + l, null, null); }
      await selectionChanged();
    }));
    $('comps').querySelectorAll('[data-eye]').forEach(el => el.addEventListener('click', () => showCtx(+el.dataset.eye, !ctxOn.has(+el.dataset.eye))));
  }

  $('maskBox').innerHTML = `<h3 class="sub">Bitişik kemikleri ayır</h3>
    <p class="hint more">Eşik maskesi birbirine değen kemikleri tek parça gösterebilir (dişler kapalıyken mandibula ile maksilla, fibula ile tibia). Her kemiği kendi renginde birkaç kesitte kısa vuruşlarla işaretleyip "Ayır"a basın: maske temas yüzeyinden katmanlara bölünür.</p>
    <ul class="layers mkl" id="mkLayers"></ul>
    <span class="seg tools" id="mkTools" role="group" aria-label="İşaret aracı">
      <button data-t="paint" aria-pressed="false"><svg class="i"><use href="#i-brush"/></svg>İşaretle</button>
      <button data-t="erase" aria-pressed="false"><svg class="i"><use href="#i-eraser"/></svg>Silgi</button>
      <button data-t="pick" aria-pressed="false"><svg class="i"><use href="#i-target"/></svg>Seç</button>
    </span>
    <div class="ctl"><div class="ctl-row"><label for="mkRad">Fırça yarıçapı</label><output id="mkRadO">3 mm</output></div><input type="range" id="mkRad" min="1" max="10" step="0.5" value="3"></div>
    <div class="btns grid2"><button class="primary" id="mkRun" disabled><svg class="i"><use href="#i-scissors"/></svg>Ayır</button><button id="mkAdd"><svg class="i"><use href="#i-plus"/></svg>Etiket ekle</button></div>
    <div class="btns end"><button id="mkClear" class="ghost danger sm" disabled>İşaretleri temizle</button></div>
    <p class="hint" id="mkStat"></p>
    <p class="hint more">"Seç": 3B modelde ya da kesitte bir kemiğe tıklayınca o parça planlama kemiği olur (bölge büyütme). Shift ile birden fazla parça seçilir.</p>
    <p class="hint more">Dişler kapalıyken üst çene mandibulaya bağlıysa adımın üstündeki "Üst çeneyi ayır" kutusunu kullanın.</p>`;
  document.querySelectorAll('#mkTools [data-t]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.t)));
  $('mkRad').addEventListener('input', e => { radius = +e.target.value; $('mkRadO').textContent = `${fmt(radius, 1)} mm`; });
  $('mkRun').addEventListener('click', run);
  // ---------- the upper jaw: seeds from the occlusal plane (Bones.jawSeeds), then the usual split ----------
  // The box sits in the main area of the bone model step (not under "Gelişmiş") whenever the planning bone looks joined
  // to the maxilla: the plane is proposed at once and shown as an orange sheet on the 3D model and a line on the
  // sagittal and coronal slices, so the surgeon only moves it to where the teeth meet and presses the button.
  $('jawBox').innerHTML = `<div class="jawcard">
    <h3 class="sub">Üst çeneyi ayır</h3>
    <p class="hint" id="jawWhy"></p>
    <ol class="steps-list">
      <li>Turuncu kapanış düzlemini alt ve üst dişlerin buluştuğu yüksekliğe getirin. Düzlem önerilen yükseklikte gelir; 3B modelde ve yan kesitte görünür.</li>
      <li>"Üst çeneyi ayır"a basın: düzlemin altındaki kemik mandibula, üstündeki orta hat kemiği üst çene olur.</li>
      <li>Sonucu 3B modelde ve kesitlerde kontrol edin. Yanlışsa geri alıp (Ctrl+Z) düzlemi değiştirin.</li>
    </ol>
    <div class="ctl"><div class="ctl-row"><label for="mkOcc">Kapanış düzlemi (kemiğin altından)</label><output id="mkOccO"></output></div><input type="range" id="mkOcc" min="25" max="70" step="0.5" value="47"></div>
    <div class="btns grid2"><button id="mkOccShow"><svg class="i"><use href="#i-eye"/></svg>Düzleme bak</button><button id="mkOccAuto" class="ghost">Öneriye dön</button></div>
    <div class="btns"><button class="primary" id="mkJaw"><svg class="i"><use href="#i-scissors"/></svg>Üst çeneyi ayır</button></div>
    <p class="hint" id="jawStat" role="status"></p></div>`;
  let occ = null, jawMsg = '';   // occ: the plane (mm above the bone's lowest point) while it is being set
  // the plane's height in world z (the scan's up-down axis)
  function occZ(v) { const f = Bones.jawFrame(S.red, S.mask); if (!f) return null; const kf = f.up > 0 ? f.k0 + v / S.red.sp[2] : f.k1 - v / S.red.sp[2]; return { z: G.worldOf(S.red, 0, 0, kf)[2], f }; }
  const occOn = () => occ != null && !!S.mask && !!S.red && !$('jawBox').hidden && $('st2').open;
  // the orange sheet on the 3D model, across the planning bone's footprint
  let sheet = null;
  function sheet3D() {
    if (!occOn()) { if (sheet && sheet.visible) { sheet.visible = false; St.render(); } return; }
    const q = occZ(occ); if (!q) return;
    const b = St.parts.bone && St.parts.bone.obj ? new THREE.Box3().setFromObject(St.parts.bone.obj) : null; if (!b || b.isEmpty()) return;
    if (!sheet) {
      sheet = new THREE.Group(); sheet.name = 'occlusalPlane';
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xf0a040, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false }));
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1)), new THREE.LineBasicMaterial({ color: 0xf0a040 }));
      m.renderOrder = e.renderOrder = 5; sheet.add(m, e); St.scene.add(sheet);
    }
    sheet.scale.set(b.max.x - b.min.x + 20, b.max.y - b.min.y + 20, 1);
    sheet.position.set((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, q.z); sheet.visible = true; St.render();
  }
  const occShow = v => { occ = v; $('mkOcc').value = v; $('mkOccO').textContent = `${fmt(v, 1)} mm`; sheet3D(); if (window.MPR) MPR.redraw(); };
  const occGuess = () => (S.red && S.mask && window.Bones ? Bones.jawGuess(S.red, S.mask) || 47 : 47);
  // bring the plane into view: the slices through the midline at the plane's height; with cam also the slice strip and
  // the 3D model from the side (the plane is then a line across the teeth)
  function look(cam) {
    if (occ == null || !S.vol || !window.MPR) return;
    const q = occZ(occ); if (!q) return;
    const cur = MPR.toWorld(MPR.state.cur);
    MPR.jumpTo({ x: G.worldOf(S.red, q.f.cx, 0, 0)[0], y: cur[1], z: q.z });
    if (!cam) return;
    if ($('vm3d') && $('vm3d').getAttribute('aria-pressed') === 'true' && $('vmStrip')) $('vmStrip').click();
    const side = document.querySelector('.presets button[data-view="right"]'); if (side) side.click();
  }
  $('mkOcc').addEventListener('input', e => { occShow(+e.target.value); look(false); });
  $('mkOccAuto').addEventListener('click', () => { occShow(occGuess()); look(false); });
  $('mkOccShow').addEventListener('click', () => { if (occ == null) occShow(occGuess()); look(true); });
  // shown for a mandible whose planning bone runs up the midline (Bones.maxillaSuspect) and after the split, with its result
  let jawSeen = null;
  function jawSync() {
    const box = $('jawBox'); if (!box) return;
    const ankle = !!(window.CaseType && CaseType.get() === 'ankle');
    // (cached per mask: the scan of the working grid is repeated only for a new bone)
    // a new bone gets a new proposal
    if (!jawSeen || jawSeen.mask !== S.mask || jawSeen.ankle !== ankle) occ = null, jawSeen = { mask: S.mask, ankle, mx: !ankle && S.red && S.mask && window.Bones ? Bones.maxillaSuspect(S.red, S.mask) : null };
    const mx = jawSeen.mx;
    const split = !ankle && active && layers.some(L => L.name === 'Üst çene');
    box.hidden = !(mx || split);
    $('jawWhy').textContent = mx ? xl(`Planlama kemiğinde orta hatta, kemiğin altından ${fmt(mx.top, 0)} mm yukarıya kadar kemik var: dişler kapalıyken üst çene mandibulaya bağlı kalmış görünüyor.`) : split ? xl('Üst çene ayrı katman; planlama kemiği yalnız mandibula.') : '';
    $('jawStat').textContent = jawMsg;
    // after the split only the result stays (undo brings the plane back with the joined bone)
    box.querySelectorAll('.steps-list, .ctl, .btns').forEach(el => { el.hidden = !mx; });
    // the plane is proposed as soon as the box shows in the open step
    if (mx && occ == null && $('st2').open) occShow(occGuess()); else sheet3D();
  }
  $('st2').addEventListener('toggle', jawSync);
  ['volume', 'bone', 'caseType', 'planApplied'].forEach(t => bus.addEventListener(t, () => setTimeout(jawSync, 0)));
  async function jawRun() {
    if (!S.red || !S.mask || !window.Bones) return;
    const v = occ == null ? Bones.jawGuess(S.red, S.mask) : occ, r = Bones.jawSeeds(S.red, S.mask, v);
    if (!r) { msg = jawMsg = 'Düzlemin üstünde orta hatta kemik yok; üst çene planlama kemiğine bağlı görünmüyor.'; status(); jawSync(); return; }
    layers = [{ name: 'Mandibula', color: PALETTE[0] }, { name: 'Üst çene', color: PALETTE[1] }];
    seeds = r.seeds; seedRed = S.red; planIdx = new Set([1]); cur = 1;
    if (St.unapproveAll) St.unapproveAll();
    if ($('segMode').value !== 'thr') { $('segMode').value = 'thr'; $('aiBox').hidden = true; $('thrBox').hidden = false; }
    commit = true; await St.segment(false);
    const mx = S.comps.find(c => c.label === BASE + 2), vox = S.red.sp[0] * S.red.sp[1] * S.red.sp[2] / 1000;
    // the condyles and the midline were found on the bone with the skull base: find them again on the mandible
    if (mx && window.Ref && Ref.compute) await Ref.compute(true);
    occ = null; msg = mx ? `${xl('Üst çene ayrıldı:')} ${fmt(mx.size * vox, 1)} cm³. ${xl('Kesitlerde kontrol edin; gerekirse fırçayla düzeltip "Ayır"a basın.')}` : msg;
    jawMsg = msg;
    status(); renderList(); St.emit('changed'); if (window.MPR) MPR.redraw(); jawSync();
  }
  $('mkJaw').addEventListener('click', jawRun);
  // the plane in the sagittal and coronal slices
  (window.SliceOverlays = window.SliceOverlays || []).push((v, ctx, T, dpr, A) => {
    if (!occOn() || v.axis === 2 || !S.vol) return;
    const oz = occZ(occ); if (!oz) return; const z = oz.z;
    const a = G.worldOf(S.vol, 0, 0, 0), b = G.worldOf(S.vol, S.vol.nx - 1, S.vol.ny - 1, 0);
    const p = A.idxToImg(v, A.toIdx([a[0], a[1], z])), q = A.idxToImg(v, A.toIdx([b[0], b[1], z]));
    ctx.strokeStyle = '#f0a040'; ctx.lineWidth = 1.5 * dpr; ctx.beginPath(); ctx.moveTo(T.fx(p[0]), T.fy(p[1])); ctx.lineTo(T.fx(q[0]), T.fy(q[1])); ctx.stroke();
    A.label(ctx, 'Kapanış düzlemi', T.fx(p[0]) + 6 * dpr, T.fy(p[1]) - 6 * dpr, '#f0a040', dpr);
  });
  $('mkClear').addEventListener('click', clearAll);
  $('mkAdd').addEventListener('click', () => {
    if (layers.length >= MAXL) return;
    const used = new Set(layers.map(L => L.color));
    layers.push({ name: `Kemik ${String.fromCharCode(65 + layers.length)}`, color: PALETTE.find(c => !used.has(c)) || OTHER });
    cur = layers.length; if (tool && tool !== 'pick') setTool('paint', true); status();
  });
  bus.addEventListener('volume', e => {
    if (tool) setTool(tool);
    if (!(e.detail && e.detail.restoring)) { seeds = null; done = null; active = false; layers = defaults(); cur = 1; planIdx = new Set([1]); ctxOn.clear(); }
    occ = null; jawMsg = '';
    status(); renderList();
  });

  // ---------- plan storage: marks per layer (run-length encoded), names, colours, planning layers ----------
  function rle(a, val) { const out = []; let c = 0, run = 0; for (let i = 0; i < a.length; i++) { const b = a[i] === val ? 1 : 0; if (b === c) run++; else { out.push(run.toString(36)); c ^= 1; run = 1; } } out.push(run.toString(36)); return out.join(','); }
  function unrle(s, n, val, into) { let p = 0, c = 0; String(s).split(',').forEach(t => { const r = parseInt(t, 36) || 0; if (c) into.fill(val, p, Math.min(n, p + r)); p += r; c ^= 1; }); }
  (window.PlanExt = window.PlanExt || {}).masks = {
    label: 'Katmanlar (ayırma)', pre: true,
    // seeds: the marks of the split on screen; draft: marks changed since; off: marks never split by
    get: () => {
      const a = active && done && done.red === S.red ? done.seeds : null, d = live(); if (!a && !d) return null;
      const all = sd => layers.map((L, i) => rle(sd, i + 1)), same = a && d && a.every((x, i) => x === d[i]);
      return Object.assign({ dims: [S.red.nx, S.red.ny, S.red.nz], layers: layers.map(L => ({ name: L.name, color: L.color })), seeds: all(a || d), plan: [...planIdx] }, a ? (same ? {} : { draft: d ? all(d) : [] }) : { off: 1 });
    },
    async set(x) {
      const ok = x && S.red && Array.isArray(x.dims) && x.dims.join() === [S.red.nx, S.red.ny, S.red.nz].join() && Array.isArray(x.layers) && Array.isArray(x.seeds);
      const was = active;
      if (!ok) { seeds = null; done = null; layers = defaults(); planIdx = new Set([1]); if (was) await St.segment(false); status(); return; }
      layers = x.layers.slice(0, MAXL).map((L, i) => ({ name: typeof L.name === 'string' ? L.name.slice(0, 40) : `Kemik ${String.fromCharCode(65 + i)}`, color: Number.isFinite(+L.color) ? +L.color : PALETTE[i] }));
      const read = L => { const a = new Uint8Array(N()); L.slice(0, layers.length).forEach((s, i) => unrle(s, a.length, i + 1, a)); return a; };
      seeds = read(x.seeds); seedRed = S.red;
      planIdx = new Set((Array.isArray(x.plan) ? x.plan : [1]).map(Number).filter(i => i >= 1 && i <= layers.length));
      cur = 1;
      if (x.off) { done = null; if (was) await St.segment(false); } else { commit = true; await St.segment(false); }
      if (Array.isArray(x.draft)) seeds = read(x.draft);
      status(); if (window.MPR) MPR.redraw();
    },
  };
  status();

  return { relabel, renderList, run, jawRun, occ: () => occ, setOcc: occShow, active: () => active, tool: () => tool, brush: () => (tool === 'paint' || tool === 'erase' ? { r: radius, color: tool === 'erase' ? '#e5e8eb' : hex((layers[cur - 1] || layers[0]).color) } : null), paint, strokeEnd, setTool, pickAt, showCtx, off: () => { if (tool) setTool(tool); }, layers: () => layers };
})();
