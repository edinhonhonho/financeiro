import { useEffect, useMemo, useRef, useState } from 'react';
import { round2, sumMoney, formatBRL, formatPercent } from './format';

export type ExpenseFlow = { category: string; value: number };
/** Uma fonte de receita do mês (ex.: Salário, Reembolsos). */
export type IncomeSource = { name: string; value: number; color?: string };

const brl = formatBRL;
/** Quantas categorias aparecem antes de juntar o resto em "Outras" (vale no diagrama e no card de categorias). */
export const MAX_VISIBLE_CATEGORIES = 8;
/** Categorias pequenas e a própria "Outras" ficam juntas sob este nome. */
export const OTHER_CATEGORY = 'Outras';

/**
 * Regra única para listar categorias: as maiores ficam; as demais e a própria "Outras" viram uma só "Outras".
 * Devolve em ordem decrescente, com "Outras" sempre por último.
 */
export function groupCategories(items: Array<{ name: string; value: number }>, max = MAX_VISIBLE_CATEGORIES): Array<{ name: string; value: number; isOther: boolean }> {
  const byCat = new Map<string, number>();
  items.filter(f => f.value > 0.004).forEach(f => byCat.set(f.name, (byCat.get(f.name) ?? 0) + f.value));
  const ranked = [...byCat.entries()].filter(([c]) => c !== OTHER_CATEGORY).sort((a, b) => b[1] - a[1]);
  const shown = ranked.slice(0, max).map(([name, value]) => ({ name, value, isOther: false }));
  const other = (byCat.get(OTHER_CATEGORY) ?? 0) + ranked.slice(max).reduce((a, [, v]) => a + v, 0);
  return other > 0.004 ? [...shown, { name: OTHER_CATEGORY, value: other, isOther: true }] : shown;
}

/** Tons de terracota, do mais escuro (maior despesa) ao mais claro. */
const SHADES = ['#7B4731', '#B05A3C', '#C26C49', '#CF8664', '#D89C80', '#DDAE97', '#E2BDAA', '#E6C9B9'];
const BAR_INCOME = '#9DB08A';
const BAR_EXPENSE = '#B05A3C';
const BAR_LEFTOVER = '#8D9B89';
/** Despesas pequenas (e a própria "Outras") ficam juntas nesta faixa. */
const MINOR_LABEL = 'Despesas menores';
/** Quantas categorias maiores aparecem antes de juntar o resto. */
const SANKEY_VISIBLE = 6;
const MIN_BAR = 3;
const MIN_SLOT = 30;
const GAP = 10;

type Slot = { name: string; real: number; color: string; h: number; slot: number; y: number };

/**
 * Fluxo do mês em três colunas: Renda → (Despesas | Sobra poupada) → categorias de despesa.
 * A largura de cada faixa é proporcional ao valor; categorias muito pequenas ganham uma espessura
 * mínima para que o nome continue legível ("escala ampliada").
 */
