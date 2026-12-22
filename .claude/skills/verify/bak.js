// Uygulamayı açar, istenen adımın ekran görüntüsünü alır, konsol hatalarını yazar. Sunucu açık olmalı (SKILL.md).
//   node .claude/skills/verify/bak.js <çıktı klasörü> [adım: #stN panel numarası, 1-8] [adres, varsayılan /?ornek=sentetik] [tıklanacak seçici]
'use strict';
const path = require('path');
const [out, step = '1', url = '/?ornek=sentetik', sel] = process.argv.slice(2);
if (!out) { console.error('kullanım: bak.js <çıktı klasörü> [adım] [adres] [seçici]'); process.exit(1); }
process.env.KANIT = path.resolve(out);
const H = require('../../../tests/web/e2e/lib');
(async () => {
  const h = await H.start({ name: 'bak', dir: '.' });
  await h.run('bak', `adım ${step}`, url, 'açılır, hata yok', async () => {
    await h.goto(H.BASE + url); await h.openStep(step);
    if (sel) { await h.page.click(sel); await h.settle(); }
    await h.shot('bak');
    return { pass: h.errors.length === 0, actual: JSON.stringify({ durum: await h.state(), hatalar: h.errors }) };
  });
  console.log('görüntü: ' + path.join(process.env.KANIT, 'bak.jpg'));
  await h.done();
})().catch(e => { console.error('FAIL', e); process.exit(1); });
