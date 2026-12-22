// Denetim 9, ankle (malleolar fracture) findings, on the synthetic ankle and the synthetic CT of both ankles:
//  1 the production request of the cutting guide has the brush and eraser edits (painted cells as full bone); 2 the report lists the checks the screen
//  shows; 3 the reduction approval goes when the case type is left; 4, 8 an item belongs to its piece, not to a name;
//  5 approvals drop with the shape of the bone; 6 a planned drill guide is not lost on reopening; 7 its sleeve choice is
//  part of its approval; 9 the side follows the planned leg; 10 the opening warning needs no preview; 11 the mirror is
//  fitted again after the tibia moves; 12 screw numbers survive reopening; 13 cerceve.json has the correction; 14 screw
//  messages with a name in them are English; 15 an unknown side stays unknown.
// Run: node test_d9_ankle.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test, run, assert, near } from './lib/t.mjs';
import { studio, ready, plain, REPO } from './lib/harness.mjs';

const ANKLE = JSON.parse(fs.readFileSync(path.join(REPO, 'web', 'sample_ankle.json'), 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms)), clone = x => JSON.parse(JSON.stringify(x));
const until = async (f, ms = 300000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await sleep(50); } };
// a fresh page with the ankle case open
async function session(data = ANKLE) {
  const P = studio({ extra: { fetch: async u => { if (/sample_ankle/.test(u)) return { json: async () => data }; throw new Error('offline'); } } });
  const St = await ready(P), W = P.g, T = W.THREE, V = (...a) => new T.Vector3(...a), $ = id => P.doc.getElementById(id);
  P.eval(`window.CaseType = (() => { let cur = 'mandible'; return { get: () => cur, set(x) { if (x !== cur) { cur = x; Studio.emit('caseType', x); } } }; })();`);
  for (const f of ['segedit', 'masks', 'audit', 'ankle', 'anklm', 'ankguide', 'ankscrew', 'ankcorr', 'ankplate', 'ankmirror']) P.load(f + '.js');
  const A = W.Ankle, x = { P, St, W, T, V, $, A, S: St.S, G: W.AnkGuide, SC: W.AnkScrew, C: W.AnkCorr, PL: W.AnkPlate, M: W.AnkMirror };
  x.settle = async () => { await sleep(60); await until(() => !A.building() && A.pieces().length > 0); await sleep(200); };
  x.idx = n => A.pieces().findIndex(p => p.name === n); x.pc = n => A.pieces()[x.idx(n)];
  x.approveAll = () => A.items().forEach(i => A.itemOk(i) || A.approveItem(i.k));
  x.ok = k => { const i = A.items().find(z => z.k === k || (k instanceof RegExp && k.test(z.k))); return i ? A.itemOk(i) : null; };
  x.rle = a => { const out = []; let cur = 0, n = 0; for (let k = 0; k < a.length; k++) { if (a[k] === cur) n++; else { out.push(n.toString(36)); cur ^= 1; n = 1; } } out.push(n.toString(36)); return out.join(','); };
  x.edit = async (add, del) => { const r = x.S.red, z = new Uint8Array(x.S.labels.length); W.PlanExt.seg.set(add || del ? { dims: [r.nx, r.ny, r.nz], add: x.rle(add || z), del: x.rle(del || z) } : null); await St.rebuildBone(false); await x.settle(); };
  // voxels chosen by their label and world position
  x.vox = f => { const r = x.S.red, L = A.labels(), m = new Uint8Array(L.length); for (let k = 0, v = 0; k < r.nz; k++) for (let j = 0; j < r.ny; j++) for (let i = 0; i < r.nx; i++, v++) if (f(L[v], V(...[0, 1, 2].map(a => r.origin[a] + i * r.sp[0] * r.axes[0][a] + j * r.sp[1] * r.axes[1][a] + k * r.sp[2] * r.axes[2][a])))) m[v] = 1; return m; };
  x.reduce = () => data.truth.forEach(t => { const i = x.idx(t.name); if (i >= 0) A.setMotion(i, V(...t.move).negate(), new T.Quaternion().setFromAxisAngle(V(...t.rot_axis).normalize(), t.rot_deg * Math.PI / 180).invert(), true); });
  x.place = () => { const t = x.pc('Tibia'), s = V(t.c.x, t.c.y, t.c.z + 5); let q; for (let d = 0; d < 40; d += .1) { q = s.clone().add(V(0, -d, 0)); if (A.sdfAt(t, q) > 0) break; } x.G.place(t, q, V(0, -1, 0)); };
  // the engineer's and the surgeon's approval of the plan as it is
  x.sign = () => { const Au = W.Audit, h = Au.planHash(), mk = e => { e.hash = Au.sha256([e.prev, e.n, e.at, e.role, e.name, e.action, e.comment, e.plan].join('|')); return e; };
    const a = mk({ n: 1, at: '2026-12-22T10:00:00Z', role: 'eng', name: 'Muh', action: 'onay', comment: '', plan: h, prev: '0'.repeat(64) }), b = mk({ n: 2, at: '2026-12-22T10:01:00Z', role: 'sur', name: 'Dr Test', action: 'onay', comment: '', plan: h, prev: a.hash }); W.PlanExt.audit.set({ log: [a, b] }); };
  x.signed = () => W.Audit.status('eng').ok && W.Audit.status('sur').ok;
  await until(() => !(St.loadBusy && St.loadBusy())); W.CaseType.set('ankle'); await St.loadSample('ankle'); await x.settle(); $('surgeon').value = 'Dr Test';
  return x;
}
const X = await session(), { A, G, SC, C, PL, W, St, S, T, V, $ } = X;
const Q0 = () => new T.Quaternion();
X.reduce(); X.place();

