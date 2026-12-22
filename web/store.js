/* Case store: autosaved drafts, immutable versions, undo/redo.
   Backends share one interface; the first that answers wins:
   hospital server (REST, /cases) > this page's own database (artifact db) > this browser (localStorage).
   Only plan JSON is stored, never image data. */
'use strict';
var xl = s => (window.I18N ? I18N.t(s) : s);
(function () {
  const St = window.Studio; if (!St) return;
  const $ = id => document.getElementById(id), S = St.S;
  const nowISO = () => new Date().toISOString();
  // dates and times in the interface language (dates.js); the fallback only runs without it (unit tests)
  const DF = k => t => (window.DateFmt ? DateFmt[k](t) : k === 'time' ? new Date(t).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }) : new Date(t).toLocaleString('tr-TR'));
  const when = DF('short'), hhmm = DF('time');
  const rid = () => Math.random().toString(36).slice(2, 10);
  const esc = t => String(t).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

  // server calls carry the access token when the server asks for one (auth.js, G2)
  const sfetch = (u, o) => (window.ServerAuth ? ServerAuth.fetch(u, o) : fetch(u, o));

  // ---------- backends ----------
  // saveDraft(id, plan, o): o.base = the draft revision this page's plan was made from, o.by = this page. A draft some
  // other page saved after that revision is not overwritten: the call fails with .conflict, or with o.park the plan is
  // kept as a version of the case instead (Melikhan 2026-12-22; Denetim 9 I2-B13: the last tab to save won silently)
  const changedElsewhere = () => Object.assign(new Error(xl('vaka başka bir sekmede ya da bilgisayarda değiştirildi')), { conflict: true });
  const stale = (c, o) => o.base != null && o.base !== (c.rev || 0) && c.by !== o.by;
  function RestBackend(base) {
    const req = async (method, path, body, keep) => {
      const data = body ? JSON.stringify(body) : undefined;
      // keepalive lets a save started while the page closes finish (browsers cap such a body at 64 KB; a larger plan
      // goes as a normal request and the "unsaved changes" prompt still stands)
      const r = await sfetch(base + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: data, ...(keep && data && data.length < 60000 ? { keepalive: true } : {}) });
      if (r.status === 401) throw new Error(xl('sunucu erişim anahtarını kabul etmedi (Ayarlar → Erişim anahtarını gir)'));
      if (r.status === 409) throw changedElsewhere();
      if (!r.ok) throw new Error(`sunucu ${r.status}`);
      return r.json();
    };
    return {
      label: 'Sunucu',
      list: () => req('GET', '/cases'),
      create: m => req('POST', '/cases', m),
      get: id => req('GET', `/cases/${id}`),
      saveDraft: (id, plan, o = {}) => req('PUT', `/cases/${id}/draft`, { plan, base_rev: o.base, by: o.by, ...(o.park ? { on_conflict: 'version', note: o.note || '', author: plan.surgeon || '' } : {}) }, o.keep),
      versions: id => req('GET', `/cases/${id}/versions`),
      addVersion: (id, v) => req('POST', `/cases/${id}/versions`, v),
      getVersion: (id, n) => req('GET', `/cases/${id}/versions/${n}`),
    };
  }
  function ArtifactBackend(db) {
    // drafts and plans are stored as JSON strings so partial updates never merge stale keys
    const caseDoc = id => db.doc(`cases/${id}`);
    const out = d => { const x = d.data(); return { id: d.id, name: x.name, kind: x.kind, fingerprint: x.fingerprint, updated_at: x.updated_at, rev: x.rev || 0, n_versions: x.n_versions || 0 }; };
    return {
      label: 'Sayfa veritabanı',
      async list() { const q = await db.collection('cases').orderBy('updated_at', 'desc').limit(50).get(); return q.docs.map(out); },
      async create(m) { const id = rid(); await caseDoc(id).set(Object.assign({}, m, { updated_at: nowISO(), n_versions: 0, draft_json: '' })); return { id }; },
      async get(id) { const d = await caseDoc(id).get(); if (!d.exists) throw new Error('vaka bulunamadı'); const x = d.data(); return Object.assign(out(d), { draft: x.draft_json ? JSON.parse(x.draft_json) : null }); },
      async saveDraft(id, plan, o = {}) {
        const t = nowISO(), d = await caseDoc(id).get(), x = d.exists ? d.data() : {};
        if (stale(x, o)) { if (!o.park) throw changedElsewhere(); const v = await this.addVersion(id, { plan, note: o.note || '', author: plan.surgeon || '' }); return { ok: true, updated_at: t, rev: x.rev || 0, parked: v.n }; }
        await caseDoc(id).update({ draft_json: JSON.stringify(plan), updated_at: t, rev: (x.rev || 0) + 1, by: o.by || '' }); return { ok: true, updated_at: t, rev: (x.rev || 0) + 1 };
      },
      async versions(id) { const q = await db.collection(`cases/${id}/versions`).orderBy('n', 'desc').limit(200).get(); return q.docs.map(d => { const x = d.data(); return { n: x.n, note: x.note, author: x.author, created_at: x.created_at }; }); },
      async addVersion(id, v) {
        const prev = await this.versions(id), n = (prev.length ? prev[0].n : 0) + 1, t = nowISO();
        await db.doc(`cases/${id}/versions/v${String(n).padStart(4, '0')}`).set({ n, note: v.note, author: v.author, created_at: t, plan_json: JSON.stringify(v.plan) });
        await caseDoc(id).update({ n_versions: n, updated_at: t });
        return { n };
      },
      async getVersion(id, n) { const d = await db.doc(`cases/${id}/versions/v${String(n).padStart(4, '0')}`).get(); const x = d.data(); return { n: x.n, note: x.note, author: x.author, created_at: x.created_at, plan: JSON.parse(x.plan_json) }; },
    };
  }
  function LocalBackend() {
    const KEY = 'yolmed.cases.v1';
    const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || { cases: {}, versions: {} }; } catch (e) { return { cases: {}, versions: {} }; } };
    const save = d => { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) { throw new Error('tarayıcı depolaması kullanılamıyor'); } };
    return {
      label: 'Bu tarayıcı',
      async list() { const d = load(); return Object.entries(d.cases).map(([id, c]) => ({ id, name: c.name, kind: c.kind, fingerprint: c.fingerprint, updated_at: c.updated_at, rev: c.rev || 0, n_versions: (d.versions[id] || []).length })).sort((a, b) => b.updated_at.localeCompare(a.updated_at)); },
      async create(m) { const d = load(), id = rid(); d.cases[id] = Object.assign({}, m, { updated_at: nowISO(), draft: null }); save(d); return { id }; },
      async get(id) { const c = load().cases[id]; if (!c) throw new Error('vaka bulunamadı'); return Object.assign({ id, rev: 0 }, c); },
      async saveDraft(id, plan, o = {}) {
        const d = load(), t = nowISO(), c = d.cases[id];
        if (stale(c, o)) { if (!o.park) throw changedElsewhere(); const v = await this.addVersion(id, { plan, note: o.note || '', author: plan.surgeon || '' }); return { ok: true, updated_at: t, rev: c.rev || 0, parked: v.n }; }
        // (the same plan again is no change: another tab that only looked at the case does not disturb this one)
        if (JSON.stringify(c.draft) !== JSON.stringify(plan)) Object.assign(c, { rev: (c.rev || 0) + 1, by: o.by || '' });
        Object.assign(c, { draft: plan, updated_at: t }); save(d); return { ok: true, updated_at: t, rev: c.rev || 0 };
      },
      async versions(id) { return (load().versions[id] || []).map(({ plan, ...v }) => v).reverse(); },
      async addVersion(id, v) { const d = load(), arr = d.versions[id] = d.versions[id] || [], n = arr.length + 1, t = nowISO(); arr.push({ n, note: v.note, author: v.author, created_at: t, plan: v.plan }); d.cases[id].updated_at = t; save(d); return { n }; },
      async getVersion(id, n) { return (load().versions[id] || []).find(v => v.n === n); },
    };
  }
  async function pickBackend() {
    const url = St.serverUrl();
    if (url) {
      if (window.ServerAuth) await ServerAuth.ready();   // the token first (G2), so the probe below carries it
      // a slow answer (a server waking up or busy) is waited for: falling back to this browser's storage hid every case
      // and split the work in two (Denetim 9 B11). Only a server that cannot be reached at all is given up at once.
      for (const ms of [1500, 6000, 20000]) {
        const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
        try {
          // (a plain probe that never asks for the token: a 401 means the server is there and wants one, which the
          // backend's first call asks for; it is not "offline")
          const r = await fetch(url + '/cases', { signal: ctl.signal, headers: window.ServerAuth ? ServerAuth.header() : {} });
          if (r.status === 401) return RestBackend(url);
          if (r.ok && Array.isArray(await r.json())) return RestBackend(url);
          break;
        } catch (e) {
          if (!ctl.signal.aborted) break;   // not reachable from here
          if (ms === 20000) St.alertMsg(xl('Vaka sunucusu yanıt vermiyor; çalışma şimdilik bu tarayıcıda saklanıyor. Sunucudaki vakalar için sayfayı sonra yenileyin.'));
          else setSave('Sunucu bekleniyor…');
        } finally { clearTimeout(t); }
      }
    }
    if (window.claude && window.claude.use) {
      const db = await window.claude.use('db');
      if (db) { try { await db.collection('cases').limit(1).get(); return ArtifactBackend(db); } catch (e) { /* fall through */ } }
    }
    return LocalBackend();
  }

  // ---------- state ----------
  let backend = null, caseId = null, caseName = '', lastJSON = null, userAt = -1e9, lastSnap = 0, snapTimer = null, saveTimer = null, pendingSave = null, creating = null, volGen = 0;
  let autosave = true, dirty = false;
  // the draft revision this page's work builds on, per case (undefined: not known, a server without revisions)
  const ME = rid() + rid(); let revs = new Map(), puts = 0, busyPuts = 0;
  let clash = null;   // { id, plan, asked }: the open case was changed elsewhere and the person has not chosen yet
  const PARKED = 'Başka sekmedeki değişiklikle çakışan çalışma'; // i18n-skip: a version note is stored data
  // every draft goes out here. park: this page moves on (another case or scan opens), so a plan that cannot be saved
  // as the draft any more is kept as a version of its case
  async function putDraft(id, plan, o = {}) {
    puts++; busyPuts++;
    let r; try { r = await backend.saveDraft(id, plan, { by: ME, base: revs.get(id), note: PARKED, ...o }); } finally { busyPuts--; }
    if (r && r.rev != null && !r.parked) revs.set(id, r.rev);
    if (r && r.parked) St.alertMsg(xl(`Vaka başka yerde değiştirildiği için bu sekmedeki çalışma ${r.parked} numaralı sürüm olarak saklandı.`));
    return r;
  }
  try { autosave = localStorage.getItem('yolmed.autosave') !== '0'; } catch (e) {}
  const H = { list: [], idx: -1 };   // entries: {plan, label, at, cp}
  // a trusted gesture marks "the person did something": the next plan change becomes an undo step. Asking for an
  // undo / redo (Ctrl+Z, Ctrl+Y, the arrows, a history row) is not such a gesture: the rebuilds that follow a restore
  // are derived updates of the restored entry, and counting the key press would let them truncate the redo list.
  const isHistGesture = e => (e.type === 'keydown' && (e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key))
    || (e.type === 'pointerdown' && e.target && e.target.closest && e.target.closest('#undoAll, #undo, #redo, #histList'));
  // gest counts presses (pointer or key): the snapshots of one press (a drag, a slider pulled) make one undo step
  let gest = 0;
  ['pointerdown', 'keydown', 'input', 'change'].forEach(t => document.addEventListener(t, e => { if (e.isTrusted && !isHistGesture(e)) { userAt = performance.now(); if (t === 'pointerdown' || t === 'keydown') gest++; } }, true));
  const setSave = (text, cls) => { $('saveState').textContent = text; $('stSave').textContent = text; $('saveState').style.color = cls === 'err' ? 'var(--crit)' : ''; };
  function renderCaseHead() {
    $('caseName').disabled = !!caseId;
    if (caseId) $('caseName').value = caseName;
    $('stBackend').textContent = backend ? backend.label : '–';
  }
  function updUndo() { $('undoAll').disabled = $('undo').disabled = H.idx <= 0; $('redo').disabled = H.idx >= H.list.length - 1; renderHist(); }
  const remember = () => { try { localStorage.setItem('yolmed.lastCase', JSON.stringify({ backend: backend.label, id: caseId })); } catch (e) {} };

  // ---------- history (undo / redo, one labelled entry per edit) ----------
  const NAMES = {
    p: { off: 'konum', yaw: 'yatay açı', pitch: 'dikey açı', w: 'yuva genişliği' },
    s: { u: 'konum', v: 'yanal konum', tiltU: 'eğim', tiltV: 'yanal eğim', d: 'matkap çapı', D: 'kovan çapı', sleeveH: 'kovan yüksekliği', len: 'vida boyu' },
    g: { rot: 'guide dönüşü', L: 'guide uzunluğu', W: 'guide genişliği', wrap: 'sarma derinliği', wall: 'duvar kalınlığı', clear: 'oturma aralığı', bridge: 'köprü genişliği', side: 'köprü tarafı', split: 'guide düzeni', flange: 'yakalama kenarı', peri: 'periost payı', fit: 'kovan geçme payı' },
    l: { from: 'lezyon başlangıcı', to: 'lezyon bitişi', margin: 'güvenlik payı', condyle: 'kondil dahil rezeksiyon' },
  };
  const num = (x, k) => x == null ? 'yok' : typeof x === 'string' ? ({ R: 'sağ', L: 'sol' }[x] || x) : St.fmt(x, Number.isInteger(x) && !/off|from|to|u$|v$/.test(k) ? 0 : 1);
  function diffObj(a, b, names, prefix, out) {
    const ch = Object.keys(names).filter(k => a[k] !== b[k]);
    ch.forEach(k => out.push(`${prefix}${prefix ? ' ' : ''}${names[k]} ${num(a[k], k)} → ${num(b[k], k)}`));
    if (!ch.length && !!a.ok !== !!b.ok) out.push(`${xl(prefix || 'Rezeksiyon aralığı')} ${xl(b.ok ? 'onaylandı' : 'onayı kaldırıldı')}`);
  }
  function describe(a, b) {
    if (!a || !b) return 'Başlangıç';
    const out = [], J = JSON.stringify;
    if (J(a.source) !== J(b.source)) return 'Vaka verisi yüklendi';
    if (J(a.seg) !== J(b.seg)) out.push('Segmentasyon değişti');
    if (J(a.anchor) !== J(b.anchor)) out.push(a.anchor ? 'Guide merkezi taşındı' : 'Guide merkezi seçildi');
    const list = (A, B, kind, word) => {
      if (A.length !== B.length) { out.push(B.length > A.length ? `${word} eklendi` : `${word} silindi`); return; }
      A.forEach((x, i) => diffObj(x, B[i], NAMES[kind], `${word} ${i + 1}`, out));
    };
    const capital = t => t.charAt(0).toUpperCase() + t.slice(1);
    const before = out.length;
    if (!!a.guideOn !== !!b.guideOn) out.push(b.guideOn ? 'Guide oluşturuldu' : 'Guide silindi');
    if (!!a.resRemoved !== !!b.resRemoved) out.push(b.resRemoved ? 'Rezeksiyon bölgesi silindi' : 'Rezeke parça geri gösterildi');
    if (!!a.guideOn !== !!b.guideOn) { /* the screws come and go with the guide */ }
    else if (J(a.planes) !== J(b.planes) && J(a.screws) !== J(b.screws)) out.push('Kesi ve vida önerisi uygulandı');
    else { list(a.planes || [], b.planes || [], 'p', 'Kesi'); list(a.screws || [], b.screws || [], 's', 'Vida'); }
    diffObj(a.g || {}, b.g || {}, NAMES.g, '', out);
    diffObj(a.lesion || {}, b.lesion || {}, NAMES.l, '', out);
    if (J(a.fibula) !== J(b.fibula)) out.push(!a.fibula ? 'Fibula planı başlatıldı' : !b.fibula ? 'Fibula planı kaldırıldı' : a.fibula.ok !== b.fibula.ok && b.fibula.ok !== undefined ? (b.fibula.ok ? 'Fibula planı onaylandı' : 'Fibula onayı kaldırıldı') : 'Fibula planı değişti');
    if (a.surgeon !== b.surgeon) out.push('Onaylayan cerrah adı');
    if (J(a.measures) !== J(b.measures)) out.push((b.measures || []).length > (a.measures || []).length ? 'Ölçüm eklendi' : 'Ölçüm silindi');
    if (J(a.ext) !== J(b.ext)) Object.keys(Object.assign({}, a.ext, b.ext)).forEach(k => { if (J((a.ext || {})[k]) !== J((b.ext || {})[k])) out.push(window.PlanExt && PlanExt[k] && PlanExt[k].label || k); });
    if (out.length === before && out.length === 0) return 'Değişiklik';
    const t = out.map(capital);
    return t.length > 2 ? `${t[0]} · ${t[1]} +${t.length - 2}` : t.join(' · ');
  }
  // auto: the label was written from the change itself, so it is written again when the entry's plan is updated
  const entry = (plan, label, auto) => ({ plan, label, at: Date.now(), g: gest, ...(auto ? { auto: true } : {}) });
  function baseline(label) { const p = St.planOf(); lastJSON = JSON.stringify(p); H.list = [entry(p, label || 'Başlangıç')]; H.idx = 0; lastSnap = performance.now(); updUndo(); }
  function snapshot(label, forceUser) {
    if (S.restoring || !S.red) return;
    const plan = St.planOf(), js = JSON.stringify(plan);
    if (js === lastJSON) return;
    // a user step: the person did something since the last snapshot (slow rebuilds can finish long after the click)
    // after a restore (redo entries ahead) only a gesture made since the restore counts; the recency window would
    // otherwise let a late derived rebuild swallow the redo list
    const user = forceUser || userAt > lastSnap || (H.idx >= H.list.length - 1 && performance.now() - userAt < 5000);
    lastSnap = performance.now();
    lastJSON = js;
    if (H.idx < 0) { H.list = [entry(plan, 'Başlangıç')]; H.idx = 0; }
    else if (!user) {
      // derived update (preset, async recompute, the rest of a drag): not an undo step. The entry's label is written
      // again from its own change, so a drag reads with the value it ended at, not the one of its first snapshot (D5)
      const e = H.list[H.idx]; e.plan = plan;
      if (e.auto && H.idx > 0) e.label = describe(H.list[H.idx - 1].plan, plan);
    } else if (!label && H.idx > 0 && H.idx === H.list.length - 1 && H.list[H.idx].auto && H.list[H.idx].g === gest) {
      // the same press still going on (a drag past the first snapshot): its one step now ends where the press ended
      const e = H.list[H.idx]; e.plan = plan; e.label = describe(H.list[H.idx - 1].plan, plan); e.at = Date.now();
    } else {
      const e = entry(plan, label || describe(H.list[H.idx].plan, plan), !label);
      H.list = H.list.slice(0, H.idx + 1); H.list.push(e); if (H.list.length > 150) H.list.shift(); H.idx = H.list.length - 1;
    }
    updUndo();
    // a case waiting for its DICOM is not what is on screen: a derived change (the sample leg arriving) is not saved
    if (waiting && caseId && !user) return;
    if (caseId || (user && H.list.length > 1)) changedPlan(plan);
  }
  async function restoreAt(i) {
    if (i < 0 || i >= H.list.length || i === H.idx || S.restoring) return;
    H.idx = i; updUndo();
    await St.applyPlan(H.list[i].plan);
    lastJSON = JSON.stringify(St.planOf());
    // the rebuilds that follow a restore (automatic body size from the built guide, a re-fit, the fibula guide) are
    // derived updates of this entry, not new user steps: the key press that asked for the restore must not count as
    // "the person did something since", or the first such update would truncate the redo list
    userAt = -1e9; lastSnap = performance.now();
    if (caseId) changedPlan(H.list[i].plan);
  }
  // restores run one at a time; a step asked for while one is still rebuilding (a quick Ctrl+Z, Ctrl+Y) is kept and
  // served right after it instead of being dropped
  let going = null, want = null;
  function goTo(i) {
    i = +i;
    if (going) { want = i; return going; }
    return going = (async () => {
      try { await restoreAt(i); while (want !== null) { const w = want; want = null; await restoreAt(w); } }
      finally { going = null; want = null; }
    })();
  }
  // (clamped: Ctrl+Z pressed more often than there are steps ends at the first one, not on an ignored index, W26)
  const step = d => { const i = Math.max(0, Math.min(H.list.length - 1, (want !== null ? want : H.idx) + d)); return goTo(i); };
  const ago = t => { const s = (Date.now() - t) / 1000; return s < 50 ? 'şimdi' : s < 3600 ? `${Math.round(s / 60)} dk önce` : hhmm(t); };
  function renderHist() {
    const ul = $('histList'); if (!ul) return;
    const rows = H.list.map((e, i) => ({ e, i })).reverse();
    ul.innerHTML = rows.map(({ e, i }) => `<li class="${i === H.idx ? 'cur' : i > H.idx ? 'fut' : ''}"><button data-h="${i}" ${i === H.idx ? 'aria-current="step"' : ''} title="${i === H.idx ? 'Şu anki durum' : 'Bu adıma dön'}"><span class="n">${i}</span><span class="lb">${esc(e.label)}${e.cp ? `<em class="cp">${esc(e.cp)}</em>` : ''}</span><small>${i === H.idx ? 'şu an' : ago(e.at)}</small></button></li>`).join('') || '<li class="hint">Henüz işlem yok.</li>';
    ul.querySelectorAll('[data-h]').forEach(b => b.addEventListener('click', () => goTo(+b.dataset.h)));
    $('histCnt').textContent = H.list.length > 1 ? `${H.idx} / ${H.list.length - 1}` : '';
  }
  setInterval(() => { if (!$('pVer').hidden) renderHist(); }, 30000);
  St.bus.addEventListener('changed', () => { if (S.restoring) return; clearTimeout(snapTimer); snapTimer = setTimeout(snapshot, 300); });
  St.bus.addEventListener('volume', e => {
    if (e.detail && e.detail.restoring) return;
    // a draft still waiting for its autosave belongs to the case that was open, not to the scan just loaded: it is
    // saved there now (or dropped when that case was never created), never into a case made for the new scan
    clearTimeout(saveTimer); const p = pendingSave, id = p && p.id; pendingSave = null; volGen++; creating = null;
    if (clash && backend) putDraft(clash.id, clash.plan, { park: true }).catch(saveErr); endClash();
    if (p && id && backend) putDraft(id, p.plan, { park: true }).catch(err => St.alertMsg('Plan kaydedilemedi: ' + err.message));
    caseId = null; caseName = ''; $('caseName').value = ''; H.list = []; H.idx = -1; lastJSON = null; lastSnap = performance.now(); updUndo(); renderCaseHead(); renderVersions([]); setSave('Kaydedilmedi');
    markCurrent();
  });
  St.bus.addEventListener('exported', () => { if (backend) saveVersion('Üretim paketi alındı'); });
  // "Başa dön": every change since the case was opened is undone at once, after a warning; Yinele brings them back
  $('undoAll').addEventListener('click', () => {
    if (H.idx <= 0) return;
    if (!confirm(xl(`Tüm değişiklikler (${H.idx} adım) geri alınacak ve vaka açılış anına dönecek. Yinele (Ctrl+Shift+Z) ile geri getirebilirsiniz. Devam edilsin mi?`))) return;
    return goTo(0);
  });
  $('undo').addEventListener('click', () => step(-1));
  $('redo').addEventListener('click', () => step(1));
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || /INPUT|TEXTAREA/.test(document.activeElement.tagName) && document.activeElement.type !== 'range') return;
    const k = e.key.toLowerCase();
    if (k === 's') { saveNow(); e.preventDefault(); }
    else if (k === 'z' && !e.shiftKey) { step(-1); e.preventDefault(); }
    else if ((k === 'z' && e.shiftKey) || k === 'y') { step(1); e.preventDefault(); }
  });

  // ---------- drafts ----------
  // one creation at a time: a save that starts while the case is being created waits for it (two overlapping saves
  // made two cases and split the drafts between them); a new scan loaded meanwhile does not adopt the case made
  // The opened case waits for its DICOM series while another scan (the sample) is on screen: its draft is never
  // overwritten from here (Denetim 9 B1: opening the page replaced a patient's draft with the sample's). Work done
  // meanwhile goes into a case of its own; the waiting case comes back when its series is loaded.
  let waiting = null;   // { id, name }
  function leaveWaiting() {
    if (!waiting || !caseId || caseId !== waiting.id) return;
    caseId = null; caseName = ''; $('caseName').value = ''; renderCaseHead(); renderVersions([]); markCurrent();
    St.alertMsg(xl('DICOM bekleyen vaka değiştirilmedi; ekrandaki çalışma ayrı bir vakaya kaydedilir.'));
  }
  async function ensureCase() {
    leaveWaiting();
    if (caseId) return caseId;
    if (creating) return creating;
    const gen = volGen;
    creating = (async () => {
      const src = S.source || {};
      const name = $('caseName').value.trim() || `${src.type === 'sample' ? 'Örnek' : src.name || 'Vaka'} · ${new Date().toLocaleDateString('tr-TR')}`; // i18n-skip: default case name is stored data
      const r = await backend.create({ name, kind: S.kind || '', fingerprint: src.fp || '' });
      revs.set(r.id, 0);
      if (gen === volGen) { caseId = r.id; caseName = name; remember(); renderCaseHead(); refreshList(); }
      return r.id;
    })();
    try { return await creating; } finally { if (gen === volGen) creating = null; }
  }
  function changedPlan(plan) {
    leaveWaiting();
    if (autosave) { queueSave(plan); return; }
    dirty = true; setSave('Kaydedilmemiş değişiklik');
  }
  async function saveNow() {
    if (!backend) return;
    try { const id = await ensureCase(); clearTimeout(saveTimer); pendingSave = null; const r = await putDraft(id, St.planOf()); dirty = false; failed = 0; setSave('Kaydedildi ' + hhmm(r.updated_at || nowISO())); }
    catch (e) { if (e.conflict) { onClash(caseId, St.planOf()); return; } setSave('Kaydedilemedi', 'err'); St.alertMsg('Plan kaydedilemedi: ' + e.message); }
  }
  function setAutosave(on) {
    autosave = on; $('autoSave').checked = on; $('saveNow').hidden = on;
    try { localStorage.setItem('yolmed.autosave', on ? '1' : '0'); } catch (e) {}
    if (on && dirty) { dirty = false; queueSave(St.planOf()); }
  }
  $('autoSave').addEventListener('change', e => setAutosave(e.target.checked));
  $('saveNow').addEventListener('click', saveNow);
  function queueSave(plan) {
    if (!backend) return;
    // a plan is saved to the case it was made in, whichever case is open when the timer fires (Denetim 9 B12)
    if (pendingSave && pendingSave.id && pendingSave.id !== caseId) { const p = pendingSave; putDraft(p.id, p.plan, { park: true }).catch(saveErr); }
    if (clash && clash.id === caseId) { onClash(caseId, plan); return; }
    pendingSave = { id: caseId, plan }; setSave('Kaydediliyor…');
    saveIn(1000);
  }
  const saveErr = e => { setSave('Kaydedilemedi', 'err'); St.alertMsg('Plan kaydedilemedi: ' + e.message); };
  let failed = 0;   // saves that failed in a row: the plan stays pending, is tried again, and closing the page asks (B10)
  function saveIn(ms) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => flush().catch(e => { if (e.conflict) return; if (failed === 1) saveErr(e); else setSave('Kaydedilemedi', 'err'); }), ms);
  }
  // park (openCase, caseNew): the page leaves this case, an unanswered clash included; nothing of it is lost
  async function flush(keep, park) {
    if (park && clash) { const c = clash; await putDraft(c.id, c.plan, { park: true }); endClash(); }
    if (!pendingSave) return;
    clearTimeout(saveTimer); const p = pendingSave, gen = volGen; pendingSave = null;
    // (closing the page: only a case that exists can take the draft without waiting for a create)
    try {
      const id = p.id || caseId || (keep ? null : await ensureCase()); if (!id) { pendingSave = p; return; }
      p.id = id; const r = await putDraft(id, p.plan, { keep, park: !!(keep || park) }); failed = 0; if (!pendingSave) setSave('Kaydedildi ' + hhmm((r && r.updated_at) || nowISO()));
    } catch (e) {
      if (e.conflict) { if (gen === volGen) onClash(p.id, (pendingSave || p).plan); throw e; }
      failed++; if (!pendingSave && gen === volGen) { pendingSave = p; saveIn(Math.min(60000, 2500 * 2 ** failed)); }
      throw e;
    }
  }

  // ---------- the same case changed in another tab or on another computer ----------
  // Nothing is written over: autosave waits, the person chooses which work goes on, the other one is kept as a version.
  function endClash() { if (!clash) return; clash = null; const d = $('dlgClash'); if (d && d.open && d.close) d.close(); }
  function onClash(id, plan) {
    clearTimeout(saveTimer); pendingSave = null; dirty = false; failed = 0;
    const first = !clash; if (first) clash = { id, plan, asked: -Infinity }; else if (plan) clash.plan = plan;
    setSave('Başka yerde değişti', 'err');
    if (performance.now() - clash.asked > 60000) askClash();
  }
  function askClash() { const d = $('dlgClash'); if (!clash || !d || d.open) return; clash.asked = performance.now(); $('clashErr').textContent = ''; if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }
  async function solveClash(mine) {
    const c = clash; if (!c) return;
    try {
      const other = await backend.get(c.id);
      if (mine) {
        // the other work first becomes a version; then this page's plan is the draft, unless it changed once more meanwhile
        if (other.draft) await backend.addVersion(c.id, { plan: other.draft, note: PARKED, author: other.draft.surgeon || '' });
        revs.set(c.id, other.rev); await putDraft(c.id, c.plan);
        if (clash !== c) return;
        const now = St.planOf(); endClash(); setSave('Kaydedildi ' + hhmm(nowISO())); loadVersions(); refreshList(); if (JSON.stringify(now) !== JSON.stringify(c.plan)) changedPlan(now);
      } else {
        await backend.addVersion(c.id, { plan: c.plan || St.planOf(), note: PARKED, author: (c.plan && c.plan.surgeon) || '' });
        if (clash !== c) return;
        endClash(); await openCase(c.id);
      }
    } catch (e) { if (e.conflict) { $('clashErr').textContent = xl('Vaka bu sırada yeniden değişti; bir daha deneyin.'); return; } $('clashErr').textContent = e.message; St.alertMsg('Plan kaydedilemedi: ' + e.message); }
  }
  $('clashOther').addEventListener('click', () => solveClash(false));
  $('clashMine').addEventListener('click', () => solveClash(true));
  $('saveState').addEventListener('click', askClash);
  // coming back to a tab: a case changed elsewhere meanwhile is reported before the next edit, not after it
  async function lookAgain() {
    if (document.hidden || !backend || !caseId || waiting || clash || pendingSave || busyPuts || S.restoring || !revs.has(caseId)) return;
    const id = caseId, base = revs.get(id), n = puts;
    try {
      const c = (await backend.list()).find(x => x.id === id);
      if (c && c.rev != null && base != null && c.rev !== base && id === caseId && n === puts && !clash && !pendingSave) onClash(id, St.planOf());
    } catch (e) { /* the next save tells */ }
  }
  document.addEventListener('visibilitychange', lookAgain);
  if (window.addEventListener) window.addEventListener('focus', lookAgain);

  // ---------- case list ----------
  async function refreshList() {
    if (!backend) return;
    try {
      const list = await backend.list();
      $('caseList').innerHTML = list.slice(0, 12).map(c => `<li data-id="${esc(c.id)}"><span class="meta"><span>${esc(c.name)}</span><small>${when(c.updated_at)} · ${xl(`${c.n_versions || 0} sürüm`)}</small></span><span class="act"><button data-open="${esc(c.id)}">Aç</button></span></li>`).join('') || '<li class="hint">Kayıtlı vaka yok.</li>';
      $('caseList').querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => openCase(b.dataset.open)));
      markCurrent();
    } catch (e) { $('caseList').innerHTML = `<li class="err">Liste alınamadı: ${esc(e.message)}</li>`; }
  }
  const markCurrent = () => $('caseList').querySelectorAll('li[data-id]').forEach(li => li.classList.toggle('cur', li.dataset.id === caseId));
  async function openCase(id) {
    try {
      await flush(false, true);
      St.busy(true, 'Vaka açılıyor…');
      const c = await backend.get(id);
      let plan = c.draft;
      if (!plan) { const vs = await backend.versions(id); if (vs.length) plan = (await backend.getVersion(id, vs[0].n)).plan; }
      await flush(false, true);   // an edit made while the server answered goes to the case it was made in
      waiting = null; caseId = c.id; caseName = c.name; revs.set(c.id, c.rev); remember(); renderCaseHead(); markCurrent();
      loadVersions();
      if (!plan) { St.busy(false); setSave('Boş vaka'); return; }
      const ok = await St.openPlan(plan);
      St.busy(false);
      if (ok) { baseline('Vaka açıldı'); setSave('Açıldı'); } else { waiting = { id: c.id, name: c.name, fp: plan.source && plan.source.fp }; userAt = -1e9; lastSnap = performance.now(); setSave('DICOM bekleniyor'); }
    } catch (e) { St.busy(false); St.alertMsg('Vaka açılamadı: ' + e.message); }
  }
  St.bus.addEventListener('planApplied', e => {
    if (!waiting || !e.detail || !e.detail.source || !S.source || e.detail.source.fp !== S.source.fp || e.detail.source.fp !== waiting.fp) return;
    // a draft of the work done while waiting still belongs to its own case
    const w = waiting, p = pendingSave, id = caseId; waiting = null;
    if (p && id && id !== w.id) { clearTimeout(saveTimer); pendingSave = null; putDraft(p.id || id, p.plan, { park: true }).catch(saveErr); }
    caseId = w.id; caseName = w.name; remember(); renderCaseHead(); markCurrent(); loadVersions();
    baseline('Vaka açıldı'); setSave('Açıldı');
  });

  // ---------- versions ----------
  let lastVersionN = 0;
  function versionLabel() { const e = H.list[H.idx]; if (e && e.cp) return xl('Sürüm') + ' ' + e.cp; return lastVersionN ? `${xl('Taslak')} (${xl('son sürüm')} S${lastVersionN})` : xl('Taslak'); }
  function renderVersions(vs) {
    lastVersionN = vs.length ? vs[0].n : 0;
    $('verList').innerHTML = vs.map(v => `<li><span class="meta"><span>S${v.n}${v.note ? ' · ' + esc(v.note) : ''}</span><small>${esc(v.author || '–')} · ${when(v.created_at)}</small></span><span class="act"><button data-v="${v.n}">Yükle</button></span></li>`).join('') || (caseId ? '<li class="hint">Henüz sürüm yok.</li>' : '');
    $('verList').querySelectorAll('[data-v]').forEach(b => b.addEventListener('click', () => restoreVersion(+b.dataset.v)));
  }
  async function loadVersions() { if (!caseId) { renderVersions([]); return; } try { renderVersions(await backend.versions(caseId)); } catch (e) { $('verMsg').textContent = 'Sürümler alınamadı: ' + e.message; } }
  async function saveVersion(note) {
    try {
      const id = await ensureCase(); await flush().catch(e => { if (!e.conflict) throw e; });   // (a version is added, it overwrites nothing)
      const plan = St.planOf(), r = await backend.addVersion(id, { plan, note: note || '', author: plan.surgeon || '' });
      $('verMsg').textContent = `${xl('Sürüm')} S${r.n} ${xl('oluşturuldu.')}`; $('verNote').value = ''; dirty = false;
      if (H.idx >= 0) { H.list[H.idx].cp = `S${r.n}${note ? ' · ' + note : ''}`; renderHist(); }
      loadVersions(); refreshList();
    } catch (e) { $('verMsg').textContent = 'Sürüm oluşturulamadı: ' + e.message; }
  }
  async function restoreVersion(n) {
    try {
      const v = await backend.getVersion(caseId, n);
      const ok = await St.openPlan(v.plan);
      if (!ok) return;
      lastJSON = null; snapshot(`${xl('Sürüm')} S${n}${v.note ? ' · ' + v.note : ''} ${xl('yüklendi')}`, true); changedPlan(St.planOf());
      $('verMsg').textContent = `S${n} ${xl('yüklendi ve taslak oldu. Geri almak için Ctrl+Z.')}`;
    } catch (e) { $('verMsg').textContent = 'Sürüm yüklenemedi: ' + e.message; }
  }
  $('verSave').addEventListener('click', () => saveVersion($('verNote').value.trim()));
  $('caseNew').addEventListener('click', async () => { try { await flush(false, true); } catch (e) { saveErr(e); return; } waiting = null; caseId = null; caseName = ''; $('caseName').value = ''; renderCaseHead(); renderVersions([]); baseline(); setSave(autosave ? 'Yeni vaka; ilk değişiklikte kaydedilir' : 'Yeni vaka'); markCurrent(); });
  $('caseRefresh').addEventListener('click', refreshList);
  async function connect() {
    setSave('Bağlanıyor…');
    backend = await pickBackend(); revs = new Map(); endClash();
    renderCaseHead(); refreshList(); loadVersions(); setSave(caseId ? 'Bağlandı' : 'Kaydedilmedi');
  }

  // ---------- start: pick a backend, then reopen the last case once the first volume is in ----------
  let firstVolume = new Promise(res => St.bus.addEventListener('volume', res, { once: true }));
  setAutosave(autosave);
  (async () => {
    renderCaseHead(); setSave('Bağlanıyor…');
    backend = await pickBackend();
    renderCaseHead(); setSave('Kaydedilmedi');
    refreshList();
    await firstVolume;
    await new Promise(r => setTimeout(r, 600));
    let last = null; try { last = JSON.parse(localStorage.getItem('yolmed.lastCase')); } catch (e) {}
    if (last && last.id && last.backend === backend.label) await openCase(last.id);
    else baseline();
  })();
  window.addEventListener('beforeunload', e => {
    if (pendingSave) { flush(true).catch(() => {}); }
    if (dirty || failed || clash) { e.preventDefault(); e.returnValue = ''; }
  });
  window.CaseStore = { versionLabel, caseName: () => caseName || $('caseName').value.trim(), history: H, goTo, describe, saveNow, setAutosave, saveVersion };
})();
