---
files:
  - "database/*.sql"
  - "docs/VERITABANI-SEMASI.md"
  - "docs/KALICI-VERI-SAKLAMA.md"
---

# Şema değişiklikleri yükseltme, temiz kurulum ve geri alma betiklerinde birlikte yer alır

Canlı kurulumlar yalnızca `database/MR_Upgrade_NNNN_*.sql` betiklerini sırayla
çalıştırır; yeni kurulumlar yalnızca `MR_Create_Durable_Persistence.sql`
betiğini, kaldırma ise `MR_Rollback_Durable_Persistence.sql` betiğini kullanır.
Bir `MR_*` tablosu, sütunu, kısıtı, dizini veya görünümü bu üç yoldan birinde
eksik kalırsa yeni kurulumla yükseltilmiş kurulum farklı şemayla çalışır ya da
geri alma, yabancı anahtar nedeniyle yarıda kalır. Testler bellek içi SQL
ikiziyle çalıştığından bu uyumsuzluk CI'da görünmez.

## Koşul

Bir değişiklik `MR_*` şemasını değiştiriyorsa aşağıdakilerin tamamı sağlanmalıdır:

1. **Yeni, numaralı yükseltme betiği.** Değişiklik yeni bir
   `MR_Upgrade_NNNN_<Ad>.sql` dosyasındadır; numara son betikten bir fazladır.
   Birleştirilmiş eski bir yükseltme betiği, onu zaten çalıştırmış kurulumlara
   ulaşmayacak biçimde sessizce değiştirilmez.
2. **Önceki geçişe bağlılık.** Betik işlem içinde önce bir önceki geçiş
   kaydını `dbo.MR_SchemaMigrations` içinde arar, yoksa `THROW 510NN, ...` ile
   durur.
3. **Yinelenebilirlik.** Betik ikinci kez çalıştırıldığında aynı sonucu verir ve
   veriyi değiştirmez: nesneler yalnızca yoksa eklenir veya tüm gövde
   `MigrationId` kaydının yokluğuna (`UPDLOCK, HOLDLOCK`) bağlanır. Betik
   `SET XACT_ABORT ON`, `BEGIN TRY / BEGIN TRANSACTION` ve `CATCH` içinde
   `ROLLBACK` + `THROW` kalıbını kullanır; süzülmüş dizin oluşturuyorsa
   gereken `SET` seçeneklerinin tamamını ayarlar.
4. **Geçiş kaydı.** Betik `dbo.MR_SchemaMigrations` tablosuna
   `NNNN_<ad>` kimliğini yazar.
5. **Temiz kurulumla eşlik.** `MR_Create_Durable_Persistence.sql` aynı
   nesneleri aynı tür, uzunluk, null olabilirlik, varsayılan, kısıt ve dizin
   tanımlarıyla oluşturur ve sondaki `INSERT dbo.MR_SchemaMigrations` listesine
   aynı `MigrationId` değerini ekler.
6. **Geri alma.** Yeni tablo veya görünüm `MR_Rollback_Durable_Persistence.sql`
   içinde `IF OBJECT_ID(...) IS NOT NULL DROP ...` ile, kendisine başvuran
   tablolardan sonra ve başvurduğu tablolardan önce kaldırılır.
7. **Belgeler.** `docs/KALICI-VERI-SAKLAMA.md` içindeki sıralı yükseltme
   listesine yeni betik, ne zaman çalıştırılacağıyla eklenir;
   `docs/VERITABANI-SEMASI.md` yeni nesneyi açıklar.

Kurumsal kaynak tabloları (`HR02_*`, `A01_*`, `HR09_*` vb.) hiçbir betikte
değiştirilmez veya silinmez.

Yalnızca belgeyi veya yorumları değiştiren ya da şemaya dokunmayan veri
düzeltmesi yapan değişikliklerde 1–6. maddeler yalnızca ilgili oldukları ölçüde
aranır (örneğin 0020 gibi veri düzeltmesi yine numaralı, yinelenebilir ve
kayıtlı olmalıdır ama geri alma betiğine girmez).

## Yanlış

```sql
-- MR_Upgrade_0022_Task_Labels.sql
ALTER TABLE dbo.MR_Tasks ADD LabelCode varchar(20) NULL;
CREATE TABLE dbo.MR_TaskLabels (...);
INSERT dbo.MR_SchemaMigrations(MigrationId, Description)
VALUES (N'0022_task_labels', N'...');
```

Önceki geçiş denetlenmiyor, ikinci çalıştırmada `ALTER TABLE` hata veriyor,
işlem yok; `MR_Create_Durable_Persistence.sql` ve geri alma betiği
güncellenmediğinden yeni kurulumda `MR_TaskLabels` bulunmuyor.

## Doğru

```sql
SET NOCOUNT ON;
SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRANSACTION;
    IF NOT EXISTS (SELECT 1 FROM dbo.MR_SchemaMigrations WHERE MigrationId = N'0021_recipient_reminders')
        THROW 51022, N'0022 öncesinde 0021 yükseltmesini uygulayın.', 1;
    IF NOT EXISTS (SELECT 1 FROM dbo.MR_SchemaMigrations WITH (UPDLOCK, HOLDLOCK)
                   WHERE MigrationId = N'0022_task_labels')
    BEGIN
        ALTER TABLE dbo.MR_Tasks ADD LabelCode varchar(20) NULL;
        CREATE TABLE dbo.MR_TaskLabels (...);
        INSERT dbo.MR_SchemaMigrations(MigrationId, Description)
        VALUES (N'0022_task_labels', N'...');
    END;
    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
```

Aynı PR'da `MR_Create_Durable_Persistence.sql` `MR_TaskLabels` tablosunu ve
`MR_Tasks.LabelCode` sütununu oluşturur, `(N'0022_task_labels', N'...')`
satırını geçiş listesine ekler; `MR_Rollback_Durable_Persistence.sql`
`MR_TaskLabels` tablosunu `MR_Tasks` tablosundan önce kaldırır;
`docs/KALICI-VERI-SAKLAMA.md` listesine 19. adım olarak eklenir.
