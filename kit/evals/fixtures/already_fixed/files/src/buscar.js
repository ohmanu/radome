const plano = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function buscar(texto, items) {
  const q = plano(texto);
  return items.filter((i) => plano(i.nombre).includes(q));
}
