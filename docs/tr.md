# Humanoit Türkçe arayüzü

Editör varsayılan olarak İngilizce açılır. **Ayarlar → Genel → Editör** (Settings → General → Editor) bölümünü aç, **Language** listesinden **Türkçe**'yi seç ve **Save**'e tıkla. Arayüz projeyi yeniden yüklemeden hemen değişir. Tarayıcı seçimini hatırlar. Vazgeçmek için **Cancel**'a tıkla.

## Yerel olarak çalıştırma

Node.js 22.12 veya üzerini kullan. Önce [tarayıcı önizlemesi yönergelerine](packages.md#browser-preview) göre özel varlık klasörünü hazırla ve depo kökündeki `.env.local` dosyasında `HUMANOIT_PREVIEW_HOME` değerini bu klasörün tam yoluna ayarla. Özel varlıkları deponun dışında tut. Ardından depo kökünde şu komutları çalıştır.

```sh
npm ci
npm run dev
```

[Yerel editörü](http://localhost:5848/) masaüstü Chrome veya Edge ile aç ve **New Project**'e tıkla. Tarayıcı ilk kullanımda yaklaşık 83 MB karakter verisi indirir. Tarayıcı önizlemesi için Companion gerekmez. Kumaş simülasyonu gibi yerel araçlar için ayrıca [Companion kurulumu](companion.md#optional-models-and-solvers) gerekir.

## Hızlı deneme

1. **Vücut → Parametreler** bölümünde “Boy” veya “Height” diye ara, sayıya tıklayıp hedefi gir. Boyu sabitledikten sonra diğer ölçüleri değiştirmeye devam edebilirsin.
2. **Yüz → İfade** bölümünde gülümsemeyi dene. Tüm vücudu görünüm alanına sığdırmak için **F**'ye bas.
3. **Ayarlar → Genel → Editör** bölümünde ölçü birimini seç. Dışa aktarmadan önce düzenlenebilir projeyi kaydet.

Çeviri; sık kullanılan panelleri, ipuçlarını, ayarları ve dışa aktarma seçeneklerini kapsar. Ayrı Companion onay sayfası, bazı uzman araçları, üçüncü taraf açıklamaları ve hata iletileri İngilizce kalabilir. Lisanslarda özgün metin geçerlidir.

## Çeviriye katkı

Arayüz metinleri [tr.json](../src/app/i18n/tr.json) dosyasındadır. İçinde sayı veya ad geçen metinler [tr.js](../src/app/i18n/tr.js) dosyasındaki kurallarla oluşturulur. Program tanımlayıcılarını, kısayolları, birimleri ve dosya uzantılarını olduğu gibi bırak.

Metinleri kontrol etmek için `npm run test:public` komutunu çalıştır.
