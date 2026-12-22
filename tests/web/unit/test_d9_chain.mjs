// Denetim 9, plan storage and the production STL chain (web/app.js, fibula.js, store.js, masks.js):
//  B1 a case waiting for its DICOM series keeps its saved draft while the sample is on screen
//  B2 the sample leg arriving after a case was opened adds no fibula plan to that case
//  B3 an edit made while the server works leaves the arriving STL out of date (mandible and fibula guide)
//  B4 a changed fibula screw (drill, sleeve) makes the fibula STL out of date; B5 an undo builds the fibula guide again
//  B6 another layer split, bone axis, in-plane cut point or condyle makes the STL out of date
//  B7 layer marks painted but not split by are kept as a draft: reopening does not apply them
// Synthetic bar and leg only; the server is a stub answering with a digest of the request. Run: node test_d9_chain.mjs
import { test, run, assert } from './lib/t.mjs';
import { studio, ready } from './lib/harness.mjs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const nx = 64, ny = 48, nz = 300, q = new Uint8Array(nx * ny * nz);
for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = i - 32, y = j - 24, z = k - 150; q[i + nx * (j + ny * k)] = (Math.hypot(x - 14, y) < 7 && Math.abs(z) < 135) || (Math.hypot(x + 12, y) < 14 && Math.abs(z) < 140) ? 200 : 0; }
const LEG = { dims: [nx, ny, nz], spacing: [1, 1, 1], origin: [-32, -24, -150], scale: 10, offset: -1000, data: zlib.gzipSync(Buffer.from(q)).toString('base64') };
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, what, ms = 90000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await sleep(30); } };

let onGuide = null, legGate = null, sent = [];
const fetchStub = async (url, o) => {
  if (/sample_leg/.test(url)) { if (legGate) await legGate; return { ok: true, json: async () => LEG }; }
  if (/\/guide(\?|$)/.test(url) && o && o.method === 'POST') { sent.push(o.body); if (onGuide) await onGuide(sent.length); return { ok: true, status: 200, json: async () => ({ stl_b64: Buffer.from(sha(o.body)).toString('base64'), watertight: true, bodies: 1, volume_mm3: 1000, faces: 10, ms: 1, production_ok: true, issues: [] }) }; }
  throw new Error('offline');
};
const fire = (P, id, type, value) => { const el = P.doc.getElementById(id); if (value !== undefined) el.value = value; (el.listeners[type] || []).forEach(f => f({ type, target: el })); };
async function bar(P, St, fp) {
  const S = St.S, G = P.eval('G'), sp = [0.8, 0.8, 0.8], n = [126, 60, 33], o = [-50, -24, -20], hu = new Int16Array(n[0] * n[1] * n[2]).fill(-1000);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) { const x = o[0] + i * 0.8, y = o[1] + j * 0.8, z = o[2] + k * 0.8; if (Math.abs(x) < 48 && (y / 10) ** 2 + ((z + 6) / 6) ** 2 < 1) hu[i + n[0] * (j + n[1] * k)] = 1200; }
  S.vol = { hu, nx: n[0], ny: n[1], nz: n[2], sp, origin: o, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], meta: {} };
  S.source = { type: fp.startsWith('sample:') ? 'sample' : 'dicom', name: fp.replace('sample:', ''), fp }; S.red = G.reduce(S.vol, 0.8); S.kind = 'dicom'; S.autoAnchor = false;
  await St.segment(true);
}

const P = studio({ server: 'http://s', extra: { fetch: fetchStub, AbortController, addEventListener() {}, removeEventListener() {} }, post: ['fibula.js', 'audit.js', 'masks.js'] });
const St = await ready(P), S = St.S, T = P.g.THREE, W = P.g, $ = id => P.doc.getElementById(id), V = (x, y, z) => new T.Vector3(x, y, z);
$('aiUrl').value = 'http://s';
const cur = () => !!(S.prod && S.prod.key === St.prodKey()), fcur = () => !!(S.fib.prod && S.fib.guide && S.fib.prod.key === S.fib.guide.key);
const calm = async () => { await St.settled(); await until(() => !W.Fibula.pending(), 'fibula guide'); await St.settled(); };

