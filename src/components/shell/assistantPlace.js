/** Bilgin'in açıldığı yer: kalıcı görünüm tercihi. Konuşma ve veri iki yerde de aynıdır. */
export const ASSISTANT_PLACES = [
  { id: 'sayfa', label: 'Tam sayfa' },
  { id: 'yan', label: 'Yanda' }
];

/** Doka yer olmayan ekran: telefon ve aynı darlıktaki pencere. assistant.css aynı sorguyu kullanır. */
export const ASSISTANT_PAGE_ONLY_QUERY = '(max-width: 760px)';

/** Bilinmeyen tercih tam sayfaya döner. */
export const resolveAssistantPlace = (value) => (value === 'yan' ? 'yan' : 'sayfa');
