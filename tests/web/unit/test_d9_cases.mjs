// Denetim 9, cases and the leg CT (web/store.js, fibula.js, app.js):
//  B8  a fibula picked in the model is found again when the plan is opened; one that is not there is said, approval off
//  B9  a fibula plan waiting for its leg CT stays in the plan and keeps the package locked
//  B10 a failed save is tried again; B11 a slow case server is waited for; B12 a pending edit goes to its own case
//  I2-B13 two tabs on one case: neither overwrites the other, both works are kept (Melikhan 2026-12-22)
//  B14 plan parts set after the guide's rebuild count in the checks at once
// Synthetic data only. Run: node test_d9_cases.mjs
import { test, run, assert } from './lib/t.mjs';
import { studio, ready } from './lib/harness.mjs';
import zlib from 'node:zlib';

const nx = 64, ny = 48, nz = 300, q = new Uint8Array(nx * ny * nz);
for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = i - 32, y = j - 24, z = k - 150; q[i + nx * (j + ny * k)] = (Math.hypot(x - 14, y) < 7 && Math.abs(z) < 135) || (Math.hypot(x + 12, y) < 14 && Math.abs(z) < 140) ? 200 : 0; }
const LEG = { dims: [nx, ny, nz], spacing: [1, 1, 1], origin: [-32, -24, -150], scale: 10, offset: -1000, data: zlib.gzipSync(Buffer.from(q)).toString('base64') };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, what, ms = 30000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await sleep(20); } };
const noDom = { AbortController, addEventListener() {}, removeEventListener() {} };
async function bar(P, St) {
  const S = St.S, G = P.eval('G'), n = [126, 60, 33], o = [-50, -24, -20], hu = new Int16Array(n[0] * n[1] * n[2]).fill(-1000);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) { const x = o[0] + i * 0.8, y = o[1] + j * 0.8, z = o[2] + k * 0.8; if (Math.abs(x) < 48 && (y / 10) ** 2 + ((z + 6) / 6) ** 2 < 1) hu[i + n[0] * (j + n[1] * k)] = 1200; }
  S.vol = { hu, nx: n[0], ny: n[1], nz: n[2], sp: [0.8, 0.8, 0.8], origin: o, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], meta: {} };
  S.source = { type: 'dicom', name: 'bar', fp: 'bar' }; S.red = G.reduce(S.vol, 0.8); S.kind = 'dicom'; S.autoAnchor = false; await St.segment(true);
}
const P = studio({ extra: { ...noDom, fetch: async u => { if (/sample_leg/.test(u)) return { ok: true, json: async () => LEG }; throw new Error('offline'); } }, post: ['fibula.js', 'audit.js'] });
const St = await ready(P), S = St.S, W = P.g, T = P.g.THREE, F = W.Fibula, $ = id => P.doc.getElementById(id);
let base = null;

test('B8: a bone picked in the model comes back as itself; a missing one is said and drops the approval', async () => {
  await bar(P, St); await F.start('sample'); await until(() => F.active(), 'leg'); await St.settled();
  base = St.clone(St.planOf()); const auto = base.fibula.cand; assert.ok(auto[0] > 5, 'the automatic candidate is the fibula at x = 14: ' + auto);
  const p = St.clone(base); p.fibula.cand = [-12, 0, 0]; await St.applyPlan(p);
  const c = F.state().F.c.centroid; assert.ok(Math.hypot(c[0] + 12, c[1], c[2]) < 2, 'the picked bone, not the nearest candidate: ' + c);
  assert.equal(JSON.stringify(St.planOf().fibula.cand), '[-12,0,0]');
  const said = []; const h0 = W.Audit.planHash(); const m = St.clone(base); m.fibula.cand = [3, 18, 70]; m.fibula.ok = true;
  await St.applyPlan(m); await sleep(30); const now = St.planOf().fibula;
  assert.ok(!now.ok, 'approval off'); assert.ok(Math.hypot(now.cand[0] - auto[0], now.cand[1] - auto[1]) < 2, 'the plan names the bone it now uses: ' + now.cand); assert.notEqual(W.Audit.planHash(), h0); void said;
});

