# Görev işlemleri ve veri erişimi performans raporu

29 Aralık 2026 · Ana dal `5c71802` · Yalıtılmış Linux konteyneri · Gerçek SQL Server ve üretim derlemesi

## Kullanıcının fark edeceği değişiklikler

En belirgin kazanç, çok sayıda eski görevi ve kısmi erişimi birlikte içeren portföylerde. Günlük işlemlerde ilk geri bildirim, kalıcı kayıt ve düzenleyicinin yeniden kullanılabilmesi ayrı ölçüldü. Aşağıdaki süreler laboratuvarda ana dal → değişiklik P50 değerleridir.

| İş | Süre (ms) | Etkisi ve sınırı |
| --- | --- | --- |
| 10.000 görevde güncel veriyi okuma | 1442 → 758 | Elle yenileme, katalog soğuk başlangıcı hariç. |
| 10.000 görevde başlık kaydı | 404 → 311 | Daha az yetki satırı ve bir eksik SQL çağrısı. |
| 10.000 görevde tek değişiklik sonrası çizelge | 38.2 → 2.7 | Değişmeyen projeye ait geçerli hesap korunuyor. Tek başına tarayıcı süresi değildir. |
| Arama açıkken 10.000 görevde kaydetme | 759 → 443 | Tıklamadan hazır duruma. Son derlemede her kolda altı deneme. |
| 100 görevde haftalık 50 kaydın her biri | 358 → 345 | Son derlemede tıklamadan hazır duruma. Küçük portföyde belirgin bir hızlanma varsayılmamalı. |

## Deney düzeni ve sınırlar

İlk tur ana dal ile SQL, kalıcılık ve çizelge iyileştirmelerini karşılaştırır. Ardından tarayıcı izindeki arama maliyeti ve eşzamanlı oluşturma sırasındaki SQL kilitlenmesi için ikinci bir tur yapıldı. Aşağıda ayrıca belirtilmedikçe sayılar ilk tura aittir. İkinci tur tekil başarılı API isteğinin sorgularını değiştirmedi.

- Kontrol ve değişiklik aynı Linux konteynerinde, Debian 13, Node.js 24.24.0, Next.js 14.2.35 üretim çıktısı, SQL Server 2022 Developer 16.0.4205.1, 3.072 MB SQL bellek sınırı ve 10 bağlantılık havuzla çalıştı. Windows üretim ortamı Node.js 24.14.0 kullanıyor. Linux'ta Windows sürücüsü yerine iki tarafta da geçici yükleyiciyle `mssql` üzerinden Tedious kullanıldı. Bağlantı, TDS aktarımı ve disk süreleri Windows'a taşınamaz. Uygulama kodunda sürücü değişmedi.
- Yerel RotaLab veritabanında deponun `database/MR_Create_Durable_Persistence.sql` şeması kullanıldı. Üç kurumsal kaynak için yerel tablolar oluşturuldu. Personel tablosu sentetik, diğer ikisi boştu. Gerçek kimlik sağlayıcısı yerine mevcut geliştirme kimliği kullanıldı. Kurumsal eşitleme yükü, gerçek ağ ve dış gönderimler yoktu. Yazma, denetim, sürüm, uygulama içi bildirim ve entegrasyon SQL yolları çalıştı. Üretim verisine başvurulmadı.
- Her ölçekte 10 proje, 210 WBS düğümü, 2.000 kişi, sekiz ekip, 48 bağlı çalışan, sekiz tam ve iki kısmi kapsamlı proje, 5 iş günü, 18 tatil. Sıra numarasına göre 7'nin katları Ocak 2025'te tamamlanmış, kalan 3'ün katları aktif, diğerleri planlı. Her 101. görev haftalık seri, dört görevden biri çift sorumlu. Aynı projede bitiş-başlangıç bağı, etiket, açıklama ve editör notları var. Ayrı bir yorum geçmişi yükü modellenmedi.
- Üretim derlemesinde tarayıcı `/rota` önekli yerel aktarıcıyı, HTTP yükü ise aynı Next.js sunucusunun iç yolunu kullandı. Önce ve sonra aynı üretici, aktör kapsamı, sıra, alanlar ve havuz sınırı kullanıldı. İstek sayaçları, sürüm ve zaman alanları doğal olarak değişebilir. Ek ölçüm yalnız laboratuvar sürecinde tutuldu.
- Süreler milisaniyedir. Aksi belirtilmedikçe üçlüler **P50 / P95 / P99**. Ham gözlemler küçükten büyüğe dizilip yukarı yuvarlanan sıra seçildi. Kazanç = önceki P50 eksi sonraki P50, oran önceki değere göre. Negatif değer yavaşlama. n=100'de bile P99 tek bir sıra istatistiğidir. Daha küçük örneklerde özellikle P99, çoğu zaman en yavaş denemedir. Bunlar kapasite garantisi değildir.

## Aynı veritabanında dönüşümlü doğrulama

Her turda iki sunucu sırayla güncel görünümü okudu ve aynı görevin başlığını güncel sürümle değiştirdi. İlk sunucu turdan tura değişti. İki sürüm de aynı canlı SQL örneğini kullandı. Her süreçteki ilk istekler ayrı tutuldu. Süreler yanıt bitiminde uygulamanın kendi bellek içi faz kayıtlarından okundu. Her istek için bir örnek doğrulandı. İç içe ölçümler toplanmadı.

### 10.000 görev — her işlem ve sürüm için 100 sıcak örnek

| İşlem | Önce | Sonra | P50 kazancı |
| --- | --- | --- | --- |
| api.snapshot | 1442 / 1627 / 1725 | 758 / 1021 / 1099 | 684 ms (%47.4) |
| phase.snapshot.transaction | 1316 / 1532 / 1572 | 687 / 917 / 1006 | 629 ms (%47.8) |
| phase.snapshot.authorization | 201 / 363 / 414 | 115 / 130 / 163 | 86 ms (%42.8) |
| phase.snapshot.main-query | 987 / 1179 / 1235 | 464 / 695 / 778 | 523 ms (%53.0) |
| phase.snapshot.main-query.sql | 882 / 1034 / 1140 | 350 / 535 / 626 | 532 ms (%60.3) |
| phase.snapshot.main-query.sql.directory | 543 / 641 / 696 | 24 / 33 / 37 | 519 ms (%95.6) |
| phase.snapshot.main-query.sql.result-sets | 142 / 187 / 257 | 140 / 189 / 245 | 2 ms (%1.4) |
| phase.snapshot.main-query.projection | 100 / 163 / 269 | 104 / 167 / 307 | -4 ms (%-4.0) |
| phase.snapshot.schedule-inbox | 46 / 51 / 64 | 46 / 50 / 55 | 0 ms (%0.0) |
| phase.snapshot.notification-inbox | 45 / 52 / 126 | 45 / 52 / 161 | 0 ms (%0.0) |
| phase.snapshot.response | 105 / 215 / 297 | 68 / 149 / 259 | 37 ms (%35.2) |
| api.commit | 404 / 539 / 579 | 311 / 452 / 515 | 93 ms (%23.0) |
| phase.commit.transaction | 403 / 538 / 574 | 311 / 449 / 515 | 92 ms (%22.8) |
| phase.commit.authorization | 203 / 315 / 351 | 116 / 141 / 289 | 87 ms (%42.9) |
| phase.commit.integrity-planning | 3 / 7 / 13 | 2 / 3 / 5 | 1 ms (%33.3) |
| phase.commit.task-mutation | 98 / 105 / 113 | 97 / 106 / 189 | 1 ms (%1.0) |
| phase.commit.authoritative-response | 81 / 92 / 170 | 82 / 95 / 237 | -1 ms (%-1.2) |

