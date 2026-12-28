/**
 * Yeni görev penceresinin Ayrıntılı düzeni: kalıcı `composerLayout` tercihi.
 *
 * Alanlar tek yerde kurulur (bkz. TaskComposer.jsx, ComposerPlan.jsx); düzen
 * yalnızca hangi sütunda, hangi sırada duracaklarını söyler. Geniş ekran
 * dışında bütün düzenler aynı tek sütuna iner.
 */
export const COMPOSER_LAYOUTS = [
  { id: 'genis', label: 'Geniş pencere' },
  { id: 'bolumlu', label: 'İki bölüm' },
  { id: 'akilli', label: 'Açılır bölümler' }
];

export const resolveComposerLayout = (value) => (COMPOSER_LAYOUTS.some(({ id }) => id === value) ? value : 'genis');

/** Sade görünümün sırası; plan tek satırda özetlenir. */
export const SHORT_FIELDS = ['project', 'due', 'people', 'priority', 'tag', 'note', 'planSummary'];

/** Düzen başına sütunlar: `fields` doğrudan, `groups` tek tek açılan bölümlerde çizilir. */
export const DETAILED_COLUMNS = {
  genis: [
    { id: 'props', label: 'Görev özellikleri', fields: ['project', 'people', 'due', 'priority', 'status', 'tag', 'wbs', 'progress', 'milestone'] },
    { id: 'work', fields: ['note', 'dates', 'recurrence', 'relations'] }
  ],
  bolumlu: [
    { id: 'task', title: 'Görev', fields: ['project', 'people', 'priority', 'status', 'tag', 'milestone', 'note'] },
    { id: 'plan', title: 'Plan', fields: ['due', 'dates', 'wbs', 'progress', 'recurrence', 'relations'] }
  ],
  akilli: [
    { id: 'task', fields: ['project', 'due', 'people', 'priority', 'tag', 'note'] },
    {
      id: 'plan',
      groups: [
        { id: 'dates', title: 'Tarihler', fields: ['dates'] },
        { id: 'state', title: 'Durum ve ilerleme', fields: ['status', 'progress', 'milestone'] },
        { id: 'wbs', title: 'İş paketi', fields: ['wbs'] },
        { id: 'recurrence', title: 'Tekrar', fields: ['recurrence'] },
        { id: 'relations', title: 'İlişkiler', fields: ['relations'] }
      ]
    }
  ]
};
