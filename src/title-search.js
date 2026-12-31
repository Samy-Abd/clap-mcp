export function normalizeTitle(value) {
  return typeof value === 'string'
    ? value.normalize('NFD').replace(/([\p{Script=Latin}])\p{M}+/gu, '$1').toLowerCase().trim()
    : '';
}
