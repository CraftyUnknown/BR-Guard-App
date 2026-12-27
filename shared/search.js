const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Names holding every typed word; an exact match first, then those that start with the text, then those with a word that does. */
export function searchNames(names, text) {
  const wanted = plain(text);
  if (!wanted) return [...names];
  const words = wanted.split(' ');
  const rank = (name) => {
    const n = plain(name);
    if (!words.every((w) => n.includes(w))) return 3;
    if (n === wanted) return -1;
    return n.startsWith(wanted) ? 0 : ` ${n}`.includes(` ${wanted}`) ? 1 : 2;
  };
  return names.map((name) => [name, rank(name)]).filter(([, r]) => r < 3).sort((a, b) => a[1] - b[1]).map(([name]) => name);
}
