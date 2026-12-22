/** Kişi dizininin sicil ve kimlik anahtarları. */
export function personIndexes(people = []) {
  const byEmployeeNo = new Map();
  const byId = new Map();
  for (const person of people || []) {
    if (person?.employeeNo != null) byEmployeeNo.set(String(person.employeeNo), person);
    if (person?.id != null) byId.set(String(person.id), person);
  }
  return { byEmployeeNo, byId };
}

/** Kişinin iş yükü satırındaki anahtarı: önce sicil, sonra kimlik, en son ad. */
export function assigneeKey({ employeeNo, id, name }) {
  if (employeeNo != null) return `sicil:${employeeNo}`;
  return id != null ? `kimlik:${id}` : `ad:${name}`;
}

/** Görevin sorumluları; adı görünen ama sicili kapalı olan kişi de satır alır. */
export function taskAssigneeEntries(task, indexes) {
  const projectedNames = Array.isArray(task.assigneeDisplayNames) ? task.assigneeDisplayNames : [];
  const names = (projectedNames.length ? projectedNames : (task.sorumlu || []))
    .map((name) => String(name || '').trim());
  const identities = Array.isArray(task.assigneeAvatarIdentities) ? task.assigneeAvatarIdentities : [];
  const identityQueues = new Map();
  for (const identity of identities) {
    const name = String(identity?.name || '').trim();
    if (!name) continue;
    if (!identityQueues.has(name)) identityQueues.set(name, []);
    identityQueues.get(name).push(identity);
  }

  // `assigneeIds`, `assigneeDisplayNames` ile AYNI UZUNLUKTA OLMAYABİLİR: göreve
  // atanmış bir kullanıcı, kimliği kendisine kapalı olan eş sorumlunun adını
  // görür ama Sicil'ini görmez. Konumsal eşleme bu durumda görünen bir sicili
  // yanlış ada bağlıyordu; kimlik önce fotoğraf kimliğinden (ada göre) çözülür
  // ve konumsal yedek yalnızca iki dizi gerçekten hizalıyken kullanılır.
  const visibleIds = (task.assigneeIds || []).map((value) => (value == null ? null : String(value)));
  const visibleIdSet = new Set(visibleIds.filter(Boolean));
  const positionallyAligned = visibleIds.length === names.length;

  return names.map((name, index) => ({ name, index })).filter(({ name }) => name).map(({ name, index }) => {
    const identity = identityQueues.get(name)?.shift() || null;
    const employeeNo = identity?.employeeNo == null ? null : String(identity.employeeNo);
    const assigneeId = employeeNo && visibleIdSet.has(employeeNo)
      ? employeeNo
      : (positionallyAligned ? visibleIds[index] : null);
    const directoryPerson = employeeNo
      ? indexes.byEmployeeNo.get(employeeNo) || null
      : assigneeId
        ? indexes.byId.get(assigneeId) || null
        : null;
    const resolvedEmployeeNo = employeeNo || (directoryPerson?.employeeNo == null
      ? null
      : String(directoryPerson.employeeNo));
    const person = resolvedEmployeeNo
      ? { ...(directoryPerson || {}), name, employeeNo: resolvedEmployeeNo }
      : directoryPerson;
    return {
      id: assigneeId,
      key: assigneeKey({ employeeNo: resolvedEmployeeNo, id: assigneeId, name }),
      name,
      person
    };
  });
}
