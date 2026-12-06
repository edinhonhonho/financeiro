import { useMemo, useState } from 'react';
import { addMonths, differenceInCalendarMonths, format, parseISO, startOfMonth, subMonths } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { ArrowDownCircle, ArrowUpCircle, PiggyBank, Plus, TrendingUp } from 'lucide-react';
import { Bar, Cell, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { cn } from '@/lib/utils';

export type SavingsEntry = {
  id: string;
  /** guardei · retirei · rendimento (juros) */
  kind: 'deposit' | 'withdraw' | 'yield';
  amount: number;
  date: string; // yyyy-MM-dd
  note: string;
};

const signed = (e: SavingsEntry) => (e.kind === 'withdraw' ? -e.amount : e.amount);
/** Só o que você colocou/tirou do bolso (rendimento não entra). */
const saved = (e: SavingsEntry) => (e.kind === 'deposit' ? e.amount : e.kind === 'withdraw' ? -e.amount : 0);
const brl = (v: number) => `${v < 0 ? '-' : ''}R$ ${Math.abs(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const brlShort = (v: number) => {
  const a = Math.abs(v);
  const s = a >= 1000 ? `${(a / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : a.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
  return `${v < 0 ? '-' : ''}${s}`;
};

type Range = 6 | 12 | 0; // 0 = desde o primeiro registro

/**
 * Aba Poupança: quanto foi guardado, mês a mês, e a evolução do total.
 * Os registros vêm de `entries` (depósitos e retiradas); o mês mostrado
 * é o mesmo seletor de mês do resto do app.
 */
export function SavingsView({
  entries,
  month,
  onMonthChange,
  onNew,
  onEdit
}: {
  entries: SavingsEntry[];
  month: Date;
  onMonthChange: (d: Date) => void;
  onNew: (kind?: SavingsEntry['kind']) => void;
  onEdit: (e: SavingsEntry) => void;
}) {
  const [range, setRange] = useState<Range>(12);
  const monthKey = format(month, 'yyyy-MM');

  const data = useMemo(() => {
    const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
    const net = new Map<string, number>(); // guardado − retirado, por mês
    const yld = new Map<string, number>(); // rendimento, por mês
    sorted.forEach(e => {
      const k = e.date.slice(0, 7);
      net.set(k, (net.get(k) ?? 0) + saved(e));
      if (e.kind === 'yield') yld.set(k, (yld.get(k) ?? 0) + e.amount);
    });
    const total = sorted.reduce((acc, e) => acc + signed(e), 0);
    const totalYield = sorted.filter(e => e.kind === 'yield').reduce((acc, e) => acc + e.amount, 0);

    const today = startOfMonth(new Date());
    const lastEntry = sorted.length ? startOfMonth(parseISO(sorted[sorted.length - 1].date)) : today;
    const end = [today, lastEntry, startOfMonth(month)].reduce((a, b) => (a > b ? a : b));
    const first = sorted.length ? startOfMonth(parseISO(sorted[0].date)) : subMonths(end, 5);
    const startAll = first < subMonths(end, 5) ? first : subMonths(end, 5);
    const start = range === 0 ? startAll : subMonths(end, range - 1);

    // Saldo acumulado até o mês anterior ao início da janela.
    let running = sorted.filter(e => e.date.slice(0, 7) < format(start, 'yyyy-MM')).reduce((acc, e) => acc + signed(e), 0);
    const points: Array<{ key: string; label: string; monthDate: Date; net: number; yield: number; balance: number }> = [];
    const n = differenceInCalendarMonths(end, start);
    for (let i = 0; i <= n; i++) {
      const d = addMonths(start, i);
      const key = format(d, 'yyyy-MM');
      const v = net.get(key) ?? 0;
      const y = yld.get(key) ?? 0;
      running += v + y;
      points.push({ key, label: format(d, 'MMM', { locale: ptBR }), monthDate: d, net: v, yield: y, balance: Math.round(running * 100) / 100 });
    }
    const monthsSpan = sorted.length ? Math.max(1, differenceInCalendarMonths(today > lastEntry ? today : lastEntry, first) + 1) : 1;
    const totalSaved = sorted.reduce((acc, e) => acc + saved(e), 0);
    return { sorted, total, totalYield, points, average: totalSaved / monthsSpan, net, yld };
  }, [entries, range, month]);

  const monthNet = data.net.get(monthKey) ?? 0;
  const monthYield = data.yld.get(monthKey) ?? 0;
  const monthEntries = data.sorted.filter(e => e.date.slice(0, 7) === monthKey).reverse();
  const monthDeposits = monthEntries.filter(e => e.kind === 'deposit').reduce((a, e) => a + e.amount, 0);
  const monthWithdrawals = monthEntries.filter(e => e.kind === 'withdraw').reduce((a, e) => a + e.amount, 0);
  const monthName = format(month, 'MMMM', { locale: ptBR });
  const chartMin = data.points.length * 44;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 lg:gap-4">
        <div className="bg-card rounded-[1.75rem] lg:rounded-[1.25rem] shadow-soft p-4 sm:p-5 min-w-0">
          <p className="text-xs truncate font-normal text-slate-400 dark:text-[#B4B0D8]">Total poupado</p>
          <p className={cn("text-xl sm:text-3xl font-heading font-medium tracking-tighter mt-1 tabular-nums whitespace-nowrap", data.total >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500 dark:text-rose-400")}>{brl(data.total)}</p>
          <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] mt-1">{entries.length === 0 ? 'Nenhum registro ainda' : `Com ${brl(data.totalYield)} de rendimento`}</p>
        </div>
        <div className="bg-card rounded-[1.75rem] lg:rounded-[1.25rem] shadow-soft p-4 sm:p-5 min-w-0">
          <p className="text-xs truncate font-normal text-slate-400 dark:text-[#B4B0D8]">Poupado em {monthName}</p>
          <p className={cn("text-xl sm:text-3xl font-heading font-medium tracking-tighter mt-1 tabular-nums whitespace-nowrap", monthNet > 0 ? "text-emerald-600 dark:text-emerald-400" : monthNet < 0 ? "text-rose-500 dark:text-rose-400" : "text-slate-800 dark:text-[#EDE9E3]")}>{brl(monthNet)}</p>
          <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] mt-1">
            {monthEntries.length === 0 ? 'Nada guardado neste mês' : `Guardou ${brl(monthDeposits)}${monthWithdrawals > 0 ? ` · retirou ${brl(monthWithdrawals)}` : ''}`}
          </p>
        </div>
        <div className="bg-card rounded-[1.75rem] lg:rounded-[1.25rem] shadow-soft p-4 sm:p-5 min-w-0">
          <p className="text-xs truncate font-normal text-slate-400 dark:text-[#B4B0D8]">Rendimento em {monthName}</p>
          <p className={cn("text-xl sm:text-3xl font-heading font-medium tracking-tighter mt-1 tabular-nums whitespace-nowrap", monthYield > 0 ? "text-amber-600 dark:text-amber-400" : "text-slate-800 dark:text-[#EDE9E3]")}>{brl(monthYield)}</p>
          <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] mt-1">{monthYield > 0 ? 'Juros recebidos no mês' : 'Nenhum rendimento neste mês'}</p>
        </div>
        <div className="bg-card rounded-[1.75rem] lg:rounded-[1.25rem] shadow-soft p-4 sm:p-5 min-w-0">
          <p className="text-xs truncate font-normal text-slate-400 dark:text-[#B4B0D8]">Média guardada por mês</p>
          <p className="text-xl sm:text-3xl font-heading font-medium tracking-tighter mt-1 tabular-nums whitespace-nowrap text-slate-800 dark:text-[#EDE9E3]">{brl(data.average)}</p>
          <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] mt-1">Desde o primeiro registro</p>
        </div>
      </div>

      <div className="bg-card rounded-[1.75rem] lg:rounded-[1.25rem] shadow-soft p-5 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 mb-2">
          <div>
            <p className="text-sm font-medium text-slate-800 dark:text-[#EDE9E3]">Evolução</p>
            <p className="flex items-center gap-3 text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] mt-0.5">
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm bg-primary/60" />Guardado no mês</span>
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm bg-amber-400" />Rendimento</span>
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-0.5 rounded bg-emerald-500" />Total acumulado</span>
            </p>
          </div>
          <div className="flex bg-slate-100 dark:bg-[#3B3874] p-1 rounded-full" role="group" aria-label="Período do gráfico">
            {([[6, '6 meses'], [12, '12 meses'], [0, 'Tudo']] as const).map(([k, l]) => (
              <button key={k} type="button" onClick={() => setRange(k)} aria-pressed={range === k} className={cn("h-7 px-3 rounded-full text-[11px] font-medium transition-all", range === k ? "bg-white dark:bg-[#4C4887] text-primary shadow-sm" : "text-slate-500 dark:text-[#B4B0D8]")}>{l}</button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto scrollbar-hide">
          <div style={{ minWidth: chartMin, height: 230 }}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data.points} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fontWeight: 500, fill: '#9C93BE' }} />
                <YAxis orientation="right" width={44} tickLine={false} axisLine={false} tick={{ fontSize: 10, fill: '#9C93BE' }} tickFormatter={brlShort} domain={[(min: number) => Math.min(0, min), (max: number) => Math.max(100, max)]} />
                <Tooltip
                  cursor={{ fill: 'rgba(138,127,245,0.08)' }}
                  formatter={(value: number, name: string) => [brl(value), name === 'net' ? 'Guardado no mês' : name === 'yield' ? 'Rendimento' : 'Total acumulado']}
                  labelFormatter={(_l, payload) => (payload?.[0]?.payload?.monthDate ? format(payload[0].payload.monthDate, "MMMM 'de' yyyy", { locale: ptBR }) : '')}
                  contentStyle={{ borderRadius: 12, border: 'none', boxShadow: '0 8px 24px rgba(60,50,120,0.18)', fontSize: 12 }}
                />
                <Bar dataKey="net" stackId="m" radius={[8, 8, 8, 8]} cursor="pointer" isAnimationActive={false} onClick={(d: any) => d?.monthDate && onMonthChange(d.monthDate)}>
                  {data.points.map(pt => (
                    <Cell key={pt.key} fill="#8A7FF5" fillOpacity={pt.key === monthKey ? 1 : 0.3} />
                  ))}
                </Bar>
                <Bar dataKey="yield" stackId="m" radius={[8, 8, 8, 8]} cursor="pointer" isAnimationActive={false} onClick={(d: any) => d?.monthDate && onMonthChange(d.monthDate)}>
                  {data.points.map(pt => (
                    <Cell key={pt.key} fill="#FBBF24" fillOpacity={pt.key === monthKey ? 1 : 0.45} />
                  ))}
                </Bar>
                <Line type="monotone" isAnimationActive={false} dataKey="balance" stroke="#1EBE8C" strokeWidth={2.5} dot={{ r: 3, fill: '#1EBE8C', strokeWidth: 0 }} activeDot={{ r: 5 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3 px-1">
          <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] tracking-widest">Registros de {monthName}</p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => onNew('yield')} className="h-9 px-3.5 rounded-full bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs font-medium flex items-center gap-1.5 active:scale-95 transition-transform">
              <TrendingUp size={14} strokeWidth={2.5} /> Rendimento
            </button>
            <button type="button" onClick={() => onNew('deposit')} className="h-9 px-4 rounded-full bg-primary text-white text-xs font-medium flex items-center gap-1.5 active:scale-95 transition-transform">
              <Plus size={14} strokeWidth={3} /> Registrar
            </button>
          </div>
        </div>
        {monthEntries.length === 0 ? (
          <div className="bg-card rounded-[1.75rem] lg:rounded-[1.25rem] shadow-soft p-8 text-center space-y-3">
            <div className="w-12 h-12 mx-auto rounded-full bg-primary/10 text-primary flex items-center justify-center"><PiggyBank size={22} /></div>
            <p className="text-sm font-normal text-slate-400 dark:text-[#B4B0D8]">Nenhum valor guardado em {monthName}.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {monthEntries.map(e => (
              <button
                key={e.id}
                type="button"
                onClick={() => onEdit(e)}
                className="w-full flex items-center gap-3 border border-slate-200/70 dark:border-white/[0.15] rounded-full pl-3 pr-5 py-3 text-left active:scale-[0.99] transition-transform hover:bg-white/50 dark:hover:bg-white/5"
              >
                <span className={cn("w-9 h-9 rounded-full flex items-center justify-center shrink-0", e.kind === 'deposit' ? "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-300" : e.kind === 'yield' ? "bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-300" : "bg-rose-50 dark:bg-rose-500/15 text-rose-500 dark:text-rose-300")}>
                  {e.kind === 'deposit' ? <ArrowDownCircle size={18} strokeWidth={2.5} /> : e.kind === 'yield' ? <TrendingUp size={18} strokeWidth={2.5} /> : <ArrowUpCircle size={18} strokeWidth={2.5} />}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">{format(parseISO(e.date), 'dd/MM/yyyy', { locale: ptBR })} · {e.kind === 'deposit' ? 'Guardado' : e.kind === 'yield' ? 'Rendimento' : 'Retirado'}</span>
                  <span className="block text-base font-medium text-slate-800 dark:text-[#EDEAF9] tracking-tight truncate">{e.note || (e.kind === 'deposit' ? 'Poupança' : e.kind === 'yield' ? 'Rendimento' : 'Retirada da poupança')}</span>
                </span>
                <span className={cn("font-heading font-medium tracking-tighter whitespace-nowrap shrink-0", e.kind === 'withdraw' ? "text-rose-400" : e.kind === 'yield' ? "text-amber-500" : "text-emerald-500")}>
                  {e.kind === 'withdraw' ? '−' : '+'}{brl(e.amount)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