test('B9: a fibula plan waiting for its leg CT stays in the plan and in the list of what is missing', async () => {
  const p = St.clone(base); p.fibula.source = { type: 'dicom', name: 'Bacak', fp: 'leg-of-the-patient' };
  await St.applyPlan(p); assert.ok(!F.active());
  assert.equal(St.planOf().fibula && St.planOf().fibula.source.fp, 'leg-of-the-patient', 'planOf keeps it');
  assert.ok(St.pendingList().some(x => /bacak BT'si yüklenmedi/.test(x)), JSON.stringify(St.pendingList()));
  const q2 = St.clone(base); q2.fibula = null; await St.applyPlan(q2); assert.equal(St.planOf().fibula, null, 'a plan without a fibula has none');
  await St.applyPlan(p); St.emit('volume', {}); assert.equal(St.planOf().fibula, null, 'another scan: another case');
});

test('B14: a plan part set after the rebuild is in the checks as soon as the plan is open', async () => {
  let done = true; (W.ExtraChecks = W.ExtraChecks || []).push(() => (done ? [] : [['crit', 'Kritik', 'deneme', 'guide']]));
  W.PlanExt.late = { get: () => (done ? 1 : null), set: x => { done = !!x; } };
  S.anchor = { p: new T.Vector3(0, 0, 0), n: new T.Vector3(0, 0, 1), axis: new T.Vector3(1, 0, 0) }; S.planes = [{ off: -12, yaw: 0, pitch: 0, w: 0.8 }, { off: 12, yaw: 0, pitch: 0, w: 0.8 }]; S.guideOn = true; St.placeScrews(); await St.regenerate();
  const p1 = St.clone(St.planOf()), p0 = St.clone(p1); p0.ext.late = null; let at = null;
  const said = () => (S.checkList || []).some(c => c[2] === 'deneme'); St.bus.addEventListener('planApplied', () => { at = said(); });
  await St.applyPlan(p1); assert.equal(at, false); await St.applyPlan(p0); assert.equal(at, true, 'part gone: critical at once'); await St.applyPlan(p1); assert.equal(at, false, 'part back: no stale critical');
});

// ---------- the case server ----------
async function shop(fetchStub) {
  const ls = new Map(), says = [];
  const X = studio({ server: 'http://s', extra: { ...noDom, fetch: fetchStub } }), St2 = await ready(X), S2 = St2.S; X.doc.getElementById('aiUrl').value = 'http://s';
  X.g.localStorage = { getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k) }; St2.alertMsg = t => says.push(t);
  await sleep(50); await bar(X, St2);
  const press = []; X.doc.addEventListener = (t, f) => { if (t === 'pointerdown') press.push(f); }; const win = {}; X.g.addEventListener = (t, f) => { win[t] = f; };
  X.load('store.js'); St2.emit('volume', { restoring: true });
  return { X, S: S2, St: St2, says, win, txt: () => X.doc.getElementById('saveState').textContent, back: () => X.doc.getElementById('stBackend').textContent,
    edit: off => { press.forEach(f => f({ type: 'pointerdown', isTrusted: true, target: null })); S2.surgeon = off; X.doc.getElementById('surgeon').value = 'Dr ' + off; St2.emit('changed'); } };
}
const js = x => ({ ok: true, status: 200, json: async () => x });

test('B11: a server slower than 1.5 s is waited for, not replaced by this browser\'s storage', async () => {
  let n = 0; const K = await shop((u, o) => new Promise((res, rej) => { if (!/cases/.test(u)) return rej(new Error('offline')); n++; const t = setTimeout(() => res(js([])), 2000); o && o.signal && o.signal.addEventListener('abort', () => { clearTimeout(t); rej(new Error('aborted')); }); }));
  await until(() => K.back() === 'Sunucu' || K.back() === 'Bu tarayıcı', 'backend', 9000); assert.equal(K.back(), 'Sunucu'); assert.ok(n >= 2);
});

test('B10, B12: a failed save is tried again; an edit made while another case opens goes to its own case', async () => {
  const db = { a: { id: 'a', name: 'A', draft: null }, b: { id: 'b', name: 'B', draft: null } }; let down = false, slow = 0;
  const K = await shop(async (u, o) => {
    const m = /\/cases\/(\w+)(\/draft|\/versions)?$/.exec(u); if (!/\/cases/.test(u)) throw new Error('offline'); if (!m) return js(Object.values(db)); if (m[2] === '/versions') return js([]);
    if (o && o.method === 'PUT') { if (down) throw new Error('kesildi'); db[m[1]].draft = JSON.parse(o.body).plan; return js({ updated_at: '2026-01-01T00:00:00Z' }); }
    if (slow) await sleep(slow); return js(JSON.parse(JSON.stringify(db[m[1]])));
  });
  await until(() => K.back() === 'Sunucu', 'backend'); const plan = K.St.planOf(); db.a.draft = { ...K.St.clone(plan), surgeon: 'Dr A' }; db.b.draft = { ...K.St.clone(plan), surgeon: 'Dr B' };
  const list = K.X.doc.getElementById('caseList'); const btn = id => ({ dataset: { open: id }, addEventListener(t, f) { this.f = f; }, classList: { toggle() {} } }); const bs = { a: btn('a'), b: btn('b') };
  list.querySelectorAll = s => (/data-open/.test(s) ? Object.values(bs) : []); K.X.doc.getElementById('caseRefresh').click(); await until(() => bs.a.f, 'list'); await sleep(700);
  await bs.a.f(); assert.equal(K.X.doc.getElementById('caseName').value, 'A');
  down = true; K.edit('1'); await sleep(1700); assert.equal(db.a.draft.surgeon, 'Dr A'); assert.equal(K.txt(), 'Kaydedilemedi');
  let asked = false; K.win.beforeunload({ preventDefault() { asked = true; } }); assert.ok(asked, 'closing now would lose the edit: asked');
  down = false; await until(() => db.a.draft.surgeon === 'Dr 1', 'tried again', 12000);
  slow = 1800; const opening = bs.b.f(); await sleep(200); K.edit('2'); await opening; await sleep(1500);
  assert.equal(db.b.draft.surgeon, 'Dr B', 'the opened case keeps its own draft'); assert.equal(db.a.draft.surgeon, 'Dr 2', 'the edit is in the case it was made in');
});

test('I2-B13: one case in two tabs: the tab behind does not overwrite the other one, it asks; both works are kept', async () => {
  // the case server's own rules (tests/server/test_server_audit.py: test_draft_changed_elsewhere_is_not_overwritten)
  const mk = id => ({ id, name: id, draft: null, rev: 0, by: '', vs: [] }), db = { a: mk('a'), b: mk('b') };
  const srv = async (u, o) => {
    const m = /\/cases\/(\w+)(\/draft|\/versions)?(?:\/(\d+))?$/.exec(u), b = o && o.body ? JSON.parse(o.body) : null; if (!/\/cases/.test(u)) throw new Error('offline');
    const c = m && db[m[1]], ver = v => { c.vs.unshift({ n: c.vs.length + 1, note: v.note, author: v.author, plan: v.plan, created_at: '2026-01-01T00:00:00Z' }); return c.vs[0].n; };
    if (!m) return js(Object.values(db).map(x => ({ id: x.id, name: x.name, rev: x.rev, updated_at: '2026-01-01T00:00:00Z' })));
    if (m[2] === '/versions') return js(b ? { n: ver(b) } : m[3] ? c.vs.find(v => v.n === +m[3]) : c.vs);
    if (o && o.method === 'PUT') {
      if (b.base_rev != null && b.base_rev !== c.rev && c.by !== b.by) return b.on_conflict === 'version' ? js({ rev: c.rev, parked: ver(b) }) : { ok: false, status: 409, json: async () => ({ error: 'changed' }) };
      if (JSON.stringify(c.draft) !== JSON.stringify(b.plan)) { c.rev++; c.by = b.by; } c.draft = b.plan; return js({ rev: c.rev, updated_at: '2026-01-01T00:00:00Z' });
    }
    return js(JSON.parse(JSON.stringify(c)));
  };
  const btn = id => ({ dataset: { open: id }, addEventListener(t, f) { this.f = f; }, classList: { toggle() {} } });
  const tab = async () => {
    const K = await shop(srv); await until(() => K.back() === 'Sunucu', 'backend'); K.bs = { a: btn('a'), b: btn('b') }; K.$ = id => K.X.doc.getElementById(id);
    if (!db.a.draft) { const p = K.St.planOf(); db.a.draft = { ...K.St.clone(p), surgeon: 'ilk' }; db.b.draft = { ...K.St.clone(p), surgeon: 'B' }; }
    const list = K.$('caseList'); list.querySelectorAll = s => (/data-open/.test(s) ? Object.values(K.bs) : []); K.$('caseRefresh').click(); await until(() => K.bs.a.f, 'list'); await sleep(700);
    K.asks = 0; const d = K.$('dlgClash'); d.open = false; d.showModal = () => { d.open = true; K.asks++; }; d.close = () => { d.open = false; };
    await K.bs.a.f(); await K.St.settled(); await sleep(1500); return K;
  };
  const kept = who => db.a.vs.some(v => v.plan.surgeon === who), draft = () => db.a.draft.surgeon;
  const A = await tab(), B = await tab();
  A.edit('A1'); await until(() => draft() === 'Dr A1', 'A saved'); A.edit('A2'); await until(() => draft() === 'Dr A2', 'a tab is not behind its own saves');
  assert.equal(A.asks, 0);
  // B edits without having seen A's work
  B.edit('B1'); await sleep(1800); assert.equal(draft(), 'Dr A2', 'A\'s work is not overwritten'); assert.equal(B.asks, 1, 'the person is asked');
  B.edit('B2'); await sleep(1500); assert.equal(draft(), 'Dr A2'); assert.equal(B.asks, 1, 'asked once, not at every edit');
  let held = false; B.win.beforeunload({ preventDefault() { held = true; } }); assert.ok(held, 'closing the tab before choosing asks');
  // this tab goes on: A's work becomes a version
  B.$('clashMine').click(); await until(() => draft() === 'Dr B2', 'B is the draft'); assert.ok(kept('Dr A2'), 'A\'s work is a version'); assert.ok(!B.$('dlgClash').open);
  // A comes back to the front: told before it edits anything; it takes B's work, its own is kept
  await A.win.focus(); assert.equal(A.asks, 1, 'told on coming back to the tab'); A.edit('A3'); await sleep(500);
  A.$('clashOther').click(); await until(() => A.$('surgeon').value === 'Dr B2', 'A shows B\'s work'); assert.ok(kept('Dr A3'), 'A\'s own work is a version'); assert.equal(draft(), 'Dr B2');
  await A.St.settled(); await sleep(1500); A.edit('A4'); await until(() => draft() === 'Dr A4', 'A saves again');
  // B leaves for another case with an edit nobody could save: kept as a version
  const asked = B.asks; B.edit('B5'); await sleep(500); await B.bs.b.f(); assert.equal(draft(), 'Dr A4'); assert.ok(kept('Dr B5'), 'the edit left behind is a version'); assert.equal(B.asks, asked); assert.equal(db.b.draft.surgeon, 'B');
  assert.ok(B.says.some(t => /numaralı sürüm olarak saklandı/.test(t)), 'and it is said');
});

await run('denetim 9: cases, saves and the leg CT');
await new Promise(r => process.stdout.write('', r)); process.exit(process.exitCode || 0);
