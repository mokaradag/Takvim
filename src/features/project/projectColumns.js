const count = (key, label, title) => ({ key, label, title, type: 'number', align: 'number', firstSort: 'desc', unit: ' görev', value: (row) => row[key] });

const NAME = { key: 'name', label: 'Proje', type: 'text', value: ({ project }) => [project.code, project.name].filter(Boolean).join(' '), sortValue: ({ project }) => project.name };
const CODE = { key: 'code', label: 'Kod', type: 'text', value: ({ project }) => project.code || '' };
const LEAD = { key: 'lead', label: 'Sorumlu', type: 'multi', value: ({ lead, project }) => String(lead?.id ?? project?.leadId ?? (lead ? `legacy:${project.id}` : '')), sortValue: ({ lead }) => lead?.name || '' };
const OPEN = count('open', 'Açık', 'Açık görev');
const LATE = count('late', 'Geciken', 'Termini geçmiş açık görev');
const CRITICAL = count('critical', 'Kritik', 'Kritik yoldaki açık görev');
const PROGRESS = { key: 'progress', label: 'İlerleme', type: 'number', firstSort: 'desc', unit: '%', title: 'Görev ilerlemesinin süreye göre ortalaması', value: (row) => row.progress };
const START = { key: 'start', label: 'Başlangıç', type: 'date', title: 'İlk planlanan başlangıç', value: (row) => row.start };
const finish = (label) => ({ key: 'finish', label, type: 'date', title: 'Son planlanan bitiş', value: (row) => row.finish });
const VARIANCE = { key: 'variance', label: 'Baz plan', type: 'number', align: 'number', firstSort: 'desc', unit: ' iş günü', title: 'Bitişin baz plana göre farkı, iş günü', value: (row) => row.variance };

/**
 * Düzenin sütunları. Tür süzgeci araç çubuğuyla aynı durumu paylaşır.
 * @param {{ narrow: boolean, type: object }} options `type`: türün dışarıda tutulan süzgeci
 */
export function projectColumns(view, { narrow, type, rows = [] }) {
  const leads = new Map(rows.filter((row) => row.lead).map((row) => [LEAD.value(row), row]));
  // Aynı adlı iki sorumlu Siciliyle, kimliği olmayan eski kayıt projesiyle ayrılır.
  const lead = { ...LEAD, options: (id) => {
    const row = leads.get(id);
    if (!row) return { label: '—' };
    if (row.lead.employeeNo) return { label: `${row.lead.employeeNo} · ${row.lead.name}` };
    return { label: id.startsWith('legacy:') ? `${row.lead.name} (${row.project.code || row.project.name})` : row.lead.name, description: id.startsWith('legacy:') ? '' : id };
  } };
  if (view === 'odak') return [];
  if (view === 'cizelge') return narrow ? [NAME, OPEN, LATE] : [NAME, lead, OPEN, LATE, PROGRESS, finish('Plan')];
  return [CODE, NAME, { key: 'type', label: 'Tür', value: (row) => row.type.code, control: type }, lead, OPEN, LATE, CRITICAL, START, finish('Bitiş'), VARIANCE, PROGRESS];
}