### 100 görev — her işlem ve sürüm için 40 sıcak örnek

| İşlem | Önce | Sonra | P50 kazancı |
| --- | --- | --- | --- |
| api.snapshot | 251 / 299 / 305 | 250 / 279 / 295 | 1 ms (%0.4) |
| phase.snapshot.transaction | 241 / 286 / 295 | 244 / 274 / 290 | -3 ms (%-1.2) |
| phase.snapshot.main-query.sql | 80 / 113 / 131 | 82 / 104 / 112 | -2 ms (%-2.5) |
| api.commit | 233 / 262 / 276 | 233 / 273 / 319 | 0 ms (%0.0) |
| phase.commit.transaction | 233 / 261 / 275 | 232 / 272 / 318 | 1 ms (%0.4) |

### İlk istek ve arka uç maliyeti

Yeni Node süreçlerinde ilk isteği sıcak medyandan ayırdık. Veritabanı ve işletim sistemi önbellekleri sıfırlanmadı. Başlangıç sırası SQL planını etkileyebilir. Bunlar makineyi yeniden başlatma ölçümü değildir.

| Görev | İlk api.snapshot | İlk api.commit | İlk HTTP sunucu süresi, okuma | İlk HTTP sunucu süresi, kayıt |
| --- | --- | --- | --- | --- |
| 100 | 474 → 573 | 284 → 359 | 812 → 661 | 295 → 367 |
| 10000 | 2106 → 1637 | 426 → 460 | 2207 → 1783 | 434 → 468 |

10.000 görevde sunucunun istek başlangıcından HTTP yanıt sonuna dek izlenen süreç sayaçları aşağıda. Olay döngüsü gecikme ölçeri 10 ms çözünürlüklü. GC bildirimleri eşzamansızdır ve CPU süresi tüm süreç işini içerir.

| İşlem | HTTP P50 | CPU P50 | GC P50 | Döngü azami gecikmesi P95 | RSS P50 (MiB) |
| --- | --- | --- | --- | --- | --- |
| snapshot | 1458 → 768 | 721 → 571 | 48.7 → 39.3 | 310 → 310 | 537 → 489 |
| commit | 406 → 314 | 138 → 32.9 | 12.2 → 0 | 134 → 55.9 | 510 → 489 |

## SQL bulguları ve düzeltmeler

1. **Geçmiş süzgeci.** Kısmi projede oluşturma yetkisini kanıtlayan ilk atanmış görevi bulan gruplu alt sorgu, gerçek planda iç döngüye girdi. 2.000 görevde 209, 10.000 görevde 1.042 kez görünür görevler tarandı. İkinci planda tek operatör 132.985 mantıksal okuma yaptı. Artık kısmi kapsam varsa aynı MIN(TaskId) kümesi süzmeden önce bir kez oluşturuluyor. TaskId tekil. Tekrarlar, iki yöndeki bağımlılıklar, sorumluluk kanıtı ve 500 satır eşiği korunuyor.
2. **Yetki bağlamı.** Tam proje erişiminde zaten görünen görevler için tekrar tekil hak satırları üretiliyordu. Aynı toplu sorguda proje hakları bir kez alınıyor. Yalnız kayıt ve anlık görünüm yollarında FULL ile kapsanan satırlar eleniyor. 10.000 görevde ekip lideri için 16.500 → 1.625 satır. READ ve PARTIAL, kimlik kanıtı ve sınırlandırılmış sorgular korunuyor.
3. **Takvim.** İş günleri ve tatillerin bağımsız çoklu birleşimi her iki yolda da takvim başına 90 satır döndürüyordu. OUTER APPLY ve UNION ALL ile 23 satır. Boş takvim korunuyor. Son JSON'da gün veya tatil kaybı yok.
4. **Görev yazma.** Hedefin etkinliği için UPDLOCK ve HOLDLOCK altında okunan proje kimliği, aynı işlemde ilk yazma öncesi bütünlük planına aktarılıyor. Örnek başlık kaydı 17 → 16 SQL isteği. Niyet, erişim, görev sürümü, atama, öncül, çevrim, tekrar, bildirim, denetim, Outlook ve sunucunun son durumu tekrar okuma adımları korunuyor. Yazma ile değişebilen sonuçlar önceden okunan değerle değiştirilmedi.

Gerçek plan ve STATISTICS IO, SERIALIZABLE altında ana sorgunun bağımsız tekrarına ait. 1 Temmuz 2026 kesimi kullanıldı. Sentetik tamamlanma tarihleri uygulamanın yaş sınırında da aynı gruba düşüyor. Her sürümde tek plan yakalandı. Bu okuma sayıları bütün API isteğini kapsamaz.

| 10.000 görev | Önce | Sonra |
| --- | --- | --- |
| Ana sorgu toplam mantıksal okuma | 146.468 | 13.504 (−%90,8) |
| #VisibleTasks mantıksal okuma | 137.480 | 4.637 |
| #OldTasks tahmin / gerçekleşen satır | 348 / 1.042 | 174 / 1.042 |
| #OldTasks ifade süresi | 515 ms | 16 ms ve ayrı tanık hazırlığı 1 ms |

Tahmin hatası sürüyor. Kazanç uygun olmayan tekrarlı taramanın kaldırılmasından geliyor. Mevcut anahtarlar ve geçici tablolar kullanıldı. Proje / görev anahtarları uniqueidentifier olarak kaldı. İndeks, ipucu, şema, izolasyon veya paralel SQL değişikliği yapılmadı. Üretimin veri dağılımında parametre duyarlılığı ve plan kararlılığı ayrıca ölçülmeli. `sql.directory` süresine eski görev ayrımı da giriyor. `sql.result-sets` SQL içi sayaçtır. `main-query.sql` sürücünün aktarım ve nesneleştirmesini içerir. Bağımsız yüzdeliklerden ağ maliyeti çıkarılamaz.

## Altı ölçekte aynı istek dizisi

Bu ayrı seride her veri yüklemesinden sonra ilk okuma ve yazma dışarıda tutuldu. Yerel HTTP süresi istek başlangıcından yanıt metni tamamlanana kadardır. Sunucu faz tablosuyla tanımları farklıdır. 100 görevde n=100, diğerlerinde n=12. Bu ilk seride küçük yüklerde görülen kuyruk gecikmeleri ve kötüleşen uç değerler de aşağıda. Dönüşümlü test, küçük veri için sürekli bir hızlanma göstermiyor.

