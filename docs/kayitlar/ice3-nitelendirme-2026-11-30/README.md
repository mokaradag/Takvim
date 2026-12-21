# Bilgin ICE-3 nitelendirme kayıtları (30.11.2026)

Bu dizin ICE-3 kabulünün seçilmiş kanıtlarını tutar. Bütün veriler sentetiktir (`test/helpers/ice3QualificationSeed.mjs`,
`test/helpers/temporalBenchmarkSeed.mjs`). Ham model yanıtları, ham çağrı satırları ve geçici tarayıcı çıktıları depoya eklenmedi;
yalnızca içeriksiz özetler buradadır. Temsilî ekran görüntüleri depo boyutunu azaltmak için kaldırılmıştır. Kabul kararı ve yorum
[kabul matrisindedir](../../BILGIN-ETKILESIMLI-KANIT-KABUL-MATRISI.md).

## Ortam

- Tarihsel ölçümler: Linux kapsayıcı, Node 22.23.5, 4 çekirdek Intel Xeon 2,30 GHz. Bu keşif ölçümleri CI çalışma zamanı (Node 24.14.0) için bir başarım eşiği oluşturmaz.
- Gerçek uygulama: `next build` + `next start`, bellek içi SQL Server ikizi (`UI_SEED=ice3`), betikli model ucu
  (`scripts/ui-acceptance/scriptedBridge.mjs`, model çağrısı yok), Playwright Chromium.
- Canlı model: Claude CLI bağdaştırıcısı (`scripts/planner-model-adapter.mjs`), `claude-haiku-5-5`, çaba `low`.

## Dosyalar

| Dosya | İçerik |
| --- | --- |
| `soru-kumesi-ozeti.json` | 01.12.2026 tarihinde Node 24.22.3 ile yeniden üretilen 71 senaryolu belirlenimci soru kümesinin vaka başına sonucu: bitiş, kart türleri, çapa, bağımsız kâhinle doğrulanan satır, iddia sınıfları. Yanıt metni yoktur. |
| `canli-nitelendirme-ozeti.json` | Aşama B (12 soru) ve Aşama C (7 soru) canlı koşularının vaka sonuçları ve toplam belirteç kullanımı (çağrı satırlarından toplanmış; hesap bilgisi taşımaz). |
| `basarim-olcumleri.json` | `scripts/evidence-card-benchmark.mjs` çıktıları (taban ve son kod, iki ardışık koşu) ve uçtan uca tur süresi ile araç SQL deyimi sayıları. |
| `erisilebilirlik-olcumleri.json` | Açılan kartlardaki her metin öğesinin WCAG kontrast ölçümü (düzeltme öncesi ve sonrası, açık ve koyu tema). Önceki ölçümde avatar baş harfleri de sayılmıştı; sonraki ölçümde süsleme olarak işaretlendikleri için dışarıdadır. |

## Görsel inceleme kapsamı

Son derlemede 10 yapılandırmada 124 kart açılıp ekran görüntüsü incelendi: 1920 × 1080 koyu, 1440 × 900 açık, 1280 × 720 koyu (yerleşik
panel, yalnızca klavye), 1440 × 900 açık %125 yazı ölçeği, 720 × 450 (%200 yakınlaştırma eşdeğeri) koyu, iPad Mini açık (dokunma),
iPhone 13 koyu (dokunma), 667 × 300 koyu (dokunma), iPhone 13 açık + hareket azaltma, 1440 × 900 koyu karşılaştırma/birim/kişi kartları.
Kırpılma, taşma, açılmama ve konsol hatası (uygulamanın mevcut `favicon.ico` 404'ü dışında) gözlenmedi.
