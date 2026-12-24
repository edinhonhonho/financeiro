import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { addMonths, differenceInCalendarMonths, format, parseISO, startOfMonth, subMonths } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { ArrowDownCircle, ArrowUpCircle, Landmark, Pencil, PiggyBank, Plus, TrendingUp } from 'lucide-react';
import { Area, AreaChart, ComposedChart, Line, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useTransientTooltip } from './useTransientTooltip';
import { cn } from '@/lib/utils';
import { round2, sumMoney, formatBRL, formatCompact } from './format';

export type SavingsEntry = {
  id: string;
  /** guardei · retirei · rendimento (juros) */
  kind: 'deposit' | 'withdraw' | 'yield';
  amount: number;
  date: string; // yyyy-MM-dd
  note: string;
  /** Banco onde está guardado (vazio = sem banco informado). */
  bankId?: string | null;
  /** Caixinha dentro do banco (vazio = direto no banco). */
  pocketId?: string | null;
};

export type SavingsBank = { id: string; name: string; color: string };
export type SavingsPocket = { id: string; bankId: string; name: string };

/** Cores para escolher ao cadastrar um banco. */
export const BANK_COLORS = ['#8A05BE', '#FF7A00', '#EC0000', '#0B5FFF', '#00A859', '#F5B700', '#0F172A', '#8A7FF5'];

const signed = (e: SavingsEntry) => (e.kind === 'withdraw' ? -e.amount : e.amount);
/** Só o que você colocou/tirou do bolso (rendimento não entra). */
const saved = (e: SavingsEntry) => (e.kind === 'deposit' ? e.amount : e.kind === 'withdraw' ? -e.amount : 0);
const brl = formatBRL;
const brlShort = (v: number) => `${v < 0 ? '-' : ''}${formatCompact(v)}`;

/** Pop-up dos gráficos de evolução: nome do mês e os valores, em vez de nomes técnicos das séries. */
function SavingsTip({ active, payload }: { active?: boolean; payload?: Array<{ payload: { monthDate: Date; net: number; yield: number; balance: number; principal: number } }> }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const rawTitle = format(p.monthDate, "MMMM 'de' yyyy", { locale: ptBR });
  const title = rawTitle.charAt(0).toUpperCase() + rawTitle.slice(1);
  const rows: Array<[string, number, string]> = [
    ['Total acumulado', p.balance, 'text-emerald-600 dark:text-emerald-400'],
    ['Do seu bolso', p.principal, 'text-primary'],
    ['Rendimento acumulado', round2(p.balance - p.principal), 'text-amber-600 dark:text-amber-400'],
  ];
  return (
    <div className="rounded-xl bg-white dark:bg-[#3B3874] shadow-[0_8px_24px_rgba(60,50,120,0.18)] px-3 py-2.5 text-xs min-w-[176px] pointer-events-none">
      <p className="font-medium text-slate-700 dark:text-[#EDEAF9] mb-1.5">{title}</p>
      {rows.map(([label, value, color]) => (
        <p key={label} className="flex items-center justify-between gap-4 py-0.5">
          <span className="text-slate-400 dark:text-[#B4B0D8]">{label}</span>
          <span className={cn("font-medium tabular-nums", color)}>{brl(value)}</span>
        </p>
      ))}
    </div>
  );
}

/**
 * Grade de calor das entradas e retiradas. Verde = guardou mais do que retirou; vermelho = retirou mais;
 * a cor fica mais forte quanto maior o valor. Tocar (ou clicar) num mês muda o mês da página.
 * No celular: meses nas linhas e anos nas colunas. No computador: anos nas linhas, meses nas colunas,
 * com o resumo de cada ano ao lado e os detalhes do mês sob o mouse.
 */
