export function monthKey(date) {
  return date.toISOString().slice(0, 7);
}

export function recordCollection(data, month) {
  const history = (data.collectionHistory ??= {});
  const latest = Object.keys(history).sort().at(-1);
  const key = latest && latest > month ? latest : month;
  if (latest && history[latest] === data.docs.length) return false;
  history[key] = data.docs.length;
  return true;
}

export function monthlyTotals(history, period, now = new Date()) {
  const entries = Object.entries(history ?? {}).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  let index = 0;
  let total;
  return Array.from({ length: period }, (_, i) => {
    const date = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - period + i + 1, 1),
    );
    const key = monthKey(date);
    while (index < entries.length && entries[index][0] <= key) {
      total = entries[index++][1];
    }
    return { date, total };
  });
}

export function collectionLinks(docs) {
  const key = (brand, path) => JSON.stringify([brand, path]);
  const byPath = new Map(docs.map((doc) => [key(doc.brand, doc.name), doc.id]));
  const incoming = new Map(docs.map(({ id }) => [id, new Set()]));
  const outgoing = new Map(docs.map(({ id }) => [id, new Set()]));
  const edges = [];
  const broken = [];
  for (const doc of docs) {
    for (const path of new Set(doc.links ?? [])) {
      const target = byPath.get(key(doc.brand, path));
      if (!target) {
        broken.push({ doc, path });
      } else if (!outgoing.get(doc.id).has(target)) {
        outgoing.get(doc.id).add(target);
        incoming.get(target).add(doc.id);
        edges.push([doc.id, target]);
      }
    }
  }
  const neighbors = (id) => new Set([...incoming.get(id), ...outgoing.get(id)]);
  const orphans = new Set(
    docs.filter(({ id }) => !neighbors(id).size).map(({ id }) => id),
  );
  return { incoming, outgoing, edges, broken, neighbors, orphans };
}
