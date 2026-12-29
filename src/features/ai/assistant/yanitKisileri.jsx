'use client';
import { useMemo } from 'react';
import { Avatar } from '../../../components/ui';
import { usePersonLookup } from '../../../components/PeopleDirectoryContext.jsx';

// Sonuç kümesinin eksiksiz olması, aynı adı taşıyan rehber kaydının kimliğini doğrulamaz.
function findPerson(lookup, { name, detail }, sources) {
  const entity = sources[0]?.entity;
  if (entity?.type !== 'person' || !entity.id || entity.name !== name) return null;
  if (!sources.every(source => source?.entity?.type === 'person' && source.entity.id === entity.id
    && source.entity.name === name && !source.partial && !source.truncated)) return null;
  const person = lookup.byId(entity.id);
  if (!person || person.name !== name) return null;
  if (!detail) return person;
  const { unit, department, directorate } = person.organization || {};
  return detail.split(' / ').every(part => [unit, department, directorate].includes(part)) ? person : null;
}

const splitLabel = (label) => {
  const at = label.lastIndexOf(' · ');
  return at < 0 ? { name: label } : { name: label.slice(0, at), detail: label.slice(at + 3) };
};

/**
 * Grafik ve liste adlarının kişileri. Adların türü bilinmez: kaynağın kişi boyutunu doğrulaması gerekir. `known`, bütün
 * adların kişi olduğunu söyler; kişisi bulunmayan ad baş harfleriyle kalır.
 *
 * @returns {Map<string, { person: object|null }|null>|null} ad → kişi; ad kişi değilse `null`. Hiç kişi yoksa `null`
 */
export function useNamedPeople(labels, sources, known = false) {
  const lookup = usePersonLookup();
  return useMemo(() => {
    const seen = new Set();
    const duplicates = new Set();
    for (const label of labels) {
      if (seen.has(label)) duplicates.add(label);
      seen.add(label);
    }
    const people = new Map(labels.map((label) => {
      const person = duplicates.has(label) ? null : findPerson(lookup, splitLabel(label), sources);
      return [label, person || known ? { person } : null];
    }));
    return [...people.values()].some(Boolean) ? people : null;
  }, [labels, sources, known, lookup]);
}

/** Görev kayıtlarından kurulan kanıt kartındaki kişi. */
export function CardPerson({ label }) {
  const read = splitLabel(label);
  return <Avatar name={read.name} lookupPerson={false} size="sm" />;
}

/** Adın içinde de virgül bulunabilir. Kişiler yapılandırılmış olarak gelmedikçe metni bölme. */
export function PeopleNames({ text, sources }) {
  const lookup = usePersonLookup();
  const { name, detail } = splitLabel(text);
  const person = findPerson(lookup, { name, detail }, sources);
  return (
    <span className="answer-people">
      <span className="answer-person">{(person || !text.includes(',')) && <PersonMark name={name} found={{ person }} />}{text}</span>
    </span>
  );
}

/** Adın solundaki küçük fotoğraf; ad yanında yazdığı için yardımcı teknolojiden gizlidir. Kişi değilse yeri boş kalır. */
export function PersonMark({ name, found }) {
  return (
    <span className="answer-person-mark" aria-hidden="true">
      {found && <Avatar name={name} person={found.person} lookupPerson={false} size="sm" />}
    </span>
  );
}

/** Grafik satırının adı; satırlar kişiyse fotoğraflarıyla. */
export function ChartLabel({ label, people }) {
  const text = <span className="assistant-chart-label">{label}</span>;
  return people ? <span className="assistant-chart-person"><PersonMark name={splitLabel(label).name} found={people.get(label)} />{text}</span> : text;
}
