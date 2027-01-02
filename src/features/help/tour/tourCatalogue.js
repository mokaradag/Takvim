import { DECISION_VIEW, EXECUTIVE_REPORT_VIEW } from '../../../components/shell/navigation.js';

/**
 * Rehberli turların listesi. Adımlar burada değildir; her tur açılınca kendi dosyasından gelir.
 *
 * `views` turun geçtiği sayfalardır: biri bile açılamıyorsa tur listelenmez. `needs`, sayfadan ayrı bir
 * özelliği belirtir. İçerik değişince `version` artırılır; turu bitirmiş kişi "yenilendi" işaretini görür.
 */
const tour = (id, kind, title, summary, minutes, views, chapters, extra) => Object.freeze({ id, kind, title, summary, minutes, views, chapters, version: 1, ...extra });

export const TOURS = Object.freeze([
  tour('tanisma', 'baslangic', 'Rota’yla tanışma', 'Rota neye yarar, hangi sayfa ne işe yarar, yardım nerede durur?', 1, ['ozet'], ['Genel bakış']),

  tour('gorev-acma', 'akis', 'Görev oluşturma', 'Yeni görev penceresini alan alan tanıyın; kısaltmalarla hızlı yazın.', 2, ['veri'], ['Pencere', 'Plan ayrıntısı']),
  tour('gorev-yurutme', 'akis', 'Görevi yürütme ve bitirme', 'Başlatın, ilerlemeyi yazın, tamamlayın; gerekirse yeni termin isteyin.', 2, ['veri'], ['Görev penceresi', 'Termin isteği']),
  tour('atama', 'akis', 'İş atama ve uyum', 'Doğru kişiyi bulun, atama sonrası bildirimleri ve talepleri izleyin.', 2, ['kisi', 'talepler'], ['Kişi seçme', 'Talepler']),
  tour('proje-plani', 'akis', 'Bir projeyi planlama', 'Projeyi açın, iş paketlerini kurun, tarihleri Gantt’ta yerleştirin.', 3, ['wbs', 'yapi', 'gantt'], ['Proje', 'Yapı', 'Gantt']),
  tour('baglar', 'akis', 'Bağlantılar ve kritik yol', 'Bir iş kayınca neyin kaydığını ve hangi işin projeyi geciktirdiğini okuyun.', 2, ['gantt'], ['Bağlantı', 'Kritik yol']),
  tour('is-yuku', 'akis', 'Kendi iş yükünüzü izleme', 'Bu haftayı ve yaklaşan yoğunluğu önceden görün.', 1, ['ozet', 'takvim'], ['Bu hafta', 'Gelecek haftalar']),
  tour('ekip-dengesi', 'akis', 'Ekip yükünü dengeleme', 'Kimin yükünün arttığını görün, işi kaydırmadan önce sonucu deneyin.', 2, ['kisi', DECISION_VIEW], ['Yük haritası', 'Öngörü']),
  tour('bilgin-soru', 'akis', 'Bilgin’e iyi soru sorma', 'Soruyu netleştirin, yanıtın kaynağını açın ve denetleyin.', 2, ['bilgin'], ['Soru', 'Yanıt']),
  tour('sesle-yazma', 'akis', 'Konuşarak yazma', 'Konuşun, metni düzeltin, hazır olunca siz gönderin.', 1, ['bilgin'], ['Sesle yazma'], { needs: ['speech'] }),
  tour('gorunum', 'akis', 'Rota’yı kendinize göre kurma', 'Tema, yazı boyutu, sayfa düzeni ve açılış sayfası.', 1, ['ayarlar'], ['Görünüm', 'Düzen']),

  tour('ozet', 'sayfa', 'Ana sayfa', 'Kapsamı seçin, sayıların arkasındaki işleri açın, bileşenleri düzenleyin.', 2, ['ozet'], ['Kapsam', 'Sayılar', 'Bileşenler']),
  tour('liste', 'sayfa', 'Liste', 'Görevleri bulun, süzün, tabloyu kendinize göre kurun.', 2, ['veri'], ['Tablo', 'Süzme', 'Sütunlar', 'Toplu işlem']),
  tour('gantt', 'sayfa', 'Gantt', 'Bugünü, çubukları ve okları okuyun; planı yakınlaştırın.', 2, ['gantt'], ['Çizelgeyi okuma', 'Araç çubuğu', 'Tablo']),
  tour('kanban', 'sayfa', 'Kanban', 'Kartları okuyun, sütunları sıralayın, akışı izleyin.', 1, ['kanban'], ['Pano', 'Süzme', 'Kart']),
  tour('takvim', 'sayfa', 'Takvim', 'Ayı gezin, günün bütün işlerini açın, düzeni seçin.', 1, ['takvim'], ['Ay', 'Gün', 'Düzen']),
  tour('yapi', 'sayfa', 'Yapı', 'İş dağılım ağacını okuyun, düğümleri açıp kapatın.', 1, ['yapi'], ['Ağaç', 'Araç çubuğu']),
  tour('projeler', 'sayfa', 'Projeler', 'Projeleri bulun, durumlarını karşılaştırın, sayfalarını açın.', 1, ['wbs'], ['Liste', 'Proje sayfası']),
  tour('ekip', 'sayfa', 'Ekip', 'Yük haritasını, kişi masasını ve zengin tabloyu okuyun.', 2, ['kisi'], ['Kişi bulma', 'Yük haritası', 'Görünümler']),
  tour('talepler', 'sayfa', 'Talepler', 'Bekleyen kararları bulun, talebi açın, geçmişe dönün.', 1, ['talepler'], ['Kutular', 'Karar']),
  tour('raporlar', 'sayfa', 'Raporlar', 'Dönemi seçin, göstergeleri okuyun, sayıdan göreve inin.', 2, ['rapor'], ['Dönem', 'Göstergeler', 'Bölümler']),
  tour('hareketler', 'sayfa', 'Görev Hareketleri', 'Kim, neyi, ne zaman değiştirdi?', 1, ['rapor'], ['Akış', 'Süzme']),
  tour('karar', 'sayfa', 'Karar Destek', 'Ufku okuyun, varsayım deneyin, riskli işleri açın.', 2, [DECISION_VIEW], ['Ufuk', 'Varsayım', 'Risk']),
  tour('bilgin', 'sayfa', 'Bilgin', 'Konuşmalar, yazma alanı, kaynak seçimi ve yanıt düzeyi.', 2, ['bilgin'], ['Konuşmalar', 'Yazma alanı', 'Yanıt']),
  tour('yonetici-raporu', 'sayfa', 'Yönetici Raporu', 'Raporu hazırlatın, metni denetleyin, bölümleri onaylayıp indirin.', 2, [EXECUTIVE_REPORT_VIEW], ['Hazırlama', 'İnceleme', 'İndirme']),
  tour('ayarlar', 'sayfa', 'Ayarlar', 'Görünüm, düzen, başlangıç ve görev tercihleri nerede durur?', 1, ['ayarlar'], ['Bölümler'])
]);

/** Düzeye göre önerilen sıra. Öneridir: listede olmayan tur da açılabiliyorsa bütün turlar arasında durur. */
export const JOURNEYS = Object.freeze({
  member: ['tanisma', 'gorev-acma', 'liste', 'gorev-yurutme', 'is-yuku', 'bilgin-soru', 'gorunum'],
  lead: ['tanisma', 'ozet', 'liste', 'atama', 'ekip', 'ekip-dengesi', 'talepler', 'bilgin-soru'],
  manager: ['tanisma', 'ozet', 'ekip', 'ekip-dengesi', 'raporlar', 'karar', 'yonetici-raporu'],
  director: ['tanisma', 'ozet', 'raporlar', 'karar', 'yonetici-raporu', 'bilgin-soru'],
  sector: ['tanisma', 'ozet', 'yonetici-raporu', 'raporlar', 'karar', 'bilgin-soru'],
  projectLead: ['projeler', 'proje-plani', 'gantt', 'baglar', 'yapi']
});
