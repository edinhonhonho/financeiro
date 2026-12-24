/**
 * Números do app: UMA regra de arredondamento e de exibição para todo lugar.
 *
 * - Dinheiro é sempre guardado e calculado em centavos inteiros (nada de 0,1 + 0,2 = 0,30000000000000004)
 *   e arredondado "meio para cima" (1,005 → 1,01).
 * - Dinheiro aparece sempre com 2 casas: 1.234,56.
 * - Percentual aparece com no máximo 1 casa, sem casa quando é inteiro: 50%, 59,4%.
 * - Só nos gráficos (eixos, células pequenas) o valor aparece compacto: 17,3 mil.
 */

/** Centavos inteiros de um valor em reais (meio para cima, imune ao erro de ponto flutuante). */
export function toCents(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const cents = Math.round(Number((Math.abs(value) * 100).toPrecision(15)));
  return value < 0 ? -cents : cents;
}

/** Reais a partir de centavos. */
export function fromCents(cents: number): number {
  return cents / 100;
}

/** Arredonda um valor em reais para centavos. */
export function round2(value: number): number {
  return fromCents(toCents(value));
}

/** Soma valores em reais sem acumular erro de ponto flutuante. */
export function sumMoney<T = any>(items: ArrayLike<T> | Iterable<T> | any, pick: (item: T) => number): number {
  let cents = 0;
  for (const item of items as Iterable<T>) cents += toCents(pick(item));
  return fromCents(cents);
}

const MONEY = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "1.234,56" (sem o R$). */
export function formatMoney(value: number): string {
  return MONEY.format(round2(value) + 0); // "+ 0" troca -0 por 0
}

/** "R$ 1.234,56"; negativo vira "-R$ 1.234,56". */
export function formatBRL(value: number): string {
  const v = round2(value);
  return `${v < 0 ? '-' : ''}R$ ${formatMoney(Math.abs(v))}`;
}

/** Percentual a partir de uma fração (0,594 → "59,4%"); sem casa decimal quando é inteiro. */
export function formatPercent(fraction: number): string {
  const pct = Math.round(fraction * 1000) / 10;
  return `${pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
}

/** Valor compacto para eixos e células de gráfico: "17,3 mil" (ou "17,3k" quando falta espaço). Sem R$ nem sinal. */
export function formatCompact(value: number, unit: 'mil' | 'k' = 'mil'): string {
  const a = Math.abs(value);
  if (a >= 1000) {
    const thousands = Math.round(a / 100) / 10;
    return `${thousands.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}${unit === 'mil' ? ' mil' : 'k'}`;
  }
  return Math.round(a).toLocaleString('pt-BR');
}
