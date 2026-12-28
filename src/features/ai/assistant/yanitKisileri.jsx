'use client';
import { useMemo } from 'react';
import { Avatar } from '../../../components/ui';
import { usePersonLookup } from '../../../components/PeopleDirectoryContext.jsx';

/**
 * Yanıttaki kişilerin fotoğrafı. Yanıt kişiyi yalnızca adıyla taşır; fotoğraf, oturumun zaten yüklediği yetkili
 * rehberden bulunur, istek atılmaz. Kişi kesin değilse (adaş, rehberde olmayan, birimi uymayan) baş harfler kalır:
 * yanlış kişinin yüzü gösterilmez.
 */

// Yalnızca kişi boyutu belli olan kapalı ve eksiksiz kaynaklarda ad dizini kullanılabilir.
const TASK_SOURCES = new Set(['task-list', 'task-detail', 'task-analytics']);

function findPerson(lookup, { name, detail }, sources, known) {
  if (!sources.length) return null;
  const entity = sources[0]?.entity;
  const verified = known && entity?.type === 'person' && entity.id && entity.name === name
    && sources.every(source => source?.entity?.type === 'person' && source.entity.id === entity.id);
  const closed = sources.every(source => source?.complete && !source.partial && !source.truncated
    && (source.kind === 'workload' || (known && TASK_SOURCES.has(source.kind))));
  const person = verified ? lookup.byId(entity.id) : closed ? lookup.byName(name) : null;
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
    const people = new Map(labels.map((label) => {
      const person = findPerson(lookup, splitLabel(label), sources, known);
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

/** Virgülle ayrılmış adlar; rehberde bulunan kişiler fotoğraflarıyla. */
export function PeopleNames({ text, sources }) {
  const labels = useMemo(() => text.split(', '), [text]);
  const people = useNamedPeople(labels, sources, true);
  if (!people) return <span className="answer-people">{text}</span>;
  return (
    <span className="answer-people">
      {labels.map((label, index) => {
        const words = index < labels.length - 1 ? `${label}, ` : label;
        const found = people.get(label);
        return <span key={index} className="answer-person">{found && <PersonMark name={splitLabel(label).name} found={found} />}{words}</span>;
      })}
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
