# Rehberli Turlar: Ekleme ve Değiştirme

Bu belge, Bilgin'in rehberli turlarına içerik ekleyen ya da değiştiren geliştirici içindir. Kullanıcının gördüğü davranış
[Arayüz Davranışları · Kullanım Rehberi](ARAYUZ-DAVRANISLARI.md#kullanım-rehberi-ve-rehberli-turlar) bölümündedir.

Turlar koddaki sabit içeriktir. Sunucu, veritabanı, model ya da ağ kullanmazlar; yapay zekâ kapalıyken de çalışırlar.

## Nerede ne var?

Bütün dosyalar `src/features/help/tour/` altındadır.

| Dosya | Görevi |
| --- | --- |
| `tourCatalogue.js` | Turların listesi, sürümleri ve her kitleye önerilen sıra (`JOURNEYS`) |
| `steps/<tur>.js` | Turun adımları; yalnız o tur açılınca yüklenir |
| `tourSteps.js` | Tur kimliğini adım dosyasına bağlar |
| `tourAudience.js` | Kitleler; var olan düzey kaydından ve projenin `leadId` alanından hesaplanır |
| `tourAnchors.js` | `data-tour` işaretlerini bulur, menüyü açar ve kapatır |
| `tourDrawings.jsx` | Anlatımın yanındaki küçük çizimler |
| `tourProgress.js` | Kişi ve sürüm başına ilerleme |
| `TourStage.jsx`, `useTourScene.js`, `tourGeometry.js` | Sahne; yeni tur için değişmez |

## Yeni tur

1. `tourCatalogue.js` içine `tour(kimlik, tür, ad, özet, dakika, sayfalar, bölümler, yazılar, sürüm)` satırını ekleyin.
   Tür `baslangic`, `akis` ya da `sayfa` olur. İlk sayfa turun açıldığı yerdir. Oturum sayfalardan birini bile açamıyorsa tur
   listelenmez; bu yalnız listeyi belirler, yetki vermez.
2. `steps/<kimlik>.js` dosyasını yazın ve `tourSteps.js` içine bağlayın. Bölüm adları katalogdakiyle aynı olmalıdır.
3. Kişinin rotasında önerilecekse `JOURNEYS` içine koyun.
4. Yeni bir sayfanın ilk turuysa sayfayı `guidePages.js` içine ekleyin; üst çubuktaki yardım düğmesi bu listeye bakar.
   `PageSketch.jsx` içine sayfanın küçük çizimini de ekleyin.

Sistem Yönetimi'ne ve sistem yöneticisine özel tur yazılmaz.

## Adım biçimi

```js
export const chapters = [{
  title: 'Süzme',
  steps: [{
    id: 'sutun-suz',
    anchor: 'liste.tablo > sutun:status',
    open: ['liste.tablo > sutun:status > sutun.suz'],
    lit: ['liste.tablo > sutun:status', 'suzgec'],
    title: 'Her sütunun kendi süzgeci var',
    text: 'Değerleri işaretleyip **Uygula**’ya basın.',
    invite: 'Durum sütunundaki huniye basın',
    demo: 'suz',
    marks: [{ at: 'suzgec.uygula', y: .98, label: 'Süzgeci uygular' }]
  }]
}];
export const outcome = 'Aradığınız göreve artık birkaç basışta inersiniz.';
```

| Alan | Anlamı |
| --- | --- |
| `id` | Tur içinde tek olan kimlik |
| `anchor` | Adımın yeri. Açılışta sayfada yoksa adım atlanır |
| `title`, `text` | En çok 52 ve 215 karakter. Metinde yalnız `**kalın**` ve klavye tuşu için ters tırnak kullanılır |
| `marks` | En çok dört işaret. `at` yeri, `x` ve `y` öğenin içindeki oran (0–1, varsayılan orta), `label` en çok 34 karakter. Görünmeyen öğenin işareti çizilmez |
| `lit` | Aydınlanan öğeler; yazılmazsa `anchor` |
| `open` | Turun açacağı menü, pencere ya da sekme. Adımdan çıkınca geri kapanır |
| `view` | Adımın sayfası; yazılmazsa turun ilk sayfası |
| `for` | Adımın yazıldığı kitleler; yazılmazsa herkes |
| `needs` | Yoksa "bu bölüm şu an sayfanızda yok" denen bölüm |
| `invite` | Tur küçültülünce şeritte yazan deneme önerisi |
| `demo` | `tourDrawings.jsx` içindeki çizimin adı |
| `pad`, `maxHeight` | Aydınlık bölgenin payı ve en büyük yüksekliği |

Dosya ayrıca şunları verebilir: `outcome` (zorunlu, bitişte okunan tek cümle), `enter` (bütün turun geçtiği sekme ya da proje),
`empty` (anlatılacak bir şey yoksa yazılan neden).

## Yer işaretleri

Tur, bir denetimi sınıfından ya da yazısından değil `data-tour` adından bulur.

- `a > b` iç içe aramadır; `ad:anahtar` bir örneği seçer (`data-tour-key` ya da `data-column`).
- `a | b` ilk görünen yolu kullanır; dar ekranda yeri değişen denetim için uygundur.
- Yeni işaret, gösterdiği bileşene `data-tour="..."` olarak yazılır. İşareti taşıyan denetimi kaldırırsanız ya da yerini
  değiştirirseniz onu anlatan adımı da güncelleyin; sınama kaynakta bulunmayan işareti yakalar.
- Tur yalnız bir şey **açan** denetime basar: `summary`, sekme, `aria-haspopup`, `aria-expanded` ya da `data-tour-open` taşıyan
  düğme. `data-tour-open` değeri boş olabilir, `secenek` (birbirinin yerine geçen seçenekler) ya da geri dönüş düğmesinin işaret
  adı olabilir.

## Tur neyi yapmaz?

- Kaydeden, silen, gönderen, atayan ya da mikrofonu açan bir düğmeye **basmaz**.
- Seçimi saklanan bir görünüm düğmesine basmaz: kişinin tercihi değişirdi. `Segmented` bileşeninin `mark` özelliğini yalnız
  hiçbir şey saklamayan gruplarda kullanın.
- Talep satırını açmaz; satırın açılması onu okunmuş sayar.
- Yetkisi olmayan kişiye bir sayfanın adını, sayısını ya da içeriğini söylemez. Kitleye göre değişen anlatım `for` ile yazılır.
- Ağ isteği yapmaz, model çağırmaz, metni HTML olarak basmaz.

## Metin

Kısa ve doğal Türkçe yazın. Önce denetimi uygulamada kullanın, sonra anlatın: cümle uygulamanın gerçekten yaptığını söylemelidir.
Düğme adı saymak yerine ne işe yaradığını ve sonucun nasıl okunacağını yazın.

## Sürüm

Bir turun **öğrettiği** değişince katalogdaki `sürüm` bir artırılır. Turu bitirmiş kişi "Yenilendi" işaretini görür; yarıda bırakmış kişi
baştan başlar, çünkü adımların sırası değişmiş olabilir. Yazım düzeltmesinde sürüm artmaz. Tur kimliği değişmez: kişinin
ilerlemesi ona bağlıdır.

İlerleme, tarayıcıdaki görünüm tercihlerinin yanında `tourProgress` alanında durur ve kişinin kimliğiyle ayrılır. Sunucuya yazılmaz.

## Sınama

```bash
node --test test/rehberli-tur-*.test.mjs test/ogrenme-merkezi.test.mjs test/kullanim-rehberi.test.mjs
```

`rehberli-tur-katalogu` yeni turu kendiliğinden kapsar: kimlik, bölüm, uzunluk, işaretlerin kaynakta bulunması ve yasak düğmeler.
Sonra üretim derlemesinde turu iki temada, 1440×900, 1280×720 ve 390×844 boyutlarında baştan sona izleyin:

- Aydınlık bölge anlatılan yeri gösteriyor, adlar birbirine ve banda binmiyor mu?
- **Küçült ve dene** sonrası sayfa kullanılabiliyor, **Sürdür** aynı adıma dönüyor mu?
- Tur bitince açık menü, seçim, süzgeç ya da değişmiş tercih kalıyor mu?

Sahnenin kendisi değiştiyse tarayıcı kabulünü de koşun:
`node scripts/kurumsal-arayuz-kabul.mjs <dizin> kabuk kabuk-tur`.
