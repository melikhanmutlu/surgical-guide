---
name: verify
description: Use when a Guide Studio code change needs checking before push or before reporting it as done, when choosing which test suites to run, or when starting the studio locally to see a change (testleri koş, doğrula, ekranda bak, e2e, gerçek BT).
---

# Guide Studio değişikliğini doğrulama

Birim testlerin geçmesi yetmez: 2 Kasım 2026'da e2e koşulmadan push edilen guide değişiklikleri varsayılan akışı paketten önce kırmıştı. Testi değişikliğin türüne göre seç, sonra değişen yeri uygulamada gör.

## Hangi test

| Değişen | Push'tan önce |
|---|---|
| Yalnız belge, `.claude/` | Test gerekmez; belgedeki komutu bir kez çalıştır |
| Arayüz metni, çeviri | `cd tests/web/unit && for t in i18n i18n_cover i18n_order ui_static xss; do node test_$t.mjs \|\| break; done` |
| Sunucu, Python hattı | `sh tests/run_all.sh fast` (~5 dk) |
| `web/` davranışı | fast + `sh tests/web/unit/run_all.sh` (30-55 dk) + ilgili e2e senaryosu |
| Guide, kesi, vida, plak, örnek vaka | Üst satır + e2e `K A1` + `bash tests/realct/run.sh` (40-60 dk) |
| Ayak bileği akışı | `web/` satırı + e2e `H` |
| Üretim STL'i, önizleme farkı | Guide satırı + `sh tests/run_all.sh slow` |

E2E: `ONLY="K A1" D_LIVE=0 KANIT=<scratch>/kanit E2E_SCRATCH=<scratch>/e2e REPO=$PWD bash tests/web/e2e/run_all.sh`. Senaryo adları `tests/web/e2e/README.md` içinde.
Gerçek BT denetimi STL'leri onaylı tabanla karşılaştırır. Fark beklenmiyorsa hatadır; bilinçli farkı Melikhan'a göster, onaylarsa `WRITE_BASELINE=1` ile tabanı yenile.

## Ekranda gör

```bash
pip install -q -r requirements.txt    # temiz konteynerde bir kez
python3 yolmed_server.py --backend threshold --host 127.0.0.1 --port 8840 --db <scratch>/v.sqlite --web ./web > <scratch>/sunucu.log 2>&1 &
until curl -sf http://127.0.0.1:8840/health; do sleep 1; done
node .claude/skills/verify/bak.js <scratch>/bak 3 '/?ornek=sentetik' '#autoPrep'
```

Bağımsız değişkenler: çıktı klasörü, açılacak adım (DOM kimliği `st1`…`st8`; ekranda görünen numaradan farklı olabilir), adres (`/` gerçek BT örneği, `/?ornek=sentetik` hızlı fantom), tıklanacak seçici. Görüntüyü aç ve değişen yere bak. Sonra başarısız olması gereken bir durumu dene (sınır dışı değer, geri al, yeniden açma, İngilizce arayüz). Daha uzun etkileşim için `tests/web/e2e/lib.js` yardımcılarıyla kısa bir betik yaz.

## Tuzaklar

- Ölçümden önce `h.settle()` bekle; `idle()` sıradaki yeniden hesaplamadan önce dönebilir.
- K, birim takımı ve A1/C'yi aynı anda koşma: zamanlama testleri yük altında kararsızlaşır. `test_d5_fib` zaman aşımına uğrarsa tek başına koş.
- Sunucuyu `$!` ile sakladığın PID'den kapat; `pkill -f` koşan senaryoyu da öldürür.
- Konteyner uzun koşuda yeniden başlayabilir: e2e'yi 10-15 dakikalık parçalara böl, uzun koşuyu arka planda çalıştır.
- `tests/realct/run.sh` anonim BT yoksa "atlandı" yazıp 0 ile çıkar; bu geçti demek değildir.

## Rapor

Koşulan komut ve sonucu, ekranda görülen, koşulmayan testler ve nedeni. Push edildiyse canlı `/health` sürümü.