| Görev ve işlem | Önce | Sonra | P50 kazancı |
| --- | --- | --- | --- |
| 100 snapshot | 243 / 276 / 293 | 252 / 335 / 491 | -9.2 ms (%-3.8) |
| 100 commit | 229 / 246 / 261 | 234 / 311 / 461 | -5.3 ms (%-2.3) |
| 500 snapshot | 269 / 318 / 318 | 269 / 282 / 282 | -0.082 ms (%-0.0) |
| 500 commit | 231 / 239 / 239 | 236 / 280 / 280 | -5.0 ms (%-2.2) |
| 1000 snapshot | 315 / 329 / 329 | 303 / 348 / 348 | 12.2 ms (%3.9) |
| 1000 commit | 242 / 261 / 261 | 246 / 277 / 277 | -4.4 ms (%-1.8) |
| 2000 snapshot | 400 / 448 / 448 | 358 / 508 / 508 | 41.7 ms (%10.4) |
| 2000 commit | 262 / 285 / 285 | 247 / 381 / 381 | 14.4 ms (%5.5) |
| 5000 snapshot | 648 / 749 / 749 | 527 / 737 / 737 | 120 ms (%18.6) |
| 5000 commit | 309 / 336 / 336 | 273 / 526 / 526 | 36.0 ms (%11.7) |
| 10000 snapshot | 1358 / 1482 / 1482 | 729 / 954 / 954 | 629 ms (%46.3) |
| 10000 commit | 390 / 542 / 542 | 305 / 437 / 437 | 85.6 ms (%21.9) |

İlk okuma/yazma değerleri her ölçeğe geçişi, işlem süreleri sıcak örneklerde sürücü begin başlangıcından commit sonuna kadar geçen süreyi gösterir. Bayt sayıları sıkıştırılmamış UTF-8 gövdesidir.

| Görev | Yüklenen | İlk okuma | İlk yazma | Okuma işlemi P50 | Yazma işlemi P50 | Ana SQL P50 | Okuma bayt | Yazma bayt |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | 95 | 419 → 427 | 304 → 309 | 234 → 241 | 225 → 230 | 77.5 → 80.2 | 600989 → 600989 | 1909 → 1909 |
| 500 | 470 | 477 → 466 | 297 → 296 | 258 → 254 | 227 → 232 | 89.2 → 89.1 | 1025790 → 1025790 | 1908 → 1908 |
| 1000 | 940 | 500 → 590 | 316 → 321 | 292 → 286 | 238 → 242 | 115 → 109 | 1552827 → 1552827 | 1908 → 1908 |
| 2000 | 1875 | 635 → 554 | 343 → 321 | 377 → 339 | 258 → 243 | 169 → 137 | 2604335 → 2604335 | 1908 → 1908 |
| 5000 | 4168 | 889 → 763 | 425 → 382 | 596 → 454 | 305 → 268 | 308 → 194 | 5192564 → 5192564 | 1908 → 1908 |
| 10000 | 8333 | 1776 → 1438 | 501 → 404 | 1239 → 644 | 384 → 301 | 847 → 337 | 9884854 → 9884854 | 1908 → 1908 |

## İstemci, sıralama ve yeniden hesaplama

Aynı dizi veya aynı sırada aynı kimlikler için iki eşleme kurmak gereksizdi. Sıra veya üyelik değiştiğinde eski genel yol çalışıyor. Eksik sürüm varsa sürüm eşlemesi kuruluyor. Kayıt sonucunu uygularken önceki görevler tek kez indeksleniyor, değişmeyen koleksiyonların başvuruları korunuyor. Silinen, taşınan ve kapsamdan çıkan görevlerin öncülleri temizlenmeye devam ediyor.

Her AppStateProvider yalnız son portföyün başarılı çizelgelerini tutuyor. Aynı proje nesnesi, aynı takvim dizisi ve aynı sırada aynı görev nesneleri gerekiyor. Eksik geçmiş, kısmi erişim ve projeler arası ilişki önce yeniden denetleniyor. Her güncellemede portföy yine taranıyor. Tüm görünüm ve satır bileşenlerinin yeniden çizimi ortadan kalkmış sayılmaz.

Aşağıdaki deney gerçek HTTP verisini Node'da istemci işlevlerine verdi. Tek başlık değişikliğinde fark+sürüm ve sonuç uygulama n=150. CPM n=25, 2.000 ve üstü n=8. Aynı anlık görüntünün yeni nesnelerle uygulanması n=6. Kopyalama ölçüm dışında. Büyük veride eksik tarihçe ve erişim yüzünden hesap yapılabilen proje sayısı düşüyor. Son sütun tüm görünümü yeniden yüklemenin maliyetinin sürdüğünü gösteriyor.

| Görev | Fark+sürüm P50 | Uygulama P50 | CPM P50 | Geçerli çizelge | Aynı görüntü P50 |
| --- | --- | --- | --- | --- | --- |
| 100 | 0.073 → 0.005 | 0.457 → 0.55 | 1.5 → 0.755 | 8 | 5.3 → 8.8 |
| 500 | 0.21 → 0.011 | 0.684 → 0.61 | 5.0 → 0.761 | 8 | 6.9 → 7.5 |
| 1000 | 0.327 → 0.02 | 0.72 → 0.921 | 8.5 → 1.1 | 8 | 12.5 → 14.7 |
| 2000 | 0.563 → 0.032 | 0.986 → 0.648 | 19.4 → 2.0 | 8 | 24.6 → 20.4 |
| 5000 | 2.1 → 0.086 | 2.6 → 1.1 | 25.4 → 0.823 | 2 | 49.5 → 51.4 |
| 10000 | 4.2 → 0.181 | 5.3 → 1.7 | 38.2 → 2.7 | 2 | 93.2 → 95.7 |


| 10.000 görev | Önce | Sonra | P50 kazancı |
| --- | --- | --- | --- |
| Fark+sürüm | 4.2 / 6.0 / 6.9 | 0.181 / 0.323 / 0.47 | 4.0 ms (%95.7) |
| Uygulama | 5.3 / 7.2 / 8.5 | 1.7 / 4.0 / 4.9 | 3.5 ms (%67.3) |
| CPM | 38.2 / 49.1 / 49.1 | 2.7 / 4.1 / 4.1 | 35.5 ms (%92.8) |

Sıralı kuyrukta ilk iş 100 ms bekletildiğinde ikinci işin başlangıcı P50 100 → 100 ms. Aynı göreve art arda üç yama, tek yazıya birleşti ve P50 251 → 251 ms sonra gönderildi (n=15). Bu yapay bekleme tarayıcıdaki kayıt düğmesinin gecikmesi değildir. Sürüm zinciri, geri alma ve yeniden deneme nedeniyle süre ve sıralama değiştirilmedi.

## Tarayıcı ve yenileme

Chromium 143.0.7499.0, 1550 × 950, tr-TR, İstanbul saat dilimi. Her işlemde tıklama anı sıfır. İlk tepki, DOM'da içerik veya bekleme durumunun değişmesini izleyen ilk animasyon karesi. Pikselin ekrana ulaştığının kesin ölçümü değildir. Gönderim ilk fetch çağrısı, aktarım çağrıdan gövde sonuna geçen ve sunucuyu da içeren süre. Onay son başarılı yazma yanıtının okunması. SQL işlemi yanıt verilmeden tamamlanıyor. Hazır olma, istenen editör veya hedef durum koşulu ve iki kare sonrası. Onaydan hazır olmaya kalan süreye tarayıcı testinin gözlem gecikmesi de giriyor. Yazma öncesi süre kuyruk, doğrulama ve istemci işini tek başına ayırmaz.