test('1: the production request holds the painted bone of this piece only, and leaves the erased bone out', async () => {
  await G.make(); const f0 = G.frame(), t0 = X.pc('Tibia'), fib = X.pc('Fibula');
  const add = X.vox((l, w) => { if (l) return false; const d = w.clone().sub(f0.P); return (Math.abs(d.dot(f0.u)) < 10 && Math.abs(d.dot(f0.v)) < 6 && A.sdfAt(t0, w) < 2.6 && d.dot(f0.n) > -3) || (Math.abs(w.z - f0.P.z) < 4 && A.sdfAt(fib, w) < 1.5); });
  const del = X.vox((l, w) => { const d = w.clone().sub(f0.P); return l === t0.label && Math.abs(d.dot(f0.u) - 16) < 3 && Math.abs(d.dot(f0.v)) < 5 && d.dot(f0.n) > -4; });
  await X.edit(add, del); await G.make();
  let c = null; const keep = St.serverGuide; St.serverGuide = async q => { c = q; throw new Error('request only'); }; try { await G.production(); } finally { St.serverGuide = keep; }
  const q = St.guideRequest(c), b = Buffer.from(q.mask_b64, 'base64'), k = q.crop, lab = X.pc('Tibia').label, L = A.labels();
  const at = w => { const d = w.toArray().map((x, a) => x - k.origin[a]), i = k.axes.map((ax, a) => Math.round((d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2]) / k.sp[a])); return i.every((x, a) => x >= 0 && x < [k.nx, k.ny, k.nz][a]) ? b[i[0] + k.nx * (i[1] + k.ny * i[2])] : -1; };
  const n = { mine: 0, mineIn: 0, other: 0, otherIn: 0, del: 0, delIn: 0 }; let v = -1;
  X.vox((l, w) => { v++; if (!add[v] && !del[v]) return false; const x = at(w); if (x < 0) return false; const g = del[v] ? 'del' : L[v] === lab ? 'mine' : 'other'; n[g]++; if (g === 'mine' ? x === 255 : x >= 128) n[g + 'In']++; return false; });
  await X.edit(null, null);
  assert.ok(n.mine > 300 && n.del > 30, JSON.stringify(n)); assert.equal(n.mineIn, n.mine, JSON.stringify(n)); assert.equal(n.otherIn, 0, JSON.stringify(n)); assert.equal(n.delIn, 0, JSON.stringify(n));
});
test('1: the plate and the drill guide are built on the edited bone', async () => {
  PL.set('nP', 2); await PL.make(); const o = C.result().o, x = o.f.P.clone().addScaledVector(o.f.u, 12).addScaledVector(o.f.n, 1.2);
  assert.ok(C.field(o, true)(x) > 0);
  await X.edit(X.vox((l, w) => !l && w.distanceTo(x) < 4), null); await G.make(); await PL.make();
  let c = null; const keep = St.serverGuide; St.serverGuide = async q => { c = q; throw new Error('request only'); }; try { await PL.production(); } finally { St.serverGuide = keep; }
  const i = X.P.eval('G').indexOf(S.red, x.toArray()).map(Math.round); assert.equal(c.F[i[0] + S.red.nx * (i[1] + S.red.ny * i[2])], 1);
  assert.ok(A.sdfAt(X.pc('Tibia'), x) < 0, 'the field the drill guide is built on');
  await X.edit(null, null);
});
test('2: the report lists the checks of the screen; "all passed" only when there is none; the plate is in it', async () => {
  await G.make(); PL.set('nP', 2); PL.set('first', 6); await PL.make(); A.renderChecks();
  const want = S.checkList.filter(c => c[0] !== 'info'); assert.ok(want.some(c => c[0] === 'crit'));
  const h = A.reportHTML().replace(/&#39;/g, "'").replace(/&quot;/g, '"'); want.forEach(c => assert.ok(h.includes(c[2].slice(0, 40)), c[2]));
  assert.ok(!h.includes('Tüm kontroller geçti')); assert.match(h, /<h2>Dış plak<\/h2>/); assert.match(h, /Distal vida 3/);
  const keep = W.ExtraChecks.splice(0); const chk = A.checks; X.reduce();
  try { if (!chk().some(c => c[0] !== 'info')) assert.match(A.reportHTML(), /Tüm kontroller geçti/); } finally { W.ExtraChecks.push(...keep); }
});
test('13: cerceve.json names the plate and correction files and holds the turn that gives the corrected tibia', async () => {
  const i = X.idx('Tibia'), tib = A.pieces()[i]; A.setMotion(i, V(3, -2, 1), Q0().setFromAxisAngle(V(0, 0, 1), .3), true);
  try {
    await C.toggle(true); await G.make(); await PL.make(); const k = JSON.parse(A.frameJSON()), names = A.packFiles().map(f => f.name);
    for (const n of names.filter(x => /^(plak|duzeltme|guide)\/.*stl$/.test(x))) assert.ok(Object.keys(k.dosyalar).some(g => new RegExp('^' + g.replace(/\./g, '\\.').replace(/\*/g, '.*') + '$').test(n)), n);
    const d = k.duzeltme, o = C.result().o; assert.ok(d); near(d.aci_derece, 8, 1e-9);
    const x = o.f.P.clone().addScaledVector(o.f.u, -25), h = V(...d.mentese), q = Q0().setFromAxisAngle(V(...d.eksen), d.aci_derece * Math.PI / 180);
    const got = A.toWorld(tib, x).sub(h).applyQuaternion(q).add(h), exp = A.toWorld(tib, x.clone().applyMatrix4(o.M)); assert.ok(got.distanceTo(exp) < 0.01, `${got.distanceTo(exp)} mm`);
    assert.ok(A.toWorld(tib, x).sub(V(...d.kesi_noktasi)).dot(V(...d.kesi_normali)) < 0);
  } finally { A.setMotion(i, V(), Q0(), true); await C.toggle(false); W.PlanExt.ankPlate.set(null); }
});
test('10: an opening over the sample threshold warns before the preview is computed', () => {
  W.PlanExt.ankGuide.set(clone(W.PlanExt.ankGuide.get())); C.toggle(false); A.setMotion(X.idx('Talus'), V(0.01, 0, 0), Q0(), true); assert.equal(C.result(), null); const lim = C.LIM.open; C.LIM.open = 2;
  try { assert.ok(C.checks().some(c => /menteşe/.test(c[2])), 'warned'); C.LIM.open = 9; assert.equal(C.checks().length, 0); } finally { C.LIM.open = lim; A.setMotion(X.idx('Talus'), V(), Q0(), true); }
});
test('5: wedge, guide and screw approvals drop when the bone is edited, and hold when the edit is taken back', async () => {
  SC.template('mm'); await G.make(); X.approveAll(); assert.ok(X.ok('wedge') && X.ok('guide') && X.ok(/^screw/));
  const o = C.geom(), lab = X.pc('Tibia').label, w0 = SC.world(SC.screws()[0]), del = X.vox((l, w) => { if (l !== lab) return false; const d = w.clone().sub(o.hinge); return Math.abs(d.dot(o.N)) < 8 && d.dot(o.a) < 4; });
  await X.edit(null, del); await G.make(); assert.equal(X.ok('wedge'), false, 'wedge'); assert.equal(X.ok('guide'), false, 'guide'); assert.equal(X.ok(/^screw/), false, 'screw through the tibia');
  await X.edit(null, null); await G.make(); assert.ok(X.ok('wedge') && X.ok('guide') && X.ok(/^screw/), 'edit taken back');
  // the opposite bone moved: a product decision, unchanged here
  A.setMotion(X.idx('Tibia'), V(0, 0, 1), Q0(), true); assert.equal(X.ok(/^screw/), true); A.setMotion(X.idx('Tibia'), V(), Q0(), true); assert.ok(w0);
});
test('4: the approval follows the piece after a rename', () => {
  const i = X.idx('Medial malleol'), p = A.pieces()[i], t = p.t.clone(), q = p.q.clone(); X.approveAll();
  A.rename(i, 'Parça 7'); X.approveAll(); assert.equal(X.ok(/^screw/), true); A.setMotion(i, t.clone().add(V(5, 0, 0)), q, true);
  try { assert.equal(X.ok(/^screw/), false); } finally { A.setMotion(i, t, q, true); A.rename(i, 'Medial malleol'); }
});
test('7: another sleeve is another drill guide: approved again', async () => {
  const r = await SC.drillGuide('Medial malleol'); assert.ok(r.ok); X.approveAll(); assert.equal(X.ok('drill'), true); const d0 = SC.drillInfo().info.sleeves[0].d;
  const g = clone(W.PlanExt.ankGuide.get()); W.PlanExt.ankGuide.set(Object.assign(clone(g), { prm: Object.assign({}, g.prm, { sleeve: 'metal' }) }));
  await SC.drillGuide('Medial malleol'); assert.ok(SC.drillInfo().info.sleeves[0].d > d0 + 0.5); assert.equal(X.ok('drill'), false); W.PlanExt.ankGuide.set(g);
});
let saved = null, oldPlan = null;
test('6, 12: a planned drill guide and the approvals after reopening in a new session', async () => {
  W.PlanExt.ankGuide.set(null); W.PlanExt.ankPlate.set(null); SC.remove(SC.screws()[0].id); assert.deepEqual([...SC.screws().map(s => s.id)], [2]);
  await SC.drillGuide('Medial malleol'); if (!A.approved()) A.approve(); X.approveAll(); X.sign(); A.renderChecks(); assert.ok(A.packReady(), JSON.stringify(St.pendingList())); saved = clone(St.planOf());
  const Y = await session(); await Y.St.applyPlan(clone(saved)); await Y.settle(); Y.A.renderChecks();
  assert.ok(Y.signed(), '12: the plan is the same: both approvals stand');
  const it = Y.A.items().find(i => i.k === 'drill'); assert.ok(it && it.due, 'the drill guide waits for its rebuild'); assert.equal(Y.A.packReady(), false); assert.ok(Y.SC.drillChecks().length > 0);
  await Y.SC.drillGuide('Medial malleol'); Y.A.renderChecks(); assert.ok(Y.ok('drill'), 'the same drill guide: its approval stands'); assert.ok(Y.A.packReady());
  Y.SC.dropDrill(); assert.ok(!Y.A.items().some(i => i.k === 'drill')); assert.equal(Y.signed(), false, 'taking it out is a plan change');
});
test('an older plan (no shapes, no drill field) keeps its approvals; its drill guide is asked for', async () => {
  oldPlan = clone(saved); delete oldPlan.ext.ankDrill; Object.values(oldPlan.ext.ankAppr).forEach(a => { delete a.dep; });
  const Y = await session(); await Y.St.applyPlan(clone(oldPlan)); await Y.settle();
  assert.equal(Y.ok(/^screw/), true); assert.ok(Y.A.items().find(i => i.k === 'drill').due);
  Y.sign(); await Y.SC.drillGuide('Medial malleol'); assert.ok(Y.ok('drill')); assert.ok(Y.signed(), 'the plan content did not change');
  // from the opening on, its approvals are bound to the bone too
  const lab = Y.pc('Medial malleol').label; let n = 0; await Y.edit(null, Y.vox(l => l === lab && n++ < 40)); assert.equal(Y.ok(/^screw/), false);
});
test('8, 4: two fragments with one name: each has its own drill guide and approval', async () => {
  const Y = await session(); Y.reduce(); const i = Y.idx('Medial malleol'), p = Y.A.pieces()[i], ps = p.mesh.geometry.attributes.position.array; let a, b;
  for (let v = 0; v < ps.length; v += 3) { const x = Y.V(ps[v], ps[v + 1], ps[v + 2]); if (!a || x.y < a.y) a = x; if (!b || x.y > b.y) b = x; }
  assert.ok(Y.A.splitPiece(i, Y.A.toWorld(p, a), Y.A.toWorld(p, b))); await Y.settle();
  const mm = Y.A.pieces().filter(q => q.name === 'Medial malleol'); assert.equal(mm.length, 2);
  mm.forEach(q => assert.ok(Y.SC.clickAt(Y.A.toWorld(q, q.c).add(Y.V(25, 0, 0)), Y.V(1, 0, 0)))); Y.approveAll();
  const k = Y.A.pieces().indexOf(mm[1]), its = () => Y.A.items().filter(z => /^screw/.test(z.k)).map(Y.A.itemOk); assert.deepEqual([...its()], [true, true]);
  await Y.SC.drillGuide(mm[1]); const dg = Y.SC.drillInfo(); assert.ok(dg); assert.equal(dg.piece, mm[1]); assert.equal(dg.scs.length, 1);
  Y.A.setMotion(k, mm[1].t.clone().add(Y.V(-1.5, 0, 2)), new Y.T.Quaternion().setFromAxisAngle(Y.V(0, 0, 1), .14).multiply(mm[1].q), true);
  assert.deepEqual([...its()], [true, false]);
  const w = Y.SC.world(Y.SC.screws()[1]), sc = dg.scs[0]; assert.ok(Y.A.toWorld(dg.piece, sc.entry).distanceTo(w.E) < 0.01); assert.ok(sc.dir.clone().applyQuaternion(dg.piece.q).angleTo(w.d) < 1e-3);
});
test('3: leaving the case type drops the reduction approval with the motions; undo brings both back', async () => {
  if (!A.approved()) A.approve(); assert.ok(A.approved()); const plan = clone(St.planOf()), src = S.source; S.source = Object.assign({}, src, { type: 'dicom' });
  try { W.CaseType.set('mandible'); await sleep(200); W.CaseType.set('ankle'); await X.settle(); assert.equal(A.pieces().filter(A.moved).length, 0); assert.equal(A.approved(), false); } finally { S.source = src; }
  await St.applyPlan(plan); await X.settle(); assert.ok(A.approved()); assert.ok(A.pieces().some(A.moved));
});
test('15: a side set to unknown stays unknown after reopening, with the approval given on it', async () => {
  const s = $('ankSide'); s.value = ''; s.dispatchEvent(new W.Event('change')); A.approve(); assert.equal(A.meta().side, ''); assert.ok(A.approved());
  const Y = await session(); assert.equal(Y.A.meta().side, 'R'); await Y.St.applyPlan(clone(St.planOf())); await Y.settle(); assert.equal(Y.A.meta().side, ''); assert.ok(Y.A.approved());
});
test('14: screw messages that name a piece or a screw are English in the English interface', () => {
  const noop = () => {}, I = plain({ localStorage: { getItem: () => 'en', setItem: noop }, document: { readyState: 'complete', documentElement: { lang: 'tr', nodeType: 1, firstChild: null, hasAttribute: () => false }, title: '', getElementById: () => null, addEventListener: noop }, MutationObserver: class { observe() {} disconnect() {} }, alert: noop, confirm: () => true, prompt: () => null, Event: class { constructor(t) { this.type = t; } }, dispatchEvent: noop });
  I.load('i18n_en.js'); I.load('i18n.js'); const keep = W.I18N; W.I18N = { t: I.eval('I18N.t') }; X.P.eval('globalThis.I18N = window.I18N');
  try {
    SC.template('mm'); SC.template('synd'); SC.template('post'); const s = SC.screws(), w = SC.world(s[s.length - 1]); SC.clickAt(w.E.clone(), w.d.clone().negate());
    const all = []; const take = () => all.push(...SC.checks().map(c => c[2])); take(); SC.screws().forEach(z => SC.set(z.id, 'L', 12)); take(); SC.screws().forEach(z => SC.set(z.id, 'L', 110)); take();
    [/does not cross the fracture \(only in/, /in the far piece/, /collides with/].forEach(r => assert.ok(all.some(m => r.test(m)), `${r} in ${all.join(' | ')}`));
    all.forEach(m => assert.ok(!/[çğıöşüÇĞİÖŞÜ]|malleol\b|vidas/.test(m), m)); assert.ok(!/karşı parçada|kırık hattını|ile çakışıyor/.test(A.reportHTML()));
  } finally { W.I18N = keep; X.P.eval('globalThis.I18N = window.I18N'); }
});
const OUT = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'd9ank-')), 'bil.json');
execFileSync('python3', [path.join(REPO, 'tools', 'make_ankle_bilateral.py'), OUT]);
const B = await session(JSON.parse(fs.readFileSync(OUT, 'utf8'))), BT = JSON.parse(fs.readFileSync(OUT, 'utf8')).truth;
test('11: the mirror is fitted again after the tibia moves', async () => {
  const off = B.V(0, 5, 0), i = B.idx('Posterior malleol'), p = B.A.pieces()[i], tr = BT.find(x => x.name === 'Posterior malleol'), err = o => B.A.toWorld(p, p.c).distanceTo(p.c.clone().add(B.V(...tr.move).negate()).add(o));
  await B.M.align(i); assert.ok(err(B.V()) < 0.6, `${err(B.V())}`); const t0 = B.M.template().t.clone();
  // the tibia moves with the fragment still on it, as when the shaft is brought onto the talus
  B.A.setMotion(B.idx('Tibia'), off, new B.T.Quaternion(), true); B.A.setMotion(i, p.t.clone().add(off), p.q.clone(), true);
  await B.M.align(i); const d = B.M.template().t.clone().sub(t0).distanceTo(off); assert.ok(d < 0.1, `template ${d} mm from the moved tibia`); assert.ok(err(off) < 0.6, `${err(off)} mm from the moved tibia`); B.A.reset(null);
});
test('9: another leg planned: the side follows it, also in the report', async () => {
  assert.equal(B.A.meta().side, 'R'); B.A.setRoi({ side: 'L' }); await B.settle(); assert.equal(B.A.roiInfo().side, 'L'); assert.equal(B.A.meta().side, 'L'); assert.match(B.A.reportHTML(), /Sol ayak bileği/);
  B.A.setRoi({ side: 'R' }); await B.settle(); assert.equal(B.A.meta().side, 'R');
});

await run('Denetim 9, ankle');
process.exit(process.exitCode || 0);