function SavingsHeatmap({ entries, month, onMonthChange }: { entries: SavingsEntry[]; month: Date; onMonthChange: (d: Date) => void }) {
  const info = useMemo(() => {
    const m = new Map<string, { dep: number; wd: number; yld: number }>();
    const y = new Map<number, { net: number; yld: number }>();
    entries.forEach(e => {
      const k = e.date.slice(0, 7);
      const o = m.get(k) ?? { dep: 0, wd: 0, yld: 0 };
      const yr = Number(e.date.slice(0, 4));
      const oy = y.get(yr) ?? { net: 0, yld: 0 };
      if (e.kind === 'deposit') { o.dep += e.amount; oy.net += e.amount; }
      else if (e.kind === 'withdraw') { o.wd += e.amount; oy.net -= e.amount; }
      else { o.yld += e.amount; oy.yld += e.amount; }
      m.set(k, o); y.set(yr, oy);
    });
    const now = new Date();
    const lastYear = Math.max(now.getFullYear(), month.getFullYear(), ...entries.map(e => Number(e.date.slice(0, 4))));
    const firstYear = entries.length ? Math.min(...entries.map(e => Number(e.date.slice(0, 4)))) : lastYear;
    const years: number[] = [];
    for (let yr = firstYear; yr <= lastYear; yr++) years.push(yr);
    // Intensidade: acompanha os meses comuns, para um mês gigante não apagar os demais.
    const abs = [...m.values()].map(o => Math.abs(o.dep - o.wd)).filter(v => v >= 1).sort((a, b) => a - b);
    const cap = Math.max(300, abs.length ? abs[Math.floor(abs.length * 0.9)] : 0);
    // Saldo no fim de cada ano (no ano atual, até hoje).
    const balanceAt = (yr: number) => sumMoney(entries.filter(e => Number(e.date.slice(0, 4)) <= yr), e => signed(e));
    return { m, y, years, cap, balanceAt, nowKey: format(now, 'yyyy-MM') };
  }, [entries, month]);

  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const monthKey = format(month, 'yyyy-MM');
  const focusKey = hoverKey ?? monthKey;
  const focus = info.m.get(focusKey) ?? { dep: 0, wd: 0, yld: 0 };
  const focusDate = parseISO(`${focusKey}-01`);
  const compact = (v: number) => {
    const a = Math.abs(v);
    return `${v < 0 ? '−' : '+'}${formatCompact(a, 'k')}`;
  };
  const names = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  // Se houver anos demais para caber no celular, a grade rola e abre nos anos mais recentes.
  const heatScroll = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = heatScroll.current; if (el) el.scrollLeft = el.scrollWidth; }, [info.years.length]);

  const cell = (y: number, mi: number, big: boolean) => {
    const key = `${y}-${String(mi + 1).padStart(2, '0')}`;
    const future = key > info.nowKey;
    const o = info.m.get(key);
    const v = o ? round2(o.dep - o.wd) : 0;
    const empty = Math.abs(v) < 1;
    const alpha = 0.2 + 0.7 * Math.min(1, Math.abs(v) / info.cap);
    const bg = future || empty ? undefined : v > 0 ? `rgba(30,190,140,${alpha})` : `rgba(244,63,94,${alpha})`;
    return (
      <button
        key={key}
        type="button"
        disabled={future}
        onClick={() => onMonthChange(new Date(y, mi, 1))}
        onMouseEnter={() => setHoverKey(key)}
        onMouseLeave={() => setHoverKey(k => (k === key ? null : k))}
        aria-label={`${names[mi]} de ${y}: ${o ? brl(v) : 'sem registros'}`}
        aria-pressed={key === monthKey}
        className={cn(
          "rounded-lg font-medium tabular-nums flex items-center justify-center transition-[box-shadow,transform]",
          big ? "h-11 text-xs hover:scale-[1.04]" : "h-[30px] text-[10px]",
          future && "bg-transparent border border-dashed border-slate-200/70 dark:border-white/[0.08] pointer-events-none",
          !future && empty && "bg-slate-100 dark:bg-white/[0.07]",
          bg && alpha > 0.62 ? "text-white" : "text-slate-600 dark:text-[#EDE9E3]",
          key === monthKey && "ring-2 ring-primary ring-offset-1 ring-offset-card"
        )}
        style={bg ? { background: bg } : undefined}
      >
        {future || empty ? '' : compact(v)}
      </button>
    );
  };

  return (
    <div className="bg-card rounded-[1.75rem] lg:rounded-[1.25rem] shadow-soft p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-4">
        <div>
          <p className="text-sm font-medium text-slate-800 dark:text-[#EDE9E3]">Entradas e retiradas</p>
          <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] mt-0.5">
            Guardado menos retirado em cada mês. <span className="lg:hidden">Toque num mês para ver os registros.</span><span className="hidden lg:inline">Clique num mês para ver os registros dele.</span>
          </p>
        </div>
        <p className="flex items-center gap-1.5 text-[10px] font-normal text-slate-400 dark:text-[#B4B0D8]">
          retirou
          <span className="flex gap-0.5">{[0.85, 0.45].map(a => <span key={a} className="w-3 h-3 rounded-[4px]" style={{ background: `rgba(244,63,94,${a})` }} />)}</span>
          <span className="w-3 h-3 rounded-[4px] bg-slate-200/80 dark:bg-white/10" />
          <span className="flex gap-0.5">{[0.45, 0.85].map(a => <span key={a} className="w-3 h-3 rounded-[4px]" style={{ background: `rgba(30,190,140,${a})` }} />)}</span>
          guardou
        </p>
      </div>

      {/* Celular: meses nas linhas, anos nas colunas */}
      <div ref={heatScroll} className="overflow-x-auto scrollbar-hide lg:hidden">
        <div className="grid gap-1 mx-auto" style={{ gridTemplateColumns: `30px repeat(${info.years.length}, minmax(44px, 1fr))`, maxWidth: 30 + info.years.length * 112 }}>
          <span />
          {info.years.map(y => <span key={y} className="text-[11px] font-medium text-center text-slate-500 dark:text-[#B4B0D8] pb-0.5">{y}</span>)}
          {names.map((n, mi) => (
            <Fragment key={n}>
              <span className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] self-center">{n}</span>
              {info.years.map(y => cell(y, mi, false))}
            </Fragment>
          ))}
          <span className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] self-center pt-1">saldo</span>
          {info.years.map(y => <span key={y} className="text-[11px] font-medium tabular-nums text-center text-slate-700 dark:text-[#EDE9E3] pt-1.5">{brlShort(info.balanceAt(y))}</span>)}
        </div>
      </div>

      {/* Computador: anos nas linhas, meses nas colunas, resumo do ano à direita */}
      <div className="hidden lg:grid gap-1.5 items-center" style={{ gridTemplateColumns: '44px repeat(12, minmax(0, 1fr)) 124px 96px' }}>
        <span />
        {names.map(n => <span key={n} className="text-[11px] font-normal text-center text-slate-400 dark:text-[#B4B0D8] pb-0.5">{n}</span>)}
        <span className="text-[11px] font-normal text-right text-slate-400 dark:text-[#B4B0D8] pb-0.5 pr-1">no ano</span>
        <span className="text-[11px] font-normal text-right text-slate-400 dark:text-[#B4B0D8] pb-0.5 pr-1">saldo</span>
        {[...info.years].reverse().map(y => {
          const t = info.y.get(y) ?? { net: 0, yld: 0 };
          return (
            <Fragment key={y}>
              <span className="text-xs font-medium text-slate-500 dark:text-[#B4B0D8]">{y}</span>
              {names.map((_, mi) => cell(y, mi, true))}
              <span className="text-right pr-1 leading-tight">
                <span className={cn("block text-xs font-medium tabular-nums", t.net > 0 ? "text-emerald-600 dark:text-emerald-400" : t.net < 0 ? "text-rose-500" : "text-slate-400")}>{t.net > 0 ? '+' : t.net < 0 ? '−' : ''}{brlShort(Math.abs(t.net))}</span>
                <span className="block text-[10px] tabular-nums text-amber-600 dark:text-amber-400">+{brlShort(t.yld)} rend.</span>
              </span>
              <span className="text-right pr-1 text-xs font-medium tabular-nums text-slate-700 dark:text-[#EDE9E3]">{brlShort(info.balanceAt(y))}</span>
            </Fragment>
          );
        })}
      </div>

      <p className="text-xs font-normal text-slate-500 dark:text-[#C0BCE2] mt-4 pt-3 border-t border-slate-100 dark:border-white/[0.08]">
        <span className="font-medium text-slate-700 dark:text-[#EDEAF9]">{(() => { const t = format(focusDate, "MMMM 'de' yyyy", { locale: ptBR }); return t.charAt(0).toUpperCase() + t.slice(1); })()}:</span>{' '}
        guardou <span className="font-medium text-emerald-600 dark:text-emerald-400">{brl(focus.dep)}</span>
        {' · '}retirou <span className="font-medium text-rose-500">{brl(focus.wd)}</span>
        {' · '}rendeu <span className="font-medium text-amber-600 dark:text-amber-400">{brl(focus.yld)}</span>
      </p>
    </div>
  );
}

