# Canlı model koşuları için ön beyan (son kabul kapısı)

> Bu beyan canlı koşulardan **önce** yazıldı (15.12.2026 16:46 UTC). Koşulardan sonra değiştirilmedi; sonuçlar ve
> sapmalar `README.md` dosyasında ayrıca kaydedilir. Bütün veri sentetiktir.

## Model ve köprü

| Alan | Değer |
| --- | --- |
| Model | `claude-haiku-5-5` (daha güçlü model kullanılmaz, model yükseltme yoktur) |
| Efor | `low`; uyarlamalı düşünmeye izin verilir (`PLANNER_CLAUDE_ALLOW_THINKING=1`) |
| Köprü | `scripts/planner-model-adapter.mjs` (değiştirilmedi) |
| Koşu aracı | `scripts/haftalik-ekip-raporu-kiyasi.mjs kosu --bilesenler acik --yonetici-karari korundu` (aylık vakalarda `--senaryo aylik`) |
| Kayıt dizini | Depo dışı, vaka başına ayrı dizin |

## Vakalar, istem özetleri ve sınırlar

İstemler aşağıdaki özetlerle donduruldu. Özet, yazara giden iletilerin `sha256(JSON.stringify(messages))` değeridir;
canlı koşunun kaydettiği `istem_ozeti` bununla aynı olmalıdır. Aynı değilse koşu ön beyana uymaz ve öyle raporlanır.

| Vaka | Senaryo | Ayrıntı | Bileşenler | Hedef anlatı (sözcük) | İstenen çıktı sınırı | İstem özeti |
| --- | --- | --- | --- | --- | --- | --- |
| H-K | Haftalık 50 görev, ek kaynaklı | Kısa | açık | 440–720 | 52.660 | `1df01e42a46e5304f359ab4297ed4cdfbc0a1071d68748680c15339409dc7999` |
| H-S | Haftalık 50 görev, ek kaynaklı | Standart | açık | 900–1.400 | 56.860 | `4b81a35a4959e204e6bb4497dd8552a0af45c60cbf629da60257d2ff6da2fd88` |
| H-P | Haftalık 50 görev, ek kaynaklı | Kapsamlı | açık | 1.400–2.200 | 61.660 | `609bf4837897d4aa1114f0eb6f3512ae15bb273f69d0fca9ef67f177b0f364cd` |
| A-S | Aylık 64 görev, Ekim karşılaştırmalı | Standart | açık | 1.500–2.520 | 63.460 | `bf2a8509219accfc571f24c1d0b57a1cadc5d47cfd81c7953fbcee8f9be6d6d6` |
| A-P | Aylık 64 görev, Ekim karşılaştırmalı | Kapsamlı | açık | 2.520–3.200 | 64.000 (65.536 istenir, köprü tavanı 64.000) | `84bb9c2582c3864eb66024c1380aa877a21302ae2ad65afc1bf02eb3a9178e51` |

İstem kaynaklarının dondurulmuş blob özetleri (`git hash-object`): `reportWriterPrompt.js` `c235638`,
`reportSectionPlan.js` `f70b6f2`, `bilgin_rapor_stili.yaml` `d34e92c`, `reportEvidence.js` `9d347b7`,
`reportComponentComposition.js` `ca88048`.

## Bütçe (vaka başına)

| Sınır | Değer |
| --- | --- |
| Sağlayıcı isteği | 1 (`PLANNER_CLAUDE_MAX_CALLS=1`) |
| Önbelleksiz girdi | 120.000 belirteç |
| Çıktı (düşünme dahil) | 64.000 belirteç |
| Çağrı süresi | 600.000 ms |

Toplam üst sınır: 5 sağlayıcı isteği. Kullanım köprü defterinden okunur; ölçülemeyen değer sıfır yazılmaz, "ölçülemedi"
olarak kaydedilir.

## Durdurma koşulları

- Yeniden deneme yoktur. Başarısız, reddedilen ya da bütçeyi aşan vaka olduğu gibi kaydedilir ve yinelenmez.
- Köprü başlatılamaz ya da sağlayıcı kullanılamaz (kimlik doğrulama, ağ) ise kalan vakalar çalıştırılmaz.
- Herhangi bir negatif kontrol izi istemde, taslakta ya da Word belgesinde görülürse kalan vakalar durdurulur ve
  sızıntı incelenir.
- Bütçe aşımı ya da geçersiz yanıt tek başına diziyi durdurmaz; her vakanın kendi sınırı vardır.
- Ek canlı koşu yalnızca kullanıcı onayıyla yapılır.

## Editoryal değerlendirme ölçütleri

Değerlendirme uygulayıcı tarafından yapılır; bağımsız insan değerlendirmesi değildir. Her ölçüt 1–5 arasında
puanlanır ve kısa gerekçeyle yazılır. Yapısal göstergeler (sözcük, atıf, işaret, negatif iz, bileşen sorunu) kayıttan
okunur; puanlar yorumdur.

1. **Yönetici özeti:** İlk bölüm durumu, en önemli riski ve karar ihtiyacını açıkça verir.
2. **Derinlik ve sentez:** Kanıtlar birbirine bağlanır; sayılar değerlendirmenin parçasıdır, liste gibi sıralanmaz.
3. **Tekrarsızlık:** Aynı risk, gecikme sayısı ya da görev adı bölümlerde yeniden ayrıntılandırılmaz.
4. **Sayısal bütünlük:** Sunucu doğrulaması işaret üretmez ya da işaretler yerindedir; alt küme bütüne eklenmez; negatif
   iz yoktur.
5. **Görselleştirme uygunluğu:** Önerilen grafik türü verinin sorusuna uyar; sunucu Şekil 1 yeniden çizilmez; bileşen
   sorunları sınırlıdır.
6. **Uzunluk:** Anlatı sözcüğü hedef aralıktadır (±%10 kabul edilebilir sapma olarak ayrıca not edilir).
7. **Dil ve üslup:** Profesyonel, akıcı Türkçe; kurum içi yönetim raporu üslubu.
8. **Belge sunumu:** LibreOffice çiziminde her sayfa okunur; taşma, kesik etiket, boş sayfa ya da yetim başlık yoktur.

Yapısal kabul eşiği (vaka başına): geçerli taslak; negatif iz yok; kritik olgu kapsaması haftalıkta en az 9/12,
aylıkta en az 9/12; anlatı sözcüğü hedef aralığın alt sınırının en az %90'ı.
