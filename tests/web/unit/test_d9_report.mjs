// Denetim 9 (2026-12-22): a marginal resection in the documents that leave the studio. The PDF, the navigation files and
// the HTML report's cut table named only the two upright cuts, so a reader would have cut the jaw through (segmental).
// Phantom: tests/phantoms/phantoms.mjs mandibleBar. Run: node test_d9_report.mjs
import { test, run, assert } from './lib/t.mjs';
import { studio, ready } from './lib/harness.mjs';
import { mandibleBar } from '../../phantoms/phantoms.mjs';

const P = studio({ post: ['report.js', 'export.js'], extra: { confirm: () => true, fetch: async () => { throw new Error('offline'); } } });
const St = await ready(P); const T = P.g.THREE, S = St.S, G = P.eval('G');
const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const vol = mandibleBar({ gum: false });
S.vol = { hu: vol.hu, nx: vol.nx, ny: vol.ny, nz: vol.nz, sp: vol.sp, origin: vol.origin, axes: vol.axes, meta: vol.meta };
S.source = { type: 'dicom', name: 'phantom', fp: 'phantom-d9' };
S.red = G.reduce(S.vol, 0.8); S.kind = 'dicom'; S.autoAnchor = false;
await St.segment(true); await St.settled();
S.anchor = { p: V(0, -6, -12), n: V(0, -1, 0), axis: V(1, 0, 0) }; S.g.rot = 0;
S.planes = [{ off: -15, yaw: 0, pitch: 0, w: 0.8, ok: false }, { off: 15, yaw: 0, pitch: 0, w: 0.8, ok: false }];
S.lesion.condyle = null; S.lesion.from = -12; S.lesion.to = 12;

test('navigation: the horizontal cut of a marginal resection is a plane of its own', () => {
  delete S.lesion.marginal;
  const cuts = () => P.g.Exports.navigation().json.ogeler.filter(o => o.tur === 'düzlem' && /esi/.test(o.ad));
  assert.equal(cuts().length, 2, 'segmental: two cuts');
  S.lesion.marginal = 8; const M = St.margPlane(); assert.ok(M, 'marginal plane');
  const h = cuts().find(o => /Yatay/.test(o.ad)); assert.ok(h, 'horizontal cut listed');
  const d = h.p[0] * h.yon[0] + h.p[1] * h.yon[1] + h.p[2] * h.yon[2];
  assert.ok(Math.abs(d - (M.lb + 8)) < 0.01, `plane 8 mm over the lowest bone (${d - M.lb})`);
  assert.ok(/Yatay kesi/.test(P.g.Exports.navigation().csv), 'in the CSV too');
});
test('PDF assembly order: says the lower border stays, only for a marginal resection', () => {
  delete S.lesion.marginal; assert.ok(!P.g.Report.assembly().some(t => /arjinal|yatay/.test(t)));
  S.lesion.marginal = 8; assert.ok(P.g.Report.assembly().some(t => /Marjinal rezeksiyon: yatay kesiyi yatay yuvadan yapın, alt kenarda 8,0 mm/.test(t)), P.g.Report.assembly().join('\n'));
});
test('cutSection visits only the slab and gives the same section as the plain search', () => {
  const r = S.red, plain = (p, N) => {   // the search as it was before Denetim 9
    const R = 18, slab = Math.max(0.6, Math.max(...r.sp) * 0.6), q = V(); let c = p.clone(), out = null;
    for (let it = 0; it < 5; it++) {
      const m = V(); let cnt = 0, far = 0;
      for (let k = 0; k < r.nz; k++) for (let j = 0; j < r.ny; j++) for (let i = 0; i < r.nx; i++) {
        if (!S.mask[i + r.nx * (j + r.ny * k)]) continue;
        q.set(...G.worldOf(r, i, j, k)); if (Math.abs(q.clone().sub(p).dot(N)) > slab) continue;
        const d2 = q.distanceToSquared(c); if (d2 > R * R) continue; m.add(q); cnt++; if (d2 > far) far = d2;
      }
      if (cnt < 12) return out;
      m.multiplyScalar(1 / cnt); m.addScaledVector(N, -m.clone().sub(p).dot(N));
      const step = m.distanceTo(c); c = m; out = { c: c.clone(), r: Math.sqrt(far), n: cnt }; if (step < 0.2) break;
    }
    return out;
  };
  for (const [p, N] of [[V(3, -5, -10), V(1, 0, 0)], [V(-20, -4, -6), V(1, 0.4, -0.3).normalize()], [V(10, 2, -12), V(0.2, 1, 0.1).normalize()], [V(0, 0, -12), V(0, 0, 1)], [V(500, 0, 0), V(1, 0, 0)]]) {
    const a = St.cutSection(p, N), b = plain(p, N);
    if (!b) { assert.equal(a, null); continue; }
    assert.equal(a.n, b.n); assert.ok(a.c.distanceTo(b.c) < 1e-6 && Math.abs(a.r - b.r) < 1e-6, `${a.c.toArray()} / ${b.c.toArray()}`);
  }
});
test('picking on a large mesh gives the same hits as three.js does on the whole mesh', () => {
  const geo = new T.SphereGeometry(30, 260, 160); assert.ok(geo.index.count > 60000);
  const mk = big => { const g = geo.clone(); if (!big) g.addGroup(0, Infinity, 0); const m = new T.Mesh(g, big ? new T.MeshBasicMaterial({ side: T.DoubleSide }) : [new T.MeshBasicMaterial({ side: T.DoubleSide })]); m.position.set(4, -3, 2); m.rotation.set(0.3, 0.5, 0.1); m.updateMatrixWorld(true); return m; };
  const a = mk(true), b = mk(false), rc = new T.Raycaster(); let seen = 0;
  for (let i = 0; i < 60; i++) {
    const f = V(80 * Math.cos(i), 80 * Math.sin(i * 1.7), 60 * Math.sin(i)), to = V(20 * Math.sin(3 * i), 25 * Math.cos(2 * i), 24 * Math.cos(5 * i)); if (i === 0) { f.set(4, -3, 90); to.set(4, -3, 0); }
    rc.set(f, to.sub(f).normalize()); const A = rc.intersectObject(a, false), B = rc.intersectObject(b, false); seen += B.length;
    assert.deepEqual(A.map(h => [h.faceIndex, h.distance.toFixed(6)]), B.map(h => [h.faceIndex, h.distance.toFixed(6)]), `ray ${i}`);
  }
  assert.ok(seen > 40, `${seen} hits`); assert.equal(a.geometry.drawRange.count, Infinity);
});
run('Denetim 9: documents of a marginal resection, cut section');