### İşlem başına trafik ve tepki (ilk tur)

100 görevde açılış hariç. Değerler işlem başına medyan. SQL sayısı sürücünün query çağrısı, işlem açma ve kapama hariç. İki çağrılı oluşturma kimlik ayırma ve kayıt işlemlerini içeriyor. Editörün bağımsız arka plan okumaları sayılmadı. Son sütundaki süre ağ ve hazır olma koşulunu birlikte içerir. Otomatik okumada başlangıç istek gönderimidir.

| Eylem | n | Snapshot | Commit | SQL | İlk tepki | Gönderim | Onay | Hazır |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| aç | 11 | 0 → 0 | 0 → 0 | — | 34.5 → 47.1 | — | — | 88.3 → 111 |
| kapat | 1 | 0 → 0 | 0 → 0 | — | 58.6 → 94.6 | — | — | 118 → 179 |
| başlık | 1 | 0 → 0 | 1 → 1 | 17 → 16 | 45.4 → 58.2 | 12 → 16.4 | 360 → 385 | 470 → 483 |
| öncelik | 1 | 0 → 0 | 1 → 1 | 16 → 15 | 36.4 → 34.7 | 15.9 → 14.5 | 266 → 282 | 355 → 360 |
| durum | 1 | 0 → 0 | 1 → 1 | 16 → 15 | 28.8 → 27.8 | 9.4 → 9.4 | 470 → 279 | 593 → 370 |
| tamamla | 1 | 0 → 0 | 1 → 1 | 18 → 17 | 28.2 → 32.1 | 9.4 → 13 | 275 → 305 | 374 → 420 |
| yeniden aç | 1 | 0 → 0 | 1 → 1 | 17 → 16 | 26.4 → 31.3 | 8.4 → 11.5 | 272 → 285 | 368 → 393 |
| tarih ve süre | 1 | 0 → 0 | 1 → 1 | 18 → 17 | 26.4 → 28.2 | 7.7 → 10.4 | 267 → 296 | 345 → 357 |
| WBS | 1 | 0 → 0 | 1 → 1 | 16 → 15 | 40.6 → 24.4 | 14.1 → 8.2 | 326 → 285 | 397 → 378 |
| sorumlu | 1 | 0 → 0 | 1 → 1 | 25 → 24 | 28.6 → 39.8 | 10 → 10.6 | 336 → 336 | 427 → 427 |
| bağımlılık | 1 | 0 → 0 | 1 → 1 | 21 → 20 | 48 → 29.9 | 19.3 → 9.1 | 330 → 285 | 424 → 378 |
| hızlı alanlar | 1 | 0 → 0 | 1 → 1 | 17 → 16 | 25.5 → 33 | 8.7 → 12.2 | 262 → 296 | 331 → 393 |
| görünüm | 1 | 0 → 0 | 0 → 0 | — | 62.6 → 54.9 | — | — | 128 → 94.6 |
| oluştur | 3 | 0 → 0 | 2 → 2 | 29 → 29 | 29.9 → 32.4 | 41.6 → 48.9 | 416 → 432 | 511 → 526 |
| sil | 1 | 0 → 0 | 1 → 1 | 7 → 7 | 20.2 → 32.1 | 2.7 → 4.1 | 291 → 279 | 408 → 422 |
| toplu sil | 1 | 0 → 0 | 1 → 1 | 7 → 7 | 22.3 → 20.6 | 3.6 → 3.7 | 321 → 271 | 452 → 461 |
| tekrar | 1 | 0 → 0 | 2 → 2 | 29 → 29 | 26.7 → 29.2 | 39.7 → 42.1 | 388 → 397 | 478 → 495 |
| dış değişiklik | 1 | 1 → 1 | 0 → 0 | 5 → 5 | 14.4 → 12.5 | 9.6 → 6.7 | 315 → 284 | 444 → 427 |
| aç | 2 | 0 → 0 | 0 → 0 | — | 37.2 → 41.4 | — | — | 88.4 → 105 |
| 100 ms ek gecikme | 1 | 0 → 0 | 1 → 1 | 17 → 16 | 39 → 40.1 | 13.5 → 12.7 | 304 → 356 | 378 → 460 |
| otomatik | 1 | 1 → 1 | 0 → 0 | — | — | — | — | 431 → 374 |
| yenileme sonrası | 1 | 0 → 0 | 1 → 1 | 17 → 16 | 40.6 → 35.4 | 10.7 → 9.8 | 296 → 282 | 390 → 377 |
| hafta | 50 | 0 → 0 | 1 → 1 | 17 → 16 | 27.7 → 28.6 | 8.9 → 9.2 | 269 → 271 | 358 → 361 |

Normal ekleme, düzenleme, silme, tamamlama ve Kanban'a geçişte ek anlık görünüm **her iki sürümde de sıfır**. Üç görev art arda oluşturuldu, biri tekil, ikisi toplu silindi. WBS taşıması izinli aynı proje içinde yapıldı. Tarih alanı bitiş ve buna bağlı süre değişimini, hızlı alanlar tek kayıtta öncelik, not ve başlığı kapsıyor. Kimlik ayırma bir commit isteği, son yazma ayrı bir commit isteği. Otomatik yenileme için ayrı sürücü izi alınmadı. Standart snapshot işlemi beş sorgudan oluşuyor.

- İlk yükleme sağlayıcı başına korumalıdır. Kullanıcının yenilemesi, eski görevleri açma veya bulunmayan görev bağlantısı ek okuma isteyebilir. Yakın tarihli kümede seçim eksikse tam geçmiş yeniden okunur. Veri yokluğu ile erişim kaybı aynı kabul edilemez.
- Gerçek veri kipinde görünür sekmede varsayılan aralık 60 saniye. Gizlenince zamanlayıcı durur. Görünür olunca süre dolmuşsa çalışır. Ayrı odak dinleyicisi yok. DEMO bu döngüye katılmaz. Aktif okumada otomatik istek atlanır. Zorunlu yenileme, kendinden önce başlamış okumayı güncel saymaz. Sırada eşdeğer istekler birleştirilir. Bekleyen yazılar boşaltılır, sıralı okuma ve istek denetimi eski yanıtı engeller.
- Tarih talebi veya kararı, atama koordinasyonu, belirsiz ya da çakışan bildirim işaretleme, eksik proje yanıtı ve erişim değişikliği uzlaştırma gerektirebilir. Sıradan görev kayıtları sunucunun döndürdüğü son değişiklikleri kullanır. Üretimde 1.518 / 292 oranı tek başına işlemlerin yenileme tetiklediğini göstermiyor. Geçmiş trafiğin tetikleyicilere dağılımı saklanmamış.
- İkinci kullanıcı değişikliği elle yenilemede göründü. Açık editörde kaydedilmemiş başlık korunurken başka bir görevin yeni başlığı otomatik yenilemeyle listeye geldi ve taslak kaydedildi. İlk ek denemenin kontrol kolu test çalışmasıyla kısmen örtüştü. Bu ve Chromium ağ ayarlı tek örnek performans sonucu için kullanılmadı. Yenileme sıklığı ve çakışma işleyişi değişmedi.

