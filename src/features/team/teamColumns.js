/** Ekip tablolarının sütunları. Kurumsal düzeylerin süzgeci araç çubuğuyla aynı durumu paylaşır. */
const count = (key, label, value, title) => ({ key, label, title, type: 'number', align: 'number', firstSort: 'desc', unit: ' görev', value });

const NAME = {
  key: 'name', label: 'Personel', type: 'text',
  value: ({ person }) => [person.name, person.employeeNo].filter(Boolean).join(' '),
  sortValue: ({ person }) => person.name
};
const OPEN = count('open', 'Açık', (row) => row.open.length, 'Açık iş');
const LATE = count('late', 'Geciken', (row) => row.late.length, 'Geciken iş');

const ORG_LEVELS = [['directorate', 'Direktörlük'], ['department', 'Müdürlük'], ['unit', 'Birim']];

/** Yük haritası: kişi, açık, geciken ve sekiz hafta. */
export function loadMapColumns(frame) {
  return [NAME, OPEN, LATE, ...frame.weeks.map((week) => ({
    ...count(`week${week.index}`, week.label, (row) => row.weeks[week.index].peak, `${week.title}, aynı gün en çok iş`),
    align: 'center'
  }))];
}

/**
 * Zengin tablo. Araç çubuğunda seçilmiş direktörlük ve müdürlük bütün satırlarda
 * aynıdır; sütunu yer kaplamaz, seçim kalkınca geri gelir. `usedLevels`: en az
 * bir kişide bilgisi olan düzeyler; hiç kimsede olmayan düzeyin sütunu açılmaz.
 */
export function peopleColumns(orgFilter, orgControl, usedLevels = ORG_LEVELS.map(([level]) => level)) {
  const levels = ORG_LEVELS
    .filter(([level]) => level === 'unit' || (usedLevels.includes(level) && !orgFilter[level]))
    .map(([level, label]) => ({ key: level, label, sortValue: ({ person }) => person.organization?.[level] || '', control: orgControl(level) }));
  return [
    NAME,
    { key: 'role', label: 'Unvan', type: 'multi', value: ({ person }) => String(person.role || '').trim() },
    ...levels,
    count('peak', '8 haftalık yük', (row) => row.peak, 'Sekiz haftada aynı gün en çok iş'),
    OPEN,
    count('active', 'Devam', (row) => row.active.length, 'Devam eden iş'),
    LATE,
    count('total', 'Toplam', (row) => row.total, 'Tamamlananlarla birlikte bütün işler'),
    {
      key: 'upcoming', label: 'Yakın görevler', type: 'text',
      value: (row) => row.open.map((task) => task.task).filter(Boolean).join(' '),
      sortValue: (row) => row.upcomingSort
    }
  ];
}
