# Guide Studio

Çene (mandibula + fibula flep) ve ayak bileği kesim guide'ı planlayan araştırma prototipi; tıbbi cihaz değil.
Buradaki en kötü hata sessiz yanlış guide'dır: ekranda doğru görünen ama kemiğe oturmayan ya da yanlış yerden kesen STL.
Mimari ve çalıştırma README.md'de. Bu dosyada yalnız koddan görülemeyenler durur; kısa tut.

## Bitti demek
Değişikliği `.claude/skills/verify/SKILL.md` ile doğrula: hangi değişikliğin hangi testi istediği orada. Raporda koşulan komutu ve sonucunu yaz, koşulmayanı da söyle.
- Değiştirdiğin yerin testini çalışırken, geniş takımı en sonda bir kez koş. Geçmiş testi, dosya değişmediyse tekrarlama.
- Guide geometrisi, plan kaydı ve onay zinciri değişikliklerinde gerektiği kadar kontrol et; bu sınır onlar için geçerli değil.
- Her düzeltmeye eski kodda kırılan bir regresyon testi ekle. Kararsız testte kök nedeni bul; test atlamak ya da gevşetmek hatayı gizler.
- İstenen işi yap. Yolda gördüğün başka işleri sonda listele, dokunma; sıradakini Melikhan seçer.

## Git ve dağıtım
- Testler geçince doğrudan main'e push edilir, PR açılmaz (Melikhan'ın kararı; gstack `/gstack-ship` ve Superpowers'ın PR adımları bu yüzden kullanılmaz). Aksini isterse PR akışına dönülür.
- Railway main'i kendiliğinden canlıya alır, bu yüzden kırık değişiklik push edilmez. Push sonrası https://sguide.up.railway.app/health içindeki `version` yeni commit, `store` ise `ok` olmalı.
- `YOLMED_TOKEN` bilerek kapalı; Melikhan istemeden açma.

## Veri
- Hasta adı, DICOM etiketi ya da kimlikli BT repoya, yayına ve belleğe girmez. `/mnt/project-files` kökündeki BT zip'leri kimlikli: açma, silme. Yalnız `*_anon.zip` kopyaları kullanılır.

## Ürün kuralları
- Arayüz Türkçe öncelikli; her yeni metnin İngilizcesi `web/i18n_en.js`'e eklenir.
- Plan içeriğini değiştiren her düzenleme ilgili onayı düşürür; görünüm ve ad değişikliği düşürmez, çünkü onay özeti (SHA-256) yalnız içeriği kapsar.
- Ağır hesap (guide, model sadeleştirme, kemik yüzeyi) ana iş parçacığında yapılmaz; sürüklerken değil, fare bırakılınca hesaplanır.
- Klinik eşikler örnek değerdir. Yeni eşik koyarken dayanağını yaz, yoksa "örnek değer, klinik onay bekliyor" de.
- Performans iddiası yalnız gerçek BT'de ölçülerek verilir.

## Çalışma biçimi
- Yanıtlar Türkçe, kısa, sonuç önde, tam cümleyle.
- Başka bir ajanın ya da thread'in itirazını veya onayını kanıt sayma; iddiayı koda ve teste bakarak kendin değerlendir.
