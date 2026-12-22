/** Kişinin Sicil numarası; kaynak görünüme göre alan adı değişebilir. */
export function assigneeNumber(person = {}) {
  return person.sicil || person.Sicil || person.employeeNo || person.SicilNo || person.PersonelNo || person.id;
}

/**
 * Atama kapsamındaki adaylar. Kapsam yoksa (`null`) liste olduğu gibi döner;
 * sunucu her kapsamı yeniden doğrular.
 */
export function assigneeCandidates(people = [], assignmentScopeSicils = null) {
  if (!assignmentScopeSicils) return people;
  const allowed = new Set(Array.from(assignmentScopeSicils, String));
  return people.filter((person) => allowed.has(String(assigneeNumber(person))));
}

/** Ad, Sicil, unvan ve birim üzerinde Türkçe harf kuralıyla arama. */
export function searchAssignees(people = [], queryValue = '', selectedIds = [], limit = Infinity) {
  const query = String(queryValue).trim().toLocaleLowerCase('tr-TR');
  if (!query) return [];
  const selected = new Set(selectedIds.map(String));
  return people.filter((person) => {
    if (selected.has(String(person.id))) return false;
    return [
      person.name,
      assigneeNumber(person),
      person.role,
      person.team,
      person.organization?.directorate,
      person.organization?.department,
      person.organization?.unit
    ].map((value) => String(value || '')).join(' ').toLocaleLowerCase('tr-TR').includes(query);
  }).slice(0, limit);
}
