'use client';
import { useMemo } from 'react';
import { Avatar } from '../../../components/ui';
import { usePersonLookup } from '../../../components/PeopleDirectoryContext.jsx';

/**
 * Yanıttaki kişilerin fotoğrafı. Yanıt kişiyi yalnızca adıyla taşır; fotoğraf, oturumun zaten yüklediği yetkili
 * rehberden bulunur, istek atılmaz. Kişi kesin değilse (adaş, rehberde olmayan, birimi uymayan) baş harfler kalır:
 * yanlış kişinin yüzü gösterilmez.
 */

/** Bu kaynaklar yüklü rehberin dışındaki çalışanları da adlandırabilir; ad tek başına kişiyi belirlemez. */
const OPEN_SOURCES = new Set(['people', 'activity', 'schedule-requests', 'assignment-requests']);

/** Adlar kişiyi tek başına belirler mi? Türü bilinmeyen kaynak buna yetmez. */
export const namesDecide = (sources) => sources.length > 0 && sources.every((source) => source?.kind && !OPEN_SOURCES.has(source.kind));

/** `detail` adaşları ayıran bağlamdır: kişinin birimi ya da yalnızca sıra numarası. */
export function findPerson(lookup, { name, detail = '' }, decisive) {
  const person = detail || decisive ? lookup.byName(name) : null;
  if (!person || !detail) return person;
  const { unit, department, directorate } = person.organization || {};
  return detail.split(' / ').every((part) => [unit, department, directorate].includes(part)) ? person : null;
}

const splitLabel = (label) => {
  const at = label.lastIndexOf(' · ');
  return at < 0 ? { name: label } : { name: label.slice(0, at), detail: label.slice(at + 3) };
};

/**
 * Grafik ve liste adlarının kişileri. Adların türü bilinmez: yalnızca rehberde bulunan ad kişidir. `known`, bütün
 * adların kişi olduğunu söyler; kişisi bulunmayan ad baş harfleriyle kalır.
 *
 * @returns {Map<string, { person: object|null }|null>|null} ad → kişi; ad kişi değilse `null`. Hiç kişi yoksa `null`
 */
export function useNamedPeople(labels, sources, known = false) {
  const lookup = usePersonLookup();
  return useMemo(() => {
    const decisive = namesDecide(sources);
    const people = new Map(labels.map((label) => {
      const person = findPerson(lookup, splitLabel(label), decisive);
      return [label, person || known ? { person } : null];
    }));
    return [...people.values()].some(Boolean) ? people : null;
  }, [labels, sources, known, lookup]);
}

/** Görev kayıtlarından kurulan kanıt kartındaki kişi. */
export function CardPerson({ label }) {
  const read = splitLabel(label);
  return <Avatar name={read.name} person={findPerson(usePersonLookup(), read, true)} lookupPerson={false} size="sm" />;
}

/** Virgülle ayrılmış adlar; rehberde bulunan kişiler fotoğraflarıyla. */
export function PeopleNames({ text, sources }) {
  const labels = useMemo(() => text.split(', '), [text]);
  const people = useNamedPeople(labels, sources);
  if (!people) return <span className="answer-people">{text}</span>;
  return (
    <span className="answer-people">
      {labels.map((label, index) => {
        const words = index < labels.length - 1 ? `${label}, ` : label;
        const found = people.get(label);
        return <span key={index} className="answer-person">{found && <PersonMark name={found.person.name} found={found} />}{words}</span>;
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