### Ekip liderinin haftası

Sekiz projeden 50 farklı görev tek tek açılıp başlıkları güncellendi. Sıra numarası beşin katı olduğunda öncelik, altının katı olduğunda not da değişti. n=50 her kolda. Sorgu zamanı, sürücüde son yazma işlemine ait ardışık sorgu süreleri toplamıdır. SQL motorunun tek başına CPU süresi değildir.

| Ölçüm | Önce | Sonra | P50 kazancı |
| --- | --- | --- | --- |
| Editörü açma | 88.9 / 130 / 169 | 92.5 / 132 / 227 | -3.6 ms (%-4.0) |
| İlk geri bildirim | 27.7 / 42.4 / 45.5 | 28.6 / 38.5 / 77.2 | -0.9 ms (%-3.2) |
| İstek gönderimi | 8.9 / 16.8 / 18.9 | 9.2 / 14.8 / 32.6 | -0.3 ms (%-3.4) |
| İstek ve yanıt | 261 / 330 / 353 | 262 / 344 / 374 | -1.1 ms (%-0.4) |
| SQL sürücüsü | 221 / 284 / 304 | 223 / 282 / 312 | -1.7 ms (%-0.8) |
| SQL işlemi | 231 / 298 / 318 | 232 / 294 / 326 | -0.973 ms (%-0.4) |
| Kalıcı kayıt onayı | 269 / 338 / 364 | 271 / 357 / 382 | -1.8 ms (%-0.7) |
| Onay sonrası hazır olma | 87.3 / 107 / 154 | 91.7 / 110 / 112 | -4.4 ms (%-5.0) |
| Kaydet → hazır | 358 / 428 / 467 | 361 / 434 / 483 | -2.9 ms (%-0.8) |

Açma ve kaydetme pencerelerinin toplamı 22.9 → 23.5 saniye. Veri girişi ve düşünme süresi dahil değil. Kayıt başına takip eden snapshot sayısı sıfır. Kayıt pencerelerinde 50 ms ve üzeri uzun tarayıcı işi sayısı 4 → 6. Bu örneklemde küçük portföy kayıtlarını kullanıcı açısından daha hızlı ilan etmiyoruz.

### 10.000 görevde tarayıcı

Liste aramasıyla tek satıra odaklanıldı. Altı ardışık başlık değişimi sırasında Chromium CPU örneklemesi açıktı. Bu ölçüm tüm satırların eşzamanlı görünmesi anlamına gelmiyor.

| Ölçüm | Önce | Sonra | P50 kazancı |
| --- | --- | --- | --- |
| Açma | 81.3 / 410 / 410 | 84.2 / 145 / 145 | -2.9 ms (%-3.6) |
| İlk geri bildirim | 27.8 / 79.2 / 79.2 | 28.4 / 38.6 / 38.6 | -0.6 ms (%-2.2) |
| Gönderim | 19.5 / 43.3 / 43.3 | 14.2 / 24.3 / 24.3 | 5.3 ms (%27.2) |
| Kayıt onayı | 502 / 943 / 943 | 429 / 479 / 479 | 72.8 ms (%14.5) |
| Onay sonrası | 287 / 316 / 316 | 244 / 568 / 568 | 43.3 ms (%15.1) |
| Hazır | 777 / 1232 / 1232 | 708 / 1003 / 1003 | 69.3 ms (%8.9) |

Kayıt sırasında gözlenen uzun iş sayısı 8 → 6. Minify edilmiş üretim kodunun CPU örnekleri, bir React bileşeninin kesin çizim sayısını vermez.

### Tarayıcı profilinden çıkan arama düzeltmesi

İlk tarayıcı turunda arama açıkken kayıt onayından sonra yüzlerce milisaniye geçiyordu. CPU örneklerinde öne çıkan küçültülmüş işlev adını üretim paketindeki tablo yüklemiyle eşleştirdik. Aynı terim satır, beş sütun ve beş hızlı süzgeç için tekrar tekrar Türkçe küçük harfe dönüştürülüyordu. Yalnızca görev metni zaten nesne başına hazırlanıyordu. Artık arama ve başlık dönüşümü her tarama için bir kere yapılıyor. Liste, Gantt, Kanban ve gösterge görevleri aynı süzme kurallarını kullanıyor. Kullanıcılar arasında arama metni saklanmıyor.

Aynı HTTP verisinde arama, seçenekler, sayılar ve sonuç kimlikleri Node'da dönüşümlü karşılaştırıldı. Her ölçekte iki ısınma sonrası 25 tekrar. Her turda tüm çıktılar eşitlik denetiminden geçti.

| Görev | Önce | Sonra | P50 kazancı |
| --- | --- | --- | --- |
| 100 | 2.5 / 3.3 / 3.5 | 0.121 / 0.207 / 0.257 | 2.3 ms (%95.1) |
| 500 | 12.2 / 30.0 / 40.0 | 0.407 / 1.1 / 3.4 | 11.8 ms (%96.7) |
| 1000 | 25.2 / 32.0 / 32.3 | 0.723 / 1.2 / 1.5 | 24.5 ms (%97.1) |
| 2000 | 49.7 / 91.1 / 249 | 1.5 / 2.7 / 8.2 | 48.2 ms (%97.0) |
| 5000 | 107 / 127 / 316 | 3.1 / 4.3 / 6.2 | 104 ms (%97.1) |
| 10000 | 243 / 419 / 896 | 6.8 / 14.4 / 25.6 | 236 ms (%97.2) |

Son üretim derlemesinin kontrolle tekrarı, 10.000 görev, aynı arama, altı başlık kaydı ve Chromium CPU örneklemesi. İlk ve ikinci deney aynı senaryonun ayrı koşularıdır. SQL sürümlerinin karşılaştırmasındaki sayaçlar ve plan ısınması birebir aynı değildir.

| Ölçüm | Ana dal | Son sürüm | P50 kazancı |
| --- | --- | --- | --- |
| Açma | 78.7 / 109 / 109 | 88.3 / 109 / 109 | -9.6 ms (%-12.2) |
| İlk geri bildirim | 27.9 / 35 / 35 | 21.8 / 43.8 / 43.8 | 6.1 ms (%21.9) |
| Gönderim | 18.3 / 23.4 / 23.4 | 12.6 / 29.5 / 29.5 | 5.7 ms (%31.1) |
| Kayıt onayı | 468 / 530 / 530 | 396 / 597 / 597 | 72.1 ms (%15.4) |
| Onay sonrası | 276 / 342 / 342 | 61 / 86.0 / 86.0 | 215 ms (%77.9) |
| Hazır | 759 / 872 / 872 | 443 / 646 / 646 | 316 ms (%41.6) |

Son karşılaştırmada kayıt sırasında gözlenen uzun iş sayısı 6 → 1. Gantt, Kanban ve gösterge için ayrı hızlanma yüzdesi hesaplanmadı.

