import { useMemo, useState } from 'react';
import { ResponsiveContainer, Sankey, Tooltip } from 'recharts';
import { sumMoney, formatBRL, formatPercent } from './format';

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

const SINK = '__sink';
type NodeData = { name: string; color: string; real: number; always?: boolean };

/**
 * Sankey do mês em três colunas: tudo o que entrou (uma faixa só, sem separar as receitas) →
 * Despesas, Sobra e Poupado → categorias de despesa (saem de Despesas).
 * A largura de cada faixa é proporcional ao valor.
 */
export function ExpenseSankey({
  income,
  credits = 0,
  incomeSources,
  saved,
  flows,
  categoryColor
}: {
  income: number;
  /** Estornos do mês (voltam como entrada). */
  credits?: number;
  /** Não usado: o gráfico mostra a entrada como uma faixa só. */
  incomeSources?: IncomeSource[];
  /** Guardado − retirado no mês (negativo = retirou mais do que guardou). */
  saved: number;
  flows: ExpenseFlow[];
  categoryColor: (name: string) => string;
}) {
  // Por padrão só a divisão do mês (Despesas, Sobra, Poupado); o detalhamento das despesas abre sob demanda.
  const [expanded, setExpanded] = useState(false);
  const model = useMemo(() => {
    const targets: NodeData[] = !expanded ? [] : groupCategories(flows.map(f => ({ name: f.category, value: f.value }))).map(g => ({ name: g.name, color: g.isOther ? '#9C93BE' : categoryColor(g.name), real: g.value }));

    const expenses = sumMoney(groupCategories(flows.map(f => ({ name: f.category, value: f.value }))), t => t.value);
    const savedPos = Math.max(0, saved);
    const withdrawn = Math.max(0, -saved);
    const available = Math.max(0, income) + Math.max(0, credits) + withdrawn;
    const outflow = expenses + savedPos;
    const deficit = Math.max(0, outflow - available);
    const leftover = Math.max(0, available - outflow);

    // Entrada única: o gráfico não diferencia as receitas, só o quanto entrou no mês.
    const inflow = Math.max(0, income) + Math.max(0, credits) + withdrawn + deficit;
    const onlyIncome = credits <= 0.004 && withdrawn <= 0.004 && deficit <= 0.004;
    const sources: NodeData[] = inflow > 0.004 ? [{ name: onlyIncome ? 'Renda' : 'Entradas', color: '#1EBE8C', real: inflow }] : [];

    const totalFlow = sumMoney(sources, x => x.real);
    if (totalFlow <= 0.004 || sources.length === 0) return null;

    // Coluna do meio: para onde o mês foi — Despesas, a sobra (se houver) e o que foi poupado (sempre por último).
    const mid: NodeData[] = [{ name: 'Despesas', color: '#F5493A', real: expenses }];
    if (leftover > 0.004) mid.push({ name: 'Sobra', color: '#94A3B8', real: leftover });
    mid.push({ name: 'Poupado', color: '#6366F1', real: savedPos, always: true });

    const midStart = sources.length;
    const catStart = midStart + mid.length;
    const sinkIndex = catStart + targets.length;
    const nodes: NodeData[] = [...sources, ...mid, ...targets, ...(expanded ? [{ name: SINK, color: 'transparent', real: 0 }] : [])];
    const links: Array<{ source: number; target: number; value: number }> = [];
    const minFlow = totalFlow * 0.012;
    // Cada fonte de receita se divide entre Despesas, Sobra e Poupado na proporção do mês.
    mid.forEach((m, mi) => {
      const v = m.always && m.real < minFlow ? minFlow : m.real;
      if (v <= 0) return;
      sources.forEach((src, si) => {
        const part = (src.real / totalFlow) * v;
        if (part > 0) links.push({ source: si, target: midStart + mi, value: part });
      });
    });
    // Despesas → categorias.
    targets.forEach((t, ti) => { if (t.real > 0) links.push({ source: midStart, target: catStart + ti, value: t.real }); });
    // Sobra e Poupado não têm destino: um destino invisível os mantém na coluna do meio (o gráfico joga para a última coluna quem não tem saída).
    if (expanded) mid.forEach((m, mi) => { if (m.name !== 'Despesas') links.push({ source: midStart + mi, target: sinkIndex, value: totalFlow * 0.0005 }); });
    return { data: { nodes, links }, totalFlow, sourceCount: sources.length };
  }, [income, credits, incomeSources, saved, flows, categoryColor, expanded]);

  if (!model) {
    return <p className="text-sm font-normal text-slate-300 dark:text-[#9C98C8] text-center py-12">Sem receitas nem despesas neste mês.</p>;
  }

  const height = expanded ? Math.max(350, Math.min(590, 180 + model.data.nodes.length * 22)) : 330;

  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <Sankey
          data={model.data}
          nodePadding={16}
          nodeWidth={12}
          linkCurvature={0.5}
          margin={{ top: 44, right: expanded ? 230 : 160, bottom: 22, left: 210 }}
          sort={false}
          node={(p: any) => {
            const node = p.payload as NodeData & { depth: number };
            if (node.name === SINK) return <g />;
            const isSource = node.depth === 0;
            const labelX = isSource ? p.x - 8 : p.x + p.width + 8;
            const pct = formatPercent(node.real / model.totalFlow);
            const h = Math.max(3, p.height);
            const twoLines = h >= 30;
            const cls = "stroke-white dark:stroke-[#312E68]";
            // O botão de detalhar fica como cabeçalho da coluna do meio, acima do nó de Despesas (sem tocar nos fluxos).
            const chipW = expanded ? 128 : 134;
            const chipX = p.x + p.width / 2 - chipW / 2;
            const chipY = p.y - 34;
            const toggle = () => setExpanded(v => !v);
            return (
              <g>
                <rect x={p.x} y={p.y} width={p.width} height={h} rx={4} fill={node.color} />
                {node.name === 'Despesas' && (
                  <g
                    role="button"
                    tabIndex={0}
                    aria-label={expanded ? 'Ocultar detalhamento das despesas' : 'Ver detalhamento das despesas'}
                    onClick={toggle}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } }}
                    className="cursor-pointer outline-none group"
                  >
                    <rect x={chipX} y={chipY} width={chipW} height={26} rx={13} className="fill-white dark:fill-[#3B3874] stroke-primary/30 group-hover:stroke-primary/70 group-focus-visible:stroke-primary transition-colors" strokeWidth={1} />
                    <circle cx={chipX + 14} cy={chipY + 13} r={8} className="fill-primary/15" />
                    <path d={expanded ? `M${chipX + 10.5},${chipY + 13}h7` : `M${chipX + 10.5},${chipY + 13}h7M${chipX + 14},${chipY + 9.5}v7`} className="stroke-primary" strokeWidth={1.6} strokeLinecap="round" fill="none" />
                    <text x={chipX + 29} y={chipY + 17} fontSize={11} fontWeight={500} className="fill-primary">{expanded ? 'Recolher detalhes' : 'Detalhar despesas'}</text>
                  </g>
                )}
                {twoLines ? (
                  <>
                    <text x={labelX} y={p.y + h / 2 - 2} textAnchor={isSource ? 'end' : 'start'} fontSize={12} fontWeight={500} fill="currentColor" strokeWidth={4} strokeLinejoin="round" className={`text-slate-700 dark:text-[#EDEAF9] ${cls}`} style={{ paintOrder: 'stroke' }}>
                      {node.name}
                    </text>
                    <text x={labelX} y={p.y + h / 2 + 12} textAnchor={isSource ? 'end' : 'start'} fontSize={11} fill="currentColor" strokeWidth={4} strokeLinejoin="round" className={`text-slate-500 dark:text-[#C0BCE2] ${cls}`} style={{ paintOrder: 'stroke' }}>
                      {brl(node.real)}{isSource ? '' : ` · ${pct}`}
                    </text>
                  </>
                ) : (
                  // Faixa fina: nome e valor na mesma linha, para todas as categorias aparecerem.
                  <text x={labelX} y={p.y + h / 2 + 4} textAnchor={isSource ? 'end' : 'start'} fontSize={11.5} fill="currentColor" strokeWidth={4} strokeLinejoin="round" className={`text-slate-700 dark:text-[#EDEAF9] ${cls}`} style={{ paintOrder: 'stroke' }}>
                    <tspan fontWeight={500}>{node.name}</tspan>
                    <tspan className="text-slate-500 dark:text-[#C0BCE2]" dx={6}>{brl(node.real)}{isSource ? '' : ` · ${pct}`}</tspan>
                  </text>
                )}
              </g>
            );
          }}
          link={(p: any) => {
            const { sourceX, targetX, sourceY, targetY, sourceControlX, targetControlX, linkWidth, index } = p;
            const src = p.payload.source as NodeData;
            const dst = p.payload.target as NodeData;
            if (dst.name === SINK) return <g />;
            const id = `sk-${index}`;
            return (
              <g>
                <defs>
                  <linearGradient id={id} x1="0" x2="1" y1="0" y2="0">
                    <stop offset="0%" stopColor={src.color} />
                    <stop offset="100%" stopColor={dst.color} />
                  </linearGradient>
                </defs>
                <path
                  d={`M${sourceX},${sourceY}C${sourceControlX},${sourceY} ${targetControlX},${targetY} ${targetX},${targetY}`}
                  fill="none"
                  stroke={`url(#${id})`}
                  strokeWidth={Math.max(2.5, linkWidth)}
                  strokeOpacity={0.35}
                  className="transition-[stroke-opacity] hover:[stroke-opacity:0.6]"
                />
              </g>
            );
          }}
        >
          <Tooltip
            formatter={(v: number) => brl(v)}
            contentStyle={{ borderRadius: 12, border: 'none', boxShadow: '0 8px 24px rgba(60,50,120,0.18)', fontSize: 12 }}
          />
        </Sankey>
      </ResponsiveContainer>
    </div>
  );
}
