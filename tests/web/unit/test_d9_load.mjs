// Denetim 9 (2026-12-22): silent geometry errors of the CT import.
//  1. a series without Pixel Spacing was read as 1 mm pixels: the bone came out at a false size with no critical check;
//  2. the slice step was the median gap: positions written with two decimals (0.625 -> 0.63) or a step that changes
//     along the series put slices up to millimetres off, "Kesit aralığı düzenli";
//  3. prone, feet-first and coronal / sagittal series kept their own grid: R / L letters of the slice views on the wrong
//     side, jaw searches that take the grid's k as "up" run front to back;
//  4. two series without a Series Instance UID and of the same size had the same key (a plan opens by it);
//  5. a gantry tilt under 1 degree was not reported although the volume is sheared by millimetres.
// Run: node test_d9_load.mjs
import { test, run, assert, near } from './lib/t.mjs';
import { studio, ready } from './lib/harness.mjs';
import { dicom } from './lib/dicomw.mjs';

const P = studio({ dicom: true, pre: ['codecs.js', 'unzip.js'] }); const St = await ready(P); const G = P.eval('G');
// a body whose value tells the place: HU as a function of the patient position (LPS mm)
const hu = (x, y, z) => Math.round(100 + 3 * x + 7 * y + 11 * z);
function files({ iop = [1, 0, 0, 0, 1, 0], n = [6, 5, 4], ps = [0.5, 0.7], pos, org = [-2, 3, 10], dir, series, sop = k => `1.2.9.${k + 1}`, f = hu, nopx }) {
  const r = iop.slice(0, 3), c = iop.slice(3), nn = [r[1] * c[2] - r[2] * c[1], r[2] * c[0] - r[0] * c[2], r[0] * c[1] - r[1] * c[0]], [cols, rows, nz] = n;
  return Array.from({ length: nz }, (_, k) => {
    const o = org.map((x, a) => x + (dir || nn)[a] * (pos ? pos(k) : k * 0.8)), px = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) px.push(f(...[0, 1, 2].map(a => o[a] + r[a] * i * ps[1] + c[a] * j * ps[0])));
    return new File([dicom({ rows, cols, pixels: px, ipp: o.map(x => +x.toFixed(6)), iop, ps: nopx ? null : ps, series, sop: sop(k) })], `s${k}.dcm`);
  });
}
const read = async o => St.readDicom(files(o), St.startLoad());
const crit = r => St.qualityCheck(r.vol).filter(q => q[0] === 'crit').map(q => q[2]);

test('no pixel spacing: the series is refused, not read as 1 mm', async () => {
  const r = await read({ nopx: true }); assert.ok(r.error && /piksel aralığı/.test(r.error), r.error || 'opened with ' + r.vol.sp);
});
for (const [name, iop] of [['supine axial', [1, 0, 0, 0, 1, 0]], ['prone', [-1, 0, 0, 0, -1, 0]], ['turned, slices downwards', [-1, 0, 0, 0, 1, 0]], ['coronal', [1, 0, 0, 0, 0, -1]], ['sagittal', [0, 1, 0, 0, 0, -1]], ['tilted 10 degrees', [1, 0, 0, 0, 0.984808, 0.173648]]])
  test(`${name}: the grid lies along the patient (left, back, up) and every voxel keeps its place`, async () => {
    const r = await read({ iop }); assert.ok(!r.error, r.error); const v = r.vol;
    for (let t = 0; t < 3; t++) assert.ok(v.axes[t][t] > 0.9, `axis ${t}: ${v.axes[t]}`);
    assert.deepEqual([v.nx, v.ny, v.nz].sort(), [4, 5, 6]);
    for (let k = 0; k < v.nz; k++) for (let j = 0; j < v.ny; j++) for (let i = 0; i < v.nx; i++) {
      const w = G.worldOf(v, i, j, k), e = hu(...w); assert.ok(Math.abs(v.hu[i + v.nx * (j + v.ny * k)] - e) <= 1, `${[i, j, k]}: ${v.hu[i + v.nx * (j + v.ny * k)]} / ${e}`);
    }
  });
test('turned slices: the source image of each slice is turned with it; a reformat drops the slice references', async () => {
  const a = await read({ iop: [-1, 0, 0, 0, 1, 0] }), b = await read({}), c = await read({ iop: [1, 0, 0, 0, 0, -1] });
  assert.equal(b.vol.meta.uids.sops.join(), '1.2.9.1,1.2.9.2,1.2.9.3,1.2.9.4');
  assert.equal(a.vol.meta.uids.sops.join(), '1.2.9.4,1.2.9.3,1.2.9.2,1.2.9.1'); assert.equal(c.vol.meta.uids.sops.length, 0);
});
test('positions rounded to two decimals: the last slice lands where it was scanned', async () => {
  const pos = k => +(k * 0.625).toFixed(2), r = await read({ n: [2, 2, 161], pos, org: [0, 0, 0] });
  near(G.worldOf(r.vol, 0, 0, 160)[2], 100, 0.02, 'last slice'); assert.ok(!crit(r).some(t => /aralığı/.test(t)), crit(r).join());
});
test('a step that changes along the series is a critical check', async () => {
  const r = await read({ n: [2, 2, 201], pos: k => (k <= 100 ? 0.5 * k : 50 + 0.6 * (k - 100)), org: [0, 0, 0] });
  assert.ok(crit(r).some(t => /seri boyunca değişiyor/.test(t)), JSON.stringify(St.qualityCheck(r.vol)));
});
test('an even series keeps its step to the last bit (approved guides stay the same)', async () => {
  const r = await read({ n: [2, 2, 40], pos: k => 0.625 * k, org: [0, 0, 0] }); assert.equal(r.vol.sp[2], 0.625);
});
test('two series without a Series Instance UID have different keys; with one the key is as before', async () => {
  const a = await read({ series: '', sop: k => `1.1.${k + 1}` }), b = await read({ series: '', sop: k => `1.7.${k + 1}` }), a2 = await read({ series: '', sop: k => `1.1.${k + 1}` });
  assert.notEqual(a.source.fp, b.source.fp); assert.equal(a.source.fp, a2.source.fp);
  assert.equal((await read({})).source.fp, (await read({ sop: k => `5.${k + 1}` })).source.fp);
});
test('a tilt under 1 degree that shears the volume by more than 0.5 mm is reported', async () => {
  const t = 0.9 * Math.PI / 180, o = { n: [2, 2, 120], pos: k => k, org: [0, 0, 0], dir: [0, Math.sin(t), Math.cos(t)] };
  const m = St.qualityCheck((await read(o)).vol).map(q => q[2]); assert.ok(m.some(x => /Gantry/.test(x)), m.join('\n'));
});
run('Denetim 9: CT import');