Son derlemede arama kapalıyken 100 görevli standart akış ve 50 kayıt da tekrarlandı. Haftalık hazır olma süresi 358 / 428 / 467 → 345 / 395 / 436 ms. Takip eden snapshot toplamı 0.

100 görevde aynı editörde sekiz kayıtta sırasıyla 0 ve 100 ms yapay istek beklemesi uygulandı. Her koşulda n=4. Süre, tarayıcı fetch sarmalayıcısında başlangıç kaydından sonra, sunucuya gönderimden önce eklendi.

| Ek bekleme | Aktarım P50 | SQL işlemi P50 | Hazır P50 |
| --- | --- | --- | --- |
| 0 | 303 → 264 | 252 → 236 | 676 → 360 |
| 100 | 352 → 346 | 241 → 236 | 458 → 457 |

### Ek tarayıcı izleri

Aynı 100 görev dizisinin ayrı tekrarında yerel durum göstergesi olarak editörün açıldığı veya kaybolduğu, satır sayısının değiştiği ya da Kanban'ın belirdiği ilk kare izlendi. Görsel tepki ile kalıcılık ayrı kavramlardır. Eylem birden çok istek içeriyorsa aynı denemedeki ardışık çağrıların süreleri toplandı. Sunucu süresi HTTP isteğinin başlangıcından yanıt bitimine kadardır. Bu sütunlar ilk koşunun yüzdelikleriyle çıkarma yapmak için kullanılamaz.

| İşlem | Yerel gösterge | İstek ve yanıt | Sunucu | SQL sürücüsü | SQL işlemi | Onay sonrası |
| --- | --- | --- | --- | --- | --- | --- |
| aç | 48.5 → 45.8 | — | — | — | — | — |
| kapat | 68.2 → 64.8 | — | — | — | — | — |
| başlık | 474 → 506 | 399 → 430 | 339 → 377 | 309 → 331 | 326 → 354 | 93.7 → 87.3 |
| öncelik | 369 → 345 | 298 → 264 | 262 → 230 | 244 → 217 | 258 → 225 | 111 → 98.9 |
| durum | 354 → 347 | 288 → 283 | 257 → 252 | 241 → 237 | 254 → 248 | 113 → 113 |
| tamamla | 366 → 352 | 303 → 289 | 273 → 260 | 253 → 245 | 268 → 256 | 110 → 125 |
| yeniden aç | 350 → 349 | 281 → 274 | 249 → 246 | 232 → 230 | 243 → 242 | 93.4 → 103 |
| tarih ve süre | 320 → 356 | 257 → 289 | 232 → 260 | 220 → 245 | 229 → 256 | 91.9 → 107 |
| WBS | 371 → 331 | 302 → 280 | 267 → 251 | 249 → 230 | 263 → 247 | 95.6 → 88.1 |
| sorumlu | 457 → 401 | 371 → 323 | 328 → 295 | 306 → 274 | 323 → 289 | 111 → 109 |
| bağımlılık | 355 → 328 | 282 → 272 | 252 → 245 | 237 → 229 | 247 → 240 | 101 → 95.2 |
| hızlı alanlar | 340 → 347 | 280 → 287 | 250 → 257 | 233 → 243 | 246 → 253 | 85.0 → 91.9 |
| görünüm | 48.7 → 50.7 | — | — | — | — | — |
| oluştur | 487 → 635 | 371 → 393 | 356 → 375 | 335 → 347 | 350 → 367 | 101 → 110 |
| sil | 318 → 366 | 262 → 284 | 230 → 247 | 217 → 231 | 227 → 242 | 137 → 154 |
| toplu sil | 350 → 352 | 278 → 272 | 248 → 238 | 235 → 224 | 244 → 234 | 168 → 289 |
| tekrar | 596 → 498 | 444 → 377 | 402 → 353 | 354 → 325 | 382 → 345 | 113 → 106 |

## Eşzamanlılık ve sürüm güvenliği

İlk seri tek aktörün bağımsız HTTP isteklerini aynı anda başlattı. Tek sayıda bir fazla yazma olmak üzere okuma ve farklı görevlere başlık yazma dönüşümlü. Her yükte tek dalga. Süre son yanıtın gelişine kadar. Bütün yanıtlar 200.

| Görev | 1 istek | 5 istek | 10 istek | 25 istek |
| --- | --- | --- | --- | --- |
| 100 | 246 → 258 | 713 → 700 | 1235 → 1478 | 2347 → 2266 |
| 1000 | 238 → 261 | 903 → 864 | 1455 → 1445 | 3229 → 3275 |

İkinci seri aynı sunucuda istek başına bağımsız geliştirme kimliği seçti. Yalnız laboratuvar sürecinde AsyncLocalStorage ile 25 sentetik sicil döndürüldü. Her biri ilk sekiz projede tam erişime sahip. Bu deney gerçek oturum açma maliyetini içermez. 1.000 görevde yük başına üç dalga, 10.000 görevde bir dalga. Başlatma, bağlantı bekleme dahil sürücü begin süresidir. Sadece havuz beklemesi veya kilit süresi olarak okunamaz. 25 kullanıcıda işlem başlatma P95 değerinin bir saniyeyi geçmesi, havuz sınırı üzerinde bekleme olduğunu düşündürüyor. 1 kullanıcı serisinin ilk yazması soğuktur.

| Görev | Kullanıcı | Dalga P50 | İstek P50 | İstek P95 | Başlatma P95 | 200 dışı |
| --- | --- | --- | --- | --- | --- | --- |
| 1000 | 1 | 261 → 246 | 261 → 246 | 726 → 358 | 26.7 → 12.3 | 0 → 0 |
| 1000 | 5 | 879 → 845 | 709 → 501 | 1275 → 1158 | 19.2 → 18.8 | 0 → 0 |
| 1000 | 10 | 1613 → 1496 | 766 → 755 | 1611 → 1496 | 27.4 → 20.2 | 0 → 0 |
| 1000 | 25 | 3842 → 3422 | 1840 → 1557 | 3815 → 3257 | 2163 → 1617 | 0 → 0 |
| 10000 | 5 | 3797 → 6511 | 3792 → 6102 | 3796 → 6507 | 38.7 → 102 | 0 → 0 |

İki ayrı sunucu kimliği aynı görev sürümünü değiştirdiğinde her iki derlemede bir 200 ve bir 409 alındı. Düzenleme ile silme yarışında da bir yazma kabul edildi, diğeri 409 döndü ve eşzamanlı okuma 200 oldu. Üç yetki profiliyle 10.000 görevde yakın dönem / tam geçmiş sonuçları ekip lideri için 8.333 / 9.375, tüm projelere erişen kullanıcı için 8.869 / 10.000, kısıtlı kişi için 125 / 125. Kişi sayıları sırasıyla 2.000, 2.000 ve 2. Görev sonuçları eşleşti. Yüklenmeyen proje özetlerinde sıralama farkı görüldüğü için bu listeler ve oturum izinleri anahtara göre de karşılaştırıldı. Bayt sırasının eşitliği iddia edilmiyor.

### Kilitlenme deneyi ve sınırı

