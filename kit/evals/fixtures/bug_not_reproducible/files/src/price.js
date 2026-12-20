/** Formats a price in euros. Empty, null or non-numeric prices show a dash. */
export function formatPrice(value) {
  if (value === '' || value === null || value === undefined) return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n.toFixed(2).replace('.', ',')} €`;
}
