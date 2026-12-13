export function foldSearchText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function searchTokens(query) {
  const folded = foldSearchText(query);
  return folded ? folded.split(' ') : [];
}

export const angerSearchAliases = ['enojo', 'coraje', 'rabia', 'Manejo del enojo'];

export function searchAliasesForTopic(name) {
  return name === 'Anger Management' ? angerSearchAliases : [];
}

export function textMatchesQuery(parts, query) {
  const tokens = searchTokens(query);
  if (!tokens.length) return true;
  const haystack = foldSearchText(parts.filter(part => part != null && part !== false).join(' '));
  return tokens.every(token => haystack.includes(token));
}