İlk 10.000 görev dalgasında beş kullanıcının tamamı sonuç aldı, ancak dalga 3.797 → 6.511 ms sürdü. İkinci koşuya yakın zamanda arama maliyetinin ön ölçümü de çalıştığı için yük ayrımı kesin değil. Bu tek dalgadan kapasite sonucu çıkarılmamalı. SQL Server system_health kilit grafiğinde MR_Tasks üzerinde paylaşılan tablo kilitlerini IX'e çevirmeyi bekleyen yazmalar görüldü. Mevcut kayıt yeniden denemeleri ek maliyet getirebiliyor. 1.000 görevdeki çok kullanıcılı seri son derlemeyle yürütüldü.

Tarayıcıda görev oluşturulurken ikinci kullanıcının aynı anda yaptığı ilk okumalardan biri SQL 1205 ile kurban seçildi ve hata döndü. Kilit grafiğinde PK_MR_Tasks üzerindeki RangeX-X ve UX_MR_Tasks_Id_Project üzerindeki RangeS-S ters sırada bekliyordu. İlk kontrol akışında yazan ana daldı, ikinci okuyucu ilk iyileştirme sürümüydü. Sonraki ilk sürüm denemesinde hem oluşturma hem silme sırasında okuma başarılı oldu. Yarış zamanlamaya bağlı.

Son sürüm bu durumda mevcut işlem yardımcısı üzerinden **yalnız bir kere** yeni SERIALIZABLE işlemle yetki dahil tüm okumayı tekrarlıyor. Katalog eşitlemesi işlem dışında. SQL 1205 dışındaki hatalar aynen iletiliyor. İkinci kilitlenme hata olarak döner. Bu önlem kilit döngüsünü yok etmez. Bir kez geri alınan okumanın kullanıcı hatasına dönüşmesini önler. Kapsamı geniş bir işlemde yeniden deneme gecikmeyi artırabilir.

Büyük portföydeki ilk dalganın oynaklığı nedeniyle son sürümle aynı beş kullanıcı yükünü sıra ters çevrilerek üç kez daha koşturduk. Her dalgada üç farklı görev yazması, iki okuma vardı. Toplam dalga süreleri aşağıda. Tekil istekler ve bağlantı başlangıçları ham izde ayrı tutuldu.

| 10.000 görev | 1. dalga | 2. dalga | 3. dalga | 200 dışı |
| --- | --- | --- | --- | --- |
| Ana dal | 7714 | 3569 | 2732 | 0 |
| Son sürüm | 5653 | 5038 | 2414 | 0 |

Dalga P50 3569 → 5038 ms. Her kolda dokuz farklı yazanın denetim kaydı doğrulandı. Yeniden denenen sorgularda kilitlenme kaydı 11 → 6 olsa da toplam bekleme iyileşmedi. Sonuçlar değişken ve üç dalga kesin kapasite karşılaştırmasına yetmiyor. Bu yüksek çekişmeli profil açık risk olarak kalıyor.

Son derlemede oluşturma ve silmeyle çakışan 8 okumanın 8 tanesi başarılı oldu. İkinci aktörün sürücü izinde iki gerçek 1205 görüldü. SQL 1205 görülen iki istekte de okuma başarıyla tamamlandı. Okumaların en uzunu 3070 ms sürdü. Bu deney kilitlenme sıklığının azaldığını kanıtlamaz.

### Kayıt işlemindeki gidiş dönüşler

10.000 görevlik ayrı ölçek serisinin son 12 sıcak başlık kaydında, sürücü düzeyindeki süreler aşağıda. Begin bağlantı alımını da kapsar. İşlem iç içe çağrıldığında aynı SQL işlemi kullanılır. Dıştaki kayıt işlemi SERIALIZABLE ve kilitlenmede iki yeniden denemeye izin verir. Denetim, eşzamanlılık denetimi ve son görünür değerleri getiren sorgunun farklı sorumlulukları var.

| Çağrı | Önce | Sonra | P50 kazancı |
| --- | --- | --- | --- |
| İşlem başlatma | 2.0 / 4.8 / 4.8 | 2.4 / 6.3 / 6.3 | -0.39 ms (%-19.3) |
| Yetki | 173 / 268 / 268 | 109 / 159 / 159 | 63.6 ms (%36.8) |
| Takvim | 0.897 / 2.3 / 2.3 | 0.726 / 1.2 / 1.2 | 0.172 ms (%19.1) |
| Görev güncelleme | 45.0 / 49.6 / 49.6 | 44.0 / 47.7 / 47.7 | 1.0 ms (%2.2) |
| Outlook işareti | 0.526 / 0.971 / 0.971 | 0.595 / 1.3 / 1.3 | -0.069 ms (%-13.0) |
| Denetim | 42.5 / 50.4 / 50.4 | 42.6 / 109 / 109 | -0.08 ms (%-0.2) |
| Son durumu okuma | 79.3 / 84.7 / 84.7 | 78.7 / 115 / 115 | 0.579 ms (%0.7) |
| İşlem tamamlama | 6.1 / 7.4 / 7.4 | 6.8 / 11.4 / 11.4 | -0.664 ms (%-10.9) |

## Telemetri nasıl okunmalı