export function ExpenseSankey({
  income,
  credits = 0,
  incomeSources,
  saved,
  flows,
  monthLabel
}: {
  income: number;
  /** Estornos do mês (voltam como entrada). */
  credits?: number;
  /** Fontes da receita (aparecem na dica da faixa "Renda"). */
  incomeSources: IncomeSource[];
  /** Guardado − retirado no mês (negativo = retirou mais do que guardou). */
  saved: number;
  flows: ExpenseFlow[];
  /** Ex.: "Dez/2026", mostrado no cabeçalho. */
  monthLabel?: string;
  /** Mantido por compatibilidade; as categorias usam tons de terracota. */
  categoryColor?: (name: string) => string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [hover, setHover] = useState<string | null>(null);

  const model = useMemo(() => {
    const groups = groupCategories(flows.map(f => ({ name: f.category, value: f.value })), SANKEY_VISIBLE);
    const expenses = sumMoney(groups, g => g.value);
    const savedPos = Math.max(0, saved);
    const withdrawn = Math.max(0, -saved);
    const available = Math.max(0, income) + Math.max(0, credits) + withdrawn;
    const outflow = expenses + savedPos;
    const deficit = Math.max(0, outflow - available);
    const leftover = Math.max(0, available - outflow);
    const keep = round2(leftover + savedPos);
    const total = round2(expenses + keep);
    if (total <= 0.004) return null;

    const parts: Array<[string, number]> = [];
    if (income > 0.004) {
      const sum = incomeSources.reduce((x, i) => x + Math.max(0, i.value), 0);
      if (sum > 0.004) incomeSources.filter(i => i.value > 0.004).sort((a, b) => b.value - a.value).forEach(i => parts.push([i.name, (i.value * income) / sum]));
      else parts.push(['Receitas', income]);
    }
    if (credits > 0.004) parts.push(['Estornos', credits]);
    if (withdrawn > 0.004) parts.push(['Retirada da poupança', withdrawn]);
    if (deficit > 0.004) parts.push(['Além da receita', deficit]);
    const onlyIncome = parts.length > 0 && parts.every(([n]) => n !== 'Estornos' && n !== 'Retirada da poupança' && n !== 'Além da receita');

    const minorIdx = groups.findIndex(g => g.isOther);
    const keepName = savedPos > 0.004 && leftover < 0.004 ? 'Poupado' : savedPos > 0.004 ? 'Sobra poupada' : 'Sobra';
    return {
      total,
      expenses,
      keep,
      keepName,
      incomeName: onlyIncome ? 'Renda' : 'Entradas',
      incomeTitle: parts.map(([n, v]) => `${n}: ${brl(v)}`).join('\n'),
      cats: groups.map((g, i) => ({ name: g.isOther ? MINOR_LABEL : g.name, real: g.value, color: g.isOther ? SHADES[SHADES.length - 1] : SHADES[Math.min(i, SHADES.length - 2)], isMinor: i === minorIdx })),
    };
  }, [income, credits, incomeSources, saved, flows]);

  const hasModel = model !== null;
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(320, Math.round(el.clientWidth)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasModel]);

  if (!model) {
    return <p className="text-sm font-normal text-slate-300 dark:text-[#9C98C8] text-center py-12">Sem receitas nem despesas neste mês.</p>;
  }

  // ---- Layout ----
  const { total, expenses, keep, cats } = model;
  const pad = { top: 14, bottom: 14, left: 12, right: 12 };
  const barW = 11;
  const n = cats.length;
  const flowH = Math.max(250, Math.min(420, 120 + n * 30));
  const k = flowH / total;
  const expH = expenses * k;
  const keepH = keep * k;

  const slots: Slot[] = [];
  let cursor = 0;
  cats.forEach(c => {
    const prop = c.real * k;
    const h = Math.max(MIN_BAR, prop);
    const slot = Math.max(h, MIN_SLOT);
    slots.push({ name: c.name, real: c.real, color: c.color, h, slot, y: cursor + (slot - h) / 2 });
    cursor += slot + GAP;
  });
  const rightH = Math.max(0, cursor - GAP);
  const enlarged = rightH > expH * 1.02;
  const yTop = pad.top;
  const expY = yTop;
  const midGap = keepH > 0 ? 18 : 0;
  const keepY = expY + expH + midGap;
  const bottom = Math.max(keepY + keepH, yTop + rightH) + pad.bottom;
  const incomeH = total * k;
  const incomeY = yTop;

  const xLeft = pad.left;
  const xMid = Math.round(width * 0.5);
  const xRight = width - pad.right - barW;
  const ribbon = (x0: number, y0a: number, y0b: number, x1: number, y1a: number, y1b: number) => {
    const c = (x1 - x0) * 0.5;
    return `M${x0},${y0a}C${x0 + c},${y0a} ${x1 - c},${y1a} ${x1},${y1a}L${x1},${y1b}C${x1 - c},${y1b} ${x0 + c},${y0b} ${x0},${y0b}Z`;
  };
  const pct = (v: number) => formatPercent(v / total);
  const ribbonCls = "fill-[#E7D4C8] dark:fill-[#8A5A63]/40 transition-opacity";
  const keepCls = "fill-[#D4D9CC] dark:fill-[#6C8A7F]/40 transition-opacity";
  const dim = (id: string) => (hover && hover !== id ? 0.45 : 1);

  const label = (x: number, yMid: number, anchor: 'start' | 'end', name: string, value: number, bold = true) => {
    return (
      <g style={{ pointerEvents: 'none' }}>
        <text x={x} y={yMid - 3} textAnchor={anchor} fontSize={13} fontWeight={bold ? 500 : 400} className="fill-[#3D3530] dark:fill-[#EDEAF9]">{name}</text>
        <text x={x} y={yMid + 12} textAnchor={anchor} fontSize={11} className="fill-[#7C6F66] dark:fill-[#C0BCE2]">{brl(value)} · {pct(value)}</text>
      </g>
    );
  };
  const oneLine = (x: number, yMid: number, anchor: 'start' | 'end', name: string, value: number) => (
    <text x={x} y={yMid + 4} textAnchor={anchor} fontSize={12} style={{ pointerEvents: 'none' }}>
      <tspan fontWeight={500} className="fill-[#3D3530] dark:fill-[#EDEAF9]">{name}</tspan>
      <tspan dx={6} fontSize={11} className="fill-[#7C6F66] dark:fill-[#C0BCE2]">{brl(value)} · {pct(value)}</tspan>
    </text>
  );

  // Ribbons Despesas → categorias: o topo de cada uma segue a posição acumulada em Despesas.
  let accE = 0;
  const expLinks = slots.map(sl => {
    const sy0 = expY + accE;
    accE += sl.real * k;
    return { sl, sy0, sy1: expY + accE };
  });

  return (
    <div className="rounded-[1.25rem] bg-[#F4F0EA] dark:bg-[#2A2760] border border-[#E7E0D6] dark:border-white/10 px-4 pt-3 pb-3">
      <div className="flex items-baseline justify-between gap-3 text-[10px] font-normal text-[#9A8F85] dark:text-[#B4B0D8] mb-1">
        <span>Fluxo de {monthLabel ?? 'mês'}</span>
        {enlarged && <span>escala ampliada</span>}
      </div>
      <div ref={boxRef} className="w-full">
      <svg width={width} height={bottom} viewBox={`0 0 ${width} ${bottom}`} className="block max-w-full" role="img" aria-label={`Fluxo do mês: ${model.incomeName} ${brl(total)}, despesas ${brl(expenses)}, ${model.keepName.toLowerCase()} ${brl(keep)}`}>
        {/* Renda → Despesas / Sobra */}
        <g onMouseEnter={() => setHover('exp')} onMouseLeave={() => setHover(null)} opacity={dim('exp')}>
          <path d={ribbon(xLeft + barW, incomeY, incomeY + expH, xMid, expY, expY + expH)} className={ribbonCls} />
        </g>
        {keepH > 0 && (
          <g onMouseEnter={() => setHover('keep')} onMouseLeave={() => setHover(null)} opacity={dim('keep')}>
            <path d={ribbon(xLeft + barW, incomeY + expH, incomeY + incomeH, xMid, keepY, keepY + keepH)} className={keepCls} />
          </g>
        )}
        {/* Despesas → categorias */}
        {expLinks.map(({ sl, sy0, sy1 }) => (
          <g key={sl.name} onMouseEnter={() => setHover(sl.name)} onMouseLeave={() => setHover(null)} opacity={dim(sl.name)}>
            <path d={ribbon(xMid + barW, sy0, sy1, xRight, sl.y, sl.y + sl.h)} className={ribbonCls} />
            <title>{`${sl.name}: ${brl(sl.real)} · ${pct(sl.real)}`}</title>
          </g>
        ))}

        {/* Barras */}
        <rect x={xLeft} y={incomeY} width={barW} height={incomeH} rx={2} fill={BAR_INCOME}><title>{model.incomeTitle}</title></rect>
        <rect x={xMid} y={expY} width={barW} height={Math.max(MIN_BAR, expH)} rx={2} fill={BAR_EXPENSE} />
        {keepH > 0 && <rect x={xMid} y={keepY} width={barW} height={Math.max(MIN_BAR, keepH)} rx={2} fill={BAR_LEFTOVER} />}
        {slots.map(sl => <rect key={sl.name} x={xRight} y={sl.y} width={barW} height={sl.h} rx={2} fill={sl.color} />)}

        {/* Rótulos */}
        {label(xLeft + barW + 10, incomeY + incomeH / 2, 'start', model.incomeName, total)}
        {expH >= 30 ? label(xMid - 10, expY + expH / 2, 'end', 'Despesas', expenses) : oneLine(xMid - 10, expY + expH / 2, 'end', 'Despesas', expenses)}
        {keepH > 0 && (keepH >= 30 ? label(xMid - 10, keepY + keepH / 2, 'end', model.keepName, keep) : oneLine(xMid - 10, keepY + keepH / 2, 'end', model.keepName, keep))}
        {slots.map(sl => (sl.slot >= 30 && sl.real * k >= 14 ? label(xRight - 10, sl.y + sl.h / 2, 'end', sl.name, sl.real) : oneLine(xRight - 10, sl.y + sl.h / 2, 'end', sl.name, sl.real)))}
      </svg>
      </div>
    </div>
  );
}
