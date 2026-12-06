import { useMemo } from 'react';
import { ResponsiveContainer, Sankey, Tooltip } from 'recharts';

export type ExpenseFlow = { category: string; method: string; value: number };

const brl = (v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const MAX_CATEGORIES = 8;

type NodeData = { name: string; color: string };

/**
 * Diagrama de Sankey das despesas do mês: o total à esquerda, aberto em
 * categorias (meio) e, à direita, por onde saiu o dinheiro (conta ou cada cartão).
 * A largura de cada faixa é proporcional ao valor.
 */
export function ExpenseSankey({
  flows,
  categoryColor,
  methodColor
}: {
  flows: ExpenseFlow[];
  categoryColor: (name: string) => string;
  methodColor: (name: string) => string;
}) {
  const { data, total } = useMemo(() => {
    const positive = flows.filter(f => f.value > 0.004);
    const byCat = new Map<string, number>();
    positive.forEach(f => byCat.set(f.category, (byCat.get(f.category) ?? 0) + f.value));
    const ranked = [...byCat.entries()].sort((a, b) => b[1] - a[1]);
    const keep = new Set(ranked.slice(0, MAX_CATEGORIES).map(([k]) => k));
    const OTHER = 'Demais categorias';
    const catKey = (c: string) => (keep.has(c) ? c : OTHER);

    const nodes: NodeData[] = [{ name: 'Despesas', color: '#8A7FF5' }];
    const idx = new Map<string, number>();
    const add = (key: string, node: NodeData) => { idx.set(key, nodes.length); nodes.push(node); };

    const catTotals = new Map<string, number>();
    positive.forEach(f => catTotals.set(catKey(f.category), (catTotals.get(catKey(f.category)) ?? 0) + f.value));
    [...catTotals.entries()].sort((a, b) => b[1] - a[1]).forEach(([c]) => add(`c:${c}`, { name: c, color: c === OTHER ? '#9C93BE' : categoryColor(c) }));

    const methods = Array.from(new Set(positive.map(f => f.method)));
    methods.forEach(m => add(`m:${m}`, { name: m, color: methodColor(m) }));

    const links: Array<{ source: number; target: number; value: number }> = [];
    catTotals.forEach((v, c) => links.push({ source: 0, target: idx.get(`c:${c}`)!, value: Math.round(v * 100) / 100 }));
    const pair = new Map<string, number>();
    positive.forEach(f => { const k = `${catKey(f.category)}\u0000${f.method}`; pair.set(k, (pair.get(k) ?? 0) + f.value); });
    pair.forEach((v, k) => {
      const [c, m] = k.split('\u0000');
      links.push({ source: idx.get(`c:${c}`)!, target: idx.get(`m:${m}`)!, value: Math.round(v * 100) / 100 });
    });
    return { data: { nodes, links }, total: positive.reduce((a, f) => a + f.value, 0) };
  }, [flows, categoryColor, methodColor]);

  if (data.links.length === 0) {
    return <p className="text-sm font-normal text-slate-300 dark:text-[#9C98C8] text-center py-12">Sem despesas neste mês.</p>;
  }

  const height = Math.max(300, Math.min(520, 120 + data.nodes.length * 26));

  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <Sankey
          data={data}
          nodePadding={16}
          nodeWidth={12}
          linkCurvature={0.5}
          margin={{ top: 8, right: 150, bottom: 8, left: 96 }}
          sort={false}
          node={(p: any) => {
            const node = p.payload as NodeData & { value: number; depth: number };
            const first = node.depth === 0;
            const last = p.x + p.width > p.containerWidth - 160;
            const labelX = first ? p.x - 8 : p.x + p.width + 8;
            const pct = total > 0 ? Math.round((node.value / total) * 100) : 0;
            return (
              <g>
                <rect x={p.x} y={p.y} width={p.width} height={Math.max(2, p.height)} rx={4} fill={node.color} />
                {p.height > 14 && (
                  <>
                    <text x={labelX} y={p.y + p.height / 2 - 2} textAnchor={first ? 'end' : 'start'} fontSize={12} fontWeight={500} fill="currentColor" strokeWidth={4} strokeLinejoin="round" className="text-slate-700 dark:text-[#EDEAF9] stroke-white dark:stroke-[#312E68]" style={{ paintOrder: 'stroke' }}>
                      {node.name}
                    </text>
                    <text x={labelX} y={p.y + p.height / 2 + 12} textAnchor={first ? 'end' : 'start'} fontSize={11} fill="currentColor" strokeWidth={4} strokeLinejoin="round" className="text-slate-500 dark:text-[#C0BCE2] stroke-white dark:stroke-[#312E68]" style={{ paintOrder: 'stroke' }}>
                      {brl(node.value)}{first || last ? '' : ` · ${pct}%`}
                    </text>
                  </>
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
