import { Icons } from '../../components/icons';

/**
 * Görev penceresinin iki görünümü; değer kalıcı `planDetails` tercihidir.
 *
 * Yalnızca plan bölümünün açık mı, özetiyle kapalı mı geleceğini söyler: alan,
 * zorunluluk, kural ve yetki iki görünümde de aynıdır. Karşılama, Ayarlar ve
 * yeni görev penceresi aynı seçenekleri kullanır.
 */
export const TASK_FORM_VIEWS = [
  [false, 'Sade', Icons.Edit],
  [true, 'Ayrıntılı', Icons.Sliders]
];