type Range = 6 | 12 | 0; // 0 = desde o primeiro registro
type BankFilter = 'all' | 'none' | string;
type PocketFilter = 'all' | 'none' | string;

/**
 * Aba Poupança: quanto foi guardado, mês a mês, e a evolução do total — de todos
 * os bancos juntos ou de um por vez. O mês mostrado é o seletor de mês do app.
 */
export function SavingsView({
  entries,
  banks,
  banksReady,
  pockets = [],
  pocketsReady = false,
  month,
  onMonthChange,
  onNew,
  onEdit,
  onNewBank,
  onEditBank,
  onNewPocket,
  onEditPocket
}: {
  entries: SavingsEntry[];
  banks: SavingsBank[];
  /** false = o SQL com bancos ainda não foi rodado. */
  banksReady: boolean;
  pockets?: SavingsPocket[];
  /** false = o SQL das caixinhas (supabase/savings_pockets.sql) ainda não foi rodado. */
  pocketsReady?: boolean;
  month: Date;
  onMonthChange: (d: Date) => void;
  onNew: (kind?: SavingsEntry['kind'], bankId?: string | null, pocketId?: string | null) => void;
  onEdit: (e: SavingsEntry) => void;
  onNewBank: () => void;
  onEditBank: (b: SavingsBank) => void;
  onNewPocket?: (bankId: string) => void;
  onEditPocket?: (p: SavingsPocket) => void;
}) {
  const [range, setRange] = useState<Range>(0);
  const [bankFilter, setBankFilter] = useState<BankFilter>('all');
  const evoTip = useTransientTooltip();
  const monthKey = format(month, 'yyyy-MM');
  const bankById = useMemo(() => new Map(banks.map(b => [b.id, b])), [banks]);
  // Banco apagado: volta para "todos".
  const activeFilter: BankFilter = bankFilter !== 'all' && bankFilter !== 'none' && !bankById.has(bankFilter) ? 'all' : bankFilter;
  const hasNoBank = entries.some(e => !e.bankId || !bankById.has(e.bankId));

  // Caixinhas do banco selecionado. Trocar de banco volta para "todas as caixinhas".
  const [pocketFilter, setPocketFilter] = useState<PocketFilter>('all');
  const pocketById = useMemo(() => new Map(pockets.map(p => [p.id, p])), [pockets]);
  const bankPockets = useMemo(() => (pocketsReady && activeFilter !== 'all' && activeFilter !== 'none' ? pockets.filter(p => p.bankId === activeFilter) : []), [pockets, pocketsReady, activeFilter]);
  const activePocket: PocketFilter = pocketFilter !== 'all' && pocketFilter !== 'none' && !bankPockets.some(p => p.id === pocketFilter) ? 'all' : pocketFilter;
  useEffect(() => { setPocketFilter('all'); }, [activeFilter]);

  const inBank = useMemo(() => entries.filter(e => {
    if (activeFilter === 'all') return true;
    if (activeFilter === 'none') return !e.bankId || !bankById.has(e.bankId);
    return e.bankId === activeFilter;
  }), [entries, activeFilter, bankById]);
  const scoped = useMemo(() => inBank.filter(e => {
    if (activePocket === 'all') return true;
    if (activePocket === 'none') return !e.pocketId || !pocketById.has(e.pocketId);
    return e.pocketId === activePocket;
  }), [inBank, activePocket, pocketById]);
  // Saldo de cada caixinha do banco (e do que está direto no banco).
  const pocketBalances = useMemo(() => {
    const m = new Map<string, number>();
    inBank.forEach(e => { const k = e.pocketId && pocketById.has(e.pocketId) ? e.pocketId : 'none'; m.set(k, round2((m.get(k) ?? 0) + signed(e))); });
    return m;
  }, [inBank, pocketById]);

  // Saldo de cada banco (para os chips e o resumo por banco).
  const balances = useMemo(() => {
    const m = new Map<string, number>();
    entries.forEach(e => { const k = e.bankId && bankById.has(e.bankId) ? e.bankId : 'none'; m.set(k, (m.get(k) ?? 0) + signed(e)); });
    return m;
  }, [entries, bankById]);

  const data = useMemo(() => {
    const sorted = [...scoped].sort((a, b) => a.date.localeCompare(b.date));
    const net = new Map<string, number>(); // guardado − retirado, por mês
    const yld = new Map<string, number>(); // rendimento, por mês
    sorted.forEach(e => {
      const k = e.date.slice(0, 7);
      net.set(k, (net.get(k) ?? 0) + saved(e));
      if (e.kind === 'yield') yld.set(k, (yld.get(k) ?? 0) + e.amount);
    });
    const total = sumMoney(sorted, e => signed(e));
    const totalYield = sumMoney(sorted.filter(e => e.kind === 'yield'), e => e.amount);

    const today = startOfMonth(new Date());
    const lastEntry = sorted.length ? startOfMonth(parseISO(sorted[sorted.length - 1].date)) : today;
    const end = [today, lastEntry, startOfMonth(month)].reduce((a, b) => (a > b ? a : b));
    const first = sorted.length ? startOfMonth(parseISO(sorted[0].date)) : subMonths(end, 5);
    const startAll = first < subMonths(end, 5) ? first : subMonths(end, 5);
    const start = range === 0 ? startAll : subMonths(end, range - 1);

    // Saldo acumulado até o mês anterior ao início da janela.
    let running = sumMoney(sorted.filter(e => e.date.slice(0, 7) < format(start, 'yyyy-MM')), e => signed(e));
    // Quanto saiu do seu bolso (guardado − retirado), sem o rendimento: a diferença para o saldo é o rendimento acumulado.
    let principal = sumMoney(sorted.filter(e => e.date.slice(0, 7) < format(start, 'yyyy-MM')), e => saved(e));
    const points: Array<{ key: string; label: string; monthDate: Date; net: number; yield: number; balance: number; principal: number }> = [];
    const n = differenceInCalendarMonths(end, start);
    const showYear = n > 11;
    for (let i = 0; i <= n; i++) {
      const d = addMonths(start, i);
      const key = format(d, 'yyyy-MM');
      const v = net.get(key) ?? 0;
      const y = yld.get(key) ?? 0;
      running += v + y;
      principal += v;
      points.push({
        key,
        label: format(d, showYear ? "MMM yy" : 'MMM', { locale: ptBR }),
        monthDate: d, net: v, yield: y,
        balance: round2(running),
        principal: round2(principal),
      });
    }
    const monthsSpan = sorted.length ? Math.max(1, differenceInCalendarMonths(today > lastEntry ? today : lastEntry, first) + 1) : 1;
    const totalSaved = sumMoney(sorted, e => saved(e));
    return { sorted, total, totalYield, points, average: totalSaved / monthsSpan, net, yld };
  }, [scoped, range, month]);

  const monthNet = data.net.get(monthKey) ?? 0;
  const monthYield = data.yld.get(monthKey) ?? 0;
  const monthEntries = data.sorted.filter(e => e.date.slice(0, 7) === monthKey).reverse();
  const monthDeposits = sumMoney(monthEntries.filter(e => e.kind === 'deposit'), e => e.amount);
  const monthWithdrawals = sumMoney(monthEntries.filter(e => e.kind === 'withdraw'), e => e.amount);
  const monthName = format(month, 'MMMM', { locale: ptBR });
  const chartMin = data.points.length * 44;
  const showBanks = banksReady;
  const filterBank = activeFilter !== 'all' && activeFilter !== 'none' ? bankById.get(activeFilter) : undefined;
  const newBankId = filterBank?.id ?? null;
  const filterPocket = activePocket !== 'all' && activePocket !== 'none' ? pocketById.get(activePocket) : undefined;
  const newPocketId = filterPocket?.id ?? null;
  const inBankTotal = sumMoney(inBank, e => signed(e));
  const hasDirect = (pocketBalances.get('none') ?? 0) !== 0 || inBank.some(e => !e.pocketId || !pocketById.has(e.pocketId));
  const scopeLabel = (activeFilter === 'all' ? '' : activeFilter === 'none' ? ' · sem banco' : ` · ${filterBank?.name ?? ''}`)
    + (filterPocket ? ` › ${filterPocket.name}` : activePocket === 'none' ? ' › direto no banco' : '');

  const chip = (active: boolean) => cn(
    "h-9 px-3.5 rounded-full text-xs font-medium flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors border",
    active ? "bg-primary text-white border-primary shadow-sm" : "bg-white/70 dark:bg-white/[0.06] text-slate-600 dark:text-[#D8D5F2] border-slate-200/70 dark:border-white/[0.15] hover:border-primary/50"
  );

  return (
    <div className="space-y-6">
      {/* Bancos: filtra tudo abaixo por um banco ou mostra todos juntos */}
      {showBanks ? (
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-hide -mx-6 px-6 lg:mx-0 lg:px-0 lg:flex-wrap">
          <button type="button" onClick={() => setBankFilter('all')} className={chip(activeFilter === 'all')}>Todos</button>
          {banks.map(b => (
            <button key={b.id} type="button" onClick={() => setBankFilter(b.id)} className={chip(activeFilter === b.id)}>
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: b.color }} />
              {b.name}
            </button>
          ))}
          {hasNoBank && banks.length > 0 && <button type="button" onClick={() => setBankFilter('none')} className={chip(activeFilter === 'none')}>Sem banco</button>}
          {filterBank && (
            <button type="button" onClick={() => onEditBank(filterBank)} className="w-9 h-9 rounded-full flex items-center justify-center text-slate-400 dark:text-[#B4B0D8] hover:text-primary hover:bg-slate-100 dark:hover:bg-[#3B3874] shrink-0" aria-label={`Editar ${filterBank.name}`} title="Editar banco">
              <Pencil size={14} />
            </button>
          )}
          <button type="button" onClick={onNewBank} className="h-9 px-3 rounded-full text-xs font-medium flex items-center gap-1.5 text-primary hover:bg-primary/10 whitespace-nowrap shrink-0">
            <Plus size={13} strokeWidth={3} /> Banco
          </button>
        </div>
      ) : (
        <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8] bg-card rounded-2xl px-4 py-3 shadow-soft">
          Para guardar em mais de um banco, rode o arquivo <strong className="font-medium">supabase/savings.sql</strong> no Supabase.
        </p>
      )}

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 lg:gap-4">
        <div className="bg-card rounded-[1.75rem] lg:rounded-[1.25rem] shadow-soft p-4 sm:p-5 min-w-0">
          <p className="text-xs truncate font-normal text-slate-400 dark:text-[#B4B0D8]">Total poupado{scopeLabel}</p>
          <p className={cn("text-xl sm:text-3xl font-heading font-medium tracking-tighter mt-1 tabular-nums whitespace-nowrap", data.total >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500 dark:text-rose-400")}>{brl(data.total)}</p>
          <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] mt-1">{scoped.length === 0 ? 'Nenhum registro ainda' : `Com ${brl(data.totalYield)} de rendimento`}</p>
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
          <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] mt-1">Sem contar o rendimento</p>
        </div>
      </div>

      {/* Quanto há em cada banco (só quando há mais de um lugar) */}
      {showBanks && activeFilter === 'all' && banks.length > 0 && (
        <div className="bg-card rounded-[1.75rem] lg:rounded-[1.25rem] shadow-soft p-2">
          {[...banks.map(b => ({ id: b.id, name: b.name, color: b.color })), ...(hasNoBank ? [{ id: 'none', name: 'Sem banco', color: '#9C93BE' }] : [])].map(b => {
            const v = balances.get(b.id) ?? 0;
            const share = data.total > 0 ? Math.max(0, Math.min(100, (v / data.total) * 100)) : 0;
            return (
              <button key={b.id} type="button" onClick={() => setBankFilter(b.id)} className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-[#3B3874] transition-colors">
                <span className="w-9 h-9 rounded-full flex items-center justify-center text-white shrink-0" style={{ backgroundColor: b.color }}><Landmark size={16} /></span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-slate-700 dark:text-[#EDEAF9] truncate">{b.name}</span>
                  <span className="block h-1.5 rounded-full bg-slate-100 dark:bg-[#46427F] mt-1.5 overflow-hidden"><span className="block h-full rounded-full" style={{ width: `${share}%`, backgroundColor: b.color }} /></span>
                </span>
                <span className="text-sm font-medium tabular-nums text-slate-800 dark:text-[#EDE9E3] shrink-0">{brl(v)}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Caixinhas do banco selecionado */}
      {showBanks && filterBank && pocketsReady && (
        <div className="bg-card rounded-[1.75rem] lg:rounded-[1.25rem] shadow-soft p-4 sm:p-5 space-y-3" aria-label={`Caixinhas de ${filterBank.name}`}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-800 dark:text-[#EDE9E3]">Caixinhas</p>
              <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] mt-0.5 truncate">
                {bankPockets.length === 0 ? `Separe o valor guardado em ${filterBank.name}` : `${bankPockets.length} em ${filterBank.name} · toque para filtrar`}
              </p>
            </div>
            <button type="button" onClick={() => onNewPocket?.(filterBank.id)} className="h-9 px-3.5 rounded-full bg-primary/10 text-primary text-xs font-medium flex items-center gap-1.5 shrink-0 active:scale-95 transition-transform">
              <Plus size={13} strokeWidth={3} /> Caixinha
            </button>
          </div>
          {bankPockets.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {[...bankPockets.map(p => ({ id: p.id, name: p.name, pocket: p as SavingsPocket | null })), ...(hasDirect ? [{ id: 'none', name: 'Direto no banco', pocket: null as SavingsPocket | null }] : [])].map(item => {
                const v = pocketBalances.get(item.id) ?? 0;
                const active = activePocket === item.id;
                const share = filterBank && inBankTotal > 0 ? Math.max(0, Math.min(100, (v / inBankTotal) * 100)) : 0;
                return (
                  <div key={item.id} className={cn("relative rounded-2xl border transition-colors", active ? "border-primary bg-primary/5" : "border-slate-200/70 dark:border-white/[0.15] hover:border-primary/50")}>
                    <button type="button" onClick={() => setPocketFilter(active ? 'all' : item.id)} aria-pressed={active} className="w-full text-left px-3.5 py-3 pr-11">
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: filterBank.color }} />
                        <span className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9] truncate">{item.name}</span>
                      </span>
                      <span className={cn("block text-base font-heading font-medium tracking-tighter tabular-nums mt-1", v < 0 ? "text-rose-500" : "text-slate-800 dark:text-[#EDE9E3]")}>{brl(v)}</span>
                      <span className="block h-1 rounded-full bg-slate-100 dark:bg-[#46427F] mt-2 overflow-hidden"><span className="block h-full rounded-full" style={{ width: `${share}%`, backgroundColor: filterBank.color }} /></span>
                    </button>
                    {item.pocket && (
                      <button type="button" onClick={() => onEditPocket?.(item.pocket!)} aria-label={`Editar ${item.name}`} title="Editar caixinha" className="absolute top-2 right-2 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 dark:text-[#B4B0D8] hover:text-primary hover:bg-slate-100 dark:hover:bg-[#3B3874]">
                        <Pencil size={13} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="bg-card rounded-[1.75rem] lg:rounded-[1.25rem] shadow-soft p-5 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 mb-3">
          <div>
            <p className="text-sm font-medium text-slate-800 dark:text-[#EDE9E3]">Evolução{scopeLabel}</p>
            <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] mt-0.5">
              {data.points.length > 0 && `${data.points[0].label} a ${data.points[data.points.length - 1].label}`}
            </p>
          </div>
          <div className="flex bg-slate-100 dark:bg-[#3B3874] p-1 rounded-full" role="group" aria-label="Período do gráfico">
            {([[6, '6 meses'], [12, '12 meses'], [0, 'Tudo']] as const).map(([k, l]) => (
              <button key={k} type="button" onClick={() => setRange(k)} aria-pressed={range === k} className={cn("h-7 px-3 rounded-full text-[11px] font-medium transition-all", range === k ? "bg-white dark:bg-[#4C4887] text-primary shadow-sm" : "text-slate-500 dark:text-[#B4B0D8]")}>{l}</button>
            ))}
          </div>
        </div>

        {/* Saldo acumulado: o total guardado ao longo do tempo e quanto dele saiu do seu bolso */}
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1 mb-2">
          <div>
            <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">Total acumulado</p>
            <p className="text-2xl font-heading font-medium tracking-tighter tabular-nums text-slate-800 dark:text-[#EDE9E3] whitespace-nowrap">{brl(data.points.length ? data.points[data.points.length - 1].balance : 0)}</p>
          </div>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] pb-1">
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-0.5 rounded bg-emerald-500" />Total (com rendimento)</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 border-t-2 border-dashed border-primary" />Do seu bolso</span>
          </p>
        </div>
        <div ref={evoTip.ref} {...evoTip.touchProps} className="h-[210px] select-none">
          <ResponsiveContainer key={evoTip.chartKey} width="100%" height="100%">
            <ComposedChart data={data.points} margin={{ top: 8, right: 4, left: 4, bottom: 0 }}>
              <defs>
                <linearGradient id="sv-evo" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#1EBE8C" stopOpacity={0.32} />
                  <stop offset="100%" stopColor="#1EBE8C" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <XAxis dataKey="key" tickFormatter={(k: string) => data.points.find(p => p.key === k)?.label ?? ''} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={28} tick={{ fontSize: 11, fontWeight: 500, fill: '#9C93BE' }} />
              <YAxis orientation="right" width={56} tickLine={false} axisLine={false} tick={{ fontSize: 10, fill: '#9C93BE' }} tickFormatter={brlShort} domain={[(min: number) => Math.min(0, min), (max: number) => Math.max(100, max)]} />
              <Tooltip cursor={{ stroke: '#8A7FF5', strokeOpacity: 0.35, strokeDasharray: '3 3' }} content={<SavingsTip />} />
              {data.points.some(p => p.key === monthKey) && <ReferenceLine x={monthKey} stroke="#8A7FF5" strokeOpacity={0.45} strokeDasharray="3 3" />}
              <Area type="monotone" dataKey="balance" stroke="#1EBE8C" strokeWidth={2.5} fill="url(#sv-evo)" dot={false} activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }} isAnimationActive={false} />
              <Line type="monotone" dataKey="principal" stroke="#8A7FF5" strokeWidth={2} strokeDasharray="5 4" dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} isAnimationActive={false} />
              {data.points.some(p => p.key === monthKey) && <ReferenceDot x={monthKey} y={data.points.find(p => p.key === monthKey)!.balance} r={5} fill="#1EBE8C" stroke="#fff" strokeWidth={2} ifOverflow="visible" />}
            </ComposedChart>
          </ResponsiveContainer>
        </div>

      </div>

      <SavingsHeatmap entries={scoped} month={month} onMonthChange={onMonthChange} />

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3 px-1">
          <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] tracking-widest">Registros de {monthName}</p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => onNew('yield', newBankId, newPocketId)} className="h-9 px-3.5 rounded-full bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs font-medium flex items-center gap-1.5 active:scale-95 transition-transform">
              <TrendingUp size={14} strokeWidth={2.5} /> Rendimento
            </button>
            <button type="button" onClick={() => onNew('deposit', newBankId, newPocketId)} className="h-9 px-4 rounded-full bg-primary text-white text-xs font-medium flex items-center gap-1.5 active:scale-95 transition-transform">
              <Plus size={14} strokeWidth={3} /> Registrar
            </button>
          </div>
        </div>
        {monthEntries.length === 0 ? (
          <div className="bg-card rounded-[1.75rem] lg:rounded-[1.25rem] shadow-soft p-8 text-center space-y-3">
            <div className="w-12 h-12 mx-auto rounded-full bg-primary/10 text-primary flex items-center justify-center"><PiggyBank size={22} /></div>
            <p className="text-sm font-normal text-slate-400 dark:text-[#B4B0D8]">Nenhum valor guardado em {monthName}{scopeLabel}.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {monthEntries.map(e => {
              const bank = e.bankId ? bankById.get(e.bankId) : undefined;
              const pocket = e.pocketId ? pocketById.get(e.pocketId) : undefined;
              return (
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
                    <span className="flex items-center gap-1.5 text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">
                      {format(parseISO(e.date), 'dd/MM/yyyy', { locale: ptBR })} · {e.kind === 'deposit' ? 'Guardado' : e.kind === 'yield' ? 'Rendimento' : 'Retirado'}
                      {bank && <><span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: bank.color }} /><span className="truncate">{bank.name}{pocket ? ` › ${pocket.name}` : ''}</span></>}
                    </span>
                    <span className="block text-base font-medium text-slate-800 dark:text-[#EDEAF9] tracking-tight truncate">{e.note || (e.kind === 'deposit' ? 'Poupança' : e.kind === 'yield' ? 'Rendimento' : 'Retirada da poupança')}</span>
                  </span>
                  <span className={cn("font-heading font-medium tracking-tighter whitespace-nowrap shrink-0", e.kind === 'withdraw' ? "text-rose-400" : e.kind === 'yield' ? "text-amber-500" : "text-emerald-500")}>
                    {e.kind === 'withdraw' ? '−' : '+'}{brl(e.amount)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** Card da Poupança na página inicial (computador): total, gráfico dos últimos meses e saldo por banco. */
export function SavingsSummaryCard({
  entries,
  banks,
  month,
  onOpen
}: {
  entries: SavingsEntry[];
  banks: SavingsBank[];
  month: Date;
  onOpen: () => void;
}) {
  const info = useMemo(() => {
    const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
    const total = sumMoney(sorted, e => signed(e));
    const key = format(month, 'yyyy-MM');
    const inMonth = sorted.filter(e => e.date.slice(0, 7) === key);
    const monthSaved = sumMoney(inMonth, e => saved(e));
    const monthYield = sumMoney(inMonth.filter(e => e.kind === 'yield'), e => e.amount);
    const end = startOfMonth(month);
    const points = Array.from({ length: 6 }).map((_, i) => {
      const d = subMonths(end, 5 - i);
      const k = format(d, 'yyyy-MM');
      const balance = sumMoney(sorted.filter(e => e.date.slice(0, 7) <= k), e => signed(e));
      return { label: format(d, 'MMM', { locale: ptBR }), balance: round2(balance) };
    });
    const byBank = new Map<string, number>();
    sorted.forEach(e => { if (e.bankId) byBank.set(e.bankId, (byBank.get(e.bankId) ?? 0) + signed(e)); });
    return { total, monthSaved, monthYield, points, byBank };
  }, [entries, month]);
  const miniTip = useTransientTooltip();
  // Folga acima e abaixo da linha: sem ela o ponto mais baixo encosta na borda e o traço fica cortado.
  const miniVals = info.points.map(p => p.balance);
  const miniPad = Math.max(1, (Math.max(...miniVals) - Math.min(...miniVals)) * 0.18, Math.abs(Math.max(...miniVals)) * 0.01);
  const bankRows = banks.map(b => ({ b, v: info.byBank.get(b.id) ?? 0 })).filter(r => r.v !== 0).sort((a, b) => b.v - a.v).slice(0, 3);

  return (
    <div className="bg-card rounded-[1.5rem] shadow-soft p-5 h-full">
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] tracking-tight flex items-center gap-2">
          <span className="w-6 h-6 rounded-full bg-primary/10 text-primary flex items-center justify-center"><PiggyBank size={13} /></span>
          Poupança
        </p>
        <button type="button" onClick={onOpen} className="text-xs font-medium text-primary hover:underline">Ver detalhes</button>
      </div>
      {entries.length === 0 ? (
        <button type="button" onClick={onOpen} className="w-full text-left rounded-2xl border-2 border-dashed border-slate-200 dark:border-[#57529A] p-4 text-sm font-normal text-slate-400 dark:text-[#B4B0D8] hover:border-primary hover:text-primary transition-colors">
          Registre o que você guarda para acompanhar a evolução aqui.
        </button>
      ) : (
        <>
          <p className="text-3xl font-heading font-medium tracking-tighter tabular-nums text-slate-800 dark:text-[#EDE9E3] whitespace-nowrap">{brl(info.total)}</p>
          <div ref={miniTip.ref} {...miniTip.touchProps} className="h-16 -mx-1 mt-2">
            <ResponsiveContainer key={miniTip.chartKey} width="100%" height="100%">
              <AreaChart data={info.points} margin={{ top: 6, right: 6, left: 6, bottom: 6 }}>
                <defs>
                  <linearGradient id="sv-mini" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#1EBE8C" stopOpacity={0.35} />
                    <stop offset="100%" stopColor="#1EBE8C" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <YAxis hide domain={[(min: number) => min - miniPad, (max: number) => max + miniPad]} />
                <Tooltip formatter={(v: number) => brl(v)} labelFormatter={(l) => String(l)} contentStyle={{ borderRadius: 10, border: 'none', boxShadow: '0 6px 18px rgba(60,50,120,0.18)', fontSize: 11 }} />
                <Area type="monotone" dataKey="balance" stroke="#1EBE8C" strokeWidth={2} fill="url(#sv-mini)" dot={false} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div className="flex justify-between text-[10px] font-normal text-slate-400 dark:text-[#B4B0D8] px-1 -mt-0.5">
            <span>{info.points[0].label}</span><span>{info.points[info.points.length - 1].label}</span>
          </div>
          <div className="grid grid-cols-2 gap-2 mt-3">
            <div className="rounded-xl bg-slate-50 dark:bg-[#3B3874] px-3 py-2">
              <p className="text-[10px] text-slate-400 dark:text-[#B4B0D8]">Guardado no mês</p>
              <p className={cn("text-sm font-medium tabular-nums", info.monthSaved > 0 ? "text-emerald-600 dark:text-emerald-400" : info.monthSaved < 0 ? "text-rose-500" : "text-slate-500 dark:text-[#C0BCE2]")}>{info.monthSaved > 0 ? '+' : ''}{brl(info.monthSaved)}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-[#3B3874] px-3 py-2">
              <p className="text-[10px] text-slate-400 dark:text-[#B4B0D8]">Rendimento no mês</p>
              <p className={cn("text-sm font-medium tabular-nums", info.monthYield > 0 ? "text-amber-600 dark:text-amber-400" : "text-slate-500 dark:text-[#C0BCE2]")}>{brl(info.monthYield)}</p>
            </div>
          </div>
          {bankRows.length > 0 && (
            <div className="mt-3 space-y-1.5">
              {bankRows.map(({ b, v }) => (
                <div key={b.id} className="flex items-center gap-2 text-xs">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: b.color }} />
                  <span className="flex-1 min-w-0 truncate text-slate-600 dark:text-[#D8D5F2]">{b.name}</span>
                  <span className="font-medium tabular-nums text-slate-700 dark:text-[#EDEAF9]">{brl(v)}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
