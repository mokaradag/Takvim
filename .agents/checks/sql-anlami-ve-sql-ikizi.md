---
files:
  - "src/server/**/*.js"
  - "test/helpers/fakeSqlServer.mjs"
  - "test/helpers/*Sql.mjs"
---

# SQL karşılaştırmaları JavaScript tarafıyla ve SQL ikiziyle aynı anlamı taşır

Yetki ve görünürlük kararları kısmen SQL Server sorgularında, kısmen
JavaScript'te verilir; testler ise gerçek SQL yerine
`test/helpers/fakeSqlServer.mjs` ve `test/helpers/*Sql.mjs` içindeki bellek içi
SQL ikiziyle çalışır. SQL Server'ın karşılaştırma kuralları JavaScript'ten
farklıdır. Bu fark sorgu ile JavaScript arasında veya sorgu ile ikiz arasında
gözden kaçarsa kullanıcı görmesi gereken görevi kaybeder ya da görmemesi
gerekeni görür ve testler yanlış nedenle yeşil kalır. PR #153 ve #132
incelemelerinde bu sınıftan birden çok hata bulundu.

## Koşul

Bir değişiklik `src/server` altındaki SQL metnini, bir SQL sonucunu yorumlayan
JavaScript'i veya `test/helpers/fakeSqlServer.mjs` ya da `test/helpers/*Sql.mjs`
içindeki bir ikiz işleyicisini değiştiriyorsa (üretim sorgusu bu PR'da
değişmemiş olsa bile):

1. **Sorgu ile JavaScript aynı kümeyi seçer.** Aynı kararı hem SQL'de hem
   JavaScript'te veren yerlerde (`AccessLevel`, `Status`, rol ve kod
   sütunları) SQL karşılaştırması JavaScript'in katı `===` eşitliğiyle aynı
   satırları seçmelidir. SQL Server `varchar` eşitliğinde sondaki boşlukları
   yok sayar ve varsayılan harmanlamada büyük/küçük harfe duyarsızdır; bu
   nedenle `'FULL '` veya `'full'` SQL'de `= 'FULL'` ile eşleşir, JavaScript'te
   eşleşmez. Kesin eşleşme gereken yerde mevcut kalıp kullanılır:
   `DATALENGTH(x) = 4 AND x COLLATE Latin1_General_100_BIN2 = 'FULL'`
   (bkz. `src/server/authorization/taskIdentityVisibility.js`
   `exactProjectGrantSql`).
2. **NULL üç değerlidir.** SQL'de `NULL = @x` hiçbir zaman doğru değildir;
   JavaScript'te `Number(null) === 0`. SQL koşulunu taklit eden JavaScript ve
   ikiz kodu `!= null` denetimini karşılaştırmadan önce yapar.
3. **İkiz sorguyla birlikte güncellenir.** SQL'in döndürdüğü satır biçimi,
   filtreleri (`p.IsActive = 1` gibi), sıralaması, `UNION ALL` dalları veya
   boş küme davranışı değiştiyse ilgili ikiz işleyicisi de aynı PR'da aynı
   satırları, aynı sırayla ve aynı NULL/boşluk/harf kurallarıyla döndürecek
   biçimde güncellenir. İkiz, GUID'leri SQL Server gibi büyük harf döndürür ve
   harfe duyarsız karşılaştırır; bu davranış korunur. Yalnızca ikiz
   değiştiğinde de değişen işleyici, karşılık geldiği değişmemiş üretim
   sorgusuyla karşılaştırılır ve aynı satırları aynı kurallarla döndürmeye
   devam eder; örneğin `taskAssigneeIdentityVisible` içindeki
   `CreatedBySicil != null` koruması kaldırılırsa ikiz, `taskIdentityVisibleSql`
   içindeki `t.CreatedBySicil = @sicil` koşulunun eşleştiremeyeceği NULL
   oluşturucuyu Sicil 0 ile eşleştirir.
4. **Test gerçek dalı sınar.** Yeni SQL dalı için eklenen test, ikizin o dalı
   ayrı ayrı modellediği ve dal kaldırıldığında başarısız olacağı veriyle
   yazılır; yalnızca SQL metninde bir dizgenin bulunduğunu doğrulayan test
   davranış kanıtı sayılmaz.

## Yanlış

```js
// SQL: sondaki boşluklu 'FULL ' de tam yetki sayılır
`AND NOT EXISTS (SELECT 1 FROM dbo.MR_ProjectAccess g
   WHERE g.ProjectId = t.ProjectId AND g.AccessLevel = 'FULL')`
// JavaScript: aynı satır tam yetki sayılmaz
const fullRows = grantRows.filter((row) => row.AccessLevel === 'FULL');
```

```js
// İkiz: CreatedBySicil NULL iken @sicil = 0 eşleşir, SQL Server'da eşleşmez
return assigneeSicil === sicil || Number(task.CreatedBySicil) === Number(sicil);
```

## Doğru

```js
`AND NOT EXISTS (SELECT 1 FROM dbo.MR_ProjectAccess g
   WHERE g.ProjectId = t.ProjectId
     AND DATALENGTH(g.AccessLevel) = 4 AND g.AccessLevel COLLATE Latin1_General_100_BIN2 = 'FULL')`
const fullRows = grantRows.filter((row) => row.AccessLevel === 'FULL');
```

```js
return assigneeSicil === sicil
  || (task.CreatedBySicil != null && Number(task.CreatedBySicil) === Number(sicil));
```