- Beş dakikalık aralıklarda işlem başına en çok 400 süre örneği tutulur. İşlem adı sayısı aralık başına 120 ile sınırlı. Aralık yüzdelikleri örnek sayısıyla ağırlıklandırılır. Dolayısıyla haftalık gösterge ham isteklerin birebir yüzdeliği değildir. Sunucu önce ortalama gecikme, eşitlikte toplam süre ile varsayılan 25 işlemi seçer. Arayüz P95'e göre sıralar. Kısa kayıt fazlarının tabloda görünmemesi ölçülmedikleri anlamına gelmez.
- `api.commit` istek doğrulamasını, oluşturma kimliklerinin ayrılmasını veya bırakılmasını da kapsıyor. Ayırma ve bırakma kendi SQL işlemlerinde çalışır. Sadece normal kayıt yolu `phase.commit.transaction` sarmalayıcısına giriyor. 292 ve 220 arasındaki farkın tamamını tek nedene bağlayamayız.
- `withRouteObservability` dönen HTTP 4xx değerini sunucu hatası saymaz. `observePhase` dışarı fırlayan hatayı başarısız sayar. Yetkilendirme sırasında işlem başarısız olur ve rota 401 dönerse işlem sayacı artar, API hata sayacı artmaz. Ana sorguya erişilemeyebilir. SQL içi süreler yalnız geçerli sayısal örnek gelirse kaydedilir. Bu, 1.518 / 1.509 / 1.507 örnek ile %0,7 ve %0,1 farkını açıklayabilecek bir mekanizma. Geçmiş üretim isteklerinin nedeni tekil ilişki kaydı olmadan kesinleşmez.
- Mevcut fazlar istek doğrulamasını, yetkiyi, bütünlüğü, yazmayı, sonuç üretimini ve yanıtı ayırıyor. İstemci sırası, SQL havuzu, kilit beklemesi, TCP aktarımı ve son çizim bağımsız üretim fazları değil. Geçici ölçüm dışında uç, metrik etiketi veya depolama eklenmedi.
- Bildirim okuma ve koordinasyon özetleri anlık görüntü işleminde ayrı sorgular. Tekrarlı yetki satırı azaltımı yalnız belirlenen yollarda. Bildirim listeleme (28), işaretleme (4), koordinasyon oluşturma ve karar (4'er), yönetim kuyruğu (1) için güvenilir yüzdelik veya hızlanma iddiası yok. Bu yolların yetki ve hata davranışı değiştirilmedi.

Yerel doğrulamada rehberde bulunmayan sentetik kimliğin yanıtı HTTP 401 oldu. İlk açılış isteği daha katalog aşamasında durdu. Elle yenileme denemesinde hata sayaçları aynı istekte phase.snapshot.transaction için 1, api.snapshot için 0.

## Hedefler ve kalan maliyetler

10.000 görevlik dönüşümlü serinin laboratuvar sonucu. Hedefler hizmet seviyesi taahhüdü değildir.

| İşlem | Hedef P50 / P95 / P99 | Sonuç | Karşılanan |
| --- | --- | --- | --- |
| api.commit | 150 / 400 / 600 | 311 / 452 / 515 | P99 |
| phase.commit.transaction | 120 / 300 / 500 | 311 / 449 / 515 | Yok |
| api.snapshot | 500 / 1000 / 1500 | 758 / 1021 / 1099 | P99 |
| phase.snapshot.transaction | 400 / 800 / 1200 | 687 / 917 / 1006 | P99 |
| phase.snapshot.main-query.sql | 300 / 600 / 900 | 350 / 535 / 626 | P95, P99 |

İlk tepki için 50 ms ve yerel değişim için 100 ms her işlemde sağlanmadı. Düzenleyici kapanışı çoğu kayıtta sunucu onayını bekliyor. Ağ kesintisi ve çakışmada yanlış başarı göstermemek için bu davranış korundu. Büyük yanıtta yaklaşık 9,9 MB gövde, 8.333 görev, 10.549 atama, 2.000 kişi, SQL sonuç aktarımı, JavaScript nesneleştirme ve serileştirme maliyetleri devam ediyor. Tek görev yazımında yetki kapsamı, denetim, güncelleme ve yetkili sonucu alma hâlâ belirgin. Karışık yükte ölçülen gecikmeyi tek başına kilitlere, GC'ye veya havuza bağlayan bir deney yok. Uzun süreli bellek sorunu çıkarımı yapılamaz.

Ayrı onay gerektirebilecek işler için önce Windows sürücüsüyle gerçek plan, bekleme türleri, kilit süresi, sıra derinliği ve boyut dağılımı doğrulanmalı. Üretim kanıtı olmadan yeni indeks, izolasyon değişikliği, ek yetki önbelleği, artımlı aktarım protokolü veya daha seyrek yenileme önerilmiyor.

## Üretimde doğrulama

Sistem Yönetimi → Performans → Yavaş İşlemler ekranında ilk 24 saatte hata, yetki kaybı, çakışma, eski veri, bildirim ve kayıt gecikmelerini gözleyin. Ardından benzer hafta günlerini ve iş saatlerini kapsayan yedi tam gün ölçün. Aşağıdaki başlangıç değerleri işletme tarafından sağlandı. Laboratuvar serileriyle doğrudan yüzdelik farkı hesaplanmamalı.

| İşlem | n | P50 / P95 / P99 | Hata |
| --- | --- | --- | --- |
| api.commit | 292 | 341 / 1190 / 1220 | %0,0 |
| phase.commit.transaction | 220 | 432 / 1100 / 1130 | %0,0 |
| api.snapshot | 1518 | 2830 / 3600 / 3600 | %0,1 |
| phase.snapshot.transaction | 1518 | 2620 / 3370 / 3370 | %0,7 |
| phase.snapshot.main-query | 1509 | 2300 / 2830 / 2830 | %0,1 |
| phase.snapshot.main-query.sql | 1509 | 2200 / 2720 / 2720 | %0,1 |
| phase.snapshot.main-query.sql.result-sets | 1507 | 561 / 1270 / 1270 | %0,0 |

Uygulama ve SQL sürümlerini, sürücüyü, kaynak sınırını, çalışan süreç sayısını ve yenileme ayarlarını kaydedin. Aktif kullanıcı, görünür proje, tam/kısmi kapsam, eski görev oranı, ilk açılış ve arka plan yenilemesi, oluşturma kimliği ve normal kayıt karışımını karşılaştırın. Aynı hacme yaklaşılmadıysa gözlemi uzatın. P99'u az örnekle tek başına yorumlamayın. İstek sayısı ve hata kodlarını sürelerle birlikte izleyin. Tablodan düşen fazı sıfır kabul etmeyin. Hata oranı ayrışırsa mevcut olay ve ilişki kimlikleriyle 4xx, 5xx ve sorgudan önce duran işlemleri örnekleyin. Yetki veya kalıcılık sapmasında yayılımı durdurun ve uygulama değişikliğini geri alın. Veritabanı geçişi yok.

## İşlevsel doğrulama ve uyumluluk

- Son sürümde `npm run build` ve `npm run lint` geçti. Uygulanan statik kontroller Next.js derlemesi, ESLint ve `git diff --check` oldu. `npm test` sonucu **9.924 başarılı, 0 başarısız, 0 atlanan**. İlk koşuda iki dosya izni testi geçici dosya sisteminde başarısız oldu. Geçici dizin ACL destekli ext4 alanına taşındı. Değişen sözleşmeye bağlı testler ve yeni sınama verisi düzeltildi. Sonuçlar son çalıştırmaya aittir.
- Kapsam, görünürlük düşüşü, eski görevler, takvim, bağımlılık, seri, kilitli okuma, 1205 sonrası yeniden yetkilendirme, başka hatayı aynen geçirme, sıra, sürüm ve Türkçe arama için odaklı sınamalar kullanıldı. Mevcut paket ayrıca oluşturma, düzenleme, silme, başarısız kayıt, ağ hatası, tekrar gönderme, çakışma, eskimiş yanıt, taslak, bildirim, denetim ve yaşam döngüsü davranışlarını sınar. Bunların hepsi ayrı ayrı gerçek SQL arıza enjeksiyonuyla denenmedi.
- Paralel çalışma [#152](https://github.com/mokaradag/Takvim/pull/152) açıkken `1181901` ile geçici çalışma ağacında yerel birleştirme çakışmasız uygulandı. Son kodla **340 uyumluluk testi geçti**. Bu kontrolde 15 dakika eskime bildirimi, otomatik yenileme, görev düzenleyicileri, liste süzgeçleri ve kalıcılık etkileşimleri dikkate alındı. Zamanlamalara paralel dal katılmadı. Uzak paralel dala yazılmadı.
- Yeni üretim bağımlılığı, uç, izin, şema, dış hizmet veya zamanlayıcı eklenmedi. Son sürümdeki tablo araması ve 1205 düzeltmesi için ayrıca üretim derlemesi ve tarayıcı deneyi yapıldı. İlk turun tam API matrisini son iki dar değişiklikten sonra tekrarlamadık.