test('setup: guide and fibula guide with current production STLs', async () => {
  await bar(P, St, 'synthetic-d9'); await St.settled();
  S.anchor = { p: V(0, 0, 0), n: V(0, 0, 1), axis: V(1, 0, 0) }; S.g.split = 0;
  S.planes = [{ off: -18, yaw: 0, pitch: 0, w: 1.2, ok: false }, { off: 18, yaw: 0, pitch: 0, w: 1.2, ok: false }];
  S.guideOn = true; St.placeScrews(); await St.rebuildResection(); await St.regenerate();
  fire(P, 'fibSample', 'click'); await until(() => W.Fibula.active() && S.fib.guide, 'fibula'); await calm();
  await St.productionSTL(); assert.equal(sent.length, 2, $('prodMsg').textContent); assert.ok(cur() && fcur(), 'both current');
});

test('B3: an edit made while the server works leaves the arriving STLs out of date', async () => {
  const wall = S.g.wall; onGuide = async n => { if (n === 3) S.g.wall = wall + 1.5; };
  await St.productionSTL(); onGuide = null;
  assert.ok(!cur(), 'the STL of the old wall is not the new plan\'s');
  assert.match($('prodMsg').textContent, /Plan değişti; üretim STL'ini yeniden alın/);
  S.g.wall = wall; assert.ok(cur(), 'back at the plan it was made for it is current again');
  // the fibula guide replaced while its own request runs
  const G0 = S.fib.guide; onGuide = async n => { if (n === 6) S.fib.guide = Object.assign({}, G0, { key: 'another' }); };
  await St.productionSTL(); onGuide = null; assert.equal(sent.length, 6);
  assert.ok(!fcur(), 'the STL of the replaced fibula guide is not the new one\'s'); S.fib.guide = G0;
});

test('B6: every field the request is made of is in the key: bone, bone axis, in-plane cut point, condyle, wrap profile', async () => {
  const k0 = St.prodKey(), ch = (f, g) => { f(); const k = St.prodKey(); g(); assert.notEqual(k, k0, String(f)); assert.equal(St.prodKey(), k0, 'restored'); };
  const F = S.maskF; ch(() => { S.maskF = F.slice(); S.maskF[F.findIndex(x => x > 0.9)] = 0; }, () => { S.maskF = F; });
  ch(() => { S.maskF = F.slice(); S.maskF.reverse(); }, () => { S.maskF = F; });
  S.maskF = F.slice(); assert.equal(St.prodKey(), k0, 'the same bone segmented again keeps the STL'); S.maskF = F;
  const ax = S.anchor.axis; ch(() => { S.anchor.axis = V(0.99, 0.14, 0).normalize(); }, () => { S.anchor.axis = ax; });
  ch(() => { S.planes[0].pv = 1; }, () => { delete S.planes[0].pv; }); ch(() => { S.planes[0].pn = 1; }, () => { delete S.planes[0].pn; });
  ch(() => { S.lesion.condyle = 'R'; }, () => { S.lesion.condyle = null; });
  const w = S.result.wrapProfile; ch(() => { S.result.wrapProfile = [[0, -3]]; }, () => { S.result.wrapProfile = w; });
});

test('B4, B5: a changed fibula drill diameter needs a new STL, and an undo builds the guide of the restored plan', async () => {
  await St.productionSTL(); assert.ok(fcur()); const before = St.clone(St.planOf()), last = W.Fibula.state().last, d0 = S.fib.guide.ctx.scs[0].sc.d;
  const fsc = S.fib.guide.ctx.fsc.map(f => Object.assign({}, f)); fsc[0].d = d0 + 0.7;
  const p2 = St.clone(before); p2.fibula.fsc = St.clone(fsc);
  await St.applyPlan(p2); await calm();
  assert.equal(S.fib.guide.ctx.scs[0].sc.d, d0 + 0.7, 'the guide on screen is the new drill\'s');
  await St.productionSTL(); assert.ok(fcur()); const s2 = S.fib.prod.sha256;
  await St.applyPlan(before); await calm();
  assert.equal(S.fib.guide.ctx.scs[0].sc.d, d0, 'undo: the guide is built again for the restored plan');
  assert.ok(!fcur(), 'no STL of the undone plan'); await St.productionSTL(); assert.notEqual(S.fib.prod.sha256, s2);
  assert.ok(last);
});

test('a sleeve thinner than the printable wall is critical, on both guides', async () => {
  const text = () => { St.renderChecks(); return $('checks').innerHTML; }, sc = S.screws[0], D = sc.D, d = sc.d;
  assert.ok(!/kovanının duvarı/.test(text()), 'default sleeves pass'); sc.D = sc.d + 0.8; assert.match(text(), /Vida 1 kovanının duvarı 0[.,]4 mm/); sc.D = sc.d + 2; assert.ok(!/kovanının duvarı/.test(text())); sc.D = D; sc.d = d;
  const f = S.fib.plan.fsc, own = S.fib.guide.ctx.fsc.map(x => Object.assign({}, x)); own[0].D = own[0].d; S.fib.plan.fsc = own;
  assert.ok(W.Fibula.checks().some(c => c[0] === 'crit' && /Fibula vidası 1 kovanının duvarı 0/.test(c[2])), 'fibula'); if (f) S.fib.plan.fsc = f; else delete S.fib.plan.fsc;
});

test('a slot wing that follows an oblique cut past the body is reported; what is still cut off is a warning with its length', () => {
  const R = S.result, w = R.wings, pls = R.pls, g = S.g, h = g.L / 2, at = (yaw, off) => ({ N: V(Math.cos(yaw), Math.sin(yaw), 0), p: V(off, 0, 0) });
  R.wings = [[-40, 40], null]; R.pls = [at(0, 14), at(0, -14)]; assert.equal(St.wingCuts(R).length, 0, 'a straight cut keeps its wing');
  // u = 14 - v tan(yaw) reaches 48 mm at v = -40: inside the wing's reach nothing is lost
  R.pls = [at(0.7, 14), at(0, -14)]; R.wings = [[-40, 40, -h, 50], null]; let c = St.wingCuts(R); assert.equal(c.length, 1); assert.ok(c[0].i === 0 && c[0].lost === 0 && Math.abs(c[0].over - (50 - h)) < 1e-9, JSON.stringify(c));
  St.renderChecks(); assert.match($('checks').innerHTML + $('checksInfo').innerHTML, /gövdenin ucunu/); assert.doesNotMatch($('checks').innerHTML, /kısa kalıyor/);
  R.wings = [[-40, 40, -h, 40], null]; c = St.wingCuts(R); assert.ok(Math.abs(c[0].lost - (40 - 26 / Math.tan(0.7))) <= 1, JSON.stringify(c));
  St.renderChecks(); assert.match($('checks').innerHTML, /kanadı guide'ın ucunda/); R.wings = w; R.pls = pls; St.renderChecks();
});

test('B7: layer marks not split by are stored as a draft; reopening keeps the bone on screen', async () => {
  // (without a guide: every split would build both guides again)
  await St.applyPlan(Object.assign(St.clone(St.planOf()), { fibula: null, guideOn: false, planes: [], screws: [], anchor: null })); S.guideOn = false; S.anchor = null; S.planes = []; S.screws = []; await St.settled();
  const M = W.Masks, n = () => S.mask.reduce((a, x) => a + (x ? 1 : 0), 0), whole = n(), G = P.eval('G'), r = S.red;
  // the marks through the plan storage, as a file holds them: two layers, the bar's two halves
  const rle = a => { const out = []; let c = 0, run = 0; for (const b of a) { if (b === c) run++; else { out.push(run.toString(36)); c ^= 1; run = 1; } } out.push(run.toString(36)); return out.join(','); };
  const box = (x0, x1) => { const a = new Uint8Array(r.nx * r.ny * r.nz); for (let v = 0; v < a.length; v++) { const w = G.worldOf(r, v % r.nx, ((v / r.nx) | 0) % r.ny, (v / (r.nx * r.ny)) | 0); if (S.mask[v] && w[0] > x0 && w[0] < x1) a[v] = 1; } return a; };
  const A = rle(box(-40, -30)), B = rle(box(30, 40)), B2 = rle(box(-10, 40)), L = [{ name: 'A', color: 1 }, { name: 'B', color: 2 }], base = { dims: [r.nx, r.ny, r.nz], layers: L, plan: [1] };
  const X = W.PlanExt.masks, J = JSON.stringify;
  // marks only, never split by
  await X.set({ ...base, seeds: [A, B], off: 1 }); await St.settled();
  assert.ok(!M.active() && n() === whole, 'marks alone leave the bone whole'); assert.equal(X.get().off, 1); const h0 = W.Audit.planHash();
  await St.segment(false); assert.equal(n(), whole, 'a new threshold does not split by them either');
  await M.run(); await St.settled(); const half = n(); assert.ok(M.active() && half < whole * 0.7, `split ${half}/${whole}`);
  const g1 = X.get(); assert.ok(!g1.off && !g1.draft); const h1 = W.Audit.planHash(); assert.notEqual(h1, h0, 'the split is plan content');
  // a changed mark waiting for "Ayır"
  await X.set({ ...g1, draft: [A, B2] }); await St.settled(); assert.equal(n(), half, 'reopened: the bone that was on screen'); assert.equal(J(X.get()), J({ ...g1, draft: [A, B2] }), 'the draft survives');
  assert.equal(W.Audit.planHash(), h1, 'a draft is no plan content'); await St.segment(false); assert.equal(n(), half);
  await M.run(); await St.settled(); assert.ok(n() < half, 'pressed: the new marks apply');
  // a file written before this change (no off / draft) opens split, as it did
  await X.set({ ...base, seeds: [A, B] }); await St.settled(); assert.ok(M.active() && n() === half);
});

test('B2: a case opened while the sample leg loads gets no fibula plan', async () => {
  const P2 = studio({ extra: { fetch: fetchStub, addEventListener() {}, removeEventListener() {} }, post: ['fibula.js'] }), St2 = await ready(P2), S2 = St2.S;
  await sleep(200); await bar(P2, St2, 'sample:mandible_ct'); const plan = St2.clone(St2.planOf());
  let open; legGate = new Promise(r => { open = r; });
  const pair = St2.samplePair('mandible_ct'); await sleep(50); await St2.applyPlan(plan); open(); legGate = null; await pair;
  assert.ok(!P2.g.Fibula.active() && !S2.fib, 'no fibula added'); assert.equal(St2.planOf().fibula, null);
  await St2.samplePair('mandible_ct'); assert.ok(P2.g.Fibula.active(), 'a fresh sample still gets its leg');
});

test('B1: a case waiting for its DICOM keeps its draft; work on the sample goes to its own case', async () => {
  const ls = new Map(), localStorage = { getItem: k => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k) };
  const draft = { schema: 1, source: { type: 'dicom', name: 'BT', fp: 'patient' }, planes: [{ off: 3, yaw: 0, pitch: 0, w: 1.2 }] };
  ls.set('yolmed.cases.v1', JSON.stringify({ cases: { h1: { name: 'Vaka 1', updated_at: '2026-01-01', draft } }, versions: {} })); ls.set('yolmed.lastCase', JSON.stringify({ backend: 'Bu tarayıcı', id: 'h1' }));
  let press = []; const P3 = studio({ extra: { fetch: async () => { throw new Error('offline'); }, addEventListener() {}, removeEventListener() {} }, post: [] }), St3 = await ready(P3), S3 = St3.S;
  P3.g.localStorage = localStorage; P3.doc.addEventListener = (t, f) => { if (t === 'pointerdown') press.push(f); }; P3.load('store.js');
  const db = () => JSON.parse(ls.get('yolmed.cases.v1')).cases;
  await sleep(100); await bar(P3, St3, 'sample:mandible_ct'); St3.emit('volume', { restoring: true });
  await until(() => P3.doc.getElementById('saveState').textContent === 'DICOM bekleniyor', 'waiting', 8000);
  S3.anchor = { p: new P3.g.THREE.Vector3(0, 0, 0), n: new P3.g.THREE.Vector3(0, 0, 1), axis: new P3.g.THREE.Vector3(1, 0, 0) }; S3.planes = [{ off: 9, yaw: 0, pitch: 0, w: 1.2 }]; St3.emit('changed');   // a derived change (the leg arriving)
  await sleep(1700); assert.deepEqual(db().h1.draft, draft, 'draft untouched by a derived change'); assert.equal(Object.keys(db()).length, 1);
  press.forEach(f => f({ type: 'pointerdown', isTrusted: true, target: null })); S3.planes = [{ off: 11, yaw: 0, pitch: 0, w: 1.2 }]; St3.emit('changed');
  await sleep(1700); assert.deepEqual(db().h1.draft, draft, 'draft untouched by the user\'s work'); const other = Object.keys(db()).filter(k => k !== 'h1');
  assert.equal(other.length, 1, 'that work has its own case'); assert.equal(db()[other[0]].draft.planes[0].off, 11);
  // the patient's series is loaded: the waiting case is the open one again
  S3.source = draft.source; St3.emit('planApplied', draft); assert.equal(P3.doc.getElementById('caseName').value, 'Vaka 1');
  press.forEach(f => f({ type: 'pointerdown', isTrusted: true, target: null })); S3.planes = [{ off: 4, yaw: 0, pitch: 0, w: 1.2 }]; St3.emit('changed');
  await sleep(1700); assert.equal(db().h1.draft.planes[0].off, 4, 'and is saved to again'); assert.equal(Object.keys(db()).length, 2);
});

test('a marginal resection: the mandible production request carries the horizontal slot, the fibula request does not', async () => {
  // (the guide on the side of the bar, so the height is along the bone's z axis)
  const split = S.g.split; S.lesion.condyle = null; S.anchor = { p: V(0, -10, -6), n: V(0, -1, 0), axis: V(1, 0, 0) }; S.g.rot = 0;
  S.planes = [{ off: -15, yaw: 0, pitch: 0, w: 1.2, ok: false }, { off: 15, yaw: 0, pitch: 0, w: 1.2, ok: false }]; S.lesion.from = -12; S.lesion.to = 12;
  S.lesion.marginal = 5; assert.ok(St.margPlane(), 'marginal plane');
  try {
    // (a marginal resection keeps one guide; two guides send the same shared inputs, Q in productionSTL)
    S.guideOn = true; S.g.split = 0; St.placeScrews(); await St.regenerate(); await St.settled(); const n0 = sent.length;
    await St.productionSTL(); const [jaw, ...rest] = sent.slice(n0).map(b => JSON.parse(b)), h = jaw.planes[jaw.planes.length - 1];
    assert.ok(jaw.planes.length === 3 && h.clip && h.clip.length === 2, 'the horizontal slot'); assert.ok(jaw.planes.slice(0, 2).every(p => p.clip), 'the upright slots stop at it');
    assert.ok(rest.every(q => q.planes.every(p => !p.clip)), 'the fibula guide has no part of it');
  } finally { S.g.split = split; delete S.lesion.marginal; }
});

await run('denetim 9: plan storage and production chain');
await new Promise(r => process.stdout.write('', r)); process.exit(process.exitCode || 0);
