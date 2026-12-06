import { useMemo } from 'react';
import { ResponsiveContainer, Sankey, Tooltip } from 'recharts';

export type ExpenseFlow = { category: string; value: number };

const brl = (v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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

type NodeData = { name: string; color: string; real: number; always?: boolean };

/**
 * Sankey do mês: à esquerda, de onde veio o dinheiro (receitas); à direita, para onde foi:
 * cada categoria de despesa, o que sobrou e — sempre por último — o que foi poupado.
 * A largura de cada faixa é proporcional ao valor.
 */
export function ExpenseSankey({
  income,
  saved,
  flows,
  categoryColor
}: {
  income: number;
  /** Guardado − retirado no mês (negativo = retirou mais do que guardou). */
  saved: number;
  flows: ExpenseFlow[];
  categoryColor: (name: string) => string;
}) {
  const model = useMemo(() => {
    const targets: NodeData[] = groupCategories(flows.map(f => ({ name: f.category, value: f.value }))).map(g => ({ name: g.name, color: g.isOther ? '#9C93BE' : categoryColor(g.name), real: g.value }));

    const expenses = targets.reduce((a, t) => a + t.real, 0);
    const savedPos = Math.max(0, saved);
    const withdrawn = Math.max(0, -saved);
    const available = Math.max(0, income) + withdrawn;
    const outflow = expenses + savedPos;
    const deficit = Math.max(0, outflow - available);
    const leftover = Math.max(0, available - outflow);

    const sources: NodeData[] = [];
    if (income > 0) sources.push({ name: 'Receitas', color: '#1EBE8C', real: income });
    if (withdrawn > 0) sources.push({ name: 'Retirada da poupança', color: '#FBBF24', real: withdrawn });
    if (deficit > 0.004) sources.push({ name: 'Além da receita', color: '#F5493A', real: deficit });

    if (leftover > 0.004) targets.push({ name: 'Sobra', color: '#94A3B8', real: leftover });
    // Poupado: sempre o último (embaixo), mesmo zerado.
    targets.push({ name: 'Poupado', color: '#6366F1', real: savedPos, always: true });

    const totalFlow = sources.reduce((a, s) => a + s.real, 0);
    if (totalFlow <= 0.004 || sources.length === 0) return null;

    const nodes = [...sources, ...targets];
    const links: Array<{ source: number; target: number; value: number }> = [];
    targets.forEach((t, ti) => {
      // Zerado ainda precisa de uma faixa mínima para o nó aparecer.
      const v = t.always && t.real < totalFlow * 0.004 ? totalFlow * 0.004 : t.real;
      if (v <= 0) return;
      sources.forEach((s, si) => links.push({ source: si, target: sources.length + ti, value: v * (s.real / totalFlow) }));
    });
    return { data: { nodes, links }, totalFlow, sourceCount: sources.length };
  }, [income, saved, flows, categoryColor]);

  if (!model) {
    return <p className="text-sm font-normal text-slate-300 dark:text-[#9C98C8] text-center py-12">Sem receitas nem despesas neste mês.</p>;
  }

  const height = Math.max(300, Math.min(540, 150 + model.data.nodes.length * 24));

  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <Sankey
          data={model.data}
          nodePadding={16}
          nodeWidth={12}
          linkCurvature={0.5}
          margin={{ top: 10, right: 210, bottom: 22, left: 130 }}
          sort={false}
          node={(p: any) => {
            const node = p.payload as NodeData & { depth: number };
            const isSource = node.depth === 0;
            const labelX = isSource ? p.x - 8 : p.x + p.width + 8;
            const pct = Math.round((node.real / model.totalFlow) * 100);
            const h = Math.max(3, p.height);
            const twoLines = h >= 30;
            const cls = "stroke-white dark:stroke-[#312E68]";
            return (
              <g>
                <rect x={p.x} y={p.y} width={p.width} height={h} rx={4} fill={node.color} />
                {twoLines ? (
                  <>
                    <text x={labelX} y={p.y + h / 2 - 2} textAnchor={isSource ? 'end' : 'start'} fontSize={12} fontWeight={500} fill="currentColor" strokeWidth={4} strokeLinejoin="round" className={`text-slate-700 dark:text-[#EDEAF9] ${cls}`} style={{ paintOrder: 'stroke' }}>
                      {node.name}
                    </text>
                    <text x={labelX} y={p.y + h / 2 + 12} textAnchor={isSource ? 'end' : 'start'} fontSize={11} fill="currentColor" strokeWidth={4} strokeLinejoin="round" className={`text-slate-500 dark:text-[#C0BCE2] ${cls}`} style={{ paintOrder: 'stroke' }}>
                      {brl(node.real)}{isSource && model.sourceCount === 1 ? '' : ` · ${pct}%`}
                    </text>
                  </>
                ) : (
                  // Faixa fina: nome e valor na mesma linha, para todas as categorias aparecerem.
                  <text x={labelX} y={p.y + h / 2 + 4} textAnchor={isSource ? 'end' : 'start'} fontSize={11.5} fill="currentColor" strokeWidth={4} strokeLinejoin="round" className={`text-slate-700 dark:text-[#EDEAF9] ${cls}`} style={{ paintOrder: 'stroke' }}>
                    <tspan fontWeight={500}>{node.name}</tspan>
                    <tspan className="text-slate-500 dark:text-[#C0BCE2]" dx={6}>{brl(node.real)} · {pct}%</tspan>
                  </text>
                )}
              </g>
            );
          }}
          link={(p: any) => {
            const { sourceX, targetX, sourceY, targetY, sourceControlX, targetControlX, linkWidth, index } = p;
            const src = p.payload.source as NodeData;
            const dst = p.payload.target as NodeData;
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
                  strokeWidth={Math.max(1, linkWidth)}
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
