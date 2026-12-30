/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Plus,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  ArrowUpCircle,
  ArrowDownCircle,
  Calendar as CalendarIcon,
  CreditCard,
  CheckCircle2,
  CircleDashed,
  PieChart as PieChartIcon,
  LogOut,
  Settings,
  ChevronLeft,
  Wallet,
  MessageCircle,
  Mail,
  ArrowUpDown,
  Info,
  Users,
  Trash2,
  Download,
  LayoutDashboard,
  PanelLeftClose,
  Calculator,
  Table2,
  PanelLeftOpen,
  Database,
  Repeat,
  Eye,
  EyeOff,
  UserCheck,
  Palette,
  LogIn,
  Moon,
  Sun,
  Smartphone,
  KeyRound,
  AtSign,
  UserCog,
  Pencil,
  ArrowLeftRight,
  Minus,
  Home,
  Bell,
  ArrowUp,
  ArrowDown,
  Camera,
  Clock,
  Check,
  Search,
  X,
  Delete,
  Upload,
  FileDown,
  Undo2,
  Filter,
  ListChecks,
  Hourglass,
  PiggyBank
} from 'lucide-react';
import { motion, AnimatePresence, useMotionValue, useTransform } from 'motion/react';
import {
  Card as ShadcnCard,
  CardContent
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createPortal } from 'react-dom';
import { ImageCropper } from './ImageCropper';
import { useDragScroll } from './useDragScroll';
import { SegmentedDateInput } from './SegmentedDateInput';
import { PersonAvatar } from './PersonAvatar';
import { ExpenseSankey, groupCategories, type ExpenseFlow, type IncomeSource } from './ExpenseSankey';
import { SavingsView, SavingsSummaryCard, BANK_COLORS, type SavingsEntry, type SavingsBank, type SavingsPocket } from './SavingsView';
import { ChartTouchGuard } from './ChartTouchGuard';
import { CategoryCombobox, normalizeCategoryText } from './CategoryCombobox';
import { getPushSupport, getCurrentPushSubscription, subscribeToPush } from './push';
import * as offline from './offline';
import { Badge } from '@/components/ui/badge';
import { Calendar } from '@/components/ui/calendar';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogDescription
} from '@/components/ui/dialog';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  Tooltip,
  Legend,
  AreaChart,
  Area,
  Line,
  BarChart,
  Bar,
  ComposedChart,
  XAxis,
  YAxis,
  ReferenceLine,
} from 'recharts';
import { format, parseISO, startOfMonth, endOfMonth, isWithinInterval, addMonths, subMonths, isAfter, addDays, differenceInCalendarDays, differenceInMonths, isSameMonth, getDaysInMonth, startOfDay, formatDistanceToNowStrict, parse, isValid } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import Papa from 'papaparse';

import { toCents, round2, sumMoney, formatMoney, formatBRL, formatPercent, formatCompact } from './format';
import { Transaction, Card, TransactionType, RecurrenceType, Person, UserProfile, Category, PublicProfile, AppNotification, NotificationPrefKey, ValueChangeRequest } from './types';
import { mockCategories } from './mockData';
import { cn } from '@/lib/utils';
import { supabase, signInWithPassword, signUpWithPassword, resetPasswordForEmail, updatePassword, logout, OperationType, handleSupabaseError, translateAuthError } from './supabaseClient';
import * as api from './api';
import type { User } from '@supabase/supabase-js';

/**
 * Converte movimentações que OUTRA pessoa associou a mim no meu ponto de vista
 * (somente leitura, ids "shared-…"): o que ela diz que eu devo vira despesa
 * minha; o que ela paga pra mim vira receita minha. A receita de reembolso
 * vinculada é o registro principal — a despesa que a originou só entra quando
 * não há uma receita vinculada visível (dados antigos).
 */
function buildSharedMirrors(
  shared: Array<Transaction & { userId: string }>,
  myPeople: Array<{ id: string; userId: string }>,
  ownerNames: Record<string, string>,
  ownerPersonIds: Record<string, string>
): Transaction[] {
  const myIds = new Set(myPeople.map(p => p.id));
  const parentsWithChild = new Set<string>();
  shared.forEach(t => { if (t.linkedTransactionId) parentsWithChild.add(t.linkedTransactionId); });

  const mirrors: Transaction[] = [];
  shared.forEach(t => {
    const assignment = t.assignments?.find(a => myIds.has(a.personId));
    const isDirect = myIds.has(t.payerPayee);
    if (!assignment && !isDirect) return;
    if (!t.linkedToCard && parentsWithChild.has(t.id)) return;

    const share = assignment ? assignment.amount : t.amount;
    // Categoria que quem criou usou: na receita de reembolso vale a da despesa que a originou.
    const parent = t.linkedToCard && t.linkedTransactionId ? shared.find(x => x.id === t.linkedTransactionId) : undefined;
    const ownerCategory = (parent?.category ?? t.category) || null;
    const iReceive = t.type !== 'income' && (assignment?.owedByPerson ?? t.owedByPerson) === false;
    // Aparece no card da pessoa que criou (em Pessoas): o que ela diz que eu
    // devo vira "você deve"; o que ela deve a mim vira "te deve".
    const ownerPersonId = ownerPersonIds[t.userId];
    mirrors.push({
      id: `shared-${t.id}`,
      type: iReceive ? 'income' : 'expense',
      description: `${t.description} · ${ownerNames[t.userId] || 'Alguém'}`,
      amount: share,
      date: t.date,
      // A categoria final (a minha de mesmo nome, a que eu escolher ou "Outras") é definida ao carregar.
      category: 'Outras',
      sharedOwnerCategory: ownerCategory && ownerCategory !== 'Associado' ? ownerCategory : null,
      sharedKey: t.seriesId ?? t.linkedTransactionId ?? t.id,
      // Total da compra dividida (a despesa original), para pedir alteração do total.
      sharedTotal: (assignment ? t.amount : parent?.amount) ?? null,
      recurrence: 'none',
      installments: t.installments ?? null,
      // "Já paguei" avisado por mim conta como pago do meu lado, mesmo antes
      // de quem criou confirmar.
      status: t.status === 'actual' || t.sharedPaidAt ? 'actual' : 'planned',
      cardId: null,
      payerPayee: ownerPersonId || 'geral',
      assignments: [],
      linkedToCard: false,
      linkedTransactionId: null,
      seriesId: null,
      actualDate: t.actualDate ?? (t.sharedPaidAt ? t.sharedPaidAt.slice(0, 10) : null),
      owedByPerson: iReceive ? true : false,
      sharedPaidAt: t.sharedPaidAt ?? null
    });
  });
  return mirrors;
}

/** "Setembro de 2026": só a primeira letra maiúscula. */
const monthLabel = (date: Date) => {
  const label = format(date, "MMMM 'de' yyyy", { locale: ptBR });
  return label.charAt(0).toUpperCase() + label.slice(1);
};

/**
 * Centraliza o item `index` de um carrossel horizontal. A aba nova ainda está
 * montando (animação de troca de aba) quando isso é chamado, então tenta de
 * novo até o carrossel existir, e repete depois da animação para garantir.
 */
function scrollCarouselToIndex(getEl: () => HTMLDivElement | null, index: number) {
  if (index < 0) return () => {};
  let tries = 0;
  let timer: ReturnType<typeof setTimeout>;
  const center = () => {
    const el = getEl();
    const child = el?.children[index] as HTMLElement | undefined;
    if (!el || !child || el.clientWidth === 0) return false;
    const left = child.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft - (el.clientWidth - child.offsetWidth) / 2;
    el.scrollTo({ left, behavior: 'auto' });
    return true;
  };
  const tick = () => {
    if (center()) { timer = setTimeout(center, 350); return; }
    if (tries++ < 40) timer = setTimeout(tick, 50);
  };
  timer = setTimeout(tick, 30);
  return () => clearTimeout(timer);
}

// Currency Helpers
// Telefone brasileiro com código do país: +55 (XX) XXXXX-XXXX. O +55 é
// fixo; o usuário digita só DDD + número. Aceita valores antigos (só dígitos,
// com ou sem o 55 na frente).
const maskPhone = (value: string) => {
  let d = value.replace(/\D/g, '');
  if (value.trim().startsWith('+')) d = d.slice(2);
  else if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  d = d.slice(0, 11);
  if (d.length === 0) return '';
  if (d.length <= 2) return `+55 (${d}`;
  if (d.length <= 6) return `+55 (${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `+55 (${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `+55 (${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
};

/** Só dígitos, sempre com o código do país (para o link do WhatsApp). */
const phoneToWhatsapp = (phone?: string) => {
  const d = (phone || '').replace(/\D/g, '');
  if (!d) return '';
  return d.startsWith('55') && d.length >= 12 ? d : `55${d}`;
};

const maskCurrency = (value: string) => {
  const cleanValue = value.replace(/\D/g, '');
  if (!cleanValue) return '0,00';
  const cents = parseInt(cleanValue, 10);
  return formatMoney(cents / 100);
};

const maskPercentage = (value: string) => {
  const cleanValue = value.replace(/\D/g, '');
  if (!cleanValue) return '0,00';
  const cents = parseInt(cleanValue, 10);
  return formatMoney(cents / 100);
};

const parseCurrency = (value: string) => {
  if (!value) return 0;
  return parseFloat(value.replace(/\./g, '').replace(',', '.'));
};

/**
 * Estorno no cartão: um lançamento de cartão com a categoria reservada "Estorno".
 * Ele cai na fatura pela data, como uma compra, mas o valor é ABATIDO da fatura.
 */
/**
 * Poupança: guardada na mesma tabela de lançamentos, com a categoria reservada abaixo
 * (depósito = receita, retirada = despesa, sempre "paga"). Ao carregar, esses registros
 * saem da lista de lançamentos, então não entram em receitas, despesas nem saldos.
 */
const SAVINGS_CATEGORY = '__poupanca';
const isSavingsRow = (t: Pick<Transaction, 'category'>) => t.category === SAVINGS_CATEGORY;
const toSavingsEntry = (t: Transaction): SavingsEntry => ({
  id: t.id,
  kind: t.type === 'expense' ? 'withdraw' : 'deposit',
  amount: t.amount,
  date: t.date,
  note: t.description === 'Poupança' || t.description === 'Retirada da poupança' ? '' : t.description
});
/**
 * Categoria de uma movimentação que outra pessoa associou a mim: a que eu escolhi (por série),
 * senão a minha categoria de mesmo nome (ignorando acento/maiúscula), senão "Outras".
 */
const resolveSharedCategory = (t: Pick<Transaction, 'sharedKey' | 'sharedOwnerCategory'>, cats: Category[], chosen: Record<string, string>): string => {
  const pick = t.sharedKey ? chosen[t.sharedKey] : undefined;
  if (pick) return pick;
  const owner = t.sharedOwnerCategory;
  if (owner) {
    const match = cats.find(c => normalizeText(c.name) === normalizeText(owner));
    if (match) return match.name;
  }
  return 'Outras';
};
const TEMP_PREFIX = 'temp:';
const REFUND_CATEGORY = 'Estorno';
const isCardRefund = (t: Pick<Transaction, 'type' | 'category'>) => t.type === 'card_purchase' && t.category === REFUND_CATEGORY;
/** Valor com que o lançamento entra na fatura/gastos: negativo se for estorno. */
const billAmount = (t: Transaction) => (isCardRefund(t) ? -t.amount : t.amount);
/** Compra no cartão que já foi paga por fora (antecipada): não faz parte do que falta pagar na fatura. */
const isPrepaidPurchase = (t: Pick<Transaction, 'type' | 'status' | 'category'>) => t.type === 'card_purchase' && t.status === 'actual' && !isCardRefund(t);

/** Pagamento parcial da fatura: valor abatido antes de quitar. Não marca a fatura como paga. */
const PARTIAL_BILL_LABEL = 'Pagamento parcial';
const isPartialBillPayment = (t: Pick<Transaction, 'type' | 'category' | 'description'>) =>
  t.type === 'expense' && (t.category === 'Fatura Cartão' || t.category === 'Fatura cartão') && t.description.startsWith(PARTIAL_BILL_LABEL);

/** Quanto de uma compra outras pessoas me devem (a parte delas), pelas associações ou pela pessoa única do lançamento. */
const othersShareOf = (t: Transaction): number => {
  if (t.type === 'income' || isCardRefund(t)) return 0;
  const list = t.assignments && t.assignments.length > 0
    ? t.assignments
    : (t.payerPayee && t.payerPayee !== 'geral' && t.payerPayee !== 'multi' ? [{ personId: t.payerPayee, amount: t.amount, owedByPerson: t.owedByPerson }] : []);
  const owed = sumMoney(list.filter(a => (a.owedByPerson ?? t.owedByPerson) !== false), a => a.amount);
  return Math.min(t.amount, Math.max(0, owed));
};
/** Só a minha parte de uma compra no cartão (estornos contam inteiros). */
const myBillAmount = (t: Transaction) => (isCardRefund(t) ? -t.amount : round2(t.amount - othersShareOf(t)));

// Nth business day (Mon-Fri) of a given month — does not account for holidays.
const getNthBusinessDay = (year: number, monthIndex: number, n: number): Date => {
  let date = new Date(year, monthIndex, 1);
  let count = 0;
  while (count < n) {
    const dow = date.getDay();
    if (dow !== 0 && dow !== 6) {
      count++;
      if (count === n) return date;
    }
    date = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  }
  return date;
};

const nextMonthChargeDate = (txDate?: string): string => {
  const base = txDate ? parseISO(txDate) : new Date();
  const d = getNthBusinessDay(base.getFullYear(), base.getMonth() + 1, 5);
  return format(d, 'yyyy-MM-dd');
};

const months = [
  { value: '01', label: 'Janeiro' },
  { value: '02', label: 'Fevereiro' },
  { value: '03', label: 'Março' },
  { value: '04', label: 'Abril' },
  { value: '05', label: 'Maio' },
  { value: '06', label: 'Junho' },
  { value: '07', label: 'Julho' },
  { value: '08', label: 'Agosto' },
  { value: '09', label: 'Setembro' },
  { value: '10', label: 'Outubro' },
  { value: '11', label: 'Novembro' },
  { value: '12', label: 'Dezembro' },
];

const currentYear = new Date().getFullYear();
const years = Array.from({ length: 4 }, (_, i) => ({
  value: String(currentYear + i),
  label: String(currentYear + i),
}));
// Faixa mais ampla (passado e futuro) para o navegador de meses, que precisa
// alcançar lançamentos de anos anteriores — diferente de `years`, usado só
// para datas-limite de recorrência (sempre no futuro).
const monthPickerYears = Array.from({ length: 9 }, (_, i) => ({
  value: String(currentYear - 6 + i),
  label: String(currentYear - 6 + i),
}));

const DEFAULT_CATEGORY_ICON = '🏷️';
const CATEGORY_EMOJIS = [
  '🏷️','🍔','🍕','🍟','🌮','🍣','🥗','🍎','🥖','☕','🍺','🍷','🛒','🥩','🍰','🍫',
  '🏠','🛋️','💡','🚿','🔧','🧹','📶','📱','💻','🖥️','🎮','🎧','📺','🎬','🎵','🎟️',
  '🚗','⛽','🚌','🚇','🚕','✈️','🏖️','🧳','🏨','🚲','🛵','🅿️','🛞','🚢','🗺️','⛰️',
  '💊','🏥','🦷','🩺','🧘','🏋️','⚽','🏊','💇','💅','🧴','👕','👗','👟','👜','🕶️',
  '📚','🎓','✏️','🎒','👶','🍼','🧸','🐶','🐱','🐾','🌱','🌳','🎁','🎉','💐','💍',
  '💰','💵','💳','🏦','📈','📉','🧾','🪙','💼','🤝','📊','🧮','🏢','🛠️','📦','🚚',
  '📄','🧑‍💼','⚖️','🔒','🛡️','📞','📮','⛪','🙏','❤️','⭐','🔥','🎯','🧩','🎨','🌎'
];

const CARD_COLOR_PRESETS = [
  '#8A7FF5', '#37D6A3', '#FDB8D7', '#FF6F61',
  '#FFC168', '#6FA8FF', '#B6ADFF', '#5FC9A8',
  '#F797C0', '#FF9D91', '#B4B0D8', '#4B4570',
];

/** Cor do card da pessoa: a escolhida por ela ou, se não houver, uma derivada do id. */
function getPersonColor(person: Person): string {
  if (person.color) return person.color;
  const personId = person.id;
  let hash = 0;
  for (let i = 0; i < personId.length; i++) hash = (hash * 31 + personId.charCodeAt(i)) >>> 0;
  return CARD_COLOR_PRESETS[hash % CARD_COLOR_PRESETS.length];
}

/**
 * Erros do Supabase (PostgrestError) são objetos simples com `.message`, não
 * instâncias de `Error` — `String(err)` neles vira "[object Object]". Extrai
 * a mensagem de forma robusta para os dois casos.
 */
function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object') {
    const anyErr = err as Record<string, unknown>;
    if (typeof anyErr.message === 'string' && anyErr.message) return anyErr.message;
    try { return JSON.stringify(err); } catch { /* fall through */ }
  }
  return String(err);
}

/** Ícone de cartão do app (retângulo com tarja), na cor do cartão. */
function CardGlyph({ color, className }: { color?: string; className?: string }) {
  return (
    <svg width="15" height="11" viewBox="0 0 15 11" aria-hidden="true" className={cn("shrink-0", className)}>
      <rect width="15" height="11" rx="2.5" fill={color || '#94A3B8'} />
      <rect y="3" width="15" height="2" fill="#fff" fillOpacity="0.6" />
    </svg>
  );
}

function DateField({
  value,
  onChange,
  className
}: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
  placeholder?: string;
}) {
  // Mesmo campo do lançamento em lote: dia, mês e ano em partes (←/→ trocam de parte, ↑/↓ ajustam).
  return (
    <SegmentedDateInput
      value={value}
      // Só avisa quando a data está completa e válida (parcial não zera o valor).
      onChange={(iso) => { if (iso) onChange(iso); }}
      className={cn(
        "h-11 rounded-lg border-none bg-slate-50 dark:bg-[#3B3874] focus-within:bg-white dark:focus-within:bg-[#312E68] font-normal text-sm pl-4 pr-2 w-full transition-all",
        className
      )}
      inputClassName="bg-transparent outline-none text-sm font-normal text-slate-700 dark:text-[#EDEAF9]"
    />
  );
}

/**
 * Calcula uma expressão simples (+ − × ÷, parênteses, vírgula decimal) sem usar
 * eval. Devolve null se a expressão estiver incompleta ou inválida.
 */
function evaluateExpression(input: string): number | null {
  let src = input.replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  if (!src) return null;
  // "1.234,56" → milhar com ponto e decimal com vírgula; sem vírgula, o ponto é decimal.
  src = src.includes(',') ? src.replace(/\./g, '').replace(/,/g, '.') : src;
  if (!/^[\d+\-*/().]+$/.test(src)) return null;
  let i = 0;
  const peek = () => src[i];
  const parseNumber = (): number | null => {
    const m = src.slice(i).match(/^\d*\.?\d+|^\d+\.?/);
    if (!m) return null;
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const parseFactor = (): number | null => {
    if (peek() === '-') { i++; const v = parseFactor(); return v === null ? null : -v; }
    if (peek() === '+') { i++; return parseFactor(); }
    if (peek() === '(') {
      i++;
      const v = parseExpr();
      if (v === null || peek() !== ')') return null;
      i++;
      return v;
    }
    return parseNumber();
  };
  const parseTerm = (): number | null => {
    let left = parseFactor();
    if (left === null) return null;
    while (peek() === '*' || peek() === '/') {
      const op = src[i++];
      const right = parseFactor();
      if (right === null) return null;
      if (op === '/' && right === 0) return null;
      left = op === '*' ? left * right : left / right;
    }
    return left;
  };
  function parseExpr(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    while (peek() === '+' || peek() === '-') {
      const op = src[i++];
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }
  const result = parseExpr();
  if (result === null || i !== src.length || !isFinite(result)) return null;
  return round2(result);
}

/** Calculadora para os campos de valor: botão (ou a tecla "=" no campo) abre; "Usar valor" preenche o campo. */
function AmountCalculator({
  open,
  onOpenChange,
  initial,
  onApply,
  triggerClassName,
  triggerVariant = 'icon',
  side = 'bottom',
  align = 'end'
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial?: number;
  onApply: (value: number) => void;
  triggerClassName?: string;
  /** 'key': tecla alta, no estilo das teclas de operação (usado no teclado do celular). */
  triggerVariant?: 'icon' | 'key';
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
}) {
  const [expr, setExpr] = useState('');
  const isMobile = typeof window !== 'undefined' && !window.matchMedia('(min-width: 768px)').matches;
  useEffect(() => {
    if (open) setExpr(initial && initial > 0 ? String(initial).replace('.', ',') : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const result = evaluateExpression(expr);
  const valid = result !== null && result > 0;
  const brl = formatMoney;
  const apply = () => {
    if (!valid || result === null) return;
    onApply(Math.abs(result));
    onOpenChange(false);
  };
  // Mostra os símbolos de conta de verdade (× ÷ −) mesmo se digitar * / -.
  const prettify = (v: string) => v.replace(/[^\d+\-*/().,×÷−\s]/g, '').replace(/\*/g, '×').replace(/\//g, '÷').replace(/-/g, '−');
  const append = (k: string) => setExpr(prev => prev + k);
  const keys = ['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '0', ',', '(', ')'];
  const keyClass = (k: string, big: boolean) => cn(
    "font-medium active:scale-95 transition-all",
    big ? "h-14 text-xl rounded-xl" : "h-10 text-base rounded-lg",
    /[÷×−+]/.test(k) ? "bg-primary/10 text-primary" : /[(),]/.test(k) ? "bg-slate-100 dark:bg-[#3B3874] text-slate-600 dark:text-[#D8D5F2]" : "bg-white dark:bg-[#312E68] text-slate-700 dark:text-[#EDEAF9] shadow-sm"
  );

  const body = (big: boolean) => (
    <div className={cn("flex flex-col gap-3", big && "flex-1 min-h-0")}>
      <div className={cn("bg-white dark:bg-[#312E68] px-4 py-3 shadow-sm", big ? "rounded-lg" : "rounded-lg")}>
        <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">Conta</p>
        <input
          autoFocus={!big}
          value={expr}
          onChange={(e) => setExpr(prettify(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); apply(); }
            else if (e.key === 'Escape') { e.stopPropagation(); onOpenChange(false); }
          }}
          placeholder="120 + 35,90 × 2"
          className={cn("w-full bg-transparent outline-none text-right font-medium text-slate-700 dark:text-[#EDEAF9] placeholder:text-slate-300 dark:placeholder:text-[#8985B8]", big ? "text-2xl" : "text-lg")}
          inputMode={big ? 'none' : 'decimal'}
          readOnly={big}
          aria-label="Conta"
        />
        <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-slate-100 dark:border-white/[0.15] pt-2">
          <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">Resultado</p>
          {result === null && expr.trim() ? (
            <p className="text-[11px] font-normal text-slate-300 dark:text-[#8985B8]">incompleta</p>
          ) : (
            <p className={cn("font-heading font-medium tracking-tight tabular-nums", big ? "text-4xl" : "text-2xl", result === null ? "text-slate-300 dark:text-[#8985B8]" : "text-slate-800 dark:text-[#EDE9E3]")}>
              {result === null ? 'R$ 0,00' : `R$ ${brl(result)}`}
            </p>
          )}
        </div>
      </div>
      <div className={cn("grid grid-cols-4", big ? "gap-2.5 flex-1 content-center" : "gap-1.5")}>
        <button type="button" onClick={() => setExpr('')} className={cn("font-medium bg-rose-50 dark:bg-rose-500/10 text-rose-500 dark:text-rose-400 active:scale-95 transition-all", big ? "h-14 text-base rounded-xl" : "h-10 text-sm rounded-lg")}>C</button>
        <button type="button" onClick={() => append('(')} className={keyClass('(', big)}>(</button>
        <button type="button" onClick={() => append(')')} className={keyClass(')', big)}>)</button>
        <button type="button" onClick={() => append('÷')} className={keyClass('÷', big)}>÷</button>
        {['7', '8', '9'].map(k => <button key={k} type="button" onClick={() => append(k)} className={keyClass(k, big)}>{k}</button>)}
        <button type="button" onClick={() => append('×')} className={keyClass('×', big)}>×</button>
        {['4', '5', '6'].map(k => <button key={k} type="button" onClick={() => append(k)} className={keyClass(k, big)}>{k}</button>)}
        <button type="button" onClick={() => append('−')} className={keyClass('−', big)}>−</button>
        {['1', '2', '3'].map(k => <button key={k} type="button" onClick={() => append(k)} className={keyClass(k, big)}>{k}</button>)}
        <button type="button" onClick={() => append('+')} className={keyClass('+', big)}>+</button>
        <button type="button" onClick={() => append('0')} className={cn(keyClass('0', big), "col-span-2")}>0</button>
        <button type="button" onClick={() => append(',')} className={keyClass(',', big)}>,</button>
        <button type="button" onClick={() => setExpr(prev => prev.slice(0, -1))} className={cn("bg-white dark:bg-[#312E68] text-slate-500 dark:text-[#D8D5F2] shadow-sm flex items-center justify-center active:scale-95 transition-all", big ? "h-14 rounded-xl" : "h-10 rounded-lg")} aria-label="Apagar último caractere" title="Apagar">
          <Delete size={big ? 24 : 20} strokeWidth={2.2} />
        </button>
      </div>
      <div className="flex gap-2">
        {big && (
          <button type="button" onClick={() => onOpenChange(false)} className="h-14 px-6 rounded-full bg-white dark:bg-[#312E68] text-slate-600 dark:text-[#D8D5F2] shadow-sm text-base font-medium active:scale-95 transition-all">
            Sair
          </button>
        )}
        <button
          type="button"
          disabled={!valid}
          onClick={apply}
          className={cn("flex-1 rounded-full bg-primary text-white font-medium disabled:opacity-40 active:scale-95 transition-all", big ? "h-14 text-base" : "h-11 text-sm")}
        >
          {valid && result !== null ? `Usar R$ ${brl(result)}` : 'Usar valor'}
        </button>
      </div>
    </div>
  );

  const trigger = (
    <button
      type="button"
      onClick={isMobile ? () => onOpenChange(true) : undefined}
      className={cn(
        triggerVariant === 'key'
          ? "h-16 w-16 rounded-2xl bg-primary/10 text-primary flex items-center justify-center active:scale-95 transition-all"
          : "w-9 h-9 rounded-full text-slate-400 dark:text-[#B4B0D8] hover:text-primary hover:bg-primary/10 flex items-center justify-center transition-colors shrink-0",
        triggerClassName
      )}
      aria-label="Calculadora"
      title="Calculadora (tecla =)"
    >
      <Calculator size={triggerVariant === 'key' ? 22 : 18} />
    </button>
  );

  // Celular: tela cheia, como um modal. Computador: janelinha ao lado do campo.
  if (isMobile) {
    return (
      <>
        {trigger}
        <Dialog open={open} onOpenChange={onOpenChange}>
          <DialogContent showCloseButton={false} className="max-w-none sm:max-w-none w-full h-[100dvh] top-0 bottom-0 left-0 right-0 sm:top-0 sm:bottom-0 sm:left-0 sm:right-0 sm:translate-x-0 rounded-none sm:rounded-none border-none shadow-none p-0 overflow-hidden flex flex-col bg-[#F6F4FD] dark:bg-[#252257] z-[90]">
            <DialogHeader className="sr-only">
              <DialogTitle>Calculadora</DialogTitle>
              <DialogDescription>Faça uma conta e use o resultado como valor</DialogDescription>
            </DialogHeader>
            <div className="flex items-center justify-between px-5 pt-5 pb-3 shrink-0">
              <h2 className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Calculadora</h2>
            </div>
            <div className="flex-1 min-h-0 flex flex-col px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
              {body(true)}
            </div>
          </DialogContent>
        </Dialog>
      </>
    );
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger render={trigger} />
      <PopoverContent side={side} align={align} sideOffset={8} className="w-72 p-3.5 gap-3 rounded-2xl border-none shadow-deep bg-[#F6F4FD] dark:bg-[#252257] ring-1 ring-slate-200/70 dark:ring-white/[0.15] z-[90]">
        {body(false)}
      </PopoverContent>
    </Popover>
  );
}

/**
 * Ordenar: um botão só ("Data ↓") que abre as quatro opções. Serve para
 * Movimentações, fatura do cartão e Pessoas.
 */
function SortMenu({ by, dir, onChange, dateLabel = 'Data' }: { by: 'date' | 'amount'; dir: 'desc' | 'asc'; onChange: (by: 'date' | 'amount', dir: 'desc' | 'asc') => void; dateLabel?: string }) {
  const [open, setOpen] = useState(false);
  const options: Array<[('date' | 'amount'), ('desc' | 'asc'), string]> = [
    ['date', 'desc', `${dateLabel} · mais recente primeiro`],
    ['date', 'asc', `${dateLabel} · mais antiga primeiro`],
    ['amount', 'desc', 'Valor · maior primeiro'],
    ['amount', 'asc', 'Valor · menor primeiro']
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="h-10 px-3 sm:pl-3.5 rounded-full bg-slate-100 dark:bg-[#3B3874] text-slate-600 dark:text-[#D8D5F2] hover:text-primary text-xs font-medium flex items-center gap-1.5 transition-colors shrink-0"
            aria-label="Ordenar"
            title="Ordenar"
          >
            <ArrowUpDown size={14} />
            <span className="hidden sm:inline">{by === 'date' ? dateLabel : 'Valor'}</span>
            {dir === 'desc' ? <ArrowDown size={13} strokeWidth={2.5} className="text-primary" /> : <ArrowUp size={13} strokeWidth={2.5} className="text-primary" />}
          </button>
        }
      />
      <PopoverContent side="bottom" align="end" sideOffset={8} className="w-[19rem] p-1.5 gap-0.5 rounded-xl border-none shadow-deep bg-white dark:bg-[#312E68] ring-1 ring-slate-200/70 dark:ring-white/[0.15] z-[80]">
        {options.map(([k, d, label]) => {
          const active = by === k && dir === d;
          return (
            <button
              key={`${k}-${d}`}
              type="button"
              onClick={() => { onChange(k, d); setOpen(false); }}
              className={cn("w-full h-10 rounded-lg px-3 flex items-center justify-between gap-2 text-left text-[13px] whitespace-nowrap transition-colors", active ? "bg-primary/10 text-primary font-medium" : "text-slate-600 dark:text-[#D8D5F2] hover:bg-slate-50 dark:hover:bg-[#3B3874]")}
            >
              {label}
              {active && <Check size={14} strokeWidth={3} />}
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}

/** Botão discreto para entrar/sair do modo de seleção (apagar vários). */
function SelectToggle({ active, onClick }: { active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={active ? 'Cancelar seleção' : 'Selecionar vários'}
      title={active ? 'Cancelar seleção' : 'Selecionar vários'}
      className={cn("hidden md:flex w-10 h-10 rounded-full items-center justify-center transition-colors shrink-0", active ? "bg-primary/15 text-primary" : "text-slate-400 dark:text-[#B4B0D8] hover:bg-slate-100 dark:hover:bg-[#3B3874] hover:text-primary")}
    >
      <ListChecks size={17} />
    </button>
  );
}

/** Texto sem acentos e em minúsculas — buscas não podem depender de acentuação. */
const normalizeText = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const matchesQuery = (query: string, ...fields: Array<string | number | undefined | null>) => {
  const q = normalizeText(query.trim()).replace(/^r\$\s*/, '');
  if (!q) return true;
  return fields.some(f => {
    if (f === undefined || f === null) return false;
    if (typeof f === 'number') {
      // Valor da compra: aceita "45", "45,5", "45.50", "1.234,56" ou "1234".
      const br = formatMoney(f);
      const forms = [br, br.replace(/\./g, ''), f.toFixed(2), String(f), String(f).replace('.', ',')];
      return forms.some(x => x.includes(q) || x.includes(q.replace('.', ',')));
    }
    return normalizeText(f).includes(q);
  });
};

/** Tamanho do valor para caber no card sem cortar os centavos ("R$ 12.345,67" → fonte menor). */
const moneyFit = (int: string, dec: string) => {
  const n = `R$ ${int},${dec}`.length;
  return n <= 10 ? 'text-2xl' : n <= 12 ? 'text-xl' : n <= 13 ? 'text-lg' : 'text-base';
};

/** Divisão entre dias nas listas (ex.: "Seg, 30 de nov" e uma linha). */
function DayDivider({ date, first }: { date: string; first?: boolean }) {
  return (
    <div className={cn("flex items-center gap-3 px-2", !first && "pt-3")}>
      <span className="text-[11px] font-medium text-slate-400 dark:text-[#B4B0D8] inline-block first-letter:uppercase whitespace-nowrap">
        {format(parseISO(date), "EEE, dd 'de' MMM", { locale: ptBR })}
      </span>
      <span className="h-px flex-1 bg-slate-200/70 dark:bg-white/[0.15]" />
    </div>
  );
}

function SearchBar({ value, onChange, placeholder, className }: { value: string; onChange: (v: string) => void; placeholder: string; className?: string }) {
  return (
    <div className={cn("relative", className)}>
      <Search size={16} strokeWidth={2.5} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-300 dark:text-[#9C98C8]" />
      <Input
        placeholder={placeholder}
        className="h-11 rounded-full border-none bg-slate-50 dark:bg-[#3B3874] font-normal text-sm pl-11 pr-11 shadow-sm"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          className="absolute right-3 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full flex items-center justify-center text-slate-400 dark:text-[#B4B0D8] hover:text-slate-600 dark:hover:text-[#D8D5F2]"
          aria-label="Limpar busca"
        >
          <X size={14} strokeWidth={2.5} />
        </button>
      )}
    </div>
  );
}

function ToggleSwitch({ checked, onChange, small = false, label }: { checked: boolean; onChange: (value: boolean) => void; small?: boolean; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn("rounded-full transition-colors relative shrink-0", small ? "w-8 h-[18px]" : "w-12 h-7", checked ? "bg-primary" : "bg-slate-200 dark:bg-[#57529A]")}
    >
      <span className={cn("absolute rounded-full bg-white shadow-sm transition-transform", small ? "top-[3px] left-[3px] w-3 h-3" : "top-1 left-1 w-5 h-5", checked && (small ? "translate-x-3.5" : "translate-x-5"))} />
    </button>
  );
}

function AccountRow({
  icon,
  title,
  description,
  onClick,
  danger,
  right,
  disabled
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  onClick?: () => void;
  danger?: boolean;
  right?: React.ReactNode;
  disabled?: boolean;
}) {
  const content = (
    <>
      <div className={cn("w-11 h-11 rounded-xl flex items-center justify-center shrink-0", danger ? "bg-rose-50 dark:bg-rose-500/15 text-rose-400" : "bg-primary/10 text-primary")}>
        {icon}
      </div>
      <div className="flex-1 min-w-0">
        <p className={cn("font-medium text-sm", danger ? "text-rose-500" : "text-slate-800 dark:text-[#EDE9E3]")}>{title}</p>
        {description && (
          <p className={cn("text-[11px] font-normal mt-0.5 leading-relaxed", danger ? "text-rose-400/70" : "text-slate-400 dark:text-[#B4B0D8]")}>{description}</p>
        )}
      </div>
      {right !== undefined ? right : (onClick && !disabled && <ChevronRight size={16} className="text-slate-300 dark:text-[#9C98C8] shrink-0" />)}
    </>
  );

  // Quando `right` traz seu próprio elemento interativo (ex: ToggleSwitch), a
  // linha não pode ser um <button> — um <button> dentro de outro é HTML inválido
  // e quebra a hidratação.
  if (right !== undefined) {
    return (
      <div className="w-full flex items-center gap-4 p-5 text-left">
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "w-full flex items-center gap-4 p-5 text-left transition-colors",
        disabled ? "opacity-50 cursor-default" : "hover:bg-slate-50 dark:hover:bg-[#3B3874]"
      )}
    >
      {content}
    </button>
  );
}

const SHORTCUTS: Array<[string, string]> = [
  ['Alt 1', 'Resumo'],
  ['Alt 2', 'Movimentações'],
  ['Alt 3', 'Cartões'],
  ['Alt 4', 'Pessoas'],
  ['Alt 5', 'Poupança'],
  ['Ctrl D', 'Adicionar despesa'],
  ['Ctrl L', 'Lançar em lote'],
  ['Ctrl K  ou  /', 'Buscar'],
  ['Alt N', 'Notificações'],
  ['Ctrl B', 'Recolher o menu'],
  ['Ctrl ← →', 'Mês anterior / próximo']
];

function AccountSection({ label, children, className }: { label?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("space-y-3", className)}>
      {label && <p className="text-[10px] font-medium tracking-widest text-slate-400 dark:text-[#B4B0D8] ml-1">{label}</p>}
      <div className="bg-white dark:bg-[#312E68] rounded-2xl shadow-soft divide-y divide-slate-100 dark:divide-[#4C4887] overflow-hidden">
        {children}
      </div>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [darkMode, setDarkMode] = useState(() => {
    const saved = localStorage.getItem('darkMode');
    if (saved !== null) return saved === 'true';
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('darkMode', String(darkMode));
    // Mantém a cor da barra de status do PWA/navegador igual ao fundo do app,
    // já que o modo escuro aqui é uma preferência manual (não só do SO).
    document.querySelectorAll('meta[name="theme-color"]').forEach(meta => {
      meta.setAttribute('content', darkMode ? '#252257' : '#F6F4FD');
    });
  }, [darkMode]);

  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [isStandalone, setIsStandalone] = useState(() => {
    if (typeof window === 'undefined') return false;
    return ['standalone', 'fullscreen', 'minimal-ui'].some(m => window.matchMedia(`(display-mode: ${m})`).matches) || (window.navigator as any).standalone === true;
  });
  const [isIOSDevice, setIsIOSDevice] = useState(false);
  // Aviso "instale o app" no celular: aparece em toda abertura pelo navegador
  // (fechar vale só até recarregar a página).
  const [installBannerHidden, setInstallBannerHidden] = useState(false);
  const isPhoneBrowser = typeof window !== 'undefined' &&
    (/android|iphone|ipod|mobile/i.test(window.navigator.userAgent) || (window.matchMedia('(pointer: coarse)').matches && window.innerWidth < 768));
  const [showIOSInstallHelp, setShowIOSInstallHelp] = useState(false);

  useEffect(() => {
    setIsStandalone(['standalone', 'fullscreen', 'minimal-ui'].some(m => window.matchMedia(`(display-mode: ${m})`).matches) || (window.navigator as any).standalone === true);
    setIsIOSDevice(/iphone|ipad|ipod/i.test(window.navigator.userAgent));

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setIsStandalone(true);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleInstallApp = async () => {
    if (installPrompt) {
      installPrompt.prompt();
      await installPrompt.userChoice;
      setInstallPrompt(null);
    } else if (isIOSDevice) {
      setShowIOSInstallHelp(true);
    } else {
      showAlert('Instalação não disponível', 'Seu navegador não oferece instalação direta. No menu do navegador, procure por "Instalar aplicativo" ou "Adicionar à tela inicial".');
    }
  };

  const [transactions, setTransactions] = useState<Transaction[]>([]);
  // Poupança: tabela própria ("savings"). Enquanto o SQL não foi rodado (modo 'legacy'),
  // os registros ficam na tabela de lançamentos, com categoria reservada.
  const [savingsMode, setSavingsMode] = useState<'table' | 'legacy'>('table');
  const [savingsTable, setSavingsTable] = useState<SavingsEntry[]>([]);
  const [savingsBanks, setSavingsBanks] = useState<SavingsBank[]>([]);
  const [savingsPockets, setSavingsPockets] = useState<SavingsPocket[]>([]);
  const [pocketsReady, setPocketsReady] = useState(false);
  const [banksReady, setBanksReady] = useState(true);
  const [savingsRows, setSavingsRows] = useState<Transaction[]>([]);
  const savingsEntries = useMemo(() => (savingsMode === 'table' ? savingsTable : savingsRows.map(toSavingsEntry)), [savingsMode, savingsTable, savingsRows]);
  const [cards, setCards] = useState<Card[]>([]);
  const [dbPeople, setPeople] = useState<Person[]>([]);
  // Pessoa temporária: só o nome, guardado dentro dos próprios lançamentos (id "temp:Nome").
  // Aparece em Pessoas apenas nos meses em que há algo entre vocês; não há cadastro.
  const [draftTempPeople, setDraftTempPeople] = useState<Person[]>([]);

  // Categoria das movimentações que outras pessoas associaram a mim: a que eu escolhi, senão a minha
  // categoria de mesmo nome, senão "Outras". A escolha fica no banco (ou só neste aparelho, sem o SQL).
  const [sharedCats, setSharedCats] = useState<Record<string, string>>({});
  const [sharedCatsLocal, setSharedCatsLocal] = useState(false);
  const categoriesRef = useRef<Category[]>([]);
  const sharedCatsRef = useRef<Record<string, string>>({});
  const people = useMemo<Person[]>(() => {
    const temps = new Map<string, Person>();
    const add = (id?: string | null) => {
      if (id && id.startsWith(TEMP_PREFIX) && !temps.has(id)) temps.set(id, { id, name: id.slice(TEMP_PREFIX.length), image: '', visible: true, temporary: true });
    };
    transactions.forEach(t => { add(t.payerPayee); t.assignments?.forEach(a => add(a.personId)); });
    draftTempPeople.forEach(pp => { if (!temps.has(pp.id)) temps.set(pp.id, pp); });
    return [...dbPeople, ...temps.values()];
  }, [dbPeople, transactions, draftTempPeople]);
  const [categories, setCategories] = useState<Category[]>([]);
  categoriesRef.current = categories;
  sharedCatsRef.current = sharedCats;
  const [activeTab, setActiveTab] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('financeiro:activeTab');
      return saved && ['visao-geral', 'despesas', 'receitas', 'cartoes', 'pessoas', 'poupanca'].includes(saved) ? saved : 'visao-geral';
    } catch { return 'visao-geral'; }
  });
  useEffect(() => { try { localStorage.setItem('financeiro:activeTab', activeTab); } catch { /* ignore */ } }, [activeTab]);
  // Celular: "Carteira" reúne Cartões e Poupança; lembra qual das duas ficou aberta por último.
  const [walletTab, setWalletTab] = useState<'cartoes' | 'poupanca'>(() => {
    try { return localStorage.getItem('financeiro:walletTab') === 'poupanca' ? 'poupanca' : 'cartoes'; } catch { return 'cartoes'; }
  });
  useEffect(() => {
    if (activeTab === 'cartoes' || activeTab === 'poupanca') {
      setWalletTab(activeTab);
      try { localStorage.setItem('financeiro:walletTab', activeTab); } catch { /* ignore */ }
    }
  }, [activeTab]);
  const [transactionFilter, setTransactionFilter] = useState<'pending' | 'all'>('all');
  const [movTab, setMovTab] = useState<'movimentacoes' | 'apagar' | 'areceber'>(() => {
    try {
      const saved = localStorage.getItem('financeiro:movTab');
      return saved === 'apagar' || saved === 'areceber' ? saved : 'movimentacoes';
    } catch { return 'movimentacoes'; }
  });
  useEffect(() => { try { localStorage.setItem('financeiro:movTab', movTab); } catch { /* ignore */ } }, [movTab]);
  const [movStatusFilter, setMovStatusFilter] = useState<'all' | 'planned' | 'actual'>('all');
  const [movSearchQuery, setMovSearchQuery] = useState('');
  // Ordenação de Movimentações: por vencimento (data) ou por valor.
  const [movSortBy, setMovSortBy] = useState<'date' | 'amount'>('date');
  const [movSortDir, setMovSortDir] = useState<'desc' | 'asc'>('desc');
  const [cardSearchQuery, setCardSearchQuery] = useState('');
  const [cardSortBy, setCardSortBy] = useState<'date' | 'amount'>('date');
  const [cardSortDir, setCardSortDir] = useState<'desc' | 'asc'>('desc');
  // "Mostrar somente meus gastos": nas faturas com compras divididas, tira a parte das outras pessoas.
  const [showAllOpen, setShowAllOpen] = useState(false);
  const [cardOnlyMine, setCardOnlyMine] = useState<boolean>(() => {
    try { return localStorage.getItem('card-only-mine') === '1'; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem('card-only-mine', cardOnlyMine ? '1' : '0'); } catch { /* sem armazenamento */ }
  }, [cardOnlyMine]);
  const [personSearchQuery, setPersonSearchQuery] = useState('');
  const [personSortBy, setPersonSortBy] = useState<'date' | 'amount'>('date');
  const [personSortDir, setPersonSortDir] = useState<'desc' | 'asc'>('asc');
  const [selectedCard, setSelectedCard] = useState<string | null>(() => {
    try { return localStorage.getItem('financeiro:selectedCard') || null; } catch { return null; }
  });
  useEffect(() => { try { selectedCard ? localStorage.setItem('financeiro:selectedCard', selectedCard) : localStorage.removeItem('financeiro:selectedCard'); } catch { /* ignore */ } }, [selectedCard]);
  const [showCardForm, setShowCardForm] = useState(false);
  const [currentDate, setCurrentDate] = useState(new Date());
  const [isMonthPickerOpen, setIsMonthPickerOpen] = useState(false);
  // Painel lateral (desktop) recolhível; lembra a escolha.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem('financeiro:sidebarCollapsed') === '1'; } catch { return false; }
  });
  // Busca global (Ctrl+K ou "/") e lançamento em lote — só no computador.
  const [isGlobalSearchOpen, setIsGlobalSearchOpen] = useState(false);
  const [globalQuery, setGlobalQuery] = useState('');
  const [globalIndex, setGlobalIndex] = useState(0);
  const [isBatchOpen, setIsBatchOpen] = useState(false);
  const overlayOpenRef = useRef(false);
  const openRegistrarRef = useRef<((type?: TransactionType) => void) | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!window.matchMedia('(min-width: 768px)').matches) return;
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
      const mod = e.ctrlKey || e.metaKey;
      // Ctrl+B recolhe/expande o menu; Ctrl+←/→ troca o mês.
      if (mod && !e.altKey && e.key.toLowerCase() === 'b') { e.preventDefault(); toggleSidebar(); return; }
      // Ações com Ctrl: L = lançar em lote, D = adicionar despesa (K = buscar, mais abaixo).
      if (mod && !e.altKey && !e.shiftKey && (e.code === 'KeyL' || e.code === 'KeyD')) {
        e.preventDefault();
        if (overlayOpenRef.current) return;
        if (e.code === 'KeyL') setIsBatchOpen(true);
        else openRegistrarRef.current?.('expense');
        return;
      }
      // Alt+N abre/fecha as notificações.
      if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyN') {
        e.preventDefault();
        setIsNotificationsOpen(v => !v);
        return;
      }
      // Alt+1…4 abre cada aba do menu (Resumo, Movimentações, Cartões, Pessoas).
      if (e.altKey && !mod && !e.shiftKey) {
        const tab = ({ Digit1: 'visao-geral', Digit2: 'despesas', Digit3: 'cartoes', Digit4: 'pessoas', Digit5: 'poupanca' } as Record<string, string>)[e.code];
        if (tab) {
          e.preventDefault();
          setActiveTab(tab as typeof activeTab);
          if (tab === 'visao-geral' || tab === 'despesas') setSelectedCard(null);
          return;
        }
      }
      if (mod && !e.altKey && !typing && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        setCurrentDate(d => addMonths(d, e.key === 'ArrowRight' ? 1 : -1));
        return;
      }
      const isK = mod && e.key.toLowerCase() === 'k';
      if (isK || (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey)) {
        e.preventDefault();
        setGlobalQuery('');
        setGlobalIndex(0);
        setIsGlobalSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const toggleSidebar = () => setSidebarCollapsed(v => {
    try { localStorage.setItem('financeiro:sidebarCollapsed', v ? '0' : '1'); } catch { /* ignore */ }
    return !v;
  });
  const [pickerMonth, setPickerMonth] = useState(format(new Date(), 'MM'));
  const [pickerYear, setPickerYear] = useState(format(new Date(), 'yyyy'));
  const [isRegistrarOpen, setIsRegistrarOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isPessoasOpen, setIsPessoasOpen] = useState(false);
  const [isCategoriasOpen, setIsCategoriasOpen] = useState(false);
  const [isNicknameModalOpen, setIsNicknameModalOpen] = useState(false);
  const [isAccountEditOpen, setIsAccountEditOpen] = useState(false);
  const [editFirstName, setEditFirstName] = useState('');
  const [editLastName, setEditLastName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [editNickname, setEditNickname] = useState('');
  const [editNewPassword, setEditNewPassword] = useState('');
  const [editConfirmPassword, setEditConfirmPassword] = useState('');
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [editError, setEditError] = useState('');
  const [isPessoasSummaryOpen, setIsPessoasSummaryOpen] = useState(false);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(() => {
    try { return localStorage.getItem('financeiro:selectedPerson') || null; } catch { return null; }
  });
  useEffect(() => { try { selectedPersonId ? localStorage.setItem('financeiro:selectedPerson', selectedPersonId) : localStorage.removeItem('financeiro:selectedPerson'); } catch { /* ignore */ } }, [selectedPersonId]);
  // A pessoa/cartão lembrados no aparelho podem ser de outra conta (ou já ter sido apagados):
  // com a lista carregada, descarta o que não existe mais.
  useEffect(() => {
    if (people.length > 0 && selectedPersonId && !selectedPersonId.startsWith(TEMP_PREFIX) && !people.some(p => p.id === selectedPersonId)) setSelectedPersonId(null);
  }, [people, selectedPersonId]);
  const [groupMode, setGroupMode] = useState<'date' | 'category' | 'person'>('date');
  const [sortMode, setSortMode] = useState<'date' | 'min' | 'max'>('date');
  const [alertConfig, setAlertConfig] = useState<{ open: boolean, title: string, message: string }>({ open: false, title: '', message: '' });
  const [tempNickname, setTempNickname] = useState('');
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [respondingConsentId, setRespondingConsentId] = useState<string | null>(null);
  const [sharedTxDetail, setSharedTxDetail] = useState<Transaction | null>(null);
  // Pedidos de alteração de valor (os que eu fiz e os que me fizeram).
  const [valueRequests, setValueRequests] = useState<ValueChangeRequest[]>([]);
  const [valueRequestOpen, setValueRequestOpen] = useState(false);
  const [valueRequestAmount, setValueRequestAmount] = useState('');
  // O que o pedido altera: o valor da minha parte (R$), o percentual da compra que é meu, ou o total da compra.
  const [valueRequestMode, setValueRequestMode] = useState<'share' | 'percent' | 'total'>('share');
  const [valueRequestNote, setValueRequestNote] = useState('');
  const [valueRequestBusy, setValueRequestBusy] = useState(false);
  const [respondingRequestId, setRespondingRequestId] = useState<string | null>(null);
  const [isAvisosOpen, setIsAvisosOpen] = useState(false);
  // Esconder valores (olho no topo): troca os R$ por "•••" em toda a tela.
  const [hideValues, setHideValues] = useState(() => {
    try { return localStorage.getItem('financeiro:hideValues') === '1'; } catch { return false; }
  });
  const toggleHideValues = () => setHideValues(v => {
    try { localStorage.setItem('financeiro:hideValues', v ? '0' : '1'); } catch { /* sem armazenamento */ }
    return !v;
  });
  // Notificações no celular (Web Push) neste aparelho.
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const pushSupport = getPushSupport();
  const [settleConfirm, setSettleConfirm] = useState<{ person: Person; month: Date; charges: ReturnType<typeof getPersonMonthlyCharges> } | null>(null);
  // Movimentações desmarcadas no modal de quitação (ficam pendentes).
  const [settleExcluded, setSettleExcluded] = useState<string[]>([]);
  useEffect(() => { setSettleExcluded([]); }, [settleConfirm]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmittingCard, setIsSubmittingCard] = useState(false);
  const [isDeletingTransaction, setIsDeletingTransaction] = useState(false);
  const [linkedIncomeDate, setLinkedIncomeDate] = useState<string>(format(new Date(), 'yyyy-MM-dd'));
  // "Cobrar no próximo mês": a cobrança da pessoa cai no 5º dia útil do mês
  // seguinte à despesa (data editável em linkedIncomeDate).
  const [chargeNextMonth, setChargeNextMonth] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authFirstName, setAuthFirstName] = useState('');
  const [authLastName, setAuthLastName] = useState('');
  const [authUsername, setAuthUsername] = useState('');
  const [showAuthPassword, setShowAuthPassword] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authInfo, setAuthInfo] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSubmitting, setForgotSubmitting] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);
  const [forgotError, setForgotError] = useState('');
  // Lê o hash já na criação: o evento PASSWORD_RECOVERY do Supabase pode disparar
  // antes do listener existir, e aí a tela de nova senha nunca abriria.
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(() => /[#&]type=recovery/.test(window.location.hash));
  const [recoveryPassword, setRecoveryPassword] = useState('');
  const [recoveryConfirmPassword, setRecoveryConfirmPassword] = useState('');
  const [showRecoveryPassword, setShowRecoveryPassword] = useState(false);
  const [recoverySubmitting, setRecoverySubmitting] = useState(false);
  const [recoveryError, setRecoveryError] = useState('');

  const showAlert = (title: string, message: string) => {
    setAlertConfig({ open: true, title, message });
  };

  const handleAuthSubmit = async () => {
    if (!authEmail.trim() || !authPassword) {
      setAuthError('Preencha e-mail e senha.');
      return;
    }
    if (authMode === 'signup' && (!authFirstName.trim() || !authLastName.trim() || !authUsername.trim())) {
      setAuthError('Preencha nome, sobrenome e usuário.');
      return;
    }
    setAuthSubmitting(true);
    setAuthError('');
    setAuthInfo('');
    try {
      const { data: authData, error } = authMode === 'signin'
        ? await signInWithPassword(authEmail.trim(), authPassword)
        : await signUpWithPassword(authEmail.trim(), authPassword, {
            firstName: authFirstName.trim(),
            lastName: authLastName.trim(),
            username: authUsername.trim()
          });
      if (error) {
        setAuthError(translateAuthError(error.message));
      } else if (authMode === 'signup') {
        if (!authData?.session) setAuthInfo('Conta criada com sucesso! Já pode entrar com seu e-mail e senha.');
      }
    } catch (err) {
      setAuthError(translateAuthError(err instanceof Error ? err.message : String(err)));
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleForgotPasswordSubmit = async () => {
    if (!forgotEmail.trim()) {
      setForgotError('Informe seu e-mail.');
      return;
    }
    setForgotSubmitting(true);
    setForgotError('');
    try {
      const { error } = await resetPasswordForEmail(forgotEmail.trim());
      if (error) {
        setForgotError(translateAuthError(error.message));
      } else {
        setForgotSent(true);
      }
    } catch (err) {
      setForgotError(translateAuthError(err instanceof Error ? err.message : String(err)));
    } finally {
      setForgotSubmitting(false);
    }
  };

  const handleRecoveryPasswordSubmit = async () => {
    if (!recoveryPassword || recoveryPassword !== recoveryConfirmPassword) {
      setRecoveryError('As senhas precisam ser preenchidas e coincidir.');
      return;
    }
    setRecoverySubmitting(true);
    setRecoveryError('');
    try {
      const { error } = await updatePassword(recoveryPassword);
      if (error) {
        setRecoveryError(translateAuthError(error.message));
      } else {
        setIsPasswordRecovery(false);
        setRecoveryPassword('');
        setRecoveryConfirmPassword('');
        showAlert('Senha atualizada', 'Sua senha foi redefinida com sucesso.');
      }
    } catch (err) {
      setRecoveryError(translateAuthError(err instanceof Error ? err.message : String(err)));
    } finally {
      setRecoverySubmitting(false);
    }
  };

  const generateChargeMessage = (person: Person, charges: ReturnType<typeof getPersonMonthlyCharges>, month: Date) => {
    const monthName = format(month, 'MMMM/yyyy', { locale: ptBR });
    const firstName = person.name.split(' ')[0];
    const brl = formatBRL;

    if (charges.items.length === 0 && charges.payableItems.length === 0) {
      return `Oi ${firstName}! Fechando as contas de ${monthName}, não ficou nada pendente por aqui. 🙌`;
    }

    // Parcela (ex: "3/10"): da própria linha ou, no reembolso, da despesa que o originou.
    const line = (t: Transaction) => {
      const inst = t.installments || transactions.find(x => x.id === t.linkedTransactionId)?.installments;
      const parcel = inst ? ` (parcela ${inst.current}/${inst.total})` : '';
      return `• ${t.description.split(' · ')[0]}${parcel}${t.type === 'card_purchase' ? ' (cartão)' : ''} — ${brl(t.amount)}${t.status === 'actual' ? ' ✅' : ''}\n`;
    };

    let message = `Oi ${firstName}! 👋\nFechando as contas de *${monthName}*:\n\n`;
    if (charges.items.length > 0) {
      message += `*Você me deve*\n`;
      charges.items.forEach(t => { message += line(t); });
      message += '\n';
    }
    if (charges.payableItems.length > 0) {
      message += `*Eu te devo*\n`;
      charges.payableItems.forEach(t => { message += line(t); });
      message += '\n';
    }

    if (charges.balance > 0) message += `💰 *Saldo: você me deve ${brl(charges.balance)}*\n\nPode me mandar quando puder, valeu! 🙏`;
    else if (charges.balance < 0) message += `💰 *Saldo: eu te devo ${brl(-charges.balance)}*\n\nVou te passar assim que possível! 🙏`;
    else message += `✅ *Estamos quites!*`;
    return message;
  };

  const shareChargeOnWhatsApp = (person: Person, charges: ReturnType<typeof getPersonMonthlyCharges>) => {
    const text = generateChargeMessage(person, charges, currentDate);
    const phone = phoneToWhatsapp(person.phone);
    window.open(`https://api.whatsapp.com/send?${phone ? `phone=${phone}&` : ''}text=${encodeURIComponent(text.normalize('NFC'))}`, '_blank');
  };
  // Marca como pagas todas as pendências do mês com a pessoa (o que ela me deve
  // e o que eu devo a ela), zerando o saldo.
  const settlePersonMonth = async (charges: ReturnType<typeof getPersonMonthlyCharges>, excludedIds: string[] = []) => {
    const toSettle = [...charges.pending, ...charges.payablePending].filter(t => !t.id.startsWith('person-bill-') && !excludedIds.includes(t.id));
    if (toSettle.length === 0) return;
    if (!navigator.onLine) { showAlert('Sem internet', 'Quitar o mês precisa de conexão.'); return; }
    const today = format(new Date(), 'yyyy-MM-dd');
    try {
      for (const t of toSettle) {
        if (t.id.startsWith('shared-')) {
          if (t.type !== 'income') await api.signalSharedPayment(t.id.replace('shared-', ''));
          continue;
        }
        await api.updateTransaction(t.id, { status: 'actual', actualDate: today });
      }
      await loadTransactions();
    } catch (err) {
      showAlert('Erro', extractErrorMessage(err));
    }
  };
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [editingCard, setEditingCard] = useState<Card | null>(null);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [editingPerson, setEditingPerson] = useState<Person | null>(null);
  const [personToDelete, setPersonToDelete] = useState<Person | null>(null);
  const [cardToDelete, setCardToDelete] = useState<Card | null>(null);
  const [transactionToDelete, setTransactionToDelete] = useState<Transaction | null>(null);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isDeleteAllConfirmOpen, setIsDeleteAllConfirmOpen] = useState(false);
  const [isDataModalOpen, setIsDataModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [amountInput, setAmountInput] = useState('0,00');
  // Calculadora aberta em qual campo de valor (null = nenhuma).
  const [calcTarget, setCalcTarget] = useState<'amount' | 'amountMobile' | 'confirm' | null>(null);
  const [globalSplitType, setGlobalSplitType] = useState<'parts' | 'percentage' | 'value'>('parts');
  // Etapa do "Novo lançamento" em tela cheia (mobile): 0 Tipo+Valor, 1
  // Descrição/Data/Categoria, 2 Dividir/Repetição/Status/Salvar.
  const [registrarStep, setRegistrarStep] = useState<0 | 1 | 2>(0);
  // Teclado numérico próprio do valor — reaproveita o mesmo esquema de
  // máscara em centavos do maskCurrency, sem depender do teclado do celular.
  const pressAmountDigit = (d: string) => setAmountInput(maskCurrency(amountInput.replace(/\D/g, '') + d));
  const backspaceAmountDigit = () => setAmountInput(maskCurrency(amountInput.replace(/\D/g, '').slice(0, -1)));

  // Exportação em CSV com filtros (período, cartão, pessoa, categoria, tipo e situação).
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [exPeriod, setExPeriod] = useState<'all' | 'month' | 'range'>('all');
  const [exMonth, setExMonth] = useState(format(new Date(), 'yyyy-MM'));
  const [exFrom, setExFrom] = useState('');
  const [exTo, setExTo] = useState('');
  const [exCard, setExCard] = useState('all');
  const [exPerson, setExPerson] = useState('all');
  const [exCategory, setExCategory] = useState('all');
  const [exType, setExType] = useState<'all' | 'income' | 'expense'>('all');
  const [exStatus, setExStatus] = useState<'all' | 'actual' | 'planned'>('all');

  const computeExportList = () => transactions.filter(t => {
    if (exPeriod === 'month' && format(getTransactionEffectiveMonth(t), 'yyyy-MM') !== exMonth) return false;
    if (exPeriod === 'range') {
      if (exFrom && t.date < exFrom) return false;
      if (exTo && t.date > exTo) return false;
    }
    if (exCard === 'none' ? !!t.cardId : exCard !== 'all' && t.cardId !== exCard) return false;
    if (exPerson !== 'all' && t.payerPayee !== exPerson && !t.assignments?.some(a => a.personId === exPerson)) return false;
    if (exCategory !== 'all' && t.category !== exCategory) return false;
    if (exType === 'income' && t.type !== 'income') return false;
    if (exType === 'expense' && t.type === 'income') return false;
    if (exStatus !== 'all' && t.status !== exStatus) return false;
    return true;
  });

  const handleExportCSV = () => {
    if (exportList.length === 0) {
      showAlert("Sem dados", "Nenhum lançamento corresponde a esses filtros.");
      return;
    }
    const data = [...exportList].sort((a, b) => a.date.localeCompare(b.date)).map(t => ({
      Data: t.date,
      Descrição: t.description,
      Categoria: t.category,
      // Estorno abate a fatura: sai com sinal de menos.
      Valor: isCardRefund(t) ? -t.amount : t.amount,
      Tipo: t.type === 'income' ? 'Receita' : isCardRefund(t) ? 'Estorno cartão' : (t.type === 'card_purchase' ? 'Despesa Cartão' : 'Despesa'),
      Status: t.status === 'actual' ? 'Confirmado' : 'Planejado',
      Pessoa: people.find(p => p.id === t.payerPayee)?.name || t.payerPayee,
      Cartão: cards.find(c => c.id === t.cardId)?.name || '',
      Fatura: t.type === 'card_purchase' ? format(getTransactionEffectiveMonth(t), 'yyyy-MM') : ''
    }));
    const csv = Papa.unparse(data);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    const suffix = exPeriod === 'month' ? exMonth : exPeriod === 'range' ? 'periodo' : 'completo';
    link.setAttribute('download', `financeiro_${suffix}_${format(new Date(), 'yyyy-MM-dd')}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    setIsExportOpen(false);
  };

  // Auth Listener
  React.useEffect(() => {
    // Sem internet a sessão pode não conseguir se renovar: usa o último usuário
    // conhecido para abrir o app com os dados salvos no aparelho.
    const fallbackUser = () => (navigator.onLine ? null : offline.readRememberedUser());
    supabase.auth.getSession().then(({ data }) => {
      const u = data.session?.user ?? fallbackUser();
      if (data.session?.user) offline.rememberUser(data.session.user);
      setUser(u);
      setIsAuthReady(true);
    }).catch(() => {
      setUser(fallbackUser());
      setIsAuthReady(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (session?.user) offline.rememberUser(session.user);
      if (event === 'SIGNED_OUT') offline.forgetUser();
      setUser(session?.user ?? (event === 'SIGNED_OUT' ? null : fallbackUser()));
      setIsAuthReady(true);
      if (event === 'PASSWORD_RECOVERY') setIsPasswordRecovery(true);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  // Carregam cada lista do Supabase e atualizam o estado local. Ficam no escopo
  // do componente (não só dentro do efeito de sync) para que os handlers de
  // criar/editar/excluir possam chamá-las diretamente após a escrita, em vez de
  // depender só do Realtime — assim a UI atualiza na hora mesmo se a assinatura
  // em tempo real demorar, cair ou não estar habilitada no projeto Supabase.
  const loadProfile = React.useCallback(async () => {
    if (!user) return;
    try {
      const profile = await api.fetchProfile(user.id);
      setUserProfile(profile);
      offline.saveCache(user.id, 'profile', profile);
      if (!profile?.nickname) setIsNicknameModalOpen(true);
    } catch (err) {
      const cached = offline.readCache<UserProfile>(user.id, 'profile');
      if (cached && offline.isNetworkError(err)) { setUserProfile(cached); return; }
      handleSupabaseError(err, OperationType.GET, 'profiles');
    }
  }, [user]);

  const creatingOwnerCardsRef = useRef(false);
  /** Junta à lista os lançamentos criados sem internet que ainda não foram enviados. */
  const withQueuedRows = (userId: string, list: Transaction[]) => {
    const known = new Set(list.map(t => t.id));
    const queued = offline.getQueue(userId).filter(r => !known.has(r.id)).map(r => ({ ...r, pendingSync: true }));
    return [...list, ...queued];
  };
  // Só a carga mais recente vale: uma resposta antiga (iniciada antes de um
  // lançamento novo) não pode sobrescrever a lista já atualizada.
  const loadSeqRef = useRef(0);
  /** Dá a cada movimentação compartilhada a categoria certa (escolhida, de mesmo nome ou "Outras"). */
  const applySharedCategories = (list: Transaction[]) =>
    list.map(t => (t.id.startsWith('shared-') ? { ...t, category: resolveSharedCategory(t, categoriesRef.current, sharedCatsRef.current) } : t));

  const loadTransactions = React.useCallback(async () => {
    if (!user) return;
    const seq = ++loadSeqRef.current;
    try {
      const data = await api.fetchTransactions(user.id);
      let mirrors: Transaction[] = [];
      // Movimentações que outras pessoas associaram a mim. Se o SQL de
      // compartilhamento ainda não foi rodado, isso só é ignorado.
      try {
        const shared = await api.fetchSharedTransactions(user.id);
        if (shared.length > 0) {
          const [myPeople, owners] = await Promise.all([
            api.fetchMySharedPeople(),
            api.fetchPublicProfiles(Array.from(new Set(shared.map(t => t.userId))))
          ]);
          const ownerNames: Record<string, string> = {};
          owners.forEach(o => { ownerNames[o.id] = o.nickname || o.firstName || (o.username ? `@${o.username}` : 'Alguém'); });
          // Garante um card em Pessoas para cada um que compartilha comigo
          // (inclusive vínculos aceitos antes de isso existir).
          let myContacts = await api.fetchPeople(user.id);
          const missingOwners = owners.filter(o => !myContacts.some(pp => pp.linkedUserId === o.id));
          if (missingOwners.length > 0 && !creatingOwnerCardsRef.current) {
            creatingOwnerCardsRef.current = true;
            try {
              for (const o of missingOwners) {
                const fullName = [o.firstName, o.lastName].filter(Boolean).join(' ');
                const name = fullName || o.nickname || o.username || 'Contato';
                await api.createPerson(user.id, {
                  name,
                  image: o.photoURL || '',
                  visible: true,
                  linkedUserId: o.id
                });
              }
              myContacts = await api.fetchPeople(user.id);
              setPeople(myContacts);
            } finally {
              creatingOwnerCardsRef.current = false;
            }
          }
          const ownerPersonIds: Record<string, string> = {};
          myContacts.forEach(pp => { if (pp.linkedUserId) ownerPersonIds[pp.linkedUserId] = pp.id; });
          mirrors = buildSharedMirrors(shared, myPeople, ownerNames, ownerPersonIds);
        }
      } catch (sharedErr) {
        console.warn('Compartilhamento indisponível:', sharedErr);
      }
      if (seq !== loadSeqRef.current) return;
      const all = [...data, ...mirrors];
      offline.saveCache(user.id, 'transactions', all);
      setTransactions(withQueuedRows(user.id, applySharedCategories(all.filter(t => !isSavingsRow(t)))));
      setSavingsRows(all.filter(isSavingsRow));
    } catch (err) {
      const cached = offline.readCache<Transaction[]>(user.id, 'transactions');
      if (offline.isNetworkError(err)) { setTransactions(withQueuedRows(user.id, applySharedCategories((cached ?? []).filter(t => !isSavingsRow(t))))); setSavingsRows((cached ?? []).filter(isSavingsRow)); return; }
      handleSupabaseError(err, OperationType.LIST, 'transactions');
    }
  }, [user]);

  // Conexão e envio da fila de lançamentos feitos sem internet.
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [queuedCount, setQueuedCount] = useState(0);
  const flushingRef = useRef(false);
  const flushOfflineQueue = React.useCallback(async () => {
    if (!user) return;
    const queue = offline.getQueue(user.id);
    setQueuedCount(queue.length);
    if (queue.length === 0 || flushingRef.current || !navigator.onLine) return;
    flushingRef.current = true;
    try {
      await api.insertTransactionsIgnoringDuplicates(queue);
      offline.setQueue(user.id, []);
      setQueuedCount(0);
      await loadTransactions();
      showAlert('Lançamentos enviados', `${queue.length === 1 ? 'O lançamento feito' : `Os ${queue.length} lançamentos feitos`} sem internet ${queue.length === 1 ? 'foi salvo' : 'foram salvos'}.`);
    } catch (err) {
      if (!offline.isNetworkError(err)) showAlert('Não foi possível enviar os lançamentos pendentes', extractErrorMessage(err));
    } finally {
      flushingRef.current = false;
    }
  }, [user, loadTransactions]);

  useEffect(() => {
    const goOnline = () => { setIsOnline(true); flushOfflineQueue(); };
    const goOffline = () => setIsOnline(false);
    const onVisible = () => { if (document.visibilityState === 'visible') flushOfflineQueue(); };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    document.addEventListener('visibilitychange', onVisible);
    flushOfflineQueue();
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [flushOfflineQueue]);

  /** Ações que mexem em dados já salvos precisam de internet. */
  const requireOnline = (what = 'Essa ação') => {
    if (navigator.onLine) return true;
    showAlert('Sem internet', `${what} precisa de conexão. Lançamentos novos você pode criar normalmente: eles são enviados quando a internet voltar.`);
    return false;
  };

  const loadNotifications = React.useCallback(async () => {
    if (!user) return;
    try {
      const data = await api.fetchNotifications(user.id);
      setNotifications(data);
      offline.saveCache(user.id, 'notifications', data);
    } catch (err) {
      console.warn('Notificações indisponíveis:', err);
    }
    // Pedidos de alteração de valor: sem a tabela (SQL ainda não rodado) o recurso só fica invisível.
    try {
      setValueRequests(await api.fetchValueChangeRequests());
    } catch (err) {
      console.warn('Pedidos de alteração indisponíveis:', err);
    }
  }, [user]);

  const valueRequestErrorMessage = (err: unknown) => {
    const message = extractErrorMessage(err);
    return /request_value_change|respond_value_change|cancel_value_change|value_change_requests|schema cache/i.test(message)
      ? 'Falta configurar o banco: rode o arquivo supabase/value_change_requests.sql no SQL Editor do Supabase.'
      : message;
  };

  /**
   * O que o pedido vai propor, a partir do que foi digitado e do modo escolhido:
   * `share` = nova parte de quem pede; `total` = novo total da compra (só quando muda o total).
   * No total, a parte acompanha na mesma proporção.
   */
  const computeValueRequest = (t: Transaction): { share: number; total: number | null } | null => {
    const typed = parseCurrency(valueRequestAmount);
    if (!typed || typed <= 0) return null;
    const total = t.sharedTotal ?? null;
    if (valueRequestMode === 'percent') {
      if (!total) return null;
      return { share: round2(total * typed / 100), total: null };
    }
    if (valueRequestMode === 'total') {
      if (!total) return null;
      return { share: round2(t.amount * typed / total), total: round2(typed) };
    }
    return { share: round2(typed), total: null };
  };

  /** Troca o modo do pedido e já mostra no campo o valor atual daquele tipo. */
  const switchValueRequestMode = (t: Transaction, mode: 'share' | 'percent' | 'total') => {
    setValueRequestMode(mode);
    const total = t.sharedTotal ?? 0;
    if (mode === 'percent') setValueRequestAmount(maskPercentage(String(Math.round((total ? t.amount / total : 0) * 10000))));
    else setValueRequestAmount(maskCurrency(String(toCents(mode === 'total' ? total : t.amount))));
  };

  /** Quem foi associado pede para mudar o valor da sua parte ou o total da compra (vai para quem criou decidir). */
  const submitValueRequest = async (t: Transaction) => {
    const proposal = computeValueRequest(t);
    if (!proposal || proposal.share <= 0) { showAlert('Informe o valor', 'Digite o novo valor.'); return; }
    const sameTotal = proposal.total === null || Math.abs(proposal.total - (t.sharedTotal ?? 0)) < 0.005;
    if (Math.abs(proposal.share - t.amount) < 0.005 && sameTotal) { showAlert('Mesmo valor', 'O valor novo é igual ao atual.'); return; }
    if (proposal.total !== null && proposal.share > proposal.total) { showAlert('Valor inválido', 'A sua parte não pode ser maior que o total da compra.'); return; }
    if (!requireOnline('Pedir alteração de valor')) return;
    setValueRequestBusy(true);
    try {
      await api.requestValueChange(t.id.replace('shared-', ''), proposal.share, valueRequestNote, proposal.total);
      setValueRequestOpen(false);
      setValueRequestAmount('');
      setValueRequestNote('');
      await loadNotifications();
    } catch (err) {
      showAlert('Não foi possível enviar o pedido', valueRequestErrorMessage(err));
    } finally {
      setValueRequestBusy(false);
    }
  };

  const cancelValueRequest = async (requestId: string) => {
    if (!requireOnline('Cancelar o pedido')) return;
    setValueRequestBusy(true);
    try {
      await api.cancelValueChange(requestId);
      await loadNotifications();
    } catch (err) {
      showAlert('Não foi possível cancelar', valueRequestErrorMessage(err));
    } finally {
      setValueRequestBusy(false);
    }
  };

  const respondValueRequest = async (requestId: string, accept: boolean) => {
    if (!requireOnline(accept ? 'Aceitar a alteração' : 'Recusar a alteração')) return;
    setRespondingRequestId(requestId);
    try {
      await api.respondValueChange(requestId, accept);
      await Promise.all([loadNotifications(), loadTransactions()]);
    } catch (err) {
      showAlert(accept ? 'Não foi possível aceitar' : 'Não foi possível recusar', valueRequestErrorMessage(err));
      await loadNotifications();
    } finally {
      setRespondingRequestId(null);
    }
  };

  const handleConsentResponse = async (n: AppNotification, status: 'accepted' | 'declined') => {
    if (!n.consentId) return;
    setRespondingConsentId(n.consentId);
    try {
      await api.respondConsent(n.consentId, status);
      await api.markNotificationsRead([n.id]);
      // Quem me associou passa a ter um card em Pessoas, se ainda não tiver.
      if (status === 'accepted' && n.fromUserId && user && !people.some(p => p.linkedUserId === n.fromUserId)) {
        const owner = await api.fetchPublicProfile(n.fromUserId);
        if (owner) {
          const fullName = [owner.firstName, owner.lastName].filter(Boolean).join(' ');
          const name = fullName || owner.nickname || owner.username || 'Contato';
          await api.createPerson(user.id, {
            name,
            image: owner.photoURL || '',
            visible: true,
            linkedUserId: owner.id
          });
          await loadPeople();
        }
      }
      await Promise.all([loadNotifications(), loadTransactions()]);
    } catch (err) {
      showAlert('Não foi possível responder', extractErrorMessage(err));
    } finally {
      setRespondingConsentId(null);
    }
  };

  /** Notificação que ainda espera uma resposta minha (aceitar/recusar ou confirmar/recusar pagamento). */
  const notificationNeedsAction = (n: AppNotification) => {
    if (n.type === 'consent_request') return !n.read;
    if (n.type === 'value_change_request') return valueRequests.some(r => r.id === n.requestId && r.status === 'pending');
    if (n.type === 'payment_signal') {
      const tx = transactions.find(x => x.id === n.transactionId);
      return !!tx && tx.status !== 'actual' && !!tx.sharedPaidAt;
    }
    return false;
  };
  const clearableNotifications = notifications.filter(n => !notificationNeedsAction(n));
  const clearNotifications = async () => {
    const ids = clearableNotifications.map(n => n.id);
    if (ids.length === 0) return;
    try {
      await api.deleteNotifications(ids);
      await loadNotifications();
    } catch (err) {
      showAlert('Não foi possível limpar', extractErrorMessage(err));
    }
  };

  // Confere se este aparelho já recebe notificações (e reenvia a inscrição ao banco).
  useEffect(() => {
    if (!user || pushSupport !== 'supported') return;
    getCurrentPushSubscription().then(sub => {
      const granted = !!sub && Notification.permission === 'granted';
      setPushEnabled(granted);
      if (sub && granted) api.savePushSubscription(user.id, sub.toJSON()).catch(() => {});
    }).catch(() => {});
  }, [user, pushSupport]);

  // Tocar numa notificação do celular com o app aberto abre o painel de notificações.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (e: MessageEvent) => { if (e.data?.type === 'open-notifications') setIsNotificationsOpen(true); };
    navigator.serviceWorker.addEventListener('message', onMessage);
    if (window.location.search.includes('notificacoes')) {
      setIsNotificationsOpen(true);
      window.history.replaceState(window.history.state, '', window.location.pathname);
    }
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, []);

  const togglePush = async (enable: boolean) => {
    if (!user || pushBusy) return;
    setPushBusy(true);
    try {
      if (enable) {
        const sub = await subscribeToPush();
        await api.savePushSubscription(user.id, sub.toJSON());
        setPushEnabled(true);
      } else {
        const sub = await getCurrentPushSubscription();
        if (sub) {
          await api.deletePushSubscription(sub.endpoint).catch(() => {});
          await sub.unsubscribe();
        }
        setPushEnabled(false);
      }
    } catch (err) {
      const message = extractErrorMessage(err);
      showAlert('Notificações no celular', /push_subscriptions|schema cache/i.test(message)
        ? 'Falta configurar o banco: rode o arquivo supabase/push_notifications.sql no SQL Editor do Supabase.'
        : message);
    } finally {
      setPushBusy(false);
    }
  };

  // Mascara valores direto no texto da tela (e devolve os originais ao desligar).
  // Os valores aparecem como "R$ 1.234,56" num só texto ou como "R$ " + número
  // (+ ",56" num span à parte), então os três formatos são tratados.
  useEffect(() => {
    if (!hideValues) return;
    const originals = new Map<Text, string>();
    const MONEY = /R\$\s?-?[\d.]+(,\d{1,2})?/g;
    const NUMBER = /^\s*-?[\d.]+(,\d{1,2})?\s*$/;
    const prevText = (node: Node) => {
      let prev = node.previousSibling;
      while (prev && prev.nodeType === 3 && !(prev.nodeValue || '').trim()) prev = prev.previousSibling;
      return prev && prev.nodeType === 3 ? (prev as Text) : null;
    };
    const setMasked = (node: Text, value: string) => {
      if (!originals.has(node) || !(node.nodeValue || '').includes('•••')) originals.set(node, node.nodeValue || '');
      node.nodeValue = value;
    };
    const mask = (node: Text) => {
      const v = node.nodeValue || '';
      if (!v || v.includes('•••')) return;
      if (/R\$\s?-?\d/.test(v)) { setMasked(node, v.replace(MONEY, 'R$ •••')); return; }
      const prev = prevText(node);
      if (NUMBER.test(v) && prev && /R\$\s*-?$/.test((originals.get(prev) ?? prev.nodeValue ?? '').trim() + ' ')) { setMasked(node, '•••'); return; }
      if (/^,\d{1,2}$/.test(v.trim())) {
        const parentPrev = node.parentElement?.previousSibling;
        if (parentPrev && parentPrev.nodeType === 3 && originals.has(parentPrev as Text)) setMasked(node, '');
      }
    };
    const walk = (root: Node) => {
      if (root.nodeType === 3) { mask(root as Text); return; }
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let n: Node | null;
      while ((n = walker.nextNode())) mask(n as Text);
    };
    walk(document.body);
    const observer = new MutationObserver(mutations => {
      for (const m of mutations) {
        if (m.type === 'characterData') {
          const t = m.target as Text;
          if (!(t.nodeValue || '').includes('•••')) { originals.delete(t); mask(t); }
        }
        m.addedNodes.forEach(n => walk(n));
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      originals.forEach((value, node) => { if (node.isConnected) node.nodeValue = value; });
    };
  }, [hideValues]);

  const notificationPrefs = userProfile?.notificationPrefs ?? {};
  const setNotificationPref = async (key: NotificationPrefKey, value: boolean) => {
    if (!user) return;
    const next = { ...notificationPrefs, [key]: value };
    setUserProfile(prev => prev ? { ...prev, notificationPrefs: next } : prev);
    try {
      await api.saveProfile(user.id, { notificationPrefs: next });
    } catch (err) {
      const message = extractErrorMessage(err);
      showAlert('Preferência não salva', /notificationPrefs|schema cache/i.test(message)
        ? 'Falta configurar o banco: rode o arquivo supabase/features_v2.sql no SQL Editor do Supabase.'
        : message);
      loadProfile();
    }
  };

  /** Sair: apaga do aparelho a cópia dos dados, a fila offline e o aviso no celular. */
  const handleLogout = async () => {
    if (user) {
      const pending = offline.getQueue(user.id).length;
      if (pending > 0 && !window.confirm(`Há ${pending} ${pending === 1 ? 'lançamento feito' : 'lançamentos feitos'} sem internet que ainda não ${pending === 1 ? 'foi enviado' : 'foram enviados'}. Sair agora vai descartá-${pending === 1 ? 'lo' : 'los'}. Sair mesmo assim?`)) return;
      try {
        const sub = await getCurrentPushSubscription();
        if (sub) {
          await api.deletePushSubscription(sub.endpoint).catch(() => {});
          await sub.unsubscribe().catch(() => false);
        }
      } catch { /* sem suporte a notificações */ }
      offline.clearUserData(user.id);
    }
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
    } catch { /* sem Cache Storage */ }
    setIsProfileOpen(false);
    await logout();
  };

  const markAllNotificationsRead = async () => {
    const ids = notifications.filter(n => !n.read).map(n => n.id);
    if (ids.length === 0) return;
    try {
      await api.markNotificationsRead(ids);
      await loadNotifications();
    } catch (err) {
      showAlert('Erro', extractErrorMessage(err));
    }
  };

  const loadCards = React.useCallback(async () => {
    if (!user) return;
    try {
      const data = await api.fetchCards(user.id);
      setCards(data);
      offline.saveCache(user.id, 'cards', data);
    } catch (err) {
      const cached = offline.readCache<Card[]>(user.id, 'cards');
      if (cached && offline.isNetworkError(err)) { setCards(cached); return; }
      handleSupabaseError(err, OperationType.LIST, 'cards');
    }
  }, [user]);

  const loadPeople = React.useCallback(async () => {
    if (!user) return;
    try {
      const data = await api.fetchPeople(user.id);
      setPeople(data);
      offline.saveCache(user.id, 'people', data);
    } catch (err) {
      const cached = offline.readCache<Person[]>(user.id, 'people');
      if (cached && offline.isNetworkError(err)) { setPeople(cached); return; }
      handleSupabaseError(err, OperationType.LIST, 'people');
    }
  }, [user]);

  const loadSavings = React.useCallback(async () => {
    if (!user) return;
    try {
      const { rows, banksReady: ready, pocketsReady: pReady } = await api.fetchSavings(user.id);
      setSavingsTable(rows.map(r => ({ id: r.id, kind: r.kind, amount: Number(r.amount), date: r.date, note: r.note ?? '', bankId: r.bankId ?? null, pocketId: r.pocketId ?? null })));
      setSavingsMode('table');
      setBanksReady(ready);
      if (ready) {
        try { setSavingsBanks(await api.fetchSavingsBanks(user.id)); } catch { setBanksReady(false); }
      }
      if (ready && pReady) {
        try { setSavingsPockets(await api.fetchSavingsPockets(user.id)); setPocketsReady(true); } catch { setPocketsReady(false); }
      } else {
        setPocketsReady(false);
        setSavingsPockets([]);
      }
    } catch (err) {
      if (api.isMissingSavingsTable(err)) setSavingsMode('legacy');
      else console.warn('Poupança indisponível:', err);
    }
  }, [user]);

  const sharedCatsStorageKey = user ? `financeiro:sharedCats:${user.id}` : '';
  const loadSharedCats = React.useCallback(async () => {
    if (!user) return;
    try {
      setSharedCats(await api.fetchSharedCategories(user.id));
      setSharedCatsLocal(false);
    } catch (err) {
      if (api.isMissingSharedCategories(err)) {
        // Sem o SQL: a escolha vale só neste aparelho.
        setSharedCatsLocal(true);
        try { setSharedCats(JSON.parse(localStorage.getItem(`financeiro:sharedCats:${user.id}`) || '{}')); } catch { /* sem armazenamento */ }
      } else console.warn('Categorias compartilhadas indisponíveis:', err);
    }
  }, [user]);

  // Categorias novas ou escolhas novas: atualiza as movimentações compartilhadas já carregadas.
  useEffect(() => {
    setTransactions(prev => {
      let changed = false;
      const next = prev.map(t => {
        if (!t.id.startsWith('shared-')) return t;
        const cat = resolveSharedCategory(t, categories, sharedCats);
        if (cat === t.category) return t;
        changed = true;
        return { ...t, category: cat };
      });
      return changed ? next : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories, sharedCats]);

  const setSharedCategory = async (t: Transaction, category: string | null) => {
    if (!user || !t.sharedKey) return;
    const key = t.sharedKey;
    const next = { ...sharedCats };
    if (category) next[key] = category; else delete next[key];
    setSharedCats(next);
    setSharedTxDetail(prev => (prev && prev.id === t.id ? { ...prev, category: resolveSharedCategory(prev, categories, next) } : prev));
    const saveLocal = () => { try { localStorage.setItem(sharedCatsStorageKey, JSON.stringify(next)); } catch { /* sem armazenamento */ } };
    if (sharedCatsLocal) { saveLocal(); return; }
    try {
      await api.saveSharedCategory(user.id, key, category);
    } catch (err) {
      if (api.isMissingSharedCategories(err)) { setSharedCatsLocal(true); saveLocal(); }
      else showAlert('Não foi possível salvar a categoria', extractErrorMessage(err));
    }
  };

  const loadCategories = React.useCallback(async () => {
    if (!user) return;
    try {
      let data = await api.fetchCategories(user.id);
      if (data.length === 0) {
        await api.seedDefaultCategories(user.id, mockCategories.map(({ id, ...rest }) => rest));
        data = await api.fetchCategories(user.id);
      }
      setCategories(data);
      offline.saveCache(user.id, 'categories', data);
    } catch (err) {
      const cached = offline.readCache<Category[]>(user.id, 'categories');
      if (cached && offline.isNetworkError(err)) { setCategories(cached); return; }
      handleSupabaseError(err, OperationType.LIST, 'categories');
    }
  }, [user]);

  // Supabase Data Sync
  React.useEffect(() => {
    if (!user) {
      setTransactions([]);
      setSavingsRows([]);
      setSavingsTable([]);
      setSavingsBanks([]);
      setSavingsPockets([]);
      setNotifications([]);
      setCards([]);
      setPeople([]);
      setUserProfile(null);
      return;
    }

    // Mostra na hora a cópia local (a última que o app viu) e só então atualiza
    // pela rede — sem tela vazia enquanto os dados chegam.
    const cachedProfile = offline.readCache<UserProfile>(user.id, 'profile');
    if (cachedProfile) setUserProfile(prev => prev ?? cachedProfile);
    const cachedTx = offline.readCache<Transaction[]>(user.id, 'transactions');
    if (cachedTx) {
      setTransactions(prev => prev.length ? prev : withQueuedRows(user.id, applySharedCategories(cachedTx.filter(t => !isSavingsRow(t)))));
      setSavingsRows(prev => prev.length ? prev : cachedTx.filter(isSavingsRow));
    }
    const cachedCards = offline.readCache<Card[]>(user.id, 'cards');
    if (cachedCards) setCards(prev => prev.length ? prev : cachedCards);
    const cachedPeople = offline.readCache<Person[]>(user.id, 'people');
    if (cachedPeople) setPeople(prev => prev.length ? prev : cachedPeople);
    const cachedCategories = offline.readCache<Category[]>(user.id, 'categories');
    if (cachedCategories) setCategories(prev => prev.length ? prev : cachedCategories);
    const cachedNotifications = offline.readCache<AppNotification[]>(user.id, 'notifications');
    if (cachedNotifications) setNotifications(prev => prev.length ? prev : cachedNotifications);

    loadProfile();
    loadTransactions();
    loadNotifications();
    loadCards();
    loadPeople();
    loadCategories();
    loadSavings();
    loadSharedCats();

    const unsubscribeProfile = api.subscribeToTable('profiles', user.id, loadProfile);
    const unsubscribeNotifications = api.subscribeToTable('notifications', user.id, () => { loadNotifications(); loadTransactions(); });
    const unsubscribeTransactions = api.subscribeToTable('transactions', user.id, loadTransactions);
    const unsubscribeCards = api.subscribeToTable('cards', user.id, loadCards);
    const unsubscribePeople = api.subscribeToTable('people', user.id, loadPeople);
    const unsubscribeCategories = api.subscribeToTable('categories', user.id, loadCategories);
    const unsubscribeSavings = api.subscribeToTable('savings', user.id, loadSavings);
    const unsubscribeSavingsBanks = api.subscribeToTable('savings_banks', user.id, loadSavings);
    const unsubscribeSavingsPockets = api.subscribeToTable('savings_pockets', user.id, loadSavings);

    return () => {
      unsubscribeProfile();
      unsubscribeNotifications();
      unsubscribeTransactions();
      unsubscribeCards();
      unsubscribePeople();
      unsubscribeCategories();
      unsubscribeSavings();
      unsubscribeSavingsBanks();
      unsubscribeSavingsPockets();
    };
  }, [user, loadProfile, loadTransactions, loadNotifications, loadCards, loadPeople, loadCategories, loadSavings, loadSharedCats]);

  const getTransactionEffectiveMonth = (t: Transaction) => {
    if (t.category === 'Fatura cartão' || t.category === 'Fatura Cartão') {
      return startOfMonth(parseISO(t.date));
    }
    
    if (t.cardId && t.type === 'card_purchase') {
      const card = cards.find(c => c.id === t.cardId);
      if (card) {
        const tDate = parseISO(t.date);
        const tDay = tDate.getDate();
        // Sem fechamento cadastrado, não há corte: a compra fica no próprio mês.
        const closingDay = card.closingDay ? Number(card.closingDay) : 31;
        const dueDay = card.dueDay ? Number(card.dueDay) : closingDay;

        // Mês do ciclo de fechamento em que a compra cai.
        let effectiveMonth = tDay > closingDay ? addMonths(startOfMonth(tDate), 1) : startOfMonth(tDate);

        // Quando o vencimento cai no mês seguinte ao fechamento (ex: fecha
        // dia 31, vence dia 7), a fatura é conhecida pelo mês em que é PAGA,
        // não pelo mês em que fechou — uma compra de abril nesse cartão é
        // "a fatura de maio", não "a fatura de abril".
        if (dueDay <= closingDay) {
          effectiveMonth = addMonths(effectiveMonth, 1);
        }

        return effectiveMonth;
      }
    }
    return startOfMonth(parseISO(t.date));
  };

  /** Data em que a pessoa deve reembolsar: no cartão, é sempre o vencimento da fatura da compra. */
  const getReimbursementDate = (tx: Partial<Transaction>): string => {
    const card = tx.type === 'card_purchase' && tx.cardId ? cards.find(c => c.id === tx.cardId) : undefined;
    if (card?.dueDay && tx.date) {
      const month = getTransactionEffectiveMonth(tx as Transaction);
      const day = Math.min(Number(card.dueDay), getDaysInMonth(month));
      return format(new Date(month.getFullYear(), month.getMonth(), day), 'yyyy-MM-dd');
    }
    return linkedIncomeDate;
  };

  /** Fatura sintética de um cartão num mês (soma das compras cuja competência cai nesse mês). */
  const computeCardBill = (card: Card, month: Date, net = false): Transaction => {
    let amount = sumMoney(transactions
      .filter(t => t.type === 'card_purchase' && t.cardId === card.id && !isPrepaidPurchase(t) && format(getTransactionEffectiveMonth(t), 'yyyy-MM') === format(month, 'yyyy-MM'))
      , t => billAmount(t));
    amount = Math.max(0, round2(amount)); // estorno maior que as compras: fatura zerada
    if (net) {
      // O que já foi abatido em pagamentos parciais não falta pagar.
      const partial = sumMoney(transactions.filter(t => isPartialBillPayment(t) && t.status === 'actual' && t.cardId === card.id && format(parseISO(t.date), 'yyyy-MM') === format(month, 'yyyy-MM')), t => t.amount);
      amount = Math.max(0, round2(amount - partial));
    }

    const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const dueDay = card.dueDay ? Math.min(Number(card.dueDay), daysInMonth) : daysInMonth;
    const billDate = new Date(month.getFullYear(), month.getMonth(), dueDay);

    return {
      id: `bill-${card.id}`,
      type: 'expense',
      description: `Fatura ${card.name}`,
      amount,
      date: format(billDate, 'yyyy-MM-dd'),
      category: 'Fatura cartão',
      status: 'planned',
      cardId: card.id,
      payerPayee: 'geral',
      recurrence: 'none',
      assignments: []
    };
  };

  /** Verifica se a fatura de um cartão num mês já foi paga (existe um lançamento "Pagamento Fatura"). */
  const isCardBillPaid = (cardId: string, month: Date) => transactions.some(t =>
    t.type === 'expense' &&
    !isPartialBillPayment(t) &&
    t.status === 'actual' &&
    t.cardId === cardId &&
    (t.category === 'Fatura Cartão' || t.category === 'Fatura cartão') &&
    format(parseISO(t.date), 'yyyy-MM') === format(month, 'yyyy-MM')
  );

  /** "Pagamento Fatura": só registra que a fatura foi paga; os gastos já são as compras. */
  const isBillPaymentRow = (t: Transaction) =>
    t.type === 'expense' && (t.category === 'Fatura Cartão' || t.category === 'Fatura cartão');

  /**
   * Status que vale para os totais: compra no cartão conta como paga quando a
   * fatura dela foi paga (a compra em si fica "planejada" até lá).
   */
  const effectiveStatus = (t: Transaction): 'planned' | 'actual' => {
    if (t.type === 'card_purchase' && t.cardId) {
      if (isPrepaidPurchase(t)) return 'actual';
      return isCardBillPaid(t.cardId, getTransactionEffectiveMonth(t)) ? 'actual' : 'planned';
    }
    return t.status;
  };

  // Pares "lançamento:pessoa" que já têm uma receita de reembolso vinculada
  // (numa divisão, cada pessoa que te deve tem a sua).
  const linkedPairs = useMemo(() => {
    const pairs = new Set<string>();
    transactions.forEach(t => { if (t.linkedTransactionId && t.linkedToCard) pairs.add(`${t.linkedTransactionId}:${t.payerPayee}`); });
    return pairs;
  }, [transactions]);

  // Ids de lançamentos que já têm uma receita de reembolso vinculada — o
  // Set evita varrer a lista inteira a cada consulta (era O(n²) por pessoa/mês).
  const linkedParentIds = useMemo(() => {
    const ids = new Set<string>();
    transactions.forEach(t => { if (t.linkedTransactionId) ids.add(t.linkedTransactionId); });
    return ids;
  }, [transactions]);

  /**
   * Livro-razão de uma pessoa num mês (usado em Pessoas, cobrança e totais).
   *
   * Modelo: cada lançamento atribuído a uma pessoa é uma dívida entre vocês.
   * - "Ela me deve" (owedByPerson !== false): a despesa é paga por mim e a
   *   parte dela vira uma RECEITA vinculada (linkedToCard) — é essa receita
   *   que Pessoas acompanha, porque tem a data e o status reais de quando o
   *   dinheiro volta. Contar a despesa original também duplicaria a dívida.
   *   (Despesas antigas, sem receita vinculada, continuam contando pelo
   *   status da própria despesa.) Receitas lançadas direto e associadas a
   *   ela também entram aqui.
   * - "Eu pago pra ela" (owedByPerson === false): despesa que eu devo a ela.
   * `balance` = o que ela me deve − o que eu devo a ela (pendentes).
   */
  const getPersonMonthlyCharges = (personId: string, month: Date | null) => {
    // month === null: todos os meses (usado no total em aberto da pessoa).
    const monthStr = month ? format(month, 'yyyy-MM') : null;

    const relevant = transactions.filter(t => {
      const isForPerson = t.payerPayee === personId || (t.assignments && t.assignments.some(a => a.personId === personId));
      if (!isForPerson) return false;
      if (!t.linkedToCard && linkedPairs.has(`${t.id}:${personId}`)) return false;
      return monthStr === null || format(getTransactionEffectiveMonth(t), 'yyyy-MM') === monthStr;
    });

    const withAmount = relevant
      .map(t => {
        let amount = t.amount;
        const assignment = t.assignments?.find(a => a.personId === personId);
        if (assignment) amount = assignment.amount;
        // A direção é por pessoa (assignments[].owedByPerson); lançamentos
        // antigos só têm a do lançamento inteiro.
        const direction = assignment?.owedByPerson ?? t.owedByPerson;
        return { ...t, amount, owedByPerson: t.type === 'income' ? true : direction !== false };
      })
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    // Dois sentidos: "ela me deve" (padrão, receivable) e "eu pago pra ela"
    // (owedByPerson === false, payable — associação sem divisão, ex: mesada).
    // Receita associada a pessoa é sempre receivable, mesmo que algum dado
    // legado tenha owedByPerson === false gravado.
    const items = withAmount.filter(t => t.type === 'income' || t.owedByPerson !== false);
    const payableItems = withAmount.filter(t => t.type !== 'income' && t.owedByPerson === false);

    const pending = items.filter(t => t.status === 'planned');
    const paid = items.filter(t => t.status === 'actual');
    const pendingTotal = sumMoney(pending, t => t.amount);
    const paidTotal = sumMoney(paid, t => t.amount);

    const payablePending = payableItems.filter(t => t.status === 'planned');
    const payablePaid = payableItems.filter(t => t.status === 'actual');
    const payablePendingTotal = sumMoney(payablePending, t => t.amount);
    const payablePaidTotal = sumMoney(payablePaid, t => t.amount);

    return {
      items, pending, paid, pendingTotal, paidTotal, total: pendingTotal + paidTotal,
      payableItems, payablePending, payablePaid, payablePendingTotal, payablePaidTotal, payableTotal: payablePendingTotal + payablePaidTotal,
      balance: round2(pendingTotal - payablePendingTotal)
    };
  };

  /**
   * Compensação: o que ela me deve e o que eu devo a ela se anulam ("zero a
   * zero") — esse vai-e-vem não é receita nem despesa de verdade, então sai
   * dos totais do mês. Só entra o que é receita (reembolso) do lado dela e
   * despesa do lado meu, separado por status pra nunca deixar total negativo.
   */
  const getNettedOut = (month: Date) => {
    const out = { incomePlanned: 0, incomeActual: 0, expensesPlanned: 0, expensesActual: 0 };
    people.forEach(person => {
      const c = getPersonMonthlyCharges(person.id, month);
      const sumIncome = (list: Transaction[]) => sumMoney(list.filter(t => t.type === 'income'), t => t.amount);
      const sumExpense = (list: Transaction[]) => sumMoney(list.filter(t => t.type !== 'income'), t => t.amount);
      const planned = Math.min(sumIncome(c.pending), sumExpense(c.payablePending));
      const actual = Math.min(sumIncome(c.paid), sumExpense(c.payablePaid));
      out.incomePlanned += planned;
      out.expensesPlanned += planned;
      out.incomeActual += actual;
      out.expensesActual += actual;
    });
    return out;
  };

  /**
   * "A receber de {pessoa}" — agrupa as receitas de reembolso pendentes de
   * uma pessoa num mês numa única entrada, no mesmo padrão da Fatura do
   * cartão nas Movimentações (uma linha por pessoa, em vez de uma por item).
   */
  const computePersonBill = (person: Person, month: Date): Transaction => {
    const monthStr = format(month, 'yyyy-MM');
    const inMonth = (t: Transaction) => t.payerPayee === person.id && format(getTransactionEffectiveMonth(t), 'yyyy-MM') === monthStr;
    const receivable = sumMoney(transactions
      .filter(t => isBundledIntoPersonBill(t) && t.type === 'income' && inMonth(t))
      , t => t.amount);
    const payable = sumMoney(transactions
      .filter(t => isBundledIntoPersonBill(t) && t.type !== 'income' && inMonth(t))
      , t => t.amount);
    const net = receivable - payable;
    return {
      id: `person-bill-${person.id}`,
      type: net >= 0 ? 'income' : 'expense',
      description: net >= 0 ? `A receber de ${person.name}` : `A pagar a ${person.name}`,
      amount: Math.abs(net),
      date: format(endOfMonth(month), 'yyyy-MM-dd'),
      category: 'Reembolso',
      status: 'planned',
      payerPayee: person.id,
      recurrence: 'none',
      assignments: []
    };
  };

  /**
   * Pendências de uma pessoa que "A receber de / A pagar a {pessoa}" agrupa:
   * receitas de reembolso dela e as despesas que devo a ela (inclusive as que
   * ela vinculou a mim, "shared-…"), pra não aparecerem de novo soltas na lista.
   */
  const isBundledIntoPersonBill = (t: Transaction) => {
    if (t.status !== 'planned' || !t.payerPayee || t.payerPayee === 'geral' || t.payerPayee === 'multi') return false;
    if (t.type === 'income') return !t.id.startsWith('shared-');
    return t.type === 'expense' && t.owedByPerson === false;
  };

  /** Pessoas com quem uma movimentação foi dividida/associada (pra pílula 🤝 + fotos). */
  const sharedWithOf = (t: Transaction) => {
    const ids = t.assignments && t.assignments.length > 0
      ? t.assignments.map(a => a.personId)
      : (t.payerPayee && t.payerPayee !== 'geral' && t.payerPayee !== 'multi' ? [t.payerPayee] : []);
    return ids
      .map(id => people.find(pp => pp.id === id))
      .filter((pp): pp is Person => !!pp)
      .map(pp => ({ name: pp.name, image: pp.image }));
  };

  // Grouping logic
  const groupedTransactions = useMemo(() => {
    let list = [...transactions];

    // Calculate card bills for 'despesas' tab if grouped by date or category
    if (activeTab === 'despesas') {
      const cardBills: Transaction[] = cards
        .map(card => computeCardBill(card, currentDate, true))
        .filter(bill => bill.amount > 0);
      
      list = [...list, ...cardBills];
    }

    if (activeTab === 'visao-geral') {
      const recent = [...transactions].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0, 5);
      const groups: Record<string, Transaction[]> = { 'Lançamentos Recentes': recent };
      return groups;
    }

    if (activeTab === 'receitas') {
      let income = transactions.filter(t => {
        const effectiveMonth = getTransactionEffectiveMonth(t);
        const isThisMonth = format(effectiveMonth, 'yyyy-MM') === format(currentDate, 'yyyy-MM');
        const matchesType = t.type === 'income';
        const matchesFilter = transactionFilter === 'all' ? true : (t.status === 'planned');
        return matchesType && isThisMonth && matchesFilter;
      });

      if (sortMode === 'min') income.sort((a,b) => a.amount - b.amount);
      else if (sortMode === 'max') income.sort((a,b) => b.amount - a.amount);
      else income.sort((a,b) => new Date(a.date).getTime() - new Date(b.date).getTime());

      const groups: Record<string, Transaction[]> = {};
      
      if (sortMode !== 'date') {
        groups['Todos os lançamentos'] = income;
      } else if (groupMode === 'category') {
        income.forEach(t => {
          const key = t.category || 'Outros';
          if (!groups[key]) groups[key] = [];
          groups[key].push(t);
        });
      } else if (groupMode === 'person') {
        income.forEach(t => {
          let key = 'Meus';
          if (t.payerPayee && t.payerPayee !== 'geral' && t.payerPayee !== 'multi') {
            const person = people.find(p => p.id === t.payerPayee);
            key = person ? person.name : 'Outros';
          } else if (t.payerPayee === 'multi') {
            key = 'Dividido';
          }
          if (!groups[key]) groups[key] = [];
          groups[key].push(t);
        });
      } else {
        income.forEach(t => {
          const dateKey = format(parseISO(t.date), 'yyyy-MM-dd');
          if (!groups[dateKey]) groups[dateKey] = [];
          groups[dateKey].push(t);
        });
      }
      return groups;
    }
    
    if (activeTab === 'despesas') {
      let expenses = list.filter(t => {
        const effectiveMonth = getTransactionEffectiveMonth(t);
        const isThisMonth = format(effectiveMonth, 'yyyy-MM') === format(currentDate, 'yyyy-MM');
        const matchesType = t.type === 'expense';
        const matchesFilter = transactionFilter === 'all' ? true : (t.status === 'planned');
        return matchesType && isThisMonth && matchesFilter;
      });

      if (sortMode === 'min') expenses.sort((a,b) => a.amount - b.amount);
      else if (sortMode === 'max') expenses.sort((a,b) => b.amount - a.amount);
      else expenses.sort((a,b) => new Date(a.date).getTime() - new Date(b.date).getTime());

      const groups: Record<string, Transaction[]> = {};
      
      if (sortMode !== 'date') {
        groups['Todos os lançamentos'] = expenses;
      } else if (groupMode === 'category') {
        expenses.forEach(t => {
          const key = t.category || 'Outros';
          if (!groups[key]) groups[key] = [];
          groups[key].push(t);
        });
      } else if (groupMode === 'person') {
        expenses.forEach(t => {
          let key = 'Meus';
          if (t.assignments && t.assignments.length > 0) {
            key = 'Dividido';
          } else if (t.payerPayee && t.payerPayee !== 'geral' && t.payerPayee !== 'multi') {
            const person = people.find(p => p.id === t.payerPayee);
            key = person ? person.name : 'Outros';
          } else if (t.id.startsWith('bill-')) {
            key = 'Meus';
          }
          if (!groups[key]) groups[key] = [];
          groups[key].push(t);
        });
      } else {
        expenses.forEach(t => {
          const dateKey = format(parseISO(t.date), 'yyyy-MM-dd');
          if (!groups[dateKey]) groups[dateKey] = [];
          groups[dateKey].push(t);
        });
      }
      return groups;
    }

    if (activeTab === 'cartoes') {
      let cardPurchases = transactions.filter(t => {
        if (t.type !== 'card_purchase') return false;
        
        const isThisCard = !selectedCard || t.cardId === selectedCard;
        if (!isThisCard) return false;

        const card = cards.find(c => c.id === t.cardId);
        if (!card) return false;

        return format(getTransactionEffectiveMonth(t), 'yyyy-MM') === format(currentDate, 'yyyy-MM');
      });

      if (sortMode === 'min') cardPurchases.sort((a,b) => a.amount - b.amount);
      else if (sortMode === 'max') cardPurchases.sort((a,b) => b.amount - a.amount);
      else cardPurchases.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

      const groups: Record<string, Transaction[]> = {};
      
      if (sortMode !== 'date') {
        groups['Todos os lançamentos'] = cardPurchases;
      } else if (groupMode === 'category') {
        cardPurchases.forEach(t => {
          const key = t.category || 'Outros';
          if (!groups[key]) groups[key] = [];
          groups[key].push(t);
        });
      } else {
        cardPurchases.forEach(t => {
          const dateKey = format(parseISO(t.date), 'yyyy-MM-dd');
          if (!groups[dateKey]) groups[dateKey] = [];
          groups[dateKey].push(t);
        });
      }
      return groups;
    }

    return {};
  }, [transactions, activeTab, selectedCard, transactionFilter, currentDate, cards, groupMode, sortMode]);

  // Listas da tela "Movimentações" (nav unificada de receitas + despesas, com
  // sub-abas "Movimentações" / "A pagar" / "A receber" no estilo da referência).
  const movimentacoesLists: { all: Transaction[]; aPagar: Transaction[]; aReceber: Transaction[] } = useMemo(() => {
    const cardBills: Transaction[] = cards
      .map(card => computeCardBill(card, currentDate, true))
      .filter(bill => bill.amount > 0 && !isCardBillPaid(bill.cardId as string, currentDate));

    // Igual à fatura do cartão: agrupa as pendências de cada pessoa (100%
    // atribuídas a ela, não pagas) numa única entrada "Pendências {pessoa}"
    // em vez de listar cada lançamento avulso.
    const personBills: Transaction[] = people
      .map(person => computePersonBill(person, currentDate))
      .filter(bill => bill.amount > 0);

    const monthTransactions: Transaction[] = [
      ...transactions.filter(t => t.type !== 'card_purchase' && !isBundledIntoPersonBill(t)),
      ...cardBills,
      ...personBills
    ].filter(t =>
      format(getTransactionEffectiveMonth(t), 'yyyy-MM') === format(currentDate, 'yyyy-MM')
    );

    const cmp = (a: Transaction, b: Transaction) => {
      const diff = movSortBy === 'amount'
        ? a.amount - b.amount
        : new Date(a.date).getTime() - new Date(b.date).getTime();
      return movSortDir === 'asc' ? diff : -diff;
    };
    const all: Transaction[] = [...monthTransactions].sort(cmp);
    const aPagar: Transaction[] = monthTransactions
      .filter(t => t.type !== 'income' && t.status === 'planned')
      .sort(cmp);
    const aReceber: Transaction[] = monthTransactions
      .filter(t => t.type === 'income' && t.status === 'planned')
      .sort(cmp);

    return { all, aPagar, aReceber };
  }, [transactions, cards, people, currentDate, movSortBy, movSortDir]);

  // Form State
  const [newTransaction, setNewTransaction] = useState<Partial<Transaction>>({
    type: 'expense',
    date: format(new Date(), 'yyyy-MM-dd'),
    status: 'actual',
    recurrence: 'none',
    category: '',
    payerPayee: 'geral',
    description: '',
    amount: 0
  });
  const [isInstallment, setIsInstallment] = useState(false);
  const [installmentCount, setInstallmentCount] = useState(2);
  const [isRecurrent, setIsRecurrent] = useState(false);
  const [recurrenceDateMode, setRecurrenceDateMode] = useState<'fixed' | 'businessDay'>('fixed');
  const [recurrenceBusinessDay, setRecurrenceBusinessDay] = useState(5);
  // Parcelado: o valor digitado é o de cada parcela ou o total da compra.
  const [installmentValueMode, setInstallmentValueMode] = useState<'parcel' | 'total'>('parcel');
  const [newPersonName, setNewPersonName] = useState('');
  const [newPersonColor, setNewPersonColor] = useState('');
  // Ao adicionar: pergunta se a pessoa já usa o app (busca por usuário) ou é um cadastro manual.
  const [personMode, setPersonMode] = useState<'ask' | 'app' | 'manual'>('ask');
  const [newPersonPhone, setNewPersonPhone] = useState('');
  const [newPersonImage, setNewPersonImage] = useState('');
  const [personLinkQuery, setPersonLinkQuery] = useState('');
  const [personLinkResults, setPersonLinkResults] = useState<PublicProfile[]>([]);
  const [personLinkSelected, setPersonLinkSelected] = useState<PublicProfile | null>(null);
  const [personLinkSearching, setPersonLinkSearching] = useState(false);
  const [quickAssignQuery, setQuickAssignQuery] = useState('');
  const [quickAssignSubmitting, setQuickAssignSubmitting] = useState(false);
  const [newCardName, setNewCardName] = useState('');
  const [newCardClosingDay, setNewCardClosingDay] = useState('');
  const [newCardDueDay, setNewCardDueDay] = useState('');
  const [newCardColor, setNewCardColor] = useState('#8A7FF5');
  const [assignmentMode, setAssignmentMode] = useState<'single' | 'split'>('single');
  const [personSplits, setPersonSplits] = useState<{ personId: string; type: 'value' | 'parts' | 'percentage'; value: string; owes?: boolean }[]>([]);
  // "Igual com você": você entra na divisão como mais uma parte. Desligado, o valor todo se divide só entre as pessoas.
  const [shareWithMe, setShareWithMe] = useState(true);
  const [editingShareId, setEditingShareId] = useState<string | null>(null);
  // Quantos meses uma recorrência dura (vira recurrenceEndDate).
  const [recurrenceCount, setRecurrenceCount] = useState(12);
  // Texto sendo digitado no número de parcelas/meses (null = mostra o valor atual).
  const [repeatDraft, setRepeatDraft] = useState<string | null>(null);

  const colorInputRef = React.useRef<HTMLInputElement>(null);
  const cardsCarouselRef = React.useRef<HTMLDivElement>(null);
  const CARD_CAROUSEL_ITEM_WIDTH = 296; // 280px card + 16px gap

  const handleCardsCarouselScroll = () => {
    const el = cardsCarouselRef.current;
    if (!el || cards.length === 0) return;
    const index = Math.round(el.scrollLeft / CARD_CAROUSEL_ITEM_WIDTH);
    const clamped = Math.max(0, Math.min(cards.length - 1, index));
    const card = cards[clamped];
    if (card && card.id !== selectedCard) setSelectedCard(card.id);
  };

  // Ao abrir a aba Cartões, leva o carrossel direto ao cartão selecionado.
  useEffect(() => {
    if (activeTab !== 'cartoes') return;
    return scrollCarouselToIndex(() => cardsCarouselRef.current, cards.findIndex(c => c.id === selectedCard));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Abrir Cartões pelo menu sempre começa no primeiro cartão e na fatura do mês que vem
  // (a que está para fechar). Atalhos que escolhem cartão/mês (fatura, busca, miniatura) marcam
  // `cardsDeepLink` e mantêm o que escolheram.
  const cardsDeepLink = React.useRef(false);
  const cardsTabReady = React.useRef(false);
  const cardsTabMonth = React.useRef<{ set: Date; prev: Date } | null>(null);
  useEffect(() => {
    if (activeTab !== 'cartoes') {
      cardsTabReady.current = false;
      cardsDeepLink.current = false;
      return;
    }
    if (cardsTabReady.current || cards.length === 0) return;
    cardsTabReady.current = true;
    if (cardsDeepLink.current) { cardsDeepLink.current = false; return; }
    const next = startOfMonth(addMonths(new Date(), 1));
    setSelectedCard(cards[0].id);
    setCurrentDate(next);
    cardsTabMonth.current = { set: next, prev: currentDate };
    return scrollCarouselToIndex(() => cardsCarouselRef.current, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, cards.length]);
  // Ao sair de Cartões, devolve o mês que estava antes, se ele não foi trocado lá dentro.
  useEffect(() => {
    if (activeTab === 'cartoes' || !cardsTabMonth.current) return;
    const { set, prev: before } = cardsTabMonth.current;
    cardsTabMonth.current = null;
    setCurrentDate(cur => (format(cur, 'yyyy-MM') === format(set, 'yyyy-MM') ? before : cur));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Gráfico de evolução da fatura (aba Cartões, mobile) — 6 meses do cartão
  // ativo; clicar numa barra seleciona o mês e mostra os itens logo abaixo.
  const [selectedBillDate, setSelectedBillDate] = useState<Date>(currentDate);

  // Estorno no cartão: valor que abate a fatura (ver REFUND_CATEGORY).
  const [isRefundOpen, setIsRefundOpen] = useState(false);
  const [refundDesc, setRefundDesc] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundDate, setRefundDate] = useState('');
  const [refundSaving, setRefundSaving] = useState(false);
  const openRefund = () => {
    const card = cards.find(c => c.id === selectedCard) || cards[0];
    // Sugere uma data que caia na fatura que está aberta na tela.
    const todayIso = format(new Date(), 'yyyy-MM-dd');
    const inBill = (iso: string) => !!card && format(getTransactionEffectiveMonth({ type: 'card_purchase', cardId: card.id, date: iso, category: REFUND_CATEGORY } as Transaction), 'yyyy-MM') === format(selectedBillDate, 'yyyy-MM');
    let suggested = todayIso;
    if (!inBill(todayIso)) {
      const first = startOfMonth(selectedBillDate);
      for (let d = 0; d < 62; d++) {
        const iso = format(addDays(subMonths(first, 1), d), 'yyyy-MM-dd');
        if (inBill(iso)) { suggested = iso; break; }
      }
    }
    setRefundDesc('');
    setRefundAmount('');
    setRefundDate(suggested);
    setIsRefundOpen(true);
  };
  useEffect(() => {
    if (activeTab === 'cartoes') setSelectedBillDate(currentDate);
  }, [selectedCard, activeTab, currentDate]);

  const CHART_MONTHS_HISTORY = 24;
  const CHART_BAR_WIDTH = 48;

  const cardBillHistory = useMemo(() => {
    const activeCard = cards.find(c => c.id === selectedCard) || cards[0];
    if (!activeCard) return [];

    // A janela padrão vai só até o mês atual, mas parcelamentos longos criam
    // faturas em meses futuros — estende a janela até a última fatura real
    // desse cartão (parcelas futuras), pra não escondê-las do gráfico.
    const cardPurchaseMonths = transactions
      .filter(t => t.type === 'card_purchase' && t.cardId === activeCard.id)
      .map(t => getTransactionEffectiveMonth(t));
    const latestPurchaseMonth = cardPurchaseMonths.length > 0
      ? cardPurchaseMonths.reduce((a, b) => (a > b ? a : b))
      : currentDate;
    const monthsAhead = Math.max(0, differenceInMonths(startOfMonth(latestPurchaseMonth), startOfMonth(currentDate)));
    const totalMonths = CHART_MONTHS_HISTORY + monthsAhead;

    const points = Array.from({ length: totalMonths }).map((_, i) => {
      const monthDate = subMonths(currentDate, CHART_MONTHS_HISTORY - 1 - i);
      const bill = computeCardBill(activeCard, monthDate);
      return { monthKey: format(monthDate, 'yyyy-MM'), label: format(monthDate, 'MMM', { locale: ptBR }), amount: bill.amount };
    });
    // Só mostra a partir do primeiro mês com fatura (evita meses vazios no
    // início do intervalo); o mês atual sempre fica, mesmo com fatura zerada.
    const firstWithBill = points.findIndex(p => p.amount > 0);
    return firstWithBill === -1 ? points.slice(-1) : points.slice(firstWithBill);
  }, [cards, selectedCard, currentDate, transactions]);

  const billChartScrollRef = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = billChartScrollRef.current;
    if (!el || cardBillHistory.length === 0) return;
    const selectedMonthKey = format(selectedBillDate, 'yyyy-MM');
    const index = cardBillHistory.findIndex(p => p.monthKey === selectedMonthKey);
    const targetIndex = index === -1 ? cardBillHistory.length - 1 : index;
    const barCenter = targetIndex * CHART_BAR_WIDTH + CHART_BAR_WIDTH / 2;
    const target = barCenter - el.clientWidth / 2;
    el.scrollLeft = Math.max(0, target);
  }, [selectedCard, currentDate, selectedBillDate, cards.length, activeTab]);

  // Data da compra original: parcelas cobradas em meses seguintes contam pela
  // data da 1ª parcela (a compra de fato), não pela data em que cada uma vence.
  const purchaseDateOf = useMemo(() => {
    const firstOfSeries = new Map<string, string>();
    transactions.forEach(t => {
      if (t.type === 'card_purchase' && t.seriesId && t.installments) {
        const prev = firstOfSeries.get(t.seriesId);
        if (!prev || t.date < prev) firstOfSeries.set(t.seriesId, t.date);
      }
    });
    return (t: Transaction): string => {
      if (t.installments) {
        const first = t.seriesId ? firstOfSeries.get(t.seriesId) : undefined;
        if (first) return first;
        if (t.installments.current > 1) return format(addMonths(parseISO(t.date), -(t.installments.current - 1)), 'yyyy-MM-dd');
      }
      return t.date;
    };
  }, [transactions]);

  /** Mais recente primeiro: data da compra e, no mesmo dia, o que foi adicionado por último. */
  const compareByPurchaseDesc = (a: Transaction, b: Transaction) => {
    const da = purchaseDateOf(a), db = purchaseDateOf(b);
    if (da !== db) return da < db ? 1 : -1;
    // Sem createdAt (criado agora/offline) conta como o mais novo.
    const ca = a.createdAt ? Date.parse(a.createdAt) : Number.MAX_SAFE_INTEGER;
    const cb = b.createdAt ? Date.parse(b.createdAt) : Number.MAX_SAFE_INTEGER;
    if (ca !== cb) return cb > ca ? 1 : -1;
    // Parcelas da mesma compra: a de número maior primeiro não faz sentido; mantém a ordem natural.
    return (a.installments?.current ?? 0) - (b.installments?.current ?? 0);
  };

  const cardBillItems = useMemo(() => {
    const activeCard = cards.find(c => c.id === selectedCard) || cards[0];
    if (!activeCard) return [];
    return transactions
      .filter(t => t.type === 'card_purchase' && t.cardId === activeCard.id && format(getTransactionEffectiveMonth(t), 'yyyy-MM') === format(selectedBillDate, 'yyyy-MM'))
      .sort(compareByPurchaseDesc);
  }, [cards, selectedCard, transactions, selectedBillDate, purchaseDateOf]);

  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const [showSeriesEditDialog, setShowSeriesEditDialog] = useState(false);
  const [forcedSeriesMode, setForcedSeriesMode] = useState<'single' | 'future' | null>(null);

  const lastProcessedAmountRef = useRef<string>(amountInput);
  const lastProcessedPeopleCountRef = useRef<number>(personSplits.length);

  useEffect(() => {
    if (personSplits.length > 0 && globalSplitType === 'value') {
      const currentAmount = amountInput;
      const currentCount = personSplits.length;
      
      if (lastProcessedAmountRef.current !== currentAmount || lastProcessedPeopleCountRef.current !== currentCount) {
        const amount = parseCurrency(currentAmount);
        const perPerson = Math.floor(amount / currentCount);
        const remainder = amount % currentCount;
        
        setPersonSplits(prev => prev.map((s, idx) => ({
            ...s,
            value: maskCurrency(String((idx === 0 ? perPerson + remainder : perPerson) * 100))
        })));
        
        lastProcessedAmountRef.current = currentAmount;
        lastProcessedPeopleCountRef.current = currentCount;
      }
    }
  }, [amountInput, personSplits.length, globalSplitType]);

  // Aba Pessoas (mobile) — mesmo padrão da aba Cartões: carrossel + gráfico
  // de evolução mensal + lista do mês selecionado.
  const [showPersonForm, setShowPersonForm] = useState(false);
  const peopleCarouselRef = React.useRef<HTMLDivElement>(null);
  const PEOPLE_CAROUSEL_ITEM_WIDTH = 226; // 210px card + 16px gap

  const handlePeopleCarouselScroll = () => {
    const el = peopleCarouselRef.current;
    if (!el || sortedPeople.length === 0) return;
    const index = Math.round(el.scrollLeft / PEOPLE_CAROUSEL_ITEM_WIDTH);
    const clamped = Math.max(0, Math.min(sortedPeople.length - 1, index));
    const person = sortedPeople[clamped];
    if (person && person.id !== selectedPersonId) setSelectedPersonId(person.id);
  };

  // Arrastar pelas bolinhas: a posição do dedo na faixa vira a posição no carrossel
  // (sem o "encaixe" durante o arrasto, que o deixaria lento); ao soltar ele encaixa na pessoa.
  const scrubPeople = (e: React.PointerEvent<HTMLDivElement>, start = false) => {
    const el = peopleCarouselRef.current;
    if (!el) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (e.clientX - rect.left - 24) / Math.max(1, rect.width - 48)));
    if (start) el.style.scrollSnapType = 'none';
    el.style.scrollBehavior = 'auto';
    el.scrollLeft = f * (el.scrollWidth - el.clientWidth);
  };
  const endScrubPeople = () => {
    const el = peopleCarouselRef.current;
    if (!el) return;
    const index = Math.max(0, Math.min(sortedPeople.length - 1, Math.round(el.scrollLeft / PEOPLE_CAROUSEL_ITEM_WIDTH)));
    el.style.scrollSnapType = '';
    scrollCarouselToIndex(() => peopleCarouselRef.current, index);
  };

  // Ao abrir a aba (ex: tocando numa pessoa na página inicial), leva o
  // carrossel direto ao card da pessoa selecionada.
  useEffect(() => {
    if (activeTab !== 'pessoas') return;
    return scrollCarouselToIndex(() => peopleCarouselRef.current, sortedPeople.findIndex(p => p.id === selectedPersonId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Mês mostrado em Pessoas: acompanha o mês selecionado no app (não o de hoje)
  // e vale para todos os cards; trocar de pessoa mantém o mês.
  const [selectedChargeDate, setSelectedChargeDate] = useState<Date>(currentDate);
  useEffect(() => {
    if (activeTab === 'pessoas') setSelectedChargeDate(currentDate);
  }, [activeTab, currentDate]);

  // Quem mais te deve primeiro ... quem você mais deve; saldo zerado por último.
  const sortPeopleByBalance = (list: Person[], month: Date) =>
    list
      .map(p => ({ p, balance: getPersonMonthlyCharges(p.id, month).balance }))
      .sort((a, b) => (a.balance === 0 ? 1 : 0) - (b.balance === 0 ? 1 : 0) || b.balance - a.balance)
      .map(x => x.p);
  /** Temporária só aparece nos meses em que tem algo (a pagar ou a receber, mesmo já quitado). */
  const isPersonShownIn = (p: Person, month: Date) => {
    if (!p.temporary) return true;
    const c = getPersonMonthlyCharges(p.id, month);
    return c.items.length > 0 || c.payableItems.length > 0;
  };
  const sortedPeople = sortPeopleByBalance(people.filter(p => isPersonShownIn(p, selectedChargeDate)), selectedChargeDate);

  const personChargeHistory = useMemo(() => {
    const activePerson = people.find(p => p.id === selectedPersonId) || sortedPeople[0];
    if (!activePerson) return [];
    // Inclui também os meses futuros (ex: despesas recorrentes do ano que vem).
    const FUTURE_MONTHS = 36;
    const points = Array.from({ length: CHART_MONTHS_HISTORY + FUTURE_MONTHS }).map((_, i) => {
      const monthDate = subMonths(currentDate, CHART_MONTHS_HISTORY - 1 - i);
      const charges = getPersonMonthlyCharges(activePerson.id, monthDate);
      // Em aberto = ainda há algo a receber ou a pagar nesse mês (marcado no gráfico).
      const open = charges.pending.length > 0 || charges.payablePending.length > 0;
      return { monthKey: format(monthDate, 'yyyy-MM'), label: format(monthDate, 'MMM', { locale: ptBR }), amount: charges.total + charges.payableTotal, open };
    });
    const currentIdx = CHART_MONTHS_HISTORY - 1;
    let lastWithCharge = currentIdx;
    points.forEach((pt, i) => { if (pt.amount > 0 && i > lastWithCharge) lastWithCharge = i; });
    const visible = points.slice(0, lastWithCharge + 1);
    const firstWithCharge = visible.findIndex(p => p.amount > 0);
    return firstWithCharge === -1 ? visible.slice(currentIdx) : visible.slice(firstWithCharge);
  }, [people, selectedPersonId, currentDate, transactions]);

  const personChargeScrollRef = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = personChargeScrollRef.current;
    if (!el || personChargeHistory.length === 0) return;
    const selectedMonthKey = format(selectedChargeDate, 'yyyy-MM');
    const index = personChargeHistory.findIndex(p => p.monthKey === selectedMonthKey);
    const targetIndex = index === -1 ? personChargeHistory.length - 1 : index;
    const barCenter = targetIndex * CHART_BAR_WIDTH + CHART_BAR_WIDTH / 2;
    const target = barCenter - el.clientWidth / 2;
    el.scrollLeft = Math.max(0, target);
  }, [selectedPersonId, currentDate, selectedChargeDate, people.length, activeTab]);

  const togglePersonSplit = (personId: string) => {
    const isSelected = personSplits.some(s => s.personId === personId);
    const newSplits = isSelected
      ? personSplits.filter(s => s.personId !== personId)
      : [...personSplits, { personId, type: 'parts' as const, value: '1', owes: true }];
    if (!isSelected && personSplits.length === 0) setShareWithMe(newTransaction.type !== 'income');
    if (isSelected && editingShareId === personId) setEditingShareId(null);
    setPersonSplits(newSplits);
    setNewTransaction(prev => ({
      ...prev,
      payerPayee: newSplits.length === 0 ? 'geral' : newSplits.length === 1 ? newSplits[0].personId : 'multi'
    }));
  };

  /** Alterna a pessoa única entre "recebe o valor cheio do lançamento" (padrão) e "recebe um valor parcial digitado". */
  const setSinglePersonPartial = (partial: boolean) => {
    setPersonSplits(prev => prev.map(s => partial
      ? { ...s, type: 'value' as const, value: amountInput }
      : { ...s, type: 'parts' as const, value: '1' }
    ));
  };

  /** Pessoas ordenadas por quantas vezes já foram associadas a um lançamento — base pros chips "frequentes" do buscador de Associar a pessoas. */
  const frequentPeople = useMemo(() => {
    const counts = new Map<string, number>();
    transactions.forEach(t => {
      if (t.payerPayee && t.payerPayee !== 'geral' && t.payerPayee !== 'multi') {
        counts.set(t.payerPayee, (counts.get(t.payerPayee) || 0) + 1);
      }
      t.assignments?.forEach(a => counts.set(a.personId, (counts.get(a.personId) || 0) + 1));
    });
    return [...people]
      .filter(p => p.visible !== false)
      .sort((a, b) => (counts.get(b.id) || 0) - (counts.get(a.id) || 0));
  }, [people, transactions]);

  const FREQUENT_PEOPLE_COUNT = 6;

  /** Sem busca: só as pessoas mais frequentes (+ quem já está selecionado, mesmo se não for frequente). Buscando: filtra todo mundo pelo nome. */
  const personSearchResults = useMemo(() => {
    const query = quickAssignQuery.trim();
    if (!query) {
      const top = frequentPeople.filter(p => !p.temporary).slice(0, FREQUENT_PEOPLE_COUNT);
      const selectedExtra = frequentPeople.filter(p => !top.some(t => t.id === p.id) && personSplits.some(s => s.personId === p.id));
      return [...top, ...selectedExtra];
    }
    return frequentPeople.filter(p => matchesQuery(query, p.name));
  }, [frequentPeople, quickAssignQuery, personSplits]);

  /** Usa o texto buscado como pessoa temporária: só o nome, sem cadastro. */
  const addTemporaryPerson = () => {
    const name = quickAssignQuery.trim().replace(/^@+/, '').trim();
    if (!name) return;
    const existing = people.find(p => p.temporary && normalizeText(p.name) === normalizeText(name));
    const person: Person = existing ?? { id: TEMP_PREFIX + name, name, image: '', visible: true, temporary: true };
    if (!existing) setDraftTempPeople(prev => [...prev, person]);
    if (!personSplits.some(sp => sp.personId === person.id)) togglePersonSplit(person.id);
    setQuickAssignQuery('');
  };

  /** Atribui alguém a um lançamento buscando por @usuário; se a pessoa ainda não existir, cadastra na hora. */
  const handleQuickAssignPerson = async () => {
    const raw = quickAssignQuery.trim();
    if (!raw || !user || quickAssignSubmitting) return;
    setQuickAssignSubmitting(true);
    try {
      const looksLikeUsername = /^@?[a-zA-Z0-9_.]+$/.test(raw) && !raw.includes(' ');
      if (looksLikeUsername) {
        const cleaned = raw.replace(/^@+/, '');
        const matches = await api.searchProfilesByUsername(cleaned, user.id);
        const profile = matches.find(m => m.username?.toLowerCase() === cleaned.toLowerCase()) || matches[0];
        if (profile) {
          let existing = people.find(p => p.linkedUserId === profile.id);
          if (!existing) {
            await api.createPerson(user.id, {
              name: [profile.firstName, profile.lastName].filter(Boolean).join(' ') || profile.nickname || profile.username || cleaned,
              linkedUserId: profile.id,
              visible: true
            });
            const refreshed = await api.fetchPeople(user.id);
            existing = refreshed.find(p => p.linkedUserId === profile.id);
            if (existing) setPeople(refreshed);
          }
          if (existing) {
            togglePersonSplit(existing.id);
            setQuickAssignQuery('');
            setQuickAssignSubmitting(false);
            return;
          }
        }
      }

      // Não é um @usuário conhecido: cadastra como uma pessoa nova (só com o nome)
      const name = raw.replace(/^@+/, '');
      await api.createPerson(user.id, { name, visible: true });
      const refreshed = await api.fetchPeople(user.id);
      setPeople(refreshed);
      const created = [...refreshed].reverse().find(p => p.name === name);
      if (created) togglePersonSplit(created.id);
      setQuickAssignQuery('');
    } catch (err) {
      handleSupabaseError(err, OperationType.WRITE, 'people');
    } finally {
      setQuickAssignSubmitting(false);
    }
  };

  // Divide em centavos exatos: valores digitados e % entram como estão; o que
  // sobra é repartido igualmente entre as "partes", sempre truncando para
  // centavos, e os centavos que sobram vão para a primeira parte da lista.
  const getAssignmentsFromSplits = (total: number, splits: { personId: string; type: 'value' | 'parts' | 'percentage'; value: string }[]) => {
    const totalCents = toCents(total);
    const cents = splits.map(s => {
      if (s.type === 'value') return toCents(parseCurrency(s.value));
      if (s.type === 'percentage') return Math.round(totalCents * (Number(s.value.replace(',', '.')) || 0) / 100);
      return 0;
    });
    const fixedCents = cents.reduce((acc, c) => acc + c, 0);
    const remainingCents = Math.max(0, totalCents - fixedCents);
    const partWeights = splits.map(s => (s.type === 'parts' ? Math.max(0, Number(s.value) || 0) : 0));
    const totalParts = partWeights.reduce((acc, w) => acc + w, 0);
    if (totalParts > 0) {
      let given = 0;
      partWeights.forEach((w, idx) => {
        if (w <= 0) return;
        cents[idx] = Math.floor((remainingCents * w) / totalParts);
        given += cents[idx];
      });
      const firstPart = partWeights.findIndex(w => w > 0);
      cents[firstPart] += remainingCents - given;
    }
    return splits.map((s, idx) => ({ personId: s.personId, amount: cents[idx] / 100 }));
  };

  // Foto escolhida aguardando enquadramento (pessoa ou perfil).
  const carouselDrag = useDragScroll();
  const [cropSrc, setCropSrc] = useState<string | null>(null);
  const [cropTarget, setCropTarget] = useState<'person' | 'profile'>('person');
  const readFileForCrop = (e: React.ChangeEvent<HTMLInputElement>, target: 'person' | 'profile') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      setCropTarget(target);
      setCropSrc(reader.result as string);
    };
    reader.readAsDataURL(file);
  };
  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => readFileForCrop(e, 'person');

  // Calculations
  const stats = useMemo(() => {
    const targetMonthStr = format(currentDate, 'yyyy-MM');

    // Compras no cartão entram pelo mês da fatura; o lançamento "Pagamento
    // Fatura" não entra (senão o cartão contaria duas vezes).
    const monthTransactions = transactions.filter(t => {
      if (isBillPaymentRow(t)) return false;
      const effectiveMonth = getTransactionEffectiveMonth(t);
      return format(effectiveMonth, 'yyyy-MM') === targetMonthStr;
    });

    // O que se anula entre mim e cada pessoa (ela me deve X / eu devo X) não
    // é receita nem despesa de verdade — sai dos totais.
    const netted = getNettedOut(currentDate);

    const incomePlanned = round2(sumMoney(monthTransactions
      .filter(t => t.type === 'income' && t.status === 'planned')
      , t => t.amount) - netted.incomePlanned);

    const incomeActual = round2(sumMoney(monthTransactions
      .filter(t => t.type === 'income' && t.status === 'actual')
      , t => t.amount) - netted.incomeActual);

    const expensesPlanned = round2(sumMoney(monthTransactions
      .filter(t => (t.type === 'expense' || t.type === 'card_purchase') && effectiveStatus(t) === 'planned')
      , t => billAmount(t)) - netted.expensesPlanned);

    const expensesActual = round2(sumMoney(monthTransactions
      .filter(t => (t.type === 'expense' || t.type === 'card_purchase') && effectiveStatus(t) === 'actual')
      , t => billAmount(t)) - netted.expensesActual);

    const incomeTotal = round2(incomeActual + incomePlanned);
    const expenseTotal = round2(expensesActual + expensesPlanned);

    const cardTotals = cards.map(card => ({
      ...card,
      total: sumMoney(transactions
        .filter(t => t.type === 'card_purchase' && t.cardId === card.id)
        , t => billAmount(t))
    }));

    return {
      incomePlanned,
      incomeActual,
      incomeTotal,
      expensesPlanned,
      expensesActual,
      expenseTotal,
      balance: round2(incomeActual - expensesActual),
      cardTotals
    };
  }, [transactions, cards, people, currentDate]);

  /** Receitas e despesas previstas de um mês (tudo, pago ou não), com as mesmas regras dos totais. */
  const monthTotals = (date: Date) => {
    const key = format(date, 'yyyy-MM');
    let income = 0;
    let expense = 0;
    transactions.forEach(t => {
      if (isBillPaymentRow(t) || format(getTransactionEffectiveMonth(t), 'yyyy-MM') !== key) return;
      if (t.type === 'income') income += t.amount;
      else expense += t.amount;
    });
    const netted = getNettedOut(date);
    income -= netted.incomePlanned + netted.incomeActual;
    expense -= netted.expensesPlanned + netted.expensesActual;
    return { income, expense, balance: round2(income - expense) };
  };

  /** Quanto já foi gasto (pago ou previsto) em cada categoria com orçamento no mês selecionado. */
  const budgetProgress = useMemo(() => {
    const key = format(currentDate, 'yyyy-MM');
    return categories
      .filter(c => (c.monthlyBudget ?? 0) > 0)
      .map(c => {
        const spent = sumMoney(transactions
          .filter(t => (t.type === 'expense' || t.type === 'card_purchase') && !isBillPaymentRow(t) &&
            (t.categoryId ? t.categoryId === c.id : t.category === c.name) &&
            format(getTransactionEffectiveMonth(t), 'yyyy-MM') === key)
          , t => billAmount(t));
        const budget = c.monthlyBudget as number;
        return { category: c, spent, budget, pct: budget > 0 ? spent / budget : 0 };
      })
      .sort((a, b) => b.pct - a.pct);
  }, [categories, transactions, currentDate, cards]);

  // Balanço da página inicial: por padrão soma tudo do mês (pago ou não);
  // "Só concluídos" considera apenas o que já foi pago/recebido.
  const [onlyCompleted, setOnlyCompleted] = useState(() => {
    try { return localStorage.getItem('balanceOnlyCompleted') === '1'; } catch { return false; }
  });
  const toggleOnlyCompleted = () => {
    setOnlyCompleted(prev => {
      try { localStorage.setItem('balanceOnlyCompleted', prev ? '0' : '1'); } catch { /* sem armazenamento */ }
      return !prev;
    });
  };
  const homeIncome = onlyCompleted ? stats.incomeActual : stats.incomeTotal;
  const homeExpense = onlyCompleted ? stats.expensesActual : stats.expenseTotal;
  const homeBalance = homeIncome - homeExpense;

  const chartData = useMemo(() => {
    const targetMonth = format(currentDate, 'yyyy-MM');
    const currentMonthTransactions = transactions.filter(t =>
      !isBillPaymentRow(t) && format(getTransactionEffectiveMonth(t), 'yyyy-MM') === targetMonth &&
      (!onlyCompleted || effectiveStatus(t) === 'actual')
    );

    // Sem categoria entra em "Outras".
    const catOf = (t: Transaction) => (t.category && t.category.trim() ? t.category : 'Outras');
    const categories = Array.from(new Set(currentMonthTransactions.map(catOf)));
    return categories.map(cat => ({
      name: cat,
      value: sumMoney(currentMonthTransactions
        .filter(t => catOf(t) === cat && (t.type === 'expense' || t.type === 'card_purchase'))
        , t => billAmount(t))
    })).filter(d => d.value > 0);
  }, [transactions, currentDate, cards, onlyCompleted]);

  // Diagrama de Sankey (página inicial, computador): receitas -> despesas por categoria, sobra e poupado.
  const sankeyFlows = useMemo<ExpenseFlow[]>(() => {
    const targetMonth = format(currentDate, 'yyyy-MM');
    const map = new Map<string, number>();
    transactions.forEach(t => {
      if (isBillPaymentRow(t) || (t.type !== 'expense' && t.type !== 'card_purchase')) return;
      if (format(getTransactionEffectiveMonth(t), 'yyyy-MM') !== targetMonth) return;
      if (onlyCompleted && effectiveStatus(t) !== 'actual') return;
      const category = t.category && t.category.trim() ? t.category : 'Outras';
      map.set(category, (map.get(category) ?? 0) + billAmount(t));
    });
    return [...map.entries()].map(([category, value]) => ({ category, value }));
  }, [transactions, currentDate, cards, onlyCompleted]);
  // Fontes da receita do mês (por categoria; o que vem de pessoas aparece junto como "Pessoas").
  const sankeyIncomeSources = useMemo<IncomeSource[]>(() => {
    const targetMonth = format(currentDate, 'yyyy-MM');
    const map = new Map<string, number>();
    transactions.forEach(t => {
      if (t.type !== 'income' || isBillPaymentRow(t)) return;
      if (format(getTransactionEffectiveMonth(t), 'yyyy-MM') !== targetMonth) return;
      if (onlyCompleted && effectiveStatus(t) !== 'actual') return;
      // Tudo o que vem de pessoas (reembolsos das divisões e receitas associadas a alguém) fica junto em "Pessoas".
      const fromPerson = t.linkedToCard || t.category === 'Associado' || t.payerPayee === 'multi' || (!!t.payerPayee && people.some(pp => pp.id === t.payerPayee));
      const name = fromPerson ? 'Pessoas' : (t.category && t.category.trim() ? t.category : 'Outras receitas');
      map.set(name, (map.get(name) ?? 0) + t.amount);
    });
    return [...map.entries()].map(([name, value]) => ({ name, value, color: name === 'Pessoas' ? '#14B8A6' : (categories.find(c => c.name === name)?.color || '#1EBE8C') }));
  }, [transactions, currentDate, categories, people, onlyCompleted]);
  const sankeyCategoryColor = React.useCallback((name: string) => categories.find(c => c.name === name)?.color || '#8A7FF5', [categories]);
  // A receita do diagrama é ajustada para a Sobra bater com o balanço: Sobra = balanço do mês − poupado.
  // (O balanço desconta o que se anula com pessoas; as categorias aqui são os valores cheios.)
  // Categoria com saldo negativo (estorno no cartão) não é gasto: entra como "Estornos" do lado das entradas.
  const sankeyExpenseSum = sankeyFlows.reduce((a, f) => a + Math.max(0, f.value), 0);
  const sankeyCredits = sankeyFlows.reduce((a, f) => a + Math.max(0, -f.value), 0);
  const sankeyIncome = Math.max(0, homeIncome + (sankeyExpenseSum - sankeyCredits - homeExpense));
  // Poupado no mês = guardado − retirado (rendimento é ganho do dinheiro, não sai da receita).
  const sankeySaved = useMemo(() => {
    const key = format(currentDate, 'yyyy-MM');
    return sumMoney(savingsEntries.filter(e => e.date.slice(0, 7) === key), e => (e.kind === 'deposit' ? e.amount : e.kind === 'withdraw' ? -e.amount : 0));
  }, [savingsEntries, currentDate]);

  // 7 meses com o mês selecionado sempre no meio (3 antes, 3 depois). Segue o
  // mesmo critério do balanço: tudo do mês, ou só o concluído.
  const evolutionData = useMemo(() => {
    const data = [];
    for (let i = -3; i <= 3; i++) {
      const date = addMonths(currentDate, i);
      const monthKey = format(date, 'yyyy-MM');
      const monthTransactions = transactions.filter(t =>
        !isBillPaymentRow(t) && format(getTransactionEffectiveMonth(t), 'yyyy-MM') === monthKey &&
        (!onlyCompleted || effectiveStatus(t) === 'actual')
      );

      const netted = getNettedOut(date);
      const nettedIncome = netted.incomeActual + (onlyCompleted ? 0 : netted.incomePlanned);
      const nettedExpense = netted.expensesActual + (onlyCompleted ? 0 : netted.expensesPlanned);
      const income = round2(sumMoney(monthTransactions.filter(t => t.type === 'income'), t => t.amount) - nettedIncome);
      const expense = round2(sumMoney(monthTransactions.filter(t => t.type === 'expense' || t.type === 'card_purchase'), t => billAmount(t)) - nettedExpense);

      data.push({
        name: format(date, 'MMM', { locale: ptBR }),
        current: i === 0,
        receitas: Math.max(0, income),
        despesas: Math.max(0, expense),
        saldo: round2(income - expense)
      });
    }
    return data;
  }, [transactions, people, cards, currentDate, onlyCompleted]);

  const exportList = computeExportList();

  // Poupança: registrar quanto foi guardado (ou retirado) numa data.
  // Poupança usa o mesmo "Novo lançamento": é só trocar para o cofrinho ao lado de Receita/Despesa.
  const [isSavingsMode, setIsSavingsMode] = useState(false);
  const [savingsEditing, setSavingsEditing] = useState<SavingsEntry | null>(null);
  const [svKind, setSvKind] = useState<SavingsEntry['kind']>('deposit');
  const [svBank, setSvBank] = useState('');
  const [svPocket, setSvPocket] = useState('');
  const [svNote, setSvNote] = useState('');
  const [svSaving, setSvSaving] = useState(false);
  const openSavings = (opts?: { entry?: SavingsEntry; amount?: number; date?: string; kind?: SavingsEntry['kind']; bankId?: string | null; pocketId?: string | null }) => {
    handleOpenRegistrar();
    const e = opts?.entry ?? null;
    setSavingsEditing(e);
    setSvKind(e?.kind ?? opts?.kind ?? 'deposit');
    setSvBank(e ? (e.bankId ?? '') : (opts?.bankId ?? (savingsBanks.length === 1 ? savingsBanks[0].id : '')));
    setSvPocket(e ? (e.pocketId ?? '') : (opts?.pocketId ?? ''));
    setSvNote(e?.note ?? '');
    setAmountInput(e ? maskCurrency(String(toCents(e.amount))) : opts?.amount ? maskCurrency(String(toCents(opts.amount))) : '0,00');
    setNewTransaction(prev => ({ ...prev, date: e?.date ?? opts?.date ?? format(new Date(), 'yyyy-MM-dd') }));
    setIsSavingsMode(true);
  };
  useEffect(() => { if (!isRegistrarOpen) { setIsSavingsMode(false); setSavingsEditing(null); } }, [isRegistrarOpen]);

  useEffect(() => { if (svPocket && !savingsPockets.some(p => p.id === svPocket && p.bankId === svBank)) setSvPocket(''); }, [svBank, svPocket, savingsPockets]);

  const handleSaveSavings = async () => {
    if (!user || svSaving) return;
    const amount = parseCurrency(amountInput);
    const svDate = (newTransaction.date as string) || '';
    if (!amount || amount <= 0) { showAlert('Valor necessário', 'Informe o valor.'); return; }
    if (!svDate) { showAlert('Data necessária', 'Informe a data.'); return; }
    if (savingsMode === 'legacy' && svKind === 'yield') { showAlert('Rendimento indisponível', 'Para registrar rendimento, rode o arquivo supabase/savings.sql no SQL Editor do Supabase.'); return; }
    if (!requireOnline('Registrar poupança')) return;
    setSvSaving(true);
    try {
      const note = svNote.trim();
      // Só vale a caixinha que pertence ao banco escolhido.
      const pocketForSave = svBank && savingsPockets.some(p => p.id === svPocket && p.bankId === svBank) ? svPocket : null;
      if (savingsMode === 'table') {
        if (savingsEditing) {
          await api.updateSaving(savingsEditing.id, { kind: svKind, amount, date: svDate, note: note || null, ...(banksReady ? { bankId: svBank || null } : {}), ...(pocketsReady ? { pocketId: pocketForSave } : {}) });
          setSavingsTable(prev => prev.map(r => r.id === savingsEditing.id ? { ...r, kind: svKind, amount, date: svDate, note, bankId: banksReady ? (svBank || null) : r.bankId, pocketId: pocketsReady ? pocketForSave : r.pocketId } : r));
        } else {
          const row = await api.insertSaving(user.id, { kind: svKind, amount, date: svDate, note: note || null, bankId: banksReady ? (svBank || null) : null, pocketId: pocketsReady ? pocketForSave : null });
          setSavingsTable(prev => [...prev, { id: row.id, kind: row.kind, amount: Number(row.amount), date: row.date, note, bankId: banksReady ? (svBank || null) : null, pocketId: pocketsReady ? pocketForSave : null }]);
        }
      } else {
        // Modo provisório (SQL ainda não rodado): guarda como lançamento com categoria reservada.
        const description = note || (svKind === 'deposit' ? 'Poupança' : 'Retirada da poupança');
        const type: TransactionType = svKind === 'deposit' ? 'income' : 'expense';
        if (savingsEditing) {
          await api.updateTransaction(savingsEditing.id, { type, description, amount, date: svDate, actualDate: svDate });
          setSavingsRows(prev => prev.map(r => r.id === savingsEditing.id ? { ...r, type, description, amount, date: svDate, actualDate: svDate } : r));
        } else {
          const row = {
            id: api.newTransactionId(),
            userId: user.id,
            type,
            description,
            amount,
            date: svDate,
            category: SAVINGS_CATEGORY,
            recurrence: 'none' as RecurrenceType,
            recurrenceEndDate: null,
            installments: null,
            status: 'actual' as const,
            cardId: null,
            payerPayee: 'poupanca',
            assignments: [],
            linkedToCard: false,
            linkedTransactionId: null,
            seriesId: null,
            actualDate: svDate,
            owedByPerson: null
          } as Transaction & { userId: string };
          await api.insertTransactions([row]);
          setSavingsRows(prev => (prev.some(r => r.id === row.id) ? prev : [...prev, row]));
        }
        void loadTransactions();
      }
      setIsRegistrarOpen(false);
    } catch (err) {
      showAlert('Não foi possível salvar a poupança', extractErrorMessage(err));
    } finally {
      setSvSaving(false);
    }
  };
  const handleDeleteSavings = async () => {
    if (!savingsEditing || svSaving) return;
    if (!requireOnline('Excluir um registro da poupança')) return;
    setSvSaving(true);
    try {
      if (savingsMode === 'table') {
        await api.deleteSaving(savingsEditing.id);
        setSavingsTable(prev => prev.filter(r => r.id !== savingsEditing.id));
      } else {
        await api.deleteTransactions([savingsEditing.id]);
        setSavingsRows(prev => prev.filter(r => r.id !== savingsEditing.id));
        void loadTransactions();
      }
      setIsRegistrarOpen(false);
    } catch (err) {
      showAlert('Não foi possível excluir', extractErrorMessage(err));
    } finally {
      setSvSaving(false);
    }
  };
  // Bancos da poupança (nome e cor).
  const [isBankOpen, setIsBankOpen] = useState(false);
  const [bankEditing, setBankEditing] = useState<SavingsBank | null>(null);
  const [bankName, setBankName] = useState('');
  const [bankColor, setBankColor] = useState(BANK_COLORS[0]);
  const [bankSaving, setBankSaving] = useState(false);
  const openBank = (b?: SavingsBank, fromSavings = false) => {
    setBankEditing(b ?? null);
    setBankName(b?.name ?? '');
    setBankColor(b?.color ?? BANK_COLORS[savingsBanks.length % BANK_COLORS.length]);
    void fromSavings;
    setIsBankOpen(true);
  };
  const handleSaveBank = async () => {
    if (!user || bankSaving) return;
    const name = bankName.trim();
    if (!name) { showAlert('Nome necessário', 'Informe o nome do banco.'); return; }
    if (!requireOnline('Salvar banco')) return;
    setBankSaving(true);
    try {
      if (bankEditing) {
        await api.updateSavingsBank(bankEditing.id, { name, color: bankColor });
        setSavingsBanks(prev => prev.map(b => b.id === bankEditing.id ? { ...b, name, color: bankColor } : b));
      } else {
        const row = await api.insertSavingsBank(user.id, { name, color: bankColor });
        setSavingsBanks(prev => [...prev, row]);
        if (isRegistrarOpen && isSavingsMode) setSvBank(row.id);
      }
      setIsBankOpen(false);
    } catch (err) {
      showAlert('Não foi possível salvar o banco', extractErrorMessage(err));
    } finally {
      setBankSaving(false);
    }
  };
  const handleDeleteBank = async () => {
    if (!bankEditing || bankSaving) return;
    const count = savingsTable.filter(e => e.bankId === bankEditing.id).length;
    if (!window.confirm(count > 0 ? `Apagar "${bankEditing.name}" e os ${count} registros dele? Isso não pode ser desfeito.` : `Apagar "${bankEditing.name}"?`)) return;
    if (!requireOnline('Excluir banco')) return;
    setBankSaving(true);
    try {
      await api.deleteSavingsBank(bankEditing.id);
      setSavingsBanks(prev => prev.filter(b => b.id !== bankEditing.id));
      setSavingsTable(prev => prev.filter(e => e.bankId !== bankEditing.id));
      setSavingsPockets(prev => prev.filter(p => p.bankId !== bankEditing.id));
      setIsBankOpen(false);
    } catch (err) {
      showAlert('Não foi possível apagar o banco', extractErrorMessage(err));
    } finally {
      setBankSaving(false);
    }
  };
  // Caixinhas: divisões de um banco (ex.: Viagem, Emergência).
  const [isPocketOpen, setIsPocketOpen] = useState(false);
  const [pocketEditing, setPocketEditing] = useState<SavingsPocket | null>(null);
  const [pocketBankId, setPocketBankId] = useState('');
  const [pocketName, setPocketName] = useState('');
  const [pocketSaving, setPocketSaving] = useState(false);
  const openPocket = (opts: { pocket?: SavingsPocket; bankId?: string }) => {
    setPocketEditing(opts.pocket ?? null);
    setPocketBankId(opts.pocket?.bankId ?? opts.bankId ?? '');
    setPocketName(opts.pocket?.name ?? '');
    setIsPocketOpen(true);
  };
  const handleSavePocket = async () => {
    if (!user || pocketSaving) return;
    const name = pocketName.trim();
    if (!name) { showAlert('Nome necessário', 'Informe o nome da caixinha.'); return; }
    if (!pocketBankId) { showAlert('Banco necessário', 'Escolha o banco da caixinha.'); return; }
    if (savingsPockets.some(p => p.bankId === pocketBankId && p.id !== pocketEditing?.id && p.name.trim().toLowerCase() === name.toLowerCase())) {
      showAlert('Caixinha repetida', 'Já existe uma caixinha com esse nome neste banco.');
      return;
    }
    if (!requireOnline('Salvar caixinha')) return;
    setPocketSaving(true);
    try {
      if (pocketEditing) {
        await api.updateSavingsPocket(pocketEditing.id, { name });
        setSavingsPockets(prev => prev.map(p => p.id === pocketEditing.id ? { ...p, name } : p));
      } else {
        const row = await api.insertSavingsPocket(user.id, { bankId: pocketBankId, name });
        setSavingsPockets(prev => [...prev, row]);
        if (isRegistrarOpen && isSavingsMode && svBank === pocketBankId) setSvPocket(row.id);
      }
      setIsPocketOpen(false);
    } catch (err) {
      showAlert('Não foi possível salvar a caixinha', extractErrorMessage(err));
    } finally {
      setPocketSaving(false);
    }
  };
  const handleDeletePocket = async () => {
    if (!pocketEditing || pocketSaving) return;
    const count = savingsTable.filter(e => e.pocketId === pocketEditing.id).length;
    if (!window.confirm(count > 0 ? `Apagar a caixinha "${pocketEditing.name}"? Os ${count} registros dela continuam no banco, só deixam de ter caixinha.` : `Apagar a caixinha "${pocketEditing.name}"?`)) return;
    if (!requireOnline('Excluir caixinha')) return;
    setPocketSaving(true);
    try {
      await api.deleteSavingsPocket(pocketEditing.id);
      setSavingsPockets(prev => prev.filter(p => p.id !== pocketEditing.id));
      setSavingsTable(prev => prev.map(e => e.pocketId === pocketEditing.id ? { ...e, pocketId: null } : e));
      if (svPocket === pocketEditing.id) setSvPocket('');
      setIsPocketOpen(false);
    } catch (err) {
      showAlert('Não foi possível apagar a caixinha', extractErrorMessage(err));
    } finally {
      setPocketSaving(false);
    }
  };
  /** Cofrinho do "Novo lançamento": passa o mesmo formulário para o modo poupança (valor e data são mantidos). */
  const savingsFromRegistrar = () => {
    setSavingsEditing(null);
    setSvKind('deposit');
    if (!svBank && savingsBanks.length === 1) setSvBank(savingsBanks[0].id);
    setIsSavingsMode(true);
  };

  const handleSaveRefund = async () => {
    const card = cards.find(c => c.id === selectedCard) || cards[0];
    if (!user || !card || refundSaving) return;
    const amount = parseCurrency(refundAmount);
    if (!amount || amount <= 0) { showAlert('Valor necessário', 'Informe o valor do estorno.'); return; }
    if (!refundDate) { showAlert('Data necessária', 'Informe a data do estorno.'); return; }
    if (!requireOnline('Registrar estorno')) return;
    setRefundSaving(true);
    try {
      const row = {
        id: api.newTransactionId(),
        userId: user.id,
        type: 'card_purchase' as TransactionType,
        description: refundDesc.trim() || 'Estorno',
        amount,
        date: refundDate,
        category: REFUND_CATEGORY,
        recurrence: 'none' as RecurrenceType,
        recurrenceEndDate: null,
        installments: null,
        status: 'planned' as const,
        cardId: card.id,
        payerPayee: 'geral',
        assignments: [],
        linkedToCard: false,
        linkedTransactionId: null,
        seriesId: null,
        actualDate: null,
        owedByPerson: null
      } as Transaction & { userId: string };
      await api.insertTransactions([row]);
      setTransactions(prev => (prev.some(t => t.id === row.id) ? prev : [...prev, row]));
      setIsRefundOpen(false);
      void loadTransactions();
    } catch (err) {
      showAlert('Não foi possível registrar o estorno', extractErrorMessage(err));
    } finally {
      setRefundSaving(false);
    }
  };

  const COLORS = ['#8A7FF5', '#37D6A3', '#FF6F61', '#FDB8D7', '#6FA8FF', '#FFC168'];

  const handleAddTransaction = async (overrideUpdateMode?: 'single' | 'future') => {
    if (!user || isSubmitting) return;
    const userId = user.id;
    const enteredAmount = parseCurrency(amountInput);
    // "Total da compra" no parcelado: cada parcela é o total dividido; os
    // centavos que sobram vão para a primeira parcela.
    const splitTotal = !editingTransaction && isInstallment && installmentValueMode === 'total' && installmentCount > 1;
    const amount = splitTotal ? Math.floor(toCents(enteredAmount) / installmentCount) / 100 : enteredAmount;
    if (!newTransaction.description) {
      showAlert("Descrição necessária", "Por favor, informe a descrição do lançamento.");
      return;
    }
    if (!amount) {
      showAlert("Valor necessário", "Por favor, informe o valor do lançamento.");
      return;
    }

    setIsSubmitting(true);
    try {
      const assignments = personSplits.length > 0 ? computeShareAssignments(amount, splitTotal ? { count: installmentCount } : undefined) : [];

      // Ensure type is correct based on cardId presence if it was confused
      const resolvedType: TransactionType = (newTransaction.type === 'expense' && newTransaction.cardId) ? 'card_purchase' : (newTransaction.type as TransactionType);

      const baseData = {
        description: newTransaction.description as string,
        amount: amount,
        category: newTransaction.category as string,
        status: newTransaction.status as 'planned' | 'actual',
        cardId: newTransaction.cardId || null,
        payerPayee: personSplits.length > 1 ? 'multi' : (newTransaction.payerPayee || ''),
        assignments: assignments,
        type: resolvedType,
        date: newTransaction.date as string,
        recurrence: (isRecurrent ? 'monthly' : 'none') as RecurrenceType,
        recurrenceEndDate: isRecurrent ? (newTransaction.recurrenceEndDate ?? null) : null,
        installments: isInstallment ? {
          total: installmentCount,
          current: editingTransaction?.installments?.current || 1
        } : null,
        // Coluna NOT NULL no banco — precisa ir explícito em todo insert.
        linkedToCard: false,
        // false = "eu pago pra essa pessoa" (não gera receita vinculada,
        // aparece em Pessoas como algo que eu devo); só relevante quando há
        // exatamente uma pessoa associada numa despesa. Receita associada a
        // pessoa é sempre "ela me deve" — não existe a direção inversa.
        owedByPerson: resolvedType === 'income' ? true : !(assignments.length > 0 && assignments.every(a => a.owedByPerson === false))
      };

      // Quem te deve algo nesta despesa: cada um ganha uma receita de reembolso.
      const owingAssignments = (resolvedType === 'expense' || resolvedType === 'card_purchase')
        ? assignments.filter(a => a.amount > 0 && a.owedByPerson !== false)
        : [];

      if (editingTransaction && !requireOnline('Editar um lançamento')) return;
      if (editingTransaction) {
        const isActuallySeries = !!(editingTransaction.seriesId) ||
                                 (editingTransaction.recurrence && editingTransaction.recurrence !== 'none') ||
                                 (editingTransaction.installments && editingTransaction.installments.total > 1);

        if (!overrideUpdateMode && !forcedSeriesMode && isActuallySeries) {
          setIsRegistrarOpen(false); // Close registrar to show sequence edit dialog
          setShowSeriesEditDialog(true);
          setIsSubmitting(false); // <--- Resetting isSubmitting so the dialog call can proceed
          return;
        }

        const mode = overrideUpdateMode || forcedSeriesMode || 'single';

        // Um lançamento avulso virando recorrente/parcelado agora (não era
        // série antes) — precisa gerar as ocorrências futuras, não só marcar
        // este como recorrente.
        const becomingSeries = !isActuallySeries &&
          ((isRecurrent && !!newTransaction.recurrenceEndDate) || (isInstallment && installmentCount > 1));

        // Handle series ID for legacy transactions being upgraded to series
        let seriesIdToUse = editingTransaction.seriesId || null;
        if (!seriesIdToUse && ((isActuallySeries && mode === 'future') || becomingSeries)) {
          seriesIdToUse = api.newTransactionId();
        }

        const finalBaseData = {
          ...baseData,
          seriesId: seriesIdToUse,
          // Editar uma receita de reembolso não pode "desvincular" ela.
          linkedToCard: !!editingTransaction.linkedToCard,
          // Pagamento de fatura: a data do formulário é a do pagamento; a de referência (vencimento) não muda.
          ...(isBillPaymentRow(editingTransaction) ? { date: editingTransaction.date, actualDate: baseData.date } : {})
        };

        // Reembolso automático (receita vinculada) de um lançamento existente:
        // cria o que faltar, atualiza valor/descrição do que já existe (a data
        // é da própria receita — quem controla é o usuário) e apaga o que não
        // faz mais sentido (pessoa removida, virou "eu pago pra ela"...).
        const wantsLinkedIncome = !editingTransaction.linkedToCard && owingAssignments.length > 0;
        const wantedIncomes = owingAssignments;
        const syncLinkedIncomes = async (mainId: string, mainDate: string, existing: Transaction[], mainExtra: Partial<Transaction>) => {
          if (editingTransaction.linkedToCard) return;
          const targets = wantsLinkedIncome ? wantedIncomes : [];
          const dateOffset = differenceInCalendarDays(parseISO(getReimbursementDate(newTransaction)), parseISO(newTransaction.date as string));
          for (const target of targets) {
            const found = existing.find(l => l.payerPayee === target.personId);
            if (found) {
              await api.updateTransaction(found.id, { amount: target.amount, description: baseData.description });
            } else {
              await api.insertTransactions([{
                id: api.newTransactionId(),
                userId,
                type: 'income',
                description: baseData.description,
                amount: target.amount,
                date: format(addDays(parseISO(mainDate), dateOffset), 'yyyy-MM-dd'),
                category: 'Associado',
                status: 'planned',
                payerPayee: target.personId,
                recurrence: 'none',
                installments: null,
                cardId: baseData.cardId,
                linkedToCard: true,
                linkedTransactionId: mainId,
                assignments: [],
                ...mainExtra
              } as Transaction & { userId: string }]);
            }
          }
          const staleIds = existing.filter(l => !targets.some(t => t.personId === l.payerPayee)).map(l => l.id);
          if (staleIds.length > 0) await api.deleteTransactions(staleIds);
        };

        if (becomingSeries) {
          await api.updateTransaction(editingTransaction.id, finalBaseData);
          await syncLinkedIncomes(editingTransaction.id, baseData.date, await api.fetchLinkedTransactions(userId, editingTransaction.id), {});

          const newRows: Array<Transaction & { userId: string }> = [];
          let startingLinkedRunner = parseISO(getReimbursementDate(newTransaction));
          const shouldLinkIncome = owingAssignments.length > 0;
          const incomeAssignments = owingAssignments;

          if (isRecurrent && newTransaction.recurrenceEndDate) {
            let runner = addMonths(parseISO(newTransaction.date as string), 1);
            let linkedRunner = addMonths(startingLinkedRunner, 1);
            while (format(runner, 'yyyy-MM') <= newTransaction.recurrenceEndDate) {
              const mainId = api.newTransactionId();
              const effectiveDate = recurrenceDateMode === 'businessDay'
                ? getNthBusinessDay(runner.getFullYear(), runner.getMonth(), recurrenceBusinessDay)
                : runner;
              newRows.push({
                ...baseData,
                id: mainId,
                userId,
                date: format(effectiveDate, 'yyyy-MM-dd'),
                recurrence: 'monthly',
                recurrenceEndDate: newTransaction.recurrenceEndDate,
                installments: null,
                seriesId: seriesIdToUse
              } as Transaction & { userId: string });

              if (shouldLinkIncome) {
                for (const incomeAssignment of incomeAssignments) {
                  newRows.push({
                    id: api.newTransactionId(),
                    userId,
                    type: 'income',
                    description: baseData.description,
                    amount: incomeAssignment.amount,
                    date: format(linkedRunner, 'yyyy-MM-dd'),
                    category: 'Associado',
                    status: 'planned',
                    payerPayee: incomeAssignment.personId,
                    recurrence: 'monthly',
                    recurrenceEndDate: format(addMonths(linkedRunner, differenceInMonths(parseISO(newTransaction.recurrenceEndDate + "-01"), parseISO(format(startingLinkedRunner, 'yyyy-MM') + "-01"))), 'yyyy-MM'),
                    installments: null,
                    seriesId: seriesIdToUse,
                    cardId: baseData.cardId,
                    linkedToCard: true,
                    linkedTransactionId: mainId,
                    assignments: []
                  } as Transaction & { userId: string });
                }
              }

              runner = addMonths(runner, 1);
              linkedRunner = addMonths(linkedRunner, 1);
              if (isAfter(runner, addMonths(parseISO(newTransaction.recurrenceEndDate + "-28"), 12))) break;
            }
          } else if (isInstallment && installmentCount > 1) {
            let runner = addMonths(parseISO(newTransaction.date as string), 1);
            let linkedRunner = addMonths(startingLinkedRunner, 1);
            for (let i = 2; i <= installmentCount; i++) {
              const mainId = api.newTransactionId();
              newRows.push({
                ...baseData,
                id: mainId,
                userId,
                date: format(runner, 'yyyy-MM-dd'),
                recurrence: 'none',
                installments: { total: installmentCount, current: i },
                seriesId: seriesIdToUse
              } as Transaction & { userId: string });

              if (shouldLinkIncome) {
                for (const incomeAssignment of incomeAssignments) {
                  newRows.push({
                    id: api.newTransactionId(),
                    userId,
                    type: 'income',
                    description: baseData.description,
                    amount: incomeAssignment.amount,
                    date: format(linkedRunner, 'yyyy-MM-dd'),
                    category: 'Associado',
                    status: 'planned',
                    payerPayee: incomeAssignment.personId,
                    recurrence: 'none',
                    installments: { total: installmentCount, current: i },
                    seriesId: seriesIdToUse,
                    cardId: baseData.cardId,
                    linkedToCard: true,
                    linkedTransactionId: mainId,
                    assignments: []
                  } as Transaction & { userId: string });
                }
              }

              runner = addMonths(runner, 1);
              linkedRunner = addMonths(linkedRunner, 1);
            }
          }

          if (newRows.length > 0) await api.insertTransactions(newRows);
          showAlert('Sucesso', 'Lançamento atualizado e recorrência criada.');
        } else if (mode === 'future' && isActuallySeries) {
          try {
            // Find siblings (same series, or legacy fallback by description+amount)
            const siblings = editingTransaction.seriesId
              ? await api.fetchSeriesSiblings(userId, editingTransaction.seriesId)
              : (await api.fetchByDescriptionAndAmount(userId, editingTransaction.description, editingTransaction.amount))
                  .filter(tx => tx.recurrence !== 'none' || !!tx.installments);

            const originalDate = parseISO(editingTransaction.date);
            const newDate = parseISO(finalBaseData.date);
            const daysOffset = differenceInCalendarDays(newDate, originalDate);

            const rowsToUpsert: Array<Partial<Transaction>> = [
              { id: editingTransaction.id, ...finalBaseData }
            ];

            // Update future "main" siblings (same type as the edited transaction)
            const futureMainSiblings = siblings.filter(s =>
              s.id !== editingTransaction.id && s.type === editingTransaction.type && !!s.linkedToCard === !!editingTransaction.linkedToCard && s.date >= editingTransaction.date
            );
            futureMainSiblings.forEach(s => {
              const siblingNewDate = daysOffset !== 0 ? format(addDays(parseISO(s.date), daysOffset), 'yyyy-MM-dd') : s.date;
              rowsToUpsert.push({
                id: s.id,
                ...finalBaseData,
                date: siblingNewDate,
                installments: s.installments ? { total: finalBaseData.installments?.total || s.installments.total, current: s.installments.current } : finalBaseData.installments
              });
            });


            // Atualiza cada linha individualmente (update, não upsert): a RPC
            // upsert_transactions exige todas as colunas NOT NULL mesmo em
            // linhas já existentes, o que quebra as sincronizações parciais
            // (ex: renda vinculada, que só manda amount/description/date).
            // Sequencial (não Promise.all) — grava uma de cada vez para não
            // arriscar updates concorrentes na mesma série.
            for (const row of rowsToUpsert) {
              const { id, ...data } = row;
              await api.updateTransaction(id as string, data);
            }
            // Reembolsos vinculados de cada ocorrência afetada (a que foi
            // editada + as futuras): mantém valor/descrição em dia.
            for (const row of rowsToUpsert) {
              await syncLinkedIncomes(
                row.id as string,
                (row.date as string) || baseData.date,
                siblings.filter(s => s.linkedTransactionId === row.id),
                { seriesId: seriesIdToUse, recurrence: baseData.recurrence, recurrenceEndDate: baseData.recurrenceEndDate }
              );
            }
            showAlert('Sucesso', 'Sequência atualizada com sucesso.');
          } catch (err) {
            console.error('Erro ao atualizar sequência:', err);
            showAlert('Não foi possível atualizar a sequência', extractErrorMessage(err));
          }
        } else {
          await api.updateTransaction(editingTransaction.id, finalBaseData);
          await syncLinkedIncomes(
            editingTransaction.id,
            finalBaseData.date,
            await api.fetchLinkedTransactions(userId, editingTransaction.id),
            { seriesId: seriesIdToUse, recurrence: editingTransaction.recurrence, installments: editingTransaction.installments ?? null }
          );
        }
        setEditingTransaction(null);
        setShowSeriesEditDialog(false);
        setForcedSeriesMode(null);
      } else {
        // Create new
        const generatedSeriesId = (isRecurrent || (isInstallment && installmentCount > 1)) ? api.newTransactionId() : null;
        const rows: Array<Transaction & { userId: string }> = [];

        // Use the synced linkedIncomeDate which matches newTransaction.date by default
        let startingLinkedRunner = parseISO(getReimbursementDate(newTransaction));
        const shouldLinkIncome = owingAssignments.length > 0;
        const incomeAssignments = owingAssignments;

        if (isRecurrent && newTransaction.recurrenceEndDate) {
          const startDate = parseISO(newTransaction.date as string);
          let runner = startDate;
          let linkedRunner = startingLinkedRunner;

          while (format(runner, 'yyyy-MM') <= newTransaction.recurrenceEndDate) {
            const mainId = api.newTransactionId();
            const effectiveDate = recurrenceDateMode === 'businessDay'
              ? getNthBusinessDay(runner.getFullYear(), runner.getMonth(), recurrenceBusinessDay)
              : runner;
            rows.push({
              ...baseData,
              id: mainId,
              userId,
              date: format(effectiveDate, 'yyyy-MM-dd'),
              recurrence: 'monthly',
              recurrenceEndDate: newTransaction.recurrenceEndDate,
              installments: null,
              seriesId: generatedSeriesId
            } as Transaction & { userId: string });

            if (shouldLinkIncome) {
              for (const incomeAssignment of incomeAssignments) {
                rows.push({
                  id: api.newTransactionId(),
                  userId,
                  type: 'income',
                  description: baseData.description,
                  amount: incomeAssignment.amount,
                  date: format(linkedRunner, 'yyyy-MM-dd'),
                  category: 'Associado',
                  status: 'planned',
                  payerPayee: incomeAssignment.personId,
                  recurrence: 'monthly',
                  recurrenceEndDate: format(addMonths(linkedRunner, differenceInMonths(parseISO(newTransaction.recurrenceEndDate + "-01"), parseISO(format(startingLinkedRunner, 'yyyy-MM') + "-01"))), 'yyyy-MM'),
                  installments: null,
                  seriesId: generatedSeriesId,
                  cardId: baseData.cardId,
                  linkedToCard: true,
                  linkedTransactionId: mainId,
                  assignments: []
                } as Transaction & { userId: string });
              }
            }

            runner = addMonths(runner, 1);
            linkedRunner = addMonths(linkedRunner, 1);
            if (isAfter(runner, addMonths(parseISO(newTransaction.recurrenceEndDate + "-28"), 12))) break;
          }
        } else if (isInstallment && installmentCount > 1) {
          let runner = parseISO(newTransaction.date as string);
          let linkedRunner = startingLinkedRunner;

          for (let i = 1; i <= installmentCount; i++) {
            const mainId = api.newTransactionId();
            rows.push({
              ...baseData,
              id: mainId,
              userId,
              date: format(runner, 'yyyy-MM-dd'),
              recurrence: 'none',
              installments: { total: installmentCount, current: i },
              seriesId: generatedSeriesId
            } as Transaction & { userId: string });

            if (shouldLinkIncome) {
              for (const incomeAssignment of incomeAssignments) {
                rows.push({
                  id: api.newTransactionId(),
                  userId,
                  type: 'income',
                  description: baseData.description,
                  amount: incomeAssignment.amount,
                  date: format(linkedRunner, 'yyyy-MM-dd'),
                  category: 'Associado',
                  status: 'planned',
                  payerPayee: incomeAssignment.personId,
                  recurrence: 'none',
                  installments: { total: installmentCount, current: i },
                  seriesId: generatedSeriesId,
                  cardId: baseData.cardId,
                  linkedToCard: true,
                  linkedTransactionId: mainId,
                  assignments: []
                } as Transaction & { userId: string });
              }
            }

            runner = addMonths(runner, 1);
            linkedRunner = addMonths(linkedRunner, 1);
          }
        } else if (shouldLinkIncome) {
          const mainId = api.newTransactionId();
          rows.push({
            ...baseData,
            id: mainId,
            userId,
            date: newTransaction.date as string,
            recurrence: 'none',
            installments: null,
            seriesId: generatedSeriesId
          } as Transaction & { userId: string });

          for (const incomeAssignment of incomeAssignments) {
            rows.push({
              id: api.newTransactionId(),
              userId,
              type: 'income',
              description: baseData.description,
              amount: incomeAssignment.amount,
              date: format(startingLinkedRunner, 'yyyy-MM-dd'),
              category: 'Associado',
              status: 'planned',
              payerPayee: incomeAssignment.personId,
              recurrence: 'none',
              installments: null,
              seriesId: generatedSeriesId,
              cardId: baseData.cardId,
              linkedToCard: true,
              linkedTransactionId: mainId,
              assignments: []
            } as Transaction & { userId: string });
          }
        } else {
          rows.push({
            ...baseData,
            id: api.newTransactionId(),
            userId,
            date: newTransaction.date as string,
            recurrence: isRecurrent ? 'monthly' : 'none',
            installments: isInstallment ? { total: installmentCount, current: 1 } : null,
            seriesId: generatedSeriesId
          } as Transaction & { userId: string });
        }

        // Só a primeira ocorrência de uma série nasce paga; as seguintes (e as
        // compras no cartão, quitadas pela fatura) ficam planejadas.
        const mainRows = rows.filter(r => !r.linkedToCard);
        const firstDate = mainRows.reduce((min, r) => (r.date < min ? r.date : min), mainRows[0]?.date ?? '');
        rows.forEach(r => {
          if (r.linkedToCard) return;
          if (r.type === 'card_purchase' || (r.seriesId && r.date !== firstDate)) r.status = 'planned';
          else if (r.status === 'actual' && !r.actualDate) r.actualDate = r.date;
        });

        if (splitTotal) {
          const leftoverCents = toCents(enteredAmount) - toCents(amount) * installmentCount;
          const firstParcel = rows.find(r => !r.linkedToCard && r.installments?.current === 1);
          // Os centavos que sobram (da compra ou do valor em reais de uma pessoa) vão para a 1ª parcela.
          const hasValueSplit = personSplits.some(sp => sp.type === 'value');
          if (firstParcel && (leftoverCents > 0 || hasValueSplit)) {
            if (leftoverCents > 0) firstParcel.amount = (toCents(firstParcel.amount) + leftoverCents) / 100;
            // A divisão com pessoas da 1ª parcela acompanha o valor maior.
            if (firstParcel.assignments && firstParcel.assignments.length > 0) {
              const firstShares = computeShareAssignments(firstParcel.amount, { count: installmentCount, first: true });
              firstParcel.assignments = firstShares;
              rows.forEach(r => {
                if (r.linkedToCard && r.linkedTransactionId === firstParcel.id) {
                  const share = firstShares.find(a => a.personId === r.payerPayee);
                  if (share) r.amount = share.amount;
                }
              });
            }
          }
        }

        try {
          await api.insertTransactions(rows);
          // Aparece na hora, sem esperar a recarga completa.
          setTransactions(prev => {
            const known = new Set(prev.map(t => t.id));
            return [...prev, ...rows.filter(r => !known.has(r.id))];
          });
        } catch (err) {
          if (!offline.isNetworkError(err)) throw err;
          // Sem internet: guarda no aparelho e envia quando a conexão voltar.
          offline.enqueueRows(userId, rows);
          setQueuedCount(offline.getQueue(userId).length);
        }
      }

      await loadTransactions();
      setIsRegistrarOpen(false);
      setNewTransaction({
        type: 'expense',
        date: format(new Date(), 'yyyy-MM-dd'),
        status: 'actual',
        recurrence: 'none',
        category: '',
        payerPayee: 'geral'
      });
      setAmountInput('0,00');
      setIsInstallment(false);
      setInstallmentCount(2);
      setIsRecurrent(false);
      setRecurrenceDateMode('fixed');
      setRecurrenceBusinessDay(5);
      setPersonSplits([]);
    } catch (err) {
      console.error('Erro ao salvar lançamento:', err);
      showAlert('Não foi possível salvar', extractErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const profileImageInputRef = React.useRef<HTMLInputElement>(null);
  const handleProfileImageChange = (e: React.ChangeEvent<HTMLInputElement>) => readFileForCrop(e, 'profile');
  const handleCropConfirm = async (dataUrl: string) => {
    setCropSrc(null);
    if (cropTarget === 'person') {
      setNewPersonImage(dataUrl);
      return;
    }
    if (!user) return;
    try {
      await api.saveProfile(user.id, { photoURL: dataUrl });
      await loadProfile();
    } catch (err) {
      showAlert('Não foi possível salvar a foto', extractErrorMessage(err));
    }
  };

  const handleSaveNickname = async () => {
    if (!tempNickname.trim() || !user) return;
    try {
      await api.saveProfile(user.id, {
        nickname: tempNickname.trim(),
        email: user.email ?? ''
      });
      await loadProfile();
      setIsNicknameModalOpen(false);
    } catch (err) {
      handleSupabaseError(err, OperationType.WRITE, 'profiles');
    }
  };

  const handleOpenAccountEdit = () => {
    setEditFirstName(userProfile?.firstName || '');
    setEditLastName(userProfile?.lastName || '');
    setEditUsername(userProfile?.username || '');
    setEditNickname(userProfile?.nickname || '');
    setEditNewPassword('');
    setEditConfirmPassword('');
    setEditError('');
    setIsProfileOpen(false);
    setIsAccountEditOpen(true);
  };

  const handleUpdateAccountInfo = async () => {
    if (!user) return;
    if (!editFirstName.trim() || !editLastName.trim() || !editUsername.trim()) {
      setEditError('Preencha nome, sobrenome e usuário.');
      return;
    }
    if (editNewPassword && editNewPassword !== editConfirmPassword) {
      setEditError('As senhas não coincidem.');
      return;
    }
    setEditSubmitting(true);
    setEditError('');
    try {
      await api.saveProfile(user.id, {
        firstName: editFirstName.trim(),
        lastName: editLastName.trim(),
        username: editUsername.trim(),
        nickname: editNickname.trim() || `${editFirstName.trim()} ${editLastName.trim()}`
      });
      if (editNewPassword) {
        const { error } = await supabase.auth.updateUser({ password: editNewPassword });
        if (error) {
          setEditError(translateAuthError(error.message));
          setEditSubmitting(false);
          return;
        }
      }
      setEditNewPassword('');
      setEditConfirmPassword('');
      await loadProfile();
      showAlert('Sucesso', 'Suas informações foram atualizadas.');
      setIsAccountEditOpen(false);
    } catch (err) {
      handleSupabaseError(err, OperationType.WRITE, 'profiles');
      setEditError('Não foi possível salvar. Tente novamente.');
    } finally {
      setEditSubmitting(false);
    }
  };

  const handleEditClick = (clicked: Transaction) => {
    // Receita vinculada (reembolso) se edita na despesa que a originou.
    const parent = clicked.linkedToCard && clicked.linkedTransactionId
      ? transactions.find(x => x.id === clicked.linkedTransactionId)
      : undefined;
    const t = parent ?? clicked;
    // Pagamento de fatura: o campo de data mostra o dia em que pagou (a data gravada é a do vencimento, que só serve de referência).
    const formT: Transaction = isBillPaymentRow(t) && t.actualDate ? { ...t, date: t.actualDate } : t;
    setRegistrarStep(0);
    setEditingTransaction(t);
    setNewTransaction(formT);
    setAmountInput(formatMoney(t.amount));
    setIsInstallment(!!t.installments);
    setInstallmentCount(t.installments?.total || 1);
    setIsRecurrent(t.recurrence !== 'none');
    
    // Ensure we have a default end date if none exists
    if (t.recurrence !== 'none' && !t.recurrenceEndDate) {
      setNewTransaction({
        ...formT,
        recurrenceEndDate: format(addMonths(new Date(), 12), 'yyyy-MM')
      });
    } else {
      setNewTransaction(formT);
    }
    const existingLinked = transactions.find(x => x.linkedTransactionId === t.id);
    setLinkedIncomeDate(existingLinked?.date || t.date || format(new Date(), 'yyyy-MM-dd'));
    setChargeNextMonth(!!existingLinked?.date && !!t.date && existingLinked.date.slice(0, 7) > t.date.slice(0, 7));
    setQuickAssignQuery('');
    setEditingShareId(null);
    setAssignmentMode('single');
    setGlobalSplitType('parts');
    setInstallmentValueMode('parcel');
    if (t.recurrence !== 'none' && t.recurrenceEndDate && t.date) {
      setRecurrenceCount(Math.max(2, differenceInMonths(parseISO(`${t.recurrenceEndDate}-01`), startOfMonth(parseISO(t.date))) + 1));
    } else {
      setRecurrenceCount(12);
    }
    const txAssignments = (t.assignments && t.assignments.length > 0)
      ? t.assignments
      : (t.payerPayee && t.payerPayee !== 'geral' && t.payerPayee !== 'multi')
        ? [{ personId: t.payerPayee, amount: t.amount, owedByPerson: t.owedByPerson }]
        : [];
    if (txAssignments.length > 0) {
      // Reconstrói o modo da divisão: partes iguais contando você, partes
      // iguais só entre eles, ou valores digitados.
      const first = txAssignments[0].amount;
      const sum = sumMoney(txAssignments, a => a.amount);
      const allEqual = txAssignments.every(a => Math.abs(a.amount - first) < 0.011);
      const withMe = t.type !== 'income' && allEqual && Math.abs(first * (txAssignments.length + 1) - t.amount) < 0.02;
      const equalOnlyThem = allEqual && Math.abs(sum - t.amount) < 0.02;
      const asParts = withMe || equalOnlyThem;
      setShareWithMe(withMe);
      setPersonSplits(txAssignments.map(a => ({
        personId: a.personId,
        type: asParts ? 'parts' as const : 'value' as const,
        value: asParts ? '1' : maskCurrency(String(toCents(a.amount))),
        owes: t.type === 'income' ? true : (a.owedByPerson ?? t.owedByPerson) !== false
      })));
    } else {
      setShareWithMe(true);
      setPersonSplits([]);
    }

    setIsRegistrarOpen(true);
    setConfirmingTransaction(null); // Close confirmation modal if open
  };

  const handleTransactionClick = (t: Transaction) => {
    setForcedSeriesMode(null);
    if (t.id.startsWith('bill-')) {
      setSelectedCard(t.cardId ?? null);
      cardsDeepLink.current = true;
      setActiveTab('cartoes');
      setTimeout(() => document.getElementById('fatura-detalhes')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
      return;
    }
    if (t.id.startsWith('shared-')) {
      setSharedTxDetail(t);
      return;
    }
    if (t.pendingSync) {
      showAlert('Aguardando internet', 'Esse lançamento foi criado sem conexão e ainda não foi enviado. Ele poderá ser editado depois que a internet voltar.');
      return;
    }
    if (t.id.startsWith('person-bill-')) {
      setSelectedPersonId(t.id.replace('person-bill-', ''));
      setActiveTab('pessoas');
      return;
    }
    if (t.status === 'planned') {
      setConfirmingTransaction(t);
      setConfirmAmount(t.amount);
      setConfirmDate(format(new Date(), 'yyyy-MM-dd'));
    } else {
      handleEditClick(t);
    }
  };

  const handleOpenRegistrar = (typeOverride?: TransactionType) => {
    setIsSavingsMode(false);
    setSavingsEditing(null);
    setSvKind('deposit');
    setSvNote('');
    setRegistrarStep(0);
    setEditingTransaction(null);
    setAssignmentMode('single');
    setPersonSplits([]);
    setShareWithMe(true);
    setEditingShareId(null);
    setRecurrenceCount(12);
    setInstallmentValueMode('parcel');
    setRecurrenceDateMode('fixed');
    setQuickAssignQuery('');
    setGlobalSplitType('parts');
    setForcedSeriesMode(null);
    setLinkedIncomeDate(format(new Date(), 'yyyy-MM-dd'));
    setChargeNextMonth(false);
    setRecurrenceDateMode('fixed');
    setRecurrenceBusinessDay(5);
    let initialType: TransactionType = 'expense';
    if (activeTab === 'receitas') initialType = 'income';
    if (activeTab === 'cartoes') initialType = 'card_purchase';
    // Só aceita um tipo de verdade (se vier o evento de clique, ignora).
    if (typeOverride === 'income' || typeOverride === 'expense' || typeOverride === 'card_purchase') initialType = typeOverride;
    
    setNewTransaction({
      type: initialType,
      date: format(new Date(), 'yyyy-MM-dd'),
      // Despesa nasce paga; receita nasce a receber.
      status: initialType === 'income' ? 'planned' : 'actual',
      recurrence: 'none',
      recurrenceEndDate: format(addMonths(new Date(), 12), 'yyyy-MM'),
      category: '',
      payerPayee: 'geral',
      description: '',
      amount: 0
    });
    setAmountInput('0,00');
    setIsRegistrarOpen(true);
  };

  const nextMonth = () => setCurrentDate(addMonths(currentDate, 1));
  const prevMonth = () => setCurrentDate(subMonths(currentDate, 1));

  const handleAddPerson = async () => {
    if (!newPersonName.trim() || !user) return;
    try {
      const personData = {
        name: newPersonName.trim(),
        ...(newPersonColor ? { color: newPersonColor } : {}),
        phone: newPersonPhone.trim() || undefined,
        image: newPersonImage || '',
        linkedUserId: personLinkSelected?.id || null
      };
      const save = async (data: typeof personData) => {
        if (editingPerson) await api.updatePerson(editingPerson.id, data);
        else await api.createPerson(user.id, { ...data, visible: true });
      };
      try {
        await save(personData);
      } catch (err) {
        // Banco sem a coluna "color" (SQL ainda não rodado): salva o resto e avisa.
        if (!/color/i.test(extractErrorMessage(err))) throw err;
        const { color: _ignored, ...withoutColor } = personData as typeof personData & { color?: string };
        await save(withoutColor as typeof personData);
        showAlert('Cor não salva', 'Para guardar a cor do card, rode no SQL Editor do Supabase: alter table public.people add column if not exists color text;');
      }
      if (editingPerson) setEditingPerson(null);
      await loadPeople();
      setNewPersonName('');
      setNewPersonColor('');
      setPersonMode('ask');
      setNewPersonPhone('');
      setNewPersonImage('');
      setPersonLinkQuery('');
      setPersonLinkResults([]);
      setPersonLinkSelected(null);
    } catch (err) {
      showAlert('Não foi possível salvar a pessoa', extractErrorMessage(err));
    }
  };

  const handleEditPersonClick = (p: Person) => {
    setEditingPerson(p);
    setNewPersonName(p.name);
    setNewPersonColor(p.color || '');
    setPersonMode('manual');
    setNewPersonPhone(maskPhone(p.phone || ''));
    setNewPersonImage(p.image || '');
    if (p.linkedUserId) {
      // O vínculo vale desde o primeiro instante: se a busca do perfil demorar ou falhar, salvar a pessoa
      // não pode soltar o vínculo (nem herdar o de outra pessoa editada antes).
      setPersonLinkSelected({ id: p.linkedUserId, nickname: p.name, firstName: null, lastName: null, username: null, photoURL: null });
      api.fetchPublicProfile(p.linkedUserId).then(profile => {
        if (profile) setPersonLinkSelected(profile);
      }).catch(() => { /* mantém o vínculo já marcado */ });
    } else {
      setPersonLinkSelected(null);
    }
  };

  const handleCancelEditPerson = () => {
    setEditingPerson(null);
    setNewPersonName('');
    setNewPersonColor('');
    setPersonMode('ask');
    setNewPersonPhone('');
    setNewPersonImage('');
    setPersonLinkQuery('');
    setPersonLinkResults([]);
    setPersonLinkSelected(null);
  };

  useEffect(() => {
    if (personLinkSelected || !personLinkQuery.trim()) {
      setPersonLinkResults([]);
      return;
    }
    let cancelled = false;
    setPersonLinkSearching(true);
    const timer = setTimeout(async () => {
      try {
        const results = await api.searchProfilesByUsername(personLinkQuery, user?.id);
        if (!cancelled) setPersonLinkResults(results);
      } catch (err) {
        handleSupabaseError(err, OperationType.LIST, 'profiles');
      } finally {
        if (!cancelled) setPersonLinkSearching(false);
      }
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [personLinkQuery, personLinkSelected, user?.id]);

  const handleTogglePersonVisibility = async (p: Person) => {
    try {
      await api.updatePerson(p.id, { visible: p.visible === false ? true : false });
      await loadPeople();
    } catch (err) {
      handleSupabaseError(err, OperationType.UPDATE, 'people');
      showAlert('Erro', 'Não foi possível atualizar a visibilidade dessa pessoa.');
    }
  };

  const handleDeletePerson = async (id: string) => {
    try {
      await api.deletePerson(id);
      await loadPeople();
      setPersonToDelete(null);
      // Volta para a lista de Pessoas em vez de seguir na página da pessoa apagada.
      setShowPersonForm(false);
      handleCancelEditPerson();
      setSelectedPersonId(null);
    } catch (err) {
      handleSupabaseError(err, OperationType.DELETE, 'people');
      showAlert('Erro', 'Não foi possível excluir essa pessoa.');
    }
  };

  const handleDeleteCard = async (id: string) => {
    try {
      await api.deleteCard(id);
      await loadCards();
    } catch (err) {
      handleSupabaseError(err, OperationType.DELETE, 'cards');
      showAlert('Erro', 'Não foi possível excluir esse cartão.');
    }
  };

  const [limitInput, setLimitInput] = useState('0,00');

  const handleAddCard = async () => {
    if (isSubmittingCard) return;
    const limitValue = parseCurrency(limitInput);
    if (!newCardName.trim() || !limitValue || !user) return;
    setIsSubmittingCard(true);
    try {
      const cardData = {
        name: newCardName.trim(),
        limit: limitValue,
        closingDay: Number(newCardClosingDay) || 1,
        dueDay: Number(newCardDueDay) || 10,
        color: newCardColor
      };

      if (editingCard) {
        await api.updateCard(editingCard.id, cardData);
        setEditingCard(null);
      } else {
        await api.createCard(user.id, cardData);
      }
      await loadCards();
      setShowCardForm(false);

      setNewCardName('');
      setLimitInput('0,00');
      setNewCardClosingDay('');
      setNewCardDueDay('');
      setNewCardColor('#8A7FF5');
    } catch (err) {
      handleSupabaseError(err, OperationType.WRITE, 'cards');
    } finally {
      setIsSubmittingCard(false);
    }
  };

  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryColor, setNewCategoryColor] = useState('#8A7FF5');
  const [newCategoryIcon, setNewCategoryIcon] = useState('');
  const [newCategoryBudget, setNewCategoryBudget] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  // Criar categoria direto do lançamento (atalho no seletor de categoria).
  const [quickCategoryOpen, setQuickCategoryOpen] = useState(false);
  const [quickCategoryName, setQuickCategoryName] = useState('');
  const [quickCategoryIcon, setQuickCategoryIcon] = useState('🏷️');
  const [quickCategoryColor, setQuickCategoryColor] = useState('#8A7FF5');
  const handleQuickCreateCategory = async () => {
    const name = quickCategoryName.trim();
    if (!name || !user) return;
    try {
      if (!categories.some(c => c.name.toLowerCase() === name.toLowerCase())) {
        await api.createCategory(user.id, { name, icon: quickCategoryIcon, color: quickCategoryColor });
        await loadCategories();
      }
      const existing = categories.find(c => c.name.toLowerCase() === name.toLowerCase());
      setNewTransaction(prev => ({ ...prev, category: existing?.name || name }));
      setQuickCategoryOpen(false);
      setQuickCategoryName('');
      setQuickCategoryIcon('🏷️');
    } catch (err) {
      showAlert('Não foi possível criar a categoria', extractErrorMessage(err));
    }
  };
  const categoriesScrollRef = React.useRef<HTMLDivElement>(null);

  const handleAddCategory = async () => {
    if (!newCategoryName.trim()) {
      showAlert("Nome necessário", "Por favor, informe o nome da categoria.");
      return;
    }
    if (!newCategoryIcon.trim()) {
      showAlert("Emoji necessário", "Por favor, escolha um emoji para a categoria.");
      return;
    }
    if (!user) return;
    try {
      const budget = parseCurrency(newCategoryBudget);
      const catData: Omit<Category, 'id'> = {
        name: newCategoryName.trim(),
        color: newCategoryColor,
        icon: newCategoryIcon.trim(),
        monthlyBudget: budget > 0 ? budget : null
      };
      // Sem a coluna de orçamento no banco (SQL ainda não rodado): salva o resto e avisa.
      const saveCat = async (data: Omit<Category, 'id'>) => {
        if (editingCategory) await api.updateCategory(editingCategory.id, data);
        else await api.createCategory(user.id, data);
      };
      try {
        await saveCat(catData);
      } catch (err) {
        if (!/monthlyBudget/i.test(extractErrorMessage(err))) throw err;
        const { monthlyBudget: _b, ...withoutBudget } = catData;
        await saveCat(withoutBudget as Omit<Category, 'id'>);
        if (budget > 0) showAlert('Orçamento não salvo', 'Para guardar orçamentos, rode o arquivo supabase/features_v2.sql no SQL Editor do Supabase.');
      }

      if (editingCategory) {
        // Lançamentos guardam a categoria pelo nome: acompanha a renomeação.
        if (editingCategory.name !== catData.name) {
          await api.renameTransactionCategory(user.id, editingCategory.name, catData.name);
          await loadTransactions();
        }
        setEditingCategory(null);
      }
      await loadCategories();
      setNewCategoryName('');
      setNewCategoryColor('#8A7FF5');
      setNewCategoryIcon('');
      setNewCategoryBudget('');
      setShowEmojiPicker(false);
    } catch (err) {
      handleSupabaseError(err, editingCategory ? OperationType.UPDATE : OperationType.CREATE, 'categories');
    }
  };

  const handleDeleteCategory = async (id: string) => {
    if (!user) return;
    try {
      await api.deleteCategory(id);
      await loadCategories();
    } catch (err) {
      handleSupabaseError(err, OperationType.DELETE, 'categories');
    }
  };

  /**
   * Lançamento com uma pessoa (reembolso a receber ou valor que devo a ela) que aceita pagamento parcial:
   * a parte paga fica no lançamento e o restante vira um novo lançamento em aberto.
   */
  const partialPayOriginal = (t: Transaction | null): Transaction | null => {
    if (!t || t.id.startsWith('bill-') || t.id.startsWith('person-bill-') || t.id.startsWith('shared-')) return null;
    const orig = transactions.find(x => x.id === t.id);
    if (!orig || orig.status !== 'planned' || orig.type === 'card_purchase') return null;
    if (!orig.payerPayee || !people.some(pp => pp.id === orig.payerPayee)) return null;
    if (orig.type !== 'income' && orig.owedByPerson !== false) return null;
    if ((orig.assignments ?? []).some(a => Math.abs(a.amount - orig.amount) > 0.004)) return null;
    return orig;
  };

  /** Valor-base do pagamento parcial: o lançamento (com pessoa) ou a fatura do cartão que falta pagar. */
  const partialBase = (t: Transaction | null): Transaction | null => (t && t.id.startsWith('bill-') ? t : partialPayOriginal(t));

  const handleConfirmTransaction = async (id: string, actualAmount: number, actualDate: string, referenceDate?: string, finalPayment = false) => {
    if (!user || !requireOnline('Marcar como pago')) return;
    try {
      if (id.startsWith('bill-')) {
        const cardId = id.replace('bill-', '');
        const card = cards.find(c => c.id === cardId);
        const billBase = card ? computeCardBill(card, referenceDate ? parseISO(referenceDate) : currentDate, true).amount : 0;
        const isPartial = !finalPayment && actualAmount > 0.004 && actualAmount < billBase - 0.004;
        await api.insertTransactions([{
          id: api.newTransactionId(),
          userId: user.id,
          description: `${isPartial ? `${PARTIAL_BILL_LABEL} ` : ''}Fatura ${card?.name || ''}`.trim(),
          amount: actualAmount,
          date: referenceDate || actualDate, // mês de referência da fatura (bate com getTransactionEffectiveMonth)
          actualDate: actualDate, // dia em que o pagamento realmente aconteceu
          type: 'expense',
          status: 'actual',
          category: 'Fatura Cartão',
          cardId: card?.id ?? null, // permite checar se a fatura do mês já foi paga
          payerPayee: 'geral',
          recurrence: 'none',
          assignments: [],
          linkedToCard: false
        } as Transaction & { userId: string }]);
      } else if (id.startsWith('person-bill-')) {
        // Bundle sintético (soma de vários lançamentos reais) — confirmar
        // marca cada lançamento individual como pago, sem sobrescrever o
        // valor de cada um com o total agregado.
        const personId = id.replace('person-bill-', '');
        const month = referenceDate ? parseISO(referenceDate) : currentDate;
        const monthStr = format(month, 'yyyy-MM');
        const idsToConfirm = transactions
          .filter(t => isBundledIntoPersonBill(t) && !t.id.startsWith('shared-') && t.payerPayee === personId && format(getTransactionEffectiveMonth(t), 'yyyy-MM') === monthStr)
          .map(t => t.id);
        await Promise.all(idsToConfirm.map(txId => api.updateTransaction(txId, { status: 'actual', actualDate })));
      } else {
        const orig = partialPayOriginal(transactions.find(x => x.id === id) ?? null);
        // Em lançamentos com pessoa, o valor que vale é o da associação (assignments): acompanha o valor pago.
        const withAmount = (amount: number) => (orig && (orig.assignments ?? []).length > 0
          ? { assignments: orig.assignments.map(a => ({ ...a, amount })) }
          : {});
        if (orig && !finalPayment && actualAmount > 0.004 && actualAmount < orig.amount - 0.004) {
          // Pagamento parcial: o restante continua em aberto num lançamento novo.
          const { id: _oldId, createdAt: _c, updatedAt: _u, pendingSync: _p, ...rest } = orig as Transaction & { createdAt?: string; updatedAt?: string };
          const remaining = round2(orig.amount - actualAmount);
          await api.insertTransactions([{
            ...rest,
            id: api.newTransactionId(),
            userId: user.id,
            amount: remaining,
            ...withAmount(remaining),
            status: 'planned',
            actualDate: null,
            sharedPaidAt: null
          } as Transaction & { userId: string }]);
        }
        await api.updateTransaction(id, {
          status: 'actual',
          amount: actualAmount,
          actualDate: actualDate,
          ...withAmount(actualAmount)
        });
      }
      await loadTransactions();
      setConfirmingTransaction(null);
    } catch (err) {
      handleSupabaseError(err, OperationType.UPDATE, 'transactions');
      showAlert('Erro ao confirmar', 'Não foi possível salvar a confirmação. Tente novamente.');
    }
  };

  /** Movimentação que outra pessoa associou a mim: aviso que já paguei (ela recebe uma notificação). */
  const signalSharedPayment = async (t: Transaction) => {
    try {
      await api.signalSharedPayment(t.id.replace('shared-', ''));
      await loadTransactions();
    } catch (err) {
      const message = extractErrorMessage(err);
      showAlert('Não foi possível avisar o pagamento', /signal_shared_payment|schema cache/i.test(message)
        ? 'Falta configurar o banco: rode o arquivo supabase/shared_payments.sql no SQL Editor do Supabase.'
        : message);
    }
  };

  /** Marca um lançamento planejado como pago/recebido com um clique, sem abrir o modal de confirmação. */
  const handleQuickConfirm = (t: Transaction) => {
    if (t.id.startsWith('shared-')) {
      if (t.type !== 'income' && t.status !== 'actual') signalSharedPayment(t);
      return;
    }
    handleConfirmTransaction(t.id, t.amount, format(new Date(), 'yyyy-MM-dd'), t.date);
  };

  /**
   * Ids que saem junto ao apagar `t`: ele, os reembolsos vinculados (nunca ficam
   * órfãos) e, se `deleteAllFuture`, os seguintes da série (parcelas/recorrência).
   */
  const resolveDeleteIds = async (t: Transaction, deleteAllFuture: boolean): Promise<string[]> => {
    if (!user) return [];
    const isSeries = t.seriesId || t.recurrence !== 'none' || t.installments;
    let base: Transaction[] = [t];
    if (deleteAllFuture && isSeries) {
      if (!t.seriesId) {
        // Fallback delete for legacy without seriesId
        base = transactions.filter(tx =>
          tx.description === t.description &&
          tx.amount === t.amount &&
          tx.date >= t.date &&
          (tx.recurrence !== 'none' || tx.installments)
        );
      } else {
        // A série compartilha o seriesId com as receitas de reembolso — se o
        // que foi apagado é uma dessas receitas, só as da mesma pessoa saem
        // (senão apagaria as despesas originais junto).
        base = (await api.fetchSeriesSiblings(user.id, t.seriesId)).filter(tx =>
          tx.date >= t.date &&
          (!t.linkedToCard || (!!tx.linkedToCard && tx.payerPayee === t.payerPayee))
        );
      }
    }
    const ids = new Set(base.map(tx => tx.id));
    // Paralelo — um por um era lento numa série longa.
    const linkedLists = await Promise.all(base.map(tx => api.fetchLinkedTransactions(user.id, tx.id)));
    linkedLists.forEach(linked => linked.forEach(l => ids.add(l.id)));
    return Array.from(ids);
  };

  const handleDeleteTransaction = async (id: string, deleteAllFuture = false) => {
    if (!user || isDeletingTransaction) return;
    if (!requireOnline('Excluir um lançamento')) return;
    setIsDeletingTransaction(true);
    try {
      const t = transactions.find(tx => tx.id === id);
      // Faturas virtuais (bill-) não existem no banco: a tela não oferece apagar.
      if (!t) return;
      const idsToDelete = await resolveDeleteIds(t, deleteAllFuture);
      await api.deleteTransactions(idsToDelete);
      showAlert('Sucesso', deleteAllFuture && idsToDelete.length > 1 ? 'Lançamentos apagados com sucesso.' : 'Lançamento apagado com sucesso.');

      await loadTransactions();
      setIsDeleteDialogOpen(false);
      setTransactionToDelete(null);
      setEditingTransaction(null);
      setConfirmingTransaction(null);
      setIsRegistrarOpen(false);
    } catch (err) {
      console.error('Erro ao apagar lançamento:', err);
      showAlert('Não foi possível apagar', extractErrorMessage(err));
    } finally {
      setIsDeletingTransaction(false);
    }
  };

  // Seleção para apagar vários de uma vez (Movimentações e fatura do cartão).
  const [selectMode, setSelectMode] = useState(false);
  const [selectedTxIds, setSelectedTxIds] = useState<string[]>([]);
  const [isBulkDeleteOpen, setIsBulkDeleteOpen] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const isSelectable = (t: Transaction) => !t.id.startsWith('bill-') && !t.id.startsWith('person-bill-') && !t.id.startsWith('shared-') && !t.pendingSync;
  const startSelectWith = (t: Transaction) => { if (selectMode || !isSelectable(t)) return; setSelectMode(true); setSelectedTxIds([t.id]); };
  const exitSelectMode = () => { setSelectMode(false); setSelectedTxIds([]); setIsBulkDeleteOpen(false); };
  const toggleSelected = (id: string) => setSelectedTxIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  const selectedTxs = transactions.filter(t => selectedTxIds.includes(t.id));
  useEffect(() => { exitSelectMode(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, movTab, selectedCard, selectedPersonId, currentDate]);
  const selectedHaveSeries = selectedTxs.some(t => t.seriesId || (t.recurrence && t.recurrence !== 'none') || t.installments);

  const handleBulkDelete = async (deleteAllFuture: boolean) => {
    if (!user || isBulkDeleting || selectedTxs.length === 0) return;
    if (!requireOnline('Excluir lançamentos')) return;
    setIsBulkDeleting(true);
    try {
      const lists = await Promise.all(selectedTxs.map(t => resolveDeleteIds(t, deleteAllFuture)));
      const ids: string[] = Array.from(new Set<string>(lists.flat() as string[]));
      await api.deleteTransactions(ids);
      await loadTransactions();
      exitSelectMode();
      showAlert('Sucesso', `${ids.length} ${ids.length === 1 ? 'lançamento apagado' : 'lançamentos apagados'} com sucesso.`);
    } catch (err) {
      console.error('Erro ao apagar lançamentos:', err);
      showAlert('Não foi possível apagar', extractErrorMessage(err));
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const handleDeleteAllTransactions = async () => {
    if (!user) return;
    try {
      await api.deleteAllUserData(user.id);
      await Promise.all([loadTransactions(), loadCards(), loadCategories(), loadPeople()]);
      showAlert('Sucesso', 'Todos os seus dados foram apagados.');
      setIsDeleteAllConfirmOpen(false);
      setIsProfileOpen(false);
    } catch (err) {
      handleSupabaseError(err, OperationType.DELETE, 'transactions');
    }
  };

  const [confirmingTransaction, setConfirmingTransaction] = useState<Transaction | null>(null);
  // Pessoas: valor menor que o original = pagamento parcial (restante em aberto) ou pagamento final (quita com este valor).
  const [confirmFinal, setConfirmFinal] = useState(false);
  // Fatura do cartão: o esperado é pagar o valor final (parcial é a exceção); com pessoas, o padrão é parcial.
  useEffect(() => { setConfirmFinal(!!confirmingTransaction?.id.startsWith('bill-')); }, [confirmingTransaction?.id]);
  const [confirmAmount, setConfirmAmount] = useState<number>(0);
  const [confirmDate, setConfirmDate] = useState<string>(format(new Date(), 'yyyy-MM-dd'));

  // ---------------------------------------------------------------------------
  // Botão "voltar" do celular (app instalado): cada aba e cada tela aberta por
  // cima vira uma entrada no histórico, então voltar fecha a tela aberta ou
  // volta para a aba anterior, em vez de fechar o app.
  // ---------------------------------------------------------------------------
  const anyOverlayOpen = isRegistrarOpen || !!confirmingTransaction || isProfileOpen || isCategoriasOpen ||
    isPessoasOpen || isNotificationsOpen || !!sharedTxDetail || showPersonForm || showCardForm ||
    isMonthPickerOpen || isDeleteDialogOpen || isDataModalOpen || isExportOpen || isBankOpen || isPocketOpen || isPessoasSummaryOpen || isAccountEditOpen || isAvisosOpen;
  const navRef = useRef({ fromPop: false, ignorePops: 0, overlayPushed: false, closedByPop: false, mounted: false });
  const backStateRef = useRef({ activeTab, registrarStep, isRegistrarOpen, anyOverlayOpen });
  backStateRef.current = { activeTab, registrarStep, isRegistrarOpen, anyOverlayOpen };
  overlayOpenRef.current = anyOverlayOpen || isBatchOpen || isGlobalSearchOpen;
  openRegistrarRef.current = handleOpenRegistrar;

  useEffect(() => {
    const nav = navRef.current;
    if (!nav.mounted) {
      nav.mounted = true;
      window.history.replaceState({ tab: activeTab }, '');
      return;
    }
    if (nav.fromPop) { nav.fromPop = false; return; }
    window.history.pushState({ tab: activeTab }, '');
  }, [activeTab]);

  useEffect(() => {
    const nav = navRef.current;
    if (anyOverlayOpen && !nav.overlayPushed) {
      window.history.pushState({ tab: backStateRef.current.activeTab, overlay: true }, '');
      nav.overlayPushed = true;
    } else if (!anyOverlayOpen && nav.overlayPushed) {
      nav.overlayPushed = false;
      // Fechou pela própria tela: tira a entrada que tinha sido empilhada.
      if (!nav.closedByPop) { nav.ignorePops += 1; window.history.back(); }
      nav.closedByPop = false;
    }
  }, [anyOverlayOpen]);

  // Com uma tela aberta por cima, o arrasto não pode rolar a página de trás.
  // Os diálogos já travam a rolagem da página sozinhos. Aqui só garantimos que,
  // quando nada está aberto, nenhuma trava fique esquecida (acontecia no
  // celular depois de abrir as notificações).
  const modalOpen = anyOverlayOpen && !showPersonForm && !showCardForm;
  useEffect(() => {
    if (modalOpen) return;
    const timer = setTimeout(() => {
      for (const el of [document.documentElement, document.body]) {
        el.style.overflow = '';
        el.style.removeProperty('padding-right');
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [modalOpen]);

  // Cada aba guarda a própria posição de rolagem.
  const tabScrollRef = useRef<Record<string, number>>({});
  const currentTabRef = useRef(activeTab);
  useEffect(() => {
    const onScroll = () => { tabScrollRef.current[currentTabRef.current] = window.scrollY; };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => {
    currentTabRef.current = activeTab;
    const target = tabScrollRef.current[activeTab] ?? 0;
    window.scrollTo({ top: 0, behavior: 'auto' });
    // A aba nova só aparece depois da animação de saída da anterior.
    const timer = setTimeout(() => window.scrollTo({ top: target, behavior: 'auto' }), 260);
    return () => clearTimeout(timer);
  }, [activeTab]);

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const nav = navRef.current;
      if (nav.ignorePops > 0) { nav.ignorePops -= 1; return; }
      const st = backStateRef.current;
      if (st.isRegistrarOpen && st.registrarStep > 0) {
        setRegistrarStep(step => (step - 1) as 0 | 1 | 2);
        window.history.pushState({ tab: st.activeTab, overlay: true }, '');
        return;
      }
      if (st.anyOverlayOpen) {
        nav.closedByPop = true;
        setIsRegistrarOpen(false);
        setRegistrarStep(0);
        setConfirmingTransaction(null);
        setIsProfileOpen(false);
        setIsCategoriasOpen(false);
        setIsPessoasOpen(false);
        setIsNotificationsOpen(false);
        setSharedTxDetail(null);
        setShowPersonForm(false);
        setShowCardForm(false);
        setIsMonthPickerOpen(false);
        setIsDeleteDialogOpen(false);
        setIsDataModalOpen(false);
        setIsPessoasSummaryOpen(false);
        setIsAccountEditOpen(false);
        setIsAvisosOpen(false);
        return;
      }
      const tab = (e.state && e.state.tab) as string | undefined;
      if (tab && tab !== st.activeTab) {
        nav.fromPop = true;
        setActiveTab(tab);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const installBanner = isPhoneBrowser && !isStandalone && !installBannerHidden ? (
    <div role="note" className="md:hidden mb-4 flex items-start gap-3 rounded-xl bg-primary/10 dark:bg-primary/15 ring-1 ring-primary/20 pl-4 pr-2 py-3">
      <div className="w-9 h-9 rounded-full bg-primary text-white flex items-center justify-center shrink-0 mt-0.5">
        <Smartphone size={17} />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-slate-800 dark:text-[#EDEAF9] leading-snug">Instale o app para uma experiência melhor</p>
        <p className="text-xs font-normal text-slate-500 dark:text-[#C0BCE2] leading-snug mt-0.5">
          {installPrompt
            ? 'Abre direto da tela inicial, em tela cheia, e funciona até sem internet.'
            : isIOSDevice
              ? 'Toque em Compartilhar e depois em "Adicionar à Tela de Início".'
              : 'No menu do navegador, escolha "Instalar aplicativo" ou "Adicionar à tela inicial".'}
        </p>
        {(installPrompt || isIOSDevice) && (
          <button type="button" onClick={handleInstallApp} className="mt-2 h-8 px-4 rounded-full bg-primary text-white text-xs font-medium active:scale-95 transition-transform">
            {installPrompt ? 'Instalar agora' : 'Como instalar'}
          </button>
        )}
      </div>
      <button type="button" onClick={() => setInstallBannerHidden(true)} className="w-8 h-8 rounded-full text-slate-400 dark:text-[#B4B0D8] hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center shrink-0" aria-label="Fechar aviso">
        <X size={15} />
      </button>
    </div>
  ) : null;

  if (!isAuthReady) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
        <motion.div
          animate={{ rotate: 360 }}
          transition={{ duration: 2, repeat: Infinity, ease: "linear" }}
          className="w-16 h-16 border-4 border-primary border-t-transparent rounded-full mb-6"
        ></motion.div>
        <h2 className="text-2xl font-heading font-medium tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Carregando seu financeiro...</h2>
        <p className="text-slate-500 dark:text-[#C0BCE2] font-normal mt-2">Estamos preparando tudo para você.</p>
      </div>
    );
  }

  if (isPasswordRecovery) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-sm w-full text-left">
          <div className="text-center mb-8">
            <div className="w-16 h-16 bg-primary rounded-full flex items-center justify-center text-white mx-auto mb-5">
              <KeyRound size={28} strokeWidth={2.5} />
            </div>
            <h1 className="text-3xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">
              Defina sua nova senha
            </h1>
            <p className="text-sm font-normal text-slate-400 dark:text-[#B4B0D8] mt-2">Escolha uma nova senha para entrar no Financeiro.</p>
          </div>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-slate-500 dark:text-[#C0BCE2] ml-4">Nova senha</Label>
              <div className="relative">
                <Input
                  type={showRecoveryPassword ? 'text' : 'password'}
                  placeholder="••••••••"
                  className="h-14 rounded-xl border border-slate-200/70 dark:border-white/[0.15] bg-white/60 dark:bg-white/5 focus:bg-white dark:focus:bg-white/10 font-normal text-sm pl-6 pr-14"
                  value={recoveryPassword}
                  onChange={(e) => setRecoveryPassword(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowRecoveryPassword(v => !v)}
                  className="absolute right-5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-[#B4B0D8] hover:text-primary transition-colors"
                >
                  {showRecoveryPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-slate-500 dark:text-[#C0BCE2] ml-4">Confirmar nova senha</Label>
              <Input
                type={showRecoveryPassword ? 'text' : 'password'}
                placeholder="••••••••"
                className="h-14 rounded-xl border border-slate-200/70 dark:border-white/[0.15] bg-white/60 dark:bg-white/5 focus:bg-white dark:focus:bg-white/10 font-normal text-sm px-6"
                value={recoveryConfirmPassword}
                onChange={(e) => setRecoveryConfirmPassword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleRecoveryPasswordSubmit()}
              />
            </div>

            {recoveryError && (
              <p className="text-xs font-normal text-rose-500 bg-rose-50 dark:bg-rose-500/10 dark:text-rose-400 rounded-2xl px-5 py-3">{recoveryError}</p>
            )}

            <button
              onClick={handleRecoveryPasswordSubmit}
              disabled={recoverySubmitting}
              className="w-full h-14 rounded-full bg-primary text-white hover:bg-primary/90 font-medium text-base disabled:opacity-50 transition-all active:scale-95"
            >
              Salvar nova senha
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    const pillInput = "h-14 rounded-xl border border-slate-200/70 dark:border-white/[0.15] bg-white/60 dark:bg-white/5 backdrop-blur-sm focus:bg-white dark:focus:bg-white/10 font-normal text-sm px-6 placeholder:text-slate-400 dark:placeholder:text-[#9C98C8]";
    const fieldLabel = "text-[11px] font-medium text-slate-500 dark:text-[#C0BCE2] ml-1";

    return (
      <div className="min-h-screen flex flex-col p-6">
        <div className="max-w-sm w-full mx-auto">{installBanner}</div>
        <div className="flex-1 flex flex-col justify-center max-w-sm w-full mx-auto">
          <div className="flex items-center gap-3 mb-10">
            <img src="/icon-192.png" alt="" className="w-11 h-11 rounded-xl object-cover shadow-bubbly rotate-3 shrink-0" />
            <span className="text-lg font-heading font-medium text-slate-800 dark:text-[#EDE9E3] tracking-tight">Financeiro</span>
          </div>

          {showForgotPassword ? (
            forgotSent ? (
              <div className="space-y-6">
                <div className="w-14 h-14 bg-emerald-50 dark:bg-emerald-500/10 rounded-xl flex items-center justify-center text-emerald-500 dark:text-emerald-400">
                  <Mail size={26} strokeWidth={2.5} />
                </div>
                <div>
                  <h1 className="text-3xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3] mb-2">Link enviado!</h1>
                  <p className="text-sm font-normal text-slate-500 dark:text-[#C0BCE2]">Verifique seu e-mail ({forgotEmail}) e clique no link para definir uma nova senha.</p>
                </div>
                <button
                  onClick={() => { setShowForgotPassword(false); setForgotSent(false); }}
                  className="text-sm font-medium text-primary hover:underline"
                >
                  Voltar para o login
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => { setShowForgotPassword(false); setForgotError(''); }}
                  className="w-11 h-11 rounded-full border border-slate-200/70 dark:border-white/[0.15] flex items-center justify-center text-slate-600 dark:text-[#D8D5F2] mb-8"
                >
                  <ChevronLeft size={20} />
                </button>
                <h1 className="text-4xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3] mb-2">Recuperar senha</h1>
                <p className="text-sm font-normal text-slate-500 dark:text-[#C0BCE2] mb-8">Informe seu e-mail e enviaremos um link para redefinir a senha.</p>
                <div className="space-y-5">
                  <div className="space-y-2">
                    <Label className={fieldLabel}>E-mail</Label>
                    <Input
                      type="email"
                      placeholder="voce@email.com"
                      className={pillInput}
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleForgotPasswordSubmit()}
                    />
                  </div>
                  {forgotError && (
                    <p className="text-xs font-normal text-rose-500 bg-rose-50 dark:bg-rose-500/10 dark:text-rose-400 rounded-2xl px-5 py-3">{forgotError}</p>
                  )}
                  <Button
                    onClick={handleForgotPasswordSubmit}
                    disabled={forgotSubmitting}
                    className="w-full h-14 rounded-full bg-primary text-white hover:bg-primary/90 font-medium text-base disabled:opacity-50"
                  >
                    Enviar link de recuperação
                  </Button>
                </div>
              </>
            )
          ) : (
            <>
              <h1 className="text-4xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3] mb-5">
                {authMode === 'signin' ? 'Entrar' : 'Criar conta'}
              </h1>
              <div className="flex items-center gap-6 mb-8 border-b border-slate-200/70 dark:border-white/[0.15]">
                <button
                  type="button"
                  onClick={() => { setAuthMode('signin'); setAuthError(''); setAuthInfo(''); }}
                  className={cn("text-sm pb-3 -mb-px border-b-2 transition-colors", authMode === 'signin' ? "font-medium text-slate-800 dark:text-[#EDE9E3] border-primary" : "text-slate-400 dark:text-[#B4B0D8] border-transparent")}
                >
                  Entrar
                </button>
                <button
                  type="button"
                  onClick={() => { setAuthMode('signup'); setAuthError(''); setAuthInfo(''); }}
                  className={cn("text-sm pb-3 -mb-px border-b-2 transition-colors", authMode === 'signup' ? "font-medium text-slate-800 dark:text-[#EDE9E3] border-primary" : "text-slate-400 dark:text-[#B4B0D8] border-transparent")}
                >
                  Criar conta
                </button>
              </div>

              <div className="space-y-5">
                {authMode === 'signup' && (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-2">
                        <Label className={fieldLabel}>Nome</Label>
                        <Input placeholder="Edson" className={pillInput} value={authFirstName} onChange={(e) => setAuthFirstName(e.target.value)} />
                      </div>
                      <div className="space-y-2">
                        <Label className={fieldLabel}>Sobrenome</Label>
                        <Input placeholder="Vargas" className={pillInput} value={authLastName} onChange={(e) => setAuthLastName(e.target.value)} />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label className={fieldLabel}>Usuário</Label>
                      <Input
                        placeholder="edson"
                        className={pillInput}
                        value={authUsername}
                        onChange={(e) => setAuthUsername(e.target.value.trim().toLowerCase().replace(/[^a-z0-9_.]/g, ''))}
                      />
                    </div>
                  </>
                )}

                <div className="space-y-2">
                  <Label className={fieldLabel}>E-mail</Label>
                  <Input type="email" placeholder="voce@email.com" className={pillInput} value={authEmail} onChange={(e) => setAuthEmail(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label className={fieldLabel}>Senha</Label>
                  <div className="relative">
                    <Input
                      type={showAuthPassword ? 'text' : 'password'}
                      placeholder="••••••••"
                      className={cn(pillInput, "pr-12")}
                      value={authPassword}
                      onChange={(e) => setAuthPassword(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleAuthSubmit()}
                    />
                    <button
                      type="button"
                      onClick={() => setShowAuthPassword(v => !v)}
                      className="absolute right-5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-[#B4B0D8] hover:text-primary transition-colors"
                      aria-label={showAuthPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    >
                      {showAuthPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </div>

                {authMode === 'signin' && (
                  <div className="text-right">
                    <button
                      type="button"
                      onClick={() => { setShowForgotPassword(true); setForgotEmail(authEmail); setForgotSent(false); setForgotError(''); }}
                      className="text-xs font-medium text-primary hover:underline"
                    >
                      Esqueci minha senha
                    </button>
                  </div>
                )}

                {authError && (
                  <p className="text-xs font-normal text-rose-500 bg-rose-50 dark:bg-rose-500/10 dark:text-rose-400 rounded-2xl px-5 py-3">{authError}</p>
                )}
                {authInfo && (
                  <p className="text-xs font-normal text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 rounded-2xl px-5 py-3">{authInfo}</p>
                )}

                <Button
                  onClick={handleAuthSubmit}
                  disabled={authSubmitting}
                  className="w-full h-14 rounded-full bg-primary text-white hover:bg-primary/90 gap-2 transition-all active:scale-95 font-medium text-base disabled:opacity-50 flex items-center justify-center"
                >
                  <LogIn size={18} strokeWidth={2.5} />
                  <span>{authMode === 'signin' ? 'Entrar' : 'Criar conta'}</span>
                </Button>

                <p className="text-[11px] font-normal text-slate-400 dark:text-[#9C98C8] text-center leading-relaxed pt-2">
                  Ao continuar, você concorda com os Termos de Uso e a Política de Privacidade.
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  const selectLinkedProfile = (profile: PublicProfile) => {
    setPersonLinkSelected(profile);
    setPersonLinkQuery('');
    const fullName = [profile.firstName, profile.lastName].filter(Boolean).join(' ');
    setNewPersonName(fullName || profile.nickname || profile.username || '');
    if (profile.photoURL && !newPersonImage) setNewPersonImage(profile.photoURL);
  };

  const personColorPicker = (
    <div className="space-y-2">
      <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Cor do card</Label>
      <div className="flex flex-wrap gap-2.5">
        {CARD_COLOR_PRESETS.map(color => {
          const current = newPersonColor || (editingPerson ? getPersonColor(editingPerson) : '');
          return (
            <button
              key={color}
              type="button"
              onClick={() => setNewPersonColor(color)}
              aria-label={`Cor ${color}`}
              className={cn("w-8 h-8 rounded-full transition-all", current === color ? "ring-2 ring-primary ring-offset-2 dark:ring-offset-[#3B3874] scale-110" : "opacity-60")}
              style={{ backgroundColor: color }}
            />
          );
        })}
      </div>
    </div>
  );

  const linkSearchBlock = (
    <div className="space-y-2 relative">
      <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Usuário no Financeiro</Label>
      {personLinkSelected ? (
        <>
        <div className="rounded-2xl bg-white dark:bg-[#312E68] shadow-sm flex items-center gap-3 p-3">
          <PersonAvatar image={newPersonImage || personLinkSelected.photoURL} className="w-12 h-12 rounded-full" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9] truncate">{newPersonName || personLinkSelected.nickname}</p>
            <p className="text-xs font-normal text-primary flex items-center gap-1 truncate"><UserCheck size={12} />@{personLinkSelected.username}</p>
          </div>
          <button type="button" onClick={() => { setPersonLinkSelected(null); setPersonLinkQuery(''); }} className="text-slate-300 dark:text-[#9C98C8] hover:text-rose-400 p-2" aria-label="Trocar usuário">
            <X size={16} />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {personLinkSelected.photoURL && (
            <button
              type="button"
              onClick={() => setNewPersonImage(personLinkSelected.photoURL as string)}
              className={cn("h-8 px-3 rounded-full text-xs font-medium transition-colors", newPersonImage === personLinkSelected.photoURL ? "bg-primary text-white" : "bg-white dark:bg-[#312E68] text-slate-600 dark:text-[#D8D5F2] shadow-sm")}
            >
              Usar a foto de @{personLinkSelected.username}
            </button>
          )}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className={cn("h-8 px-3 rounded-full text-xs font-medium transition-colors", newPersonImage && newPersonImage !== personLinkSelected.photoURL ? "bg-primary text-white" : "bg-white dark:bg-[#312E68] text-slate-600 dark:text-[#D8D5F2] shadow-sm")}
          >
            Escolher outra foto
          </button>
          <input type="file" ref={fileInputRef} className="hidden" accept="image/*" onChange={handleImageChange} />
        </div>
        </>
      ) : (
        <div className="relative">
          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 dark:text-[#B4B0D8] font-medium text-sm pointer-events-none">@</span>
          <Input
            placeholder="usuario"
            className="h-12 rounded-xl border-none bg-white dark:bg-[#312E68] font-normal text-sm pl-8 pr-4 shadow-sm"
            value={personLinkQuery}
            onChange={(e) => setPersonLinkQuery(e.target.value.replace(/^@+/, ''))}
            autoFocus={personMode === 'app'}
          />
        </div>
      )}
      {!personLinkSelected && personLinkQuery.trim() && (
        <div className="absolute top-full left-0 right-0 mt-1 bg-white dark:bg-[#312E68] rounded-2xl shadow-deep border border-slate-50 dark:border-[#46427F] z-20 overflow-hidden max-h-48 overflow-y-auto">
          {personLinkSearching && <p className="p-4 text-xs font-normal text-slate-300 dark:text-[#9C98C8] text-center">Buscando...</p>}
          {!personLinkSearching && personLinkResults.length === 0 && (
            <p className="p-4 text-xs font-normal text-slate-300 dark:text-[#9C98C8] text-center">Nenhum usuário encontrado.</p>
          )}
          {personLinkResults.map(pr => (
            <button
              key={pr.id}
              type="button"
              onClick={() => selectLinkedProfile(pr)}
              className="w-full flex items-center gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-[#3B3874] text-left"
            >
              <div className="w-9 h-9 rounded-full bg-primary/10 text-primary flex items-center justify-center font-medium text-xs shrink-0 overflow-hidden">
                {pr.photoURL
                  ? <img src={pr.photoURL} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                  : (pr.firstName || pr.username || '?').charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-700 dark:text-[#EDEAF9] truncate">{[pr.firstName, pr.lastName].filter(Boolean).join(' ') || pr.nickname}</p>
                <p className="text-[10px] font-normal text-slate-400 dark:text-[#B4B0D8] truncate">@{pr.username}</p>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  const personFormFields = (!editingPerson && personMode === 'ask') ? (
    <div className="space-y-3">
      <p className="text-base font-medium text-slate-700 dark:text-[#EDEAF9] ml-1">Essa pessoa já usa o Financeiro?</p>
      <button
        type="button"
        onClick={() => setPersonMode('app')}
        className="w-full flex items-center gap-4 p-4 rounded-2xl bg-white dark:bg-[#312E68] shadow-sm text-left active:scale-[0.99] transition-transform"
      >
        <span className="w-11 h-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0"><UserCheck size={20} /></span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-medium text-slate-700 dark:text-[#EDEAF9]">Sim, buscar pelo usuário</span>
          <span className="block text-xs font-normal text-slate-400 dark:text-[#B4B0D8]">Nome e foto vêm automaticamente</span>
        </span>
        <ChevronRight size={16} className="text-slate-300 dark:text-[#9C98C8] shrink-0" />
      </button>
      <button
        type="button"
        onClick={() => setPersonMode('manual')}
        className="w-full flex items-center gap-4 p-4 rounded-2xl bg-white dark:bg-[#312E68] shadow-sm text-left active:scale-[0.99] transition-transform"
      >
        <span className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-[#46427F] text-slate-400 dark:text-[#B4B0D8] flex items-center justify-center shrink-0"><Users size={20} /></span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-medium text-slate-700 dark:text-[#EDEAF9]">Não, cadastrar manualmente</span>
          <span className="block text-xs font-normal text-slate-400 dark:text-[#B4B0D8]">Nome, foto e telefone</span>
        </span>
        <ChevronRight size={16} className="text-slate-300 dark:text-[#9C98C8] shrink-0" />
      </button>
    </div>
  ) : personMode === 'app' && !editingPerson ? (
    <div className="space-y-4">
      {linkSearchBlock}
      {personLinkSelected && personColorPicker}
      <button type="button" onClick={() => { setPersonMode('ask'); setPersonLinkSelected(null); setPersonLinkQuery(''); setNewPersonName(''); setNewPersonImage(''); }} className="text-xs font-medium text-primary ml-1">
        Voltar
      </button>
    </div>
  ) : (
    <div className="space-y-4">
      <div className="flex gap-4 items-center">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="w-20 h-20 rounded-3xl bg-white dark:bg-[#312E68] border-2 border-dashed border-slate-200 dark:border-[#57529A] flex items-center justify-center overflow-hidden hover:border-primary transition-all group shrink-0 shadow-sm"
        >
          <PersonAvatar image={newPersonImage} alt="Preview" className="w-full h-full" bgClassName="bg-transparent" silhouetteClassName="text-slate-300 dark:text-[#7E7AB0] group-hover:text-primary/60" />
        </button>
        <input type="file" ref={fileInputRef} className="hidden" accept="image/*" onChange={handleImageChange} />
        <div className="flex-1 space-y-1">
          <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Nome</Label>
          <Input
            placeholder="Ex: Edson"
            className="h-12 rounded-xl border-none bg-white dark:bg-[#312E68] font-normal text-sm px-5 shadow-sm"
            value={newPersonName || ''}
            onChange={(e) => setNewPersonName(e.target.value)}
          />
        </div>
      </div>
      <div className="space-y-1">
        <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Telefone</Label>
        <Input
          placeholder="+55 (00) 00000-0000"
          className="h-12 rounded-xl border-none bg-white dark:bg-[#312E68] font-normal text-sm px-5 shadow-sm"
          value={newPersonPhone || ''}
          onChange={(e) => setNewPersonPhone(maskPhone(e.target.value))}
        />
      </div>
      {personColorPicker}
      {editingPerson && linkSearchBlock}
    </div>
  );


  // ---------------------------------------------------------------------------
  // Novo lançamento: repetição (etapa 2) e "Com quem?" (etapa 3), compartilhados
  // entre o wizard mobile e o formulário desktop.
  // ---------------------------------------------------------------------------
  const brlFmt = formatBRL;

  /**
   * Divisão do lançamento entre as pessoas. `total` é o valor de UMA ocorrência.
   * Em "O total da compra" no parcelado, o valor em reais digitado para a pessoa
   * é o total dela na compra inteira: passe `parcels` para dividi-lo entre as
   * parcelas (os centavos que sobram vão para a 1ª). Porcentagem, partes e o
   * modo "valor da parcela" continuam como antes.
   */
  const computeShareAssignments = (total: number, parcels?: { count: number; first?: boolean }) => {
    const isIncome = newTransaction.type === 'income';
    const withMe = shareWithMe && !isIncome;
    const base = personSplits.map(sp => {
      if (parcels && parcels.count > 1 && sp.type === 'value') {
        const cents = toCents(parseCurrency(sp.value)) || 0;
        const each = Math.floor(cents / parcels.count);
        const mine = parcels.first ? each + (cents - each * parcels.count) : each;
        return { personId: sp.personId, type: sp.type, value: maskCurrency(String(mine)) };
      }
      return { personId: sp.personId, type: sp.type, value: sp.value };
    });
    const splits = withMe ? [...base, { personId: '__me', type: 'parts' as const, value: '1' }] : base;
    return getAssignmentsFromSplits(total, splits)
      .filter(a => a.personId !== '__me')
      .map(a => ({ ...a, owedByPerson: isIncome ? true : personSplits.find(sp => sp.personId === a.personId)?.owes !== false }));
  };

  const applyRecurrenceCount = (n: number, date?: string) => {
    setRecurrenceCount(n);
    const start = date || newTransaction.date || format(new Date(), 'yyyy-MM-dd');
    setNewTransaction(prev => ({ ...prev, recurrenceEndDate: format(addMonths(parseISO(start), n - 1), 'yyyy-MM') }));
  };

  const setTxDate = (v: string) => {
    setNewTransaction(prev => ({
      ...prev,
      date: v,
      ...(isRecurrent && v ? { recurrenceEndDate: format(addMonths(parseISO(v), recurrenceCount - 1), 'yyyy-MM') } : {})
    }));
    setLinkedIncomeDate(chargeNextMonth ? nextMonthChargeDate(v) : v);
  };

  const repeatKind: 0 | 1 | 2 = isInstallment ? 2 : isRecurrent ? 1 : 0;
  const repeatCount = isInstallment ? Math.max(2, installmentCount) : recurrenceCount;
  const chooseRepeatKind = (k: 0 | 1 | 2) => {
    if (k === 0) { setIsRecurrent(false); setIsInstallment(false); }
    if (k === 1) { setIsRecurrent(true); setIsInstallment(false); applyRecurrenceCount(recurrenceCount || 12); }
    if (k === 2) { setIsInstallment(true); setIsRecurrent(false); setInstallmentCount(c => Math.max(2, c)); }
  };
  const setRepeatCountExact = (n: number) => {
    if (!Number.isFinite(n)) return;
    if (repeatKind === 2) setInstallmentCount(Math.min(84, Math.max(2, n)));
    else applyRecurrenceCount(Math.min(120, Math.max(2, n)));
  };
  const commitRepeatDraft = () => {
    if (repeatDraft !== null && repeatDraft !== '') setRepeatCountExact(parseInt(repeatDraft, 10));
    setRepeatDraft(null);
  };
  const changeRepeatCount = (delta: number) => {
    if (repeatKind === 2) setInstallmentCount(c => Math.min(84, Math.max(2, c + delta)));
    else applyRecurrenceCount(Math.min(120, Math.max(2, recurrenceCount + delta)));
  };

  const repeatSection = (() => {
    const entered = parseCurrency(amountInput);
    const totalMode = installmentValueMode === 'total' && !editingTransaction;
    const perParcel = totalMode ? Math.floor(toCents(entered) / repeatCount) / 100 : entered;
    const firstParcelExtra = totalMode ? (toCents(entered) - toCents(perParcel) * repeatCount) / 100 : 0;
    const startDate = newTransaction.date || format(new Date(), 'yyyy-MM-dd');
    const chip = (active: boolean) => cn(
      "h-8 px-3 rounded-full text-xs font-medium transition-all whitespace-nowrap",
      active ? "bg-primary text-white shadow-sm" : "bg-white dark:bg-[#312E68] text-slate-500 dark:text-[#D8D5F2]"
    );
    const stepper = (value: React.ReactNode, onMinus: () => void, onPlus: () => void, label: string, editable = false) => (
      <div className="flex items-center bg-white dark:bg-[#312E68] rounded-full p-1 shadow-sm shrink-0">
        <button type="button" onClick={onMinus} aria-label={`Diminuir ${label}`} className="w-8 h-8 rounded-full text-primary flex items-center justify-center active:scale-90 transition-transform">
          <Minus size={15} />
        </button>
        {editable ? (
          <input
            type="text"
            inputMode="numeric"
            aria-label={`Quantidade de ${label}`}
            value={repeatDraft ?? String(value)}
            onFocus={(e) => { setRepeatDraft(String(value)); e.currentTarget.select(); }}
            onChange={(e) => setRepeatDraft(e.target.value.replace(/\D/g, '').slice(0, 3))}
            onBlur={commitRepeatDraft}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            className="w-10 text-center bg-transparent outline-none font-heading font-medium text-base text-slate-800 dark:text-[#EDE9E3] tabular-nums rounded-lg focus:bg-primary/10"
          />
        ) : (
          <span className="min-w-[2rem] text-center font-heading font-medium text-base text-slate-800 dark:text-[#EDE9E3] tabular-nums">{value}</span>
        )}
        <button type="button" onClick={onPlus} aria-label={`Aumentar ${label}`} className="w-8 h-8 rounded-full text-primary flex items-center justify-center active:scale-90 transition-transform">
          <Plus size={15} />
        </button>
      </div>
    );
    return (
      <div className="space-y-2">
        <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Repete?</Label>
        <div className="rounded-2xl bg-slate-50 dark:bg-[#3B3874] p-1">
          <div className="flex">
            {(['Não', 'Todo mês', 'Parcelado'] as const).map((label, k) => (
              <button
                key={label}
                type="button"
                onClick={() => chooseRepeatKind(k as 0 | 1 | 2)}
                className={cn("flex-1 h-11 rounded-xl text-sm font-medium transition-colors", repeatKind === k ? "bg-white dark:bg-[#312E68] text-primary shadow-sm" : "text-slate-400 dark:text-[#B4B0D8]")}
              >
                {label}
              </button>
            ))}
          </div>

          {repeatKind > 0 && (
            <div className="px-3 pt-4 pb-3 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9]">{repeatKind === 2 ? 'Parcelas' : 'Meses'}</p>
                  <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] truncate">
                    {repeatKind === 2
                      ? (firstParcelExtra > 0
                        ? `1ª de ${brlFmt(perParcel + firstParcelExtra)} + ${repeatCount - 1}x de ${brlFmt(perParcel)} · total ${brlFmt(entered)}`
                        : `${repeatCount}x de ${brlFmt(perParcel)} · total ${brlFmt(perParcel * repeatCount)}`)
                      : `Até ${format(addMonths(parseISO(startDate), repeatCount - 1), "MMM 'de' yyyy", { locale: ptBR })}`}
                  </p>
                </div>
                {stepper(repeatCount, () => changeRepeatCount(-1), () => changeRepeatCount(1), repeatKind === 2 ? 'parcelas' : 'meses', true)}
              </div>

              {repeatKind === 1 && (
                <div className="space-y-2">
                  <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">Lançar em</p>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex gap-1.5">
                      <button type="button" onClick={() => setRecurrenceDateMode('fixed')} className={chip(recurrenceDateMode === 'fixed')}>
                        Todo dia {parseISO(startDate).getDate()}
                      </button>
                      <button type="button" onClick={() => setRecurrenceDateMode('businessDay')} className={chip(recurrenceDateMode === 'businessDay')}>
                        Dia útil
                      </button>
                    </div>
                    {recurrenceDateMode === 'businessDay' && stepper(
                      `${recurrenceBusinessDay}º`,
                      () => setRecurrenceBusinessDay(d => Math.max(1, d - 1)),
                      () => setRecurrenceBusinessDay(d => Math.min(23, d + 1)),
                      'dia útil'
                    )}
                  </div>
                </div>
              )}

              {repeatKind === 2 && !editingTransaction && (
                <div className="space-y-2">
                  <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">Os {brlFmt(entered)} são</p>
                  <div className="flex gap-1.5">
                    <button type="button" onClick={() => setInstallmentValueMode('parcel')} className={chip(installmentValueMode === 'parcel')}>
                      O valor da parcela
                    </button>
                    <button type="button" onClick={() => setInstallmentValueMode('total')} className={chip(installmentValueMode === 'total')}>
                      O total da compra
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  })();

  const shareTotal = parseCurrency(amountInput);
  const shareAssignments = personSplits.length > 0 ? computeShareAssignments(shareTotal) : [];
  const sharedSum = sumMoney(shareAssignments, a => a.amount);
  const isIncomeTx = newTransaction.type === 'income';

  const peopleSection = (
    <div className="space-y-3">
      <Label className="text-sm font-medium text-slate-600 dark:text-[#D8D5F2]">Com quem?</Label>

      <div className="relative">
        <Search size={14} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 dark:text-[#B4B0D8] pointer-events-none" />
        <Input
          placeholder="Buscar pessoa ou @usuário..."
          className="h-11 rounded-xl border-none bg-slate-50 dark:bg-[#3B3874] font-normal text-sm pl-10 pr-3"
          value={quickAssignQuery}
          onChange={(e) => setQuickAssignQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && personSearchResults.length === 0 && handleQuickAssignPerson()}
        />
      </div>

      {personSearchResults.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {personSearchResults.map(p => {
            const isSelected = personSplits.some(sp => sp.personId === p.id);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => togglePersonSplit(p.id)}
                className={cn(
                  "h-10 px-3 rounded-full font-normal text-sm transition-all flex items-center gap-2 border-2",
                  isSelected
                    ? "bg-slate-50 dark:bg-[#3B3874] border-primary text-primary"
                    : "bg-slate-50 dark:bg-[#3B3874] border-transparent text-slate-400 dark:text-[#B4B0D8]"
                )}
              >
                <PersonAvatar image={p.image} className="w-5 h-5 rounded-full" />
                {p.name}
                {p.temporary && <Hourglass size={12} strokeWidth={2.5} className="text-primary shrink-0" aria-label="Pessoa temporária" />}
              </button>
            );
          })}
          {quickAssignQuery.trim() && !quickAssignQuery.trim().startsWith('@') && !people.some(p => normalizeText(p.name) === normalizeText(quickAssignQuery.trim())) && (
            <button type="button" onClick={addTemporaryPerson} className="h-10 px-3 rounded-full text-sm font-medium text-primary bg-primary/10 hover:bg-primary/15 transition-colors">
              Só desta vez: "{quickAssignQuery.trim()}"
            </button>
          )}
        </div>
      ) : quickAssignQuery.trim() ? (
        <div className="bg-slate-50 dark:bg-[#3B3874] rounded-2xl p-3 space-y-2">
          <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8]">Ninguém encontrado com "{quickAssignQuery.trim()}".</p>
          <Button
            type="button"
            onClick={handleQuickAssignPerson}
            disabled={quickAssignSubmitting}
            className="w-full h-10 rounded-xl font-medium text-sm bg-primary text-white disabled:opacity-40"
          >
            {quickAssignQuery.trim().startsWith('@')
              ? `Buscar @${quickAssignQuery.trim().replace(/^@+/, '')} como usuário`
              : `Adicionar "${quickAssignQuery.trim()}" como nova pessoa`}
          </Button>
          <button
            type="button"
            onClick={addTemporaryPerson}
            className="w-full h-10 rounded-xl text-sm font-medium text-primary bg-primary/10 hover:bg-primary/15 transition-colors"
          >
            Só desta vez: "{quickAssignQuery.trim().replace(/^@+/, '')}" (pessoa temporária)
          </button>
          <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] leading-relaxed">Temporária não fica cadastrada: aparece em Pessoas só nos meses em que há valores entre vocês.</p>
        </div>
      ) : (
        <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8]">Nenhuma pessoa cadastrada ainda. Digite um nome ou @usuário para adicionar.</p>
      )}

      {personSplits.length > 0 && (
        <div className="space-y-2 pt-1">
          {!isIncomeTx && (
            <div className="flex bg-slate-50 dark:bg-[#3B3874] rounded-xl p-1">
              {([true, false] as const).map(withMe => (
                <button
                  key={String(withMe)}
                  type="button"
                  onClick={() => setShareWithMe(withMe)}
                  className={cn("flex-1 h-9 rounded-lg text-xs font-medium transition-all", shareWithMe === withMe ? "bg-white dark:bg-[#312E68] text-primary shadow-sm" : "text-slate-400 dark:text-[#B4B0D8]")}
                >
                  {withMe ? 'Igual com você' : 'Só eles'}
                </button>
              ))}
            </div>
          )}

          {personSplits.map(split => {
            const person = people.find(pp => pp.id === split.personId);
            const firstName = (person?.name || 'Pessoa').split(' ')[0];
            const share = shareAssignments.find(a => a.personId === split.personId)?.amount ?? 0;
            const owes = isIncomeTx || split.owes !== false;
            const isEditing = editingShareId === split.personId;
            return (
              <div key={split.personId} className="flex items-center gap-2.5 bg-slate-50 dark:bg-[#3B3874] rounded-2xl pl-2.5 pr-2 py-2">
                <PersonAvatar image={person?.image} className="w-9 h-9 rounded-full" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9] truncate">{person?.name}</p>
                  <p className={cn("text-[11px] font-medium truncate", owes ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500 dark:text-rose-400")}>
                    {owes ? `← ${firstName} te ${isIncomeTx ? 'paga' : 'deve'}` : `→ você deve a ${firstName}`}
                  </p>
                  {isInstallment && installmentValueMode === 'total' && !editingTransaction && installmentCount > 1 && split.type === 'value' && (() => {
                    const cents = toCents(share);
                    const each = Math.floor(cents / installmentCount);
                    const extra = cents - each * installmentCount;
                    return (
                      <p className="text-[10px] font-normal text-slate-400 dark:text-[#B4B0D8] truncate">
                        {installmentCount}× de {brlFmt(each / 100)}{extra > 0 ? ` · 1ª de ${brlFmt((each + extra) / 100)}` : ''}
                      </p>
                    );
                  })()}
                </div>
                {isEditing ? (
                  <input
                    className="w-24 h-9 bg-white dark:bg-[#312E68] border-0 rounded-lg font-medium text-sm px-2 text-right shadow-sm outline-none focus:ring-1 focus:ring-primary/30 shrink-0"
                    inputMode="numeric"
                    autoFocus
                    value={split.type === 'value' ? split.value : maskCurrency(String(toCents(share)))}
                    onChange={(e) => {
                      const value = maskCurrency(e.target.value);
                      setPersonSplits(prev => prev.map(sp => sp.personId === split.personId ? { ...sp, type: 'value', value } : sp));
                    }}
                    onBlur={() => setEditingShareId(null)}
                    onKeyDown={(e) => e.key === 'Enter' && setEditingShareId(null)}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditingShareId(split.personId)}
                    className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9] tabular-nums shrink-0 flex items-center gap-1.5 px-1"
                    aria-label={`Editar valor de ${firstName}`}
                  >
                    {brlFmt(share)}
                    <Pencil size={12} className="text-slate-300 dark:text-[#9C98C8]" />
                  </button>
                )}
                {split.type === 'value' && !isEditing && (
                  <button
                    type="button"
                    onClick={() => setPersonSplits(prev => prev.map(sp => sp.personId === split.personId ? { ...sp, type: 'parts', value: '1' } : sp))}
                    className="text-[10px] font-medium text-primary shrink-0 px-1"
                  >
                    Igual
                  </button>
                )}
                {!isIncomeTx && (
                  <button
                    type="button"
                    onClick={() => setPersonSplits(prev => prev.map(sp => sp.personId === split.personId ? { ...sp, owes: sp.owes === false } : sp))}
                    className="w-9 h-9 rounded-full bg-white dark:bg-[#312E68] text-primary flex items-center justify-center shadow-sm shrink-0 active:scale-90 transition-transform"
                    aria-label={`Trocar quem deve a quem com ${firstName}`}
                  >
                    <ArrowLeftRight size={15} />
                  </button>
                )}
              </div>
            );
          })}

          {!isIncomeTx && shareTotal - sharedSum > 0.005 && (
            <div className="flex items-center gap-2.5 border border-dashed border-slate-200 dark:border-[#57529A] rounded-2xl pl-2.5 pr-4 py-2">
              <div className="w-9 h-9 rounded-full bg-primary/10 text-primary flex items-center justify-center text-xs font-medium shrink-0">Eu</div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9]">Sua parte</p>
                <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">fica com você</p>
              </div>
              <span className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9] tabular-nums">{brlFmt(shareTotal - sharedSum)}</span>
            </div>
          )}

          {sharedSum > shareTotal + 0.005 && (
            <p className="text-xs font-medium text-rose-500 ml-1">A soma ({brlFmt(sharedSum)}) passou do valor do lançamento ({brlFmt(shareTotal)}).</p>
          )}

          {!isIncomeTx && personSplits.some(sp => sp.owes !== false) && (
            <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] ml-1 leading-relaxed">
              O que te devem vira uma receita a receber em Pessoas{newTransaction.type === 'card_purchase' && newTransaction.cardId ? ', no vencimento da fatura' : ''}. Toque em ⇄ quando for você que deve.
            </p>
          )}
        </div>
      )}
    </div>
  );

  // Vai direto para o <body>: dentro das abas (que animam com transform) um
  // `position: fixed` passa a ser relativo à aba e muda de altura conforme a página.
  const isDesktopNow = typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches;
  const floatingMonthPicker = createPortal(
  <div className="fixed bottom-24 right-6 md:bottom-8 md:right-[112px] z-30 flex items-center gap-0.5 bg-white dark:bg-[#312E68] rounded-full p-1.5 border border-slate-200/70 dark:border-white/[0.15] shadow-[0_1px_2px_rgba(60,50,120,0.08),0_4px_12px_-4px_rgba(60,50,120,0.18)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.25),0_4px_12px_-4px_rgba(0,0,0,0.4)]">
    <button
      type="button"
      onClick={prevMonth}
      className="group/nav relative w-8 h-8 rounded-full flex items-center justify-center text-primary hover:bg-primary/15 active:scale-90 transition-all"
      aria-label="Mês anterior"
    >
      <ChevronLeft size={16} strokeWidth={3} />
      <span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2.5 whitespace-nowrap rounded-lg bg-slate-800 dark:bg-[#EDEAF9] text-white dark:text-[#252257] text-[11px] font-medium px-2.5 py-1.5 shadow-deep opacity-0 group-hover/nav:opacity-100 transition-opacity delay-100 hidden md:block">Mês anterior <kbd className="ml-1.5 opacity-70 font-normal">Ctrl ←</kbd></span>
    </button>
    <Popover open={isMonthPickerOpen && isDesktopNow} onOpenChange={(open) => {
      if (open) { setPickerMonth(format(currentDate, 'MM')); setPickerYear(format(currentDate, 'yyyy')); }
      setIsMonthPickerOpen(open);
    }}>
      <PopoverTrigger
        render={
          <button
            type="button"
            onClick={() => {
              if (isDesktopNow) return;
              setPickerMonth(format(currentDate, 'MM'));
              setPickerYear(format(currentDate, 'yyyy'));
              setIsMonthPickerOpen(true);
            }}
            className="px-1.5 text-[11px] font-medium text-slate-700 dark:text-[#EDEAF9] capitalize whitespace-nowrap"
          >
            {format(currentDate, 'MMM yyyy', { locale: ptBR })}
          </button>
        }
      />
      <PopoverContent side="top" align="center" sideOffset={14} className="w-72 p-4 gap-3 rounded-2xl border-none shadow-deep bg-[#F6F4FD] dark:bg-[#252257] ring-1 ring-slate-200/70 dark:ring-white/[0.15]">
        <div className="flex items-center justify-between">
          <button type="button" onClick={() => setPickerYear(String(Number(pickerYear) - 1))} className="w-8 h-8 rounded-full flex items-center justify-center text-primary hover:bg-primary/10" aria-label="Ano anterior">
            <ChevronLeft size={16} strokeWidth={3} />
          </button>
          <span className="text-sm font-medium text-slate-800 dark:text-[#EDE9E3] tabular-nums">{pickerYear}</span>
          <button type="button" onClick={() => setPickerYear(String(Number(pickerYear) + 1))} className="w-8 h-8 rounded-full flex items-center justify-center text-primary hover:bg-primary/10" aria-label="Próximo ano">
            <ChevronRight size={16} strokeWidth={3} />
          </button>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {months.map(m => {
            const selected = m.value === format(currentDate, 'MM') && pickerYear === format(currentDate, 'yyyy');
            return (
              <button
                key={m.value}
                type="button"
                onClick={() => { setCurrentDate(new Date(Number(pickerYear), Number(m.value) - 1, 1)); setIsMonthPickerOpen(false); }}
                className={cn("h-10 rounded-xl text-xs font-medium transition-colors", selected ? "bg-primary text-white" : "text-slate-600 dark:text-[#D8D5F2] hover:bg-primary/10")}
              >
                {m.label.slice(0, 3)}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
    <button
      type="button"
      onClick={nextMonth}
      className="group/nav relative w-8 h-8 rounded-full flex items-center justify-center text-primary hover:bg-primary/15 active:scale-90 transition-all"
      aria-label="Próximo mês"
    >
      <ChevronRight size={16} strokeWidth={3} />
      <span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2.5 whitespace-nowrap rounded-lg bg-slate-800 dark:bg-[#EDEAF9] text-white dark:text-[#252257] text-[11px] font-medium px-2.5 py-1.5 shadow-deep opacity-0 group-hover/nav:opacity-100 transition-opacity delay-100 hidden md:block">Próximo mês <kbd className="ml-1.5 opacity-70 font-normal">Ctrl →</kbd></span>
    </button>
  </div>,
    document.body
  );

  const isDesktopView = typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches;
  const notificationsListBody = (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y px-6 pb-6 space-y-2.5" style={{ WebkitOverflowScrolling: 'touch' }}>
      {notifications.length === 0 ? (
        <p className="text-sm font-normal text-slate-300 dark:text-[#9C98C8] text-center py-10">Você não tem notificações.</p>
      ) : notifications.map(n => {
        const sender = people.find(pp => pp.linkedUserId && pp.linkedUserId === n.fromUserId);
        const action = n.type === 'payment_signal' ? 'avisou que já pagou'
          : n.type === 'payment_rejected' ? 'não reconheceu seu pagamento'
          : n.type === 'assigned' ? 'associou uma movimentação a você'
          : n.type === 'value_change_request' ? 'pediu para alterar um valor'
          : n.type === 'value_change_accepted' ? 'aceitou a alteração de valor'
          : n.type === 'value_change_rejected' ? 'recusou a alteração de valor'
          : n.type === 'consent_request' ? 'quer associar movimentações a você'
          : n.title.includes(' aceitou') ? 'aceitou o compartilhamento' : 'recusou o compartilhamento';
        const senderName = sender?.name
          || n.title.replace(/ (disse que já pagou|não reconheceu .*|associou .*|pediu .*|quer associar .*|aceitou .*|recusou .*)$/, '')
          || 'Alguém';
        // Movimentação da notificação: a minha (quando me avisaram que pagaram)
        // ou a espelhada (quando alguém me associou a uma dela).
        const tx = n.transactionId
          ? transactions.find(x => x.id === n.transactionId) || transactions.find(x => x.id === `shared-${n.transactionId}`)
          : undefined;
        const isSystem = !n.fromUserId;
        const valueReq = n.requestId ? valueRequests.find(r => r.id === n.requestId) : undefined;
        const TypeIcon = n.type === 'payment_signal' ? CheckCircle2 : n.type === 'payment_rejected' ? X : n.type === 'value_change_request' ? Pencil : n.type === 'value_change_accepted' ? Check : n.type === 'value_change_rejected' ? X : n.type === 'assigned' ? ArrowLeftRight : n.type === 'consent_request' ? Users
          : n.type === 'due_reminder' ? Clock : n.type === 'card_reminder' ? CreditCard : n.type === 'budget_alert' ? PieChartIcon : UserCheck;
        return (
          <div key={n.id} className={cn("rounded-2xl p-4 space-y-3 bg-card shadow-soft", !n.read && "ring-1 ring-primary/30")}>
            <div className="flex items-center gap-3">
              <div className="relative shrink-0">
                {isSystem ? (
                  <img src="/icon-192.png" alt="" className="w-10 h-10 rounded-full object-cover" />
                ) : (
                  <PersonAvatar image={sender?.image} className="w-10 h-10 rounded-full" />
                )}
                <span className={cn(
                  "absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full border-2 border-white dark:border-[#312E68] flex items-center justify-center text-white",
                  n.type === 'payment_signal' || n.type === 'value_change_accepted' ? "bg-emerald-500" : n.type === 'payment_rejected' || n.type === 'value_change_rejected' || n.type === 'budget_alert' ? "bg-rose-500" : n.type === 'due_reminder' || n.type === 'card_reminder' ? "bg-amber-500" : "bg-primary"
                )}>
                  <TypeIcon size={10} strokeWidth={3} />
                </span>
              </div>
              <p className="flex-1 min-w-0 text-sm leading-snug text-slate-500 dark:text-[#C0BCE2]">
                {isSystem
                  ? <span className="font-medium text-slate-800 dark:text-[#EDE9E3]">{n.title}</span>
                  : <><span className="font-medium text-slate-800 dark:text-[#EDE9E3]">{senderName}</span> {action}</>}
              </p>
              <div className="flex items-center gap-1.5 shrink-0 self-start mt-0.5">
                <span className="text-[10px] font-normal text-slate-400 dark:text-[#B4B0D8] whitespace-nowrap">
                  {formatDistanceToNowStrict(parseISO(n.createdAt), { locale: ptBR, addSuffix: true })}
                </span>
                {!n.read && <span className="w-2 h-2 rounded-full bg-primary" aria-label="Não lida" />}
              </div>
            </div>

            {valueReq && (n.type === 'value_change_request' || n.type === 'value_change_accepted' || n.type === 'value_change_rejected') ? (
              <div className="rounded-2xl bg-slate-50 dark:bg-[#3B3874] px-4 py-3 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9] truncate">{(tx?.description ?? n.body ?? '').split(' · ')[0].split(' — ')[0]}</p>
                    {tx && (
                      <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] truncate">
                        {monthLabel(getTransactionEffectiveMonth(tx))}
                        {tx.installments ? ` · parcela ${tx.installments.current}/${tx.installments.total}` : ''}
                      </p>
                    )}
                  </div>
                  <p className="font-heading font-medium text-sm tracking-tight whitespace-nowrap shrink-0 tabular-nums">
                    <span className="text-slate-400 dark:text-[#B4B0D8] line-through decoration-1">R$ {formatMoney((valueReq.proposedTotal != null ? (valueReq.currentTotal ?? 0) : valueReq.currentAmount))}</span>
                    <span className="text-slate-400 dark:text-[#B4B0D8]"> → </span>
                    <span className="text-slate-800 dark:text-[#EDE9E3]">R$ {formatMoney((valueReq.proposedTotal ?? valueReq.proposedAmount))}</span>
                  </p>
                </div>
                <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">
                  {valueReq.proposedTotal != null
                    ? `Muda o total da compra. A parte de ${senderName.split(' ')[0]} vai de R$ ${formatMoney(valueReq.currentAmount)} para R$ ${formatMoney(valueReq.proposedAmount)}.`
                    : `Muda só a parte de ${senderName.split(' ')[0]}.`}
                </p>
                {valueReq.note && n.type === 'value_change_request' && (
                  <p className="text-xs font-normal text-slate-500 dark:text-[#C0BCE2] leading-relaxed">“{valueReq.note}”</p>
                )}
              </div>
            ) : tx ? (
              <div className="rounded-2xl bg-slate-50 dark:bg-[#3B3874] px-4 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9] truncate">{tx.description.split(' · ')[0]}</p>
                  <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] truncate">
                    {monthLabel(getTransactionEffectiveMonth(tx))}
                    {tx.installments ? ` · parcela ${tx.installments.current}/${tx.installments.total}` : (tx.recurrence !== 'none' || tx.seriesId) ? ' · recorrente' : ''}
                  </p>
                </div>
                <p className="font-heading font-medium text-base tracking-tight text-slate-800 dark:text-[#EDE9E3] whitespace-nowrap shrink-0">
                  R$ {formatMoney(tx.amount)}
                </p>
              </div>
            ) : n.body ? (
              <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8] leading-relaxed">{n.body}</p>
            ) : null}

            {n.type === 'payment_signal' && tx && (tx.status === 'actual' ? (
              <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                <Check size={14} strokeWidth={2.5} /> Recebimento confirmado
              </p>
            ) : !tx.sharedPaidAt && n.read ? (
              <p className="text-xs font-medium text-rose-500 dark:text-rose-400 flex items-center gap-1.5">
                <X size={14} strokeWidth={2.5} /> Pagamento não reconhecido · {senderName.split(' ')[0]} foi avisado(a)
              </p>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    if (!n.fromUserId) return;
                    try {
                      await api.rejectSharedPayment(tx.id, n.fromUserId);
                      await Promise.all([loadNotifications(), loadTransactions()]);
                    } catch (err) {
                      const message = extractErrorMessage(err);
                      showAlert('Não foi possível recusar', /reject_shared_payment|schema cache/i.test(message)
                        ? 'Falta configurar o banco: rode de novo o arquivo supabase/shared_payments.sql no SQL Editor do Supabase.'
                        : message);
                    }
                  }}
                  className="flex-1 h-10 rounded-full bg-rose-500/10 text-rose-500 dark:text-rose-400 text-xs font-medium active:scale-95 transition-all"
                >
                  Não reconheço
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await handleConfirmTransaction(tx.id, tx.amount, format(new Date(), 'yyyy-MM-dd'), tx.date);
                    await api.markNotificationsRead([n.id]);
                    await loadNotifications();
                  }}
                  className="flex-1 h-10 rounded-full bg-emerald-500 text-white text-xs font-medium active:scale-95 transition-all"
                >
                  Confirmar recebimento
                </button>
              </div>
            ))}

            {n.type === 'value_change_request' && (!valueReq ? null : valueReq.status === 'pending' ? (
              <>
                <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] leading-relaxed">
                  Aceitando, {valueReq.proposedTotal != null ? `o total da compra e a parte de ${senderName.split(' ')[0]} mudam` : `o valor da parte de ${senderName.split(' ')[0]} muda`} nesta movimentação{tx?.installments || tx?.seriesId ? ' (só neste mês, as outras parcelas continuam como estão)' : ''}.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={respondingRequestId === valueReq.id}
                    onClick={() => respondValueRequest(valueReq.id, false)}
                    className="flex-1 h-10 rounded-full bg-secondary text-secondary-foreground text-xs font-medium disabled:opacity-50 active:scale-95 transition-all"
                  >
                    Recusar
                  </button>
                  <button
                    type="button"
                    disabled={respondingRequestId === valueReq.id}
                    onClick={() => respondValueRequest(valueReq.id, true)}
                    className="flex-1 h-10 rounded-full bg-primary text-white text-xs font-medium disabled:opacity-50 active:scale-95 transition-all"
                  >
                    Aceitar alteração
                  </button>
                </div>
              </>
            ) : valueReq.status === 'accepted' ? (
              <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                <Check size={14} strokeWidth={2.5} /> Você aceitou · valor alterado
              </p>
            ) : valueReq.status === 'rejected' ? (
              <p className="text-xs font-medium text-rose-500 dark:text-rose-400 flex items-center gap-1.5">
                <X size={14} strokeWidth={2.5} /> Você recusou · {senderName.split(' ')[0]} foi avisado(a)
              </p>
            ) : (
              <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8]">Pedido cancelado por {senderName.split(' ')[0]}.</p>
            ))}

            {n.type === 'value_change_accepted' && (
              <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] leading-relaxed">O valor da sua parte já foi atualizado.</p>
            )}
            {n.type === 'value_change_rejected' && (
              <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] leading-relaxed">O valor continua o mesmo. Se precisar, fale com {senderName.split(' ')[0]}.</p>
            )}

            {n.type === 'payment_rejected' && (
              <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] leading-relaxed">
                A movimentação voltou a ficar em aberto. Se você já pagou, fale com {senderName.split(' ')[0]} e avise de novo quando estiver resolvido.
              </p>
            )}

            {n.type === 'consent_request' && !n.read && (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={respondingConsentId === n.consentId}
                  onClick={() => handleConsentResponse(n, 'accepted')}
                  className="flex-1 h-10 rounded-full bg-primary text-white text-xs font-medium disabled:opacity-50"
                >
                  Aceitar
                </button>
                <button
                  type="button"
                  disabled={respondingConsentId === n.consentId}
                  onClick={() => handleConsentResponse(n, 'declined')}
                  className="flex-1 h-10 rounded-full bg-secondary text-secondary-foreground text-xs font-medium disabled:opacity-50"
                >
                  Recusar
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  const offlineBanner = (!isOnline || queuedCount > 0) ? createPortal(
    <div className="fixed top-[calc(env(safe-area-inset-top,0px)+8px)] left-1/2 -translate-x-1/2 z-[80] pointer-events-none">
      <div className={cn(
        "flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium shadow-soft whitespace-nowrap",
        !isOnline ? "bg-slate-800 text-white dark:bg-[#EDEAF9] dark:text-[#312E68]" : "bg-primary text-white"
      )}>
        <span className={cn("w-2 h-2 rounded-full", !isOnline ? "bg-amber-400" : "bg-white animate-pulse")} />
        {!isOnline
          ? (queuedCount > 0 ? `Sem internet · ${queuedCount} ${queuedCount === 1 ? 'lançamento aguardando' : 'lançamentos aguardando'} envio` : 'Sem internet · novos lançamentos serão enviados depois')
          : `Enviando ${queuedCount} ${queuedCount === 1 ? 'lançamento' : 'lançamentos'}...`}
      </div>
    </div>,
    document.body
  ) : null;

  // Cabeçalho mobile compartilhado (foto + "Oi, Nome!" + calendário + notificações),
  // igual em toda página — dispensa qualquer controle de mês flutuante à parte.
  const notificationsPopoverBody = (
    <>
            <div className="px-6 pt-5 pb-3 shrink-0 flex items-start justify-between gap-3">
              <div>
                <p className="text-lg font-heading font-medium tracking-tight text-slate-800 dark:text-[#EDE9E3]">Notificações</p>
                <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">Avisos de quem associa movimentações a você</p>
              </div>
              <div className="flex flex-col items-end gap-1 shrink-0 mt-1">
                {notifications.some(n => !n.read) && (
                  <button type="button" onClick={markAllNotificationsRead} className="text-xs font-medium text-primary">
                    Marcar todas como lidas
                  </button>
                )}
                {clearableNotifications.length > 0 && (
                  <button type="button" onClick={clearNotifications} className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] hover:text-rose-500 flex items-center gap-1">
                    <Trash2 size={12} /> Limpar
                  </button>
                )}
              </div>
            </div>
            {notificationsListBody}
    </>
  );
  // Campos do registro de poupança (usados no "Novo lançamento" do computador e do celular).
  const savingsLabel = "text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1";
  const savingsKindToggle = (
    <div className="space-y-2">
      <Label className={savingsLabel}>O que aconteceu?</Label>
      <div className="flex bg-slate-100 dark:bg-[#46427F] p-1 rounded-full">
        {([['deposit', 'Guardei'], ['withdraw', 'Retirei'], ['yield', 'Rendimento']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setSvKind(k)} aria-pressed={svKind === k} className={cn("flex-1 h-10 rounded-full text-sm font-medium transition-all", svKind === k ? (k === 'deposit' ? "bg-emerald-400 text-white shadow-sm" : k === 'yield' ? "bg-amber-400 text-white shadow-sm" : "bg-rose-400 text-white shadow-sm") : "text-slate-400 dark:text-[#B4B0D8]")}>{l}</button>
        ))}
      </div>
      {svKind === 'yield' && (
        <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] ml-1 leading-relaxed">
          {savingsMode === 'legacy' ? 'Para ativar o rendimento, rode o arquivo supabase/savings.sql no Supabase.' : 'Juros que o dinheiro guardado rendeu. Soma ao total, mas não conta como valor guardado por você.'}
        </p>
      )}
    </div>
  );
  const savingsNoteField = (
    <div className="space-y-2">
      <Label className={savingsLabel}>Observação (opcional)</Label>
      <Input
        placeholder={svKind === 'yield' ? 'Ex: Rendimento do CDB' : 'Ex: Reserva de emergência'}
        className="h-12 rounded-xl border-none bg-white dark:bg-[#312E68] font-normal text-base px-5 shadow-sm"
        value={svNote}
        onChange={(e) => setSvNote(e.target.value)}
      />
    </div>
  );
  const savingsBankPicker = savingsMode === 'table' && banksReady ? (
    <div className="space-y-2">
      <Label className={savingsLabel}>Banco</Label>
      <div className="flex flex-wrap gap-2">
        {savingsBanks.map(b => (
          <button key={b.id} type="button" onClick={() => setSvBank(b.id)} aria-pressed={svBank === b.id} className={cn("h-10 px-4 rounded-full text-sm font-medium flex items-center gap-2 border-2 transition-colors bg-white dark:bg-[#312E68]", svBank === b.id ? "border-primary text-primary" : "border-transparent text-slate-500 dark:text-[#B4B0D8]")}>
            <span className="w-3 h-3 rounded-full" style={{ backgroundColor: b.color }} />{b.name}
          </button>
        ))}
        {savingsBanks.length > 0 && (
          <button type="button" onClick={() => setSvBank('')} aria-pressed={svBank === ''} className={cn("h-10 px-4 rounded-full text-sm font-medium border-2 transition-colors bg-white dark:bg-[#312E68]", svBank === '' ? "border-primary text-primary" : "border-transparent text-slate-400 dark:text-[#B4B0D8]")}>Sem banco</button>
        )}
        <button type="button" onClick={() => openBank(undefined, true)} className="h-10 px-3 rounded-full text-sm font-medium text-primary hover:bg-primary/10 flex items-center gap-1"><Plus size={14} strokeWidth={3} /> Novo banco</button>
      </div>
      {pocketsReady && svBank && (
        <div className="space-y-2 pt-1">
          <Label className={savingsLabel}>Caixinha</Label>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setSvPocket('')} aria-pressed={svPocket === ''} className={cn("h-10 px-4 rounded-full text-sm font-medium border-2 transition-colors bg-white dark:bg-[#312E68]", svPocket === '' ? "border-primary text-primary" : "border-transparent text-slate-400 dark:text-[#B4B0D8]")}>Direto no banco</button>
            {savingsPockets.filter(p => p.bankId === svBank).map(p => (
              <button key={p.id} type="button" onClick={() => setSvPocket(p.id)} aria-pressed={svPocket === p.id} className={cn("h-10 px-4 rounded-full text-sm font-medium border-2 transition-colors bg-white dark:bg-[#312E68]", svPocket === p.id ? "border-primary text-primary" : "border-transparent text-slate-600 dark:text-[#D8D5F2]")}>{p.name}</button>
            ))}
            <button type="button" onClick={() => openPocket({ bankId: svBank })} className="h-10 px-3 rounded-full text-sm font-medium text-primary hover:bg-primary/10 flex items-center gap-1"><Plus size={14} strokeWidth={3} /> Nova caixinha</button>
          </div>
        </div>
      )}
    </div>
  ) : null;

  // Celular: seletor da "Carteira" (Cartões | Poupança), no topo das duas páginas.
  const walletSwitch = (
    <div className="md:hidden flex bg-slate-100 dark:bg-[#3B3874] p-1 rounded-full w-fit" role="group" aria-label="Carteira">
      {([['cartoes', 'Cartões', CreditCard], ['poupanca', 'Poupança', PiggyBank]] as const).map(([k, label, Icon]) => (
        <button
          key={k}
          type="button"
          onClick={() => setActiveTab(k)}
          aria-pressed={activeTab === k}
          className={cn("h-9 px-4 rounded-full text-xs font-medium flex items-center gap-1.5 transition-all", activeTab === k ? "bg-white dark:bg-[#4C4887] text-primary shadow-sm" : "text-slate-500 dark:text-[#B4B0D8]")}
        >
          <Icon size={14} /> {label}
        </button>
      ))}
    </div>
  );

  const mobileTopHeader = (
    <div className="flex items-center justify-between md:hidden">
      <button onClick={() => setIsProfileOpen(true)} className="flex items-center gap-3 min-w-0 md:hidden">
        <div className="w-11 h-11 rounded-full bg-primary/10 flex items-center justify-center text-primary font-medium shrink-0 overflow-hidden">
          {userProfile?.photoURL ? (
            <img src={userProfile.photoURL} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
          ) : (
            userProfile?.nickname ? userProfile.nickname.charAt(0).toUpperCase() : (user?.email || 'U').charAt(0).toUpperCase()
          )}
        </div>
        <p className="text-lg text-slate-500 dark:text-[#C0BCE2] font-normal truncate">
          Oi, <span className="font-medium text-slate-800 dark:text-[#EDE9E3]">{userProfile?.nickname || 'de novo'}</span>!
        </p>
      </button>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={toggleHideValues}
          className="w-11 h-11 rounded-full border border-slate-200/70 dark:border-white/[0.15] flex items-center justify-center text-slate-600 dark:text-[#D8D5F2]"
          aria-label={hideValues ? 'Mostrar valores' : 'Esconder valores'}
          title={hideValues ? 'Mostrar valores' : 'Esconder valores'}
        >
          {hideValues ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
        <button
          type="button"
          onClick={() => setIsNotificationsOpen(true)}
          className="relative w-11 h-11 rounded-full border border-slate-200/70 dark:border-white/[0.15] flex items-center justify-center text-slate-600 dark:text-[#D8D5F2]"
          aria-label="Notificações"
        >
          <Bell size={18} />
          {notifications.some(n => !n.read) && (
            <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-400 text-white text-[10px] font-medium flex items-center justify-center">
              {notifications.filter(n => !n.read).length}
            </span>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <div className={cn("min-h-screen font-sans text-foreground selection:bg-primary/20 transition-[padding] duration-300", sidebarCollapsed ? "md:pl-[72px]" : "md:pl-60")}>
      {/* Onboarding / Nickname Modal */}
      <Dialog open={isNicknameModalOpen} onOpenChange={setIsNicknameModalOpen}>
        <DialogContent className="max-w-none sm:max-w-sm p-0 overflow-hidden rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep bg-[#F6F4FD] dark:bg-[#252257] flex flex-col">
          <DialogHeader className="sr-only">
            <DialogTitle>Quase lá</DialogTitle>
            <DialogDescription>Escolha como quer ser chamado</DialogDescription>
          </DialogHeader>
          <div className="p-7 space-y-7">
            <div className="flex flex-col items-center text-center gap-3">
              <div className="w-20 h-20 rounded-full bg-primary/10 flex items-center justify-center overflow-hidden shrink-0 text-primary font-heading font-medium text-2xl">
                {(tempNickname || user?.email || 'U').charAt(0).toUpperCase()}
              </div>
              <h1 className="text-3xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Quase lá</h1>
              <p className="text-sm font-normal text-slate-400 dark:text-[#B4B0D8]">Como você quer ser chamado?</p>
            </div>
            <Input
              placeholder="Ex: Edson"
              className="h-14 rounded-xl border border-slate-200/70 dark:border-white/[0.15] bg-white/60 dark:bg-white/5 focus:bg-white dark:focus:bg-white/10 font-normal text-sm px-6 text-center"
              value={tempNickname || ''}
              onChange={(e) => setTempNickname(e.target.value)}
              autoFocus
            />
            <button
              onClick={handleSaveNickname}
              className="w-full h-14 rounded-full bg-primary text-white hover:bg-primary/90 font-medium text-base transition-all active:scale-95"
            >
              Salvar e continuar
            </button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!confirmingTransaction} onOpenChange={(open) => !open && setConfirmingTransaction(null)}>
        <DialogContent className="rounded-t-3xl rounded-b-none md:rounded-2xl border-none shadow-deep max-w-sm max-h-[90vh] p-0 overflow-hidden bg-white dark:bg-[#312E68] flex flex-col">
          <div className="p-6 shrink-0">
            <DialogHeader>
              <DialogTitle className="text-xl font-heading font-medium text-slate-800 dark:text-[#EDE9E3] leading-tight">
                {confirmingTransaction?.id.startsWith('bill-') ? 'Fatura do cartão' : 'Confirmar recebimento'}
              </DialogTitle>
              <DialogDescription className="text-xs font-medium text-slate-500 dark:text-[#C0BCE2]">
                {confirmingTransaction?.type === 'income' ? 'Registrar recebimento de' : 'Registrar pagamento de'} <strong className="text-primary">{confirmingTransaction?.description}</strong>
              </DialogDescription>
            </DialogHeader>
          </div>
          <div className="flex-1 overflow-y-auto p-6 space-y-6 scrollbar-hide">
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">
                  {confirmingTransaction?.type === 'card_purchase' || confirmingTransaction?.id.startsWith('bill-') ? 'Valor a pagar' : 'Quanto recebeu?'}
                </Label>
                <div className="relative group">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 font-medium text-slate-300 dark:text-[#9C98C8] group-focus-within:text-primary transition-colors">R$</span>
                  <Input
                    className="rounded-xl border-none bg-slate-50 dark:bg-[#3B3874] h-12 pl-12 text-lg font-medium focus:bg-white dark:focus:bg-[#312E68] focus:ring-2 focus:ring-primary/20 transition-all"
                    inputMode="decimal"
                    value={formatMoney(confirmAmount)}
                    onChange={(e) => setConfirmAmount(parseCurrency(maskCurrency(e.target.value)))}
                    onKeyDown={(e) => { if (e.key === '=') { e.preventDefault(); setCalcTarget('confirm'); } }}
                  />
                  <div className="absolute right-2 top-1/2 -translate-y-1/2">
                    <AmountCalculator
                      open={calcTarget === 'confirm'}
                      onOpenChange={(o) => setCalcTarget(o ? 'confirm' : null)}
                      initial={confirmAmount}
                      onApply={(v) => setConfirmAmount(v)}
                    />
                  </div>
                </div>
                {(() => {
                  const orig = partialBase(confirmingTransaction);
                  if (!orig) return null;
                  const rest = round2(orig.amount - confirmAmount);
                  if (!(rest > 0.004 && confirmAmount > 0.004)) return null;
                  return (
                    <div className="space-y-1.5 pt-1">
                      <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-[#3B3874] text-[11px] font-medium">
                        {([[true, confirmingTransaction?.id.startsWith('bill-') ? 'Quita a fatura' : 'Quita o lançamento'], [false, 'Só uma parte']] as const).map(([value, label]) => (
                          <button
                            key={label}
                            type="button"
                            onClick={() => setConfirmFinal(value)}
                            aria-pressed={confirmFinal === value}
                            className={cn("h-7 px-3 rounded-md transition-all", confirmFinal === value ? "bg-white dark:bg-[#57529A] text-slate-700 dark:text-[#EDEAF9] shadow-sm" : "text-slate-400 dark:text-[#B4B0D8]")}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <p className="text-[11px] font-normal leading-snug text-slate-400 dark:text-[#B4B0D8] ml-0.5">
                        {confirmFinal
                          ? `${confirmingTransaction?.id.startsWith('bill-') ? 'A fatura fica paga' : 'O lançamento fica pago'} com ${formatBRL(confirmAmount)}; nada fica em aberto.`
                          : `Abate ${formatBRL(confirmAmount)}; ainda faltam ${formatBRL(rest)}.`}
                      </p>
                    </div>
                  );
                })()}
              </div>

              <div className="space-y-1.5">
                <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Data que aconteceu</Label>
                <DateField
                  className="rounded-xl h-12"
                  value={confirmDate}
                  onChange={setConfirmDate}
                />
              </div>
            </div>

            <div className="pt-4 space-y-3">
              <Button className="w-full h-14 rounded-full font-medium text-lg bg-primary hover:bg-primary/90 transition-all active:scale-95" onClick={() => {
                if (confirmingTransaction) {
                  handleConfirmTransaction(confirmingTransaction.id, confirmAmount, confirmDate, confirmingTransaction.date, confirmFinal);
                  setConfirmingTransaction(null);
                }
              }}>
                {(() => { const o = partialBase(confirmingTransaction); return o && !confirmFinal && confirmAmount > 0.004 && confirmAmount < o.amount - 0.004; })()
                  ? (confirmingTransaction?.type === 'income' ? 'Confirmar recebimento parcial' : 'Confirmar pagamento parcial')
                  : confirmingTransaction?.type === 'income' ? 'Confirmar recebimento' : (confirmingTransaction?.type === 'card_purchase' || confirmingTransaction?.id.startsWith('bill-') ? 'Confirmar pagamento' : 'Confirmar pagamento')}
              </Button>
              <div className="flex gap-2">
                <Button variant="ghost" className="flex-1 h-12 rounded-xl font-normal text-slate-500 dark:text-[#C0BCE2] hover:bg-slate-100 dark:hover:bg-[#46427F]" onClick={() => {
                  if (confirmingTransaction) {
                    if (confirmingTransaction.id.startsWith('bill-')) {
                      setSelectedCard(confirmingTransaction.cardId || null);
                      setCurrentDate(startOfMonth(parseISO(confirmingTransaction.date)));
                      cardsDeepLink.current = true;
                      setActiveTab('cartoes');
                      setConfirmingTransaction(null);
                      // Já na aba Cartões nada muda de tela: leva até a lista da fatura.
                      setTimeout(() => document.getElementById('fatura-detalhes')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
                    } else {
                      handleEditClick(confirmingTransaction);
                      setConfirmingTransaction(null);
                    }
                  }
                }}>
                  {confirmingTransaction?.id.startsWith('bill-') ? 'Ver detalhes' : 'Editar'}
                </Button>
                {(!confirmingTransaction?.id.startsWith('bill-')) && (
                  <Button variant="ghost" className="flex-1 h-12 rounded-xl font-normal text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 hover:text-rose-500" onClick={() => {
                    if (confirmingTransaction) {
                      setTransactionToDelete(confirmingTransaction);
                      setIsDeleteDialogOpen(true);
                    }
                  }}>
                    <Trash2 size={16} className="mr-2" />
                    Excluir
                  </Button>
                )}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Month/Year Picker */}
      <Dialog open={isMonthPickerOpen && !isDesktopNow} onOpenChange={setIsMonthPickerOpen}>
        <DialogContent className="max-w-none sm:max-w-sm rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257]">
          <div className="p-7 space-y-5">
            <DialogHeader>
              <DialogTitle className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Ir para o mês</DialogTitle>
            </DialogHeader>
            <div className="grid grid-cols-2 gap-3">
              <Select value={pickerMonth} onValueChange={setPickerMonth}>
                <SelectTrigger className="h-12 border-none bg-slate-50 dark:bg-[#3B3874] rounded-xl font-normal text-sm px-4 shadow-sm">
                  <SelectValue placeholder="Mês" />
                </SelectTrigger>
                <SelectContent className="rounded-xl border-none shadow-deep p-2">
                  {months.map(m => (
                    <SelectItem key={m.value} value={m.value} className="rounded-lg font-normal text-sm p-2">{m.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={pickerYear} onValueChange={setPickerYear}>
                <SelectTrigger className="h-12 border-none bg-slate-50 dark:bg-[#3B3874] rounded-xl font-normal text-sm px-4 shadow-sm">
                  <SelectValue placeholder="Ano" />
                </SelectTrigger>
                <SelectContent className="rounded-xl border-none shadow-deep p-2">
                  {monthPickerYears.map(y => (
                    <SelectItem key={y.value} value={y.value} className="rounded-lg font-normal text-sm p-2">{y.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <button
              onClick={() => {
                setCurrentDate(new Date(Number(pickerYear), Number(pickerMonth) - 1, 1));
                setIsMonthPickerOpen(false);
              }}
              className="w-full h-14 rounded-full font-medium bg-primary text-white hover:bg-primary/90 transition-all active:scale-95"
            >
              Ir para esse mês
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Novo lançamento (mobile) — tela cheia, em 3 etapas */}
      <div className="md:hidden">
        <Dialog open={isRegistrarOpen && window.innerWidth < 768} onOpenChange={(open) => { setIsRegistrarOpen(open); if (!open) setRegistrarStep(0); }}>
          <DialogContent showCloseButton={false} className="max-w-none w-screen h-[100dvh] top-0 bottom-0 left-0 right-0 rounded-none flex flex-col p-0 border-none shadow-none overflow-hidden bg-white dark:bg-[#312E68]">
            <DialogHeader className="sr-only">
              <DialogTitle>{editingTransaction ? 'Editar lançamento' : 'Novo lançamento'}</DialogTitle>
              <DialogDescription>Etapa {registrarStep + 1} de 3</DialogDescription>
            </DialogHeader>

            <div className="flex items-center justify-between px-6 pt-6 pb-2 shrink-0">
              <button
                type="button"
                onClick={() => registrarStep > 0 ? setRegistrarStep(s => (s - 1) as 0 | 1 | 2) : setIsRegistrarOpen(false)}
                className="w-11 h-11 rounded-full border border-slate-200/70 dark:border-white/[0.15] flex items-center justify-center text-slate-600 dark:text-[#D8D5F2] shrink-0"
                aria-label={registrarStep > 0 ? 'Etapa anterior' : 'Fechar'}
              >
                {registrarStep > 0 ? <ChevronLeft size={20} /> : <X size={20} />}
              </button>
              <div className="flex items-center gap-1.5">
                {([0, 1, 2] as const).filter(s => s <= (isSavingsMode ? 1 : 2)).map(s => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setRegistrarStep(s)}
                    aria-label={`Ir para etapa ${s + 1}`}
                    className={cn("h-1.5 rounded-full transition-all", registrarStep === s ? "w-5 bg-primary" : "w-1.5 bg-slate-200 dark:bg-[#57529A]")}
                  />
                ))}
              </div>
              {isSavingsMode && savingsEditing ? (
                <button type="button" onClick={handleDeleteSavings} disabled={svSaving} className="w-11 h-11 rounded-full flex items-center justify-center text-rose-400 shrink-0" aria-label="Excluir registro">
                  <Trash2 size={18} />
                </button>
              ) : editingTransaction && !editingTransaction.id.startsWith('bill-') ? (
                <button
                  type="button"
                  onClick={() => { setTransactionToDelete(editingTransaction); setIsDeleteDialogOpen(true); }}
                  className="w-11 h-11 rounded-full flex items-center justify-center text-rose-400 shrink-0"
                  aria-label="Excluir lançamento"
                >
                  <Trash2 size={18} />
                </button>
              ) : <div className="w-11 h-11 shrink-0" />}
            </div>

          <div className="flex-1 overflow-y-auto px-6 pb-6 scrollbar-hide">
            {registrarStep === 0 && (
              <div className="h-full flex flex-col">
                <div className="flex gap-3 mb-8">
                  <button
                    onClick={() => { setIsSavingsMode(false); setNewTransaction({...newTransaction, type: 'income', cardId: null, ...(editingTransaction ? {} : { status: 'planned' as const })}); }}
                    className={cn(
                      "flex-1 h-12 rounded-xl font-medium transition-all flex items-center justify-center gap-2 text-sm",
                      !isSavingsMode && newTransaction.type === 'income' ? "bg-emerald-400 text-white shadow-soft" : "bg-slate-50 dark:bg-[#3B3874] text-slate-400 dark:text-[#B4B0D8] hover:bg-slate-100 dark:hover:bg-[#46427F]/80"
                    )}
                  >
                    <ArrowUpCircle size={18} strokeWidth={2.5} />
                    Receita
                  </button>
                  <button
                    onClick={() => { setIsSavingsMode(false); setNewTransaction({...newTransaction, type: 'expense', ...(editingTransaction ? {} : { status: 'actual' as const })}); }}
                    className={cn(
                      "flex-1 h-12 rounded-xl font-medium transition-all flex items-center justify-center gap-2 text-sm",
                      !isSavingsMode && (newTransaction.type === 'expense' || newTransaction.type === 'card_purchase') ? "bg-rose-400 text-white shadow-soft" : "bg-slate-50 dark:bg-[#3B3874] text-slate-400 dark:text-[#B4B0D8] hover:bg-slate-100 dark:hover:bg-[#46427F]/80"
                    )}
                  >
                    <ArrowDownCircle size={18} strokeWidth={2.5} />
                    Despesa
                  </button>
                  {!editingTransaction && (
                    <button
                      type="button"
                      onClick={savingsFromRegistrar}
                      aria-pressed={isSavingsMode}
                      className={cn("h-12 w-12 shrink-0 rounded-xl flex items-center justify-center transition-all active:scale-95", isSavingsMode ? "bg-primary text-white shadow-soft" : "bg-slate-50 dark:bg-[#3B3874] text-slate-400 dark:text-[#B4B0D8] hover:text-primary")}
                      aria-label="Registrar valor poupado"
                      title="Registrar valor poupado nesta data"
                    >
                      <PiggyBank size={20} strokeWidth={2.25} />
                    </button>
                  )}
                </div>

                <div className="flex-1 flex flex-col items-center justify-center gap-10">
                  <div className="text-center space-y-2">
                    <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8]">Valor</Label>
                    <div className="flex items-center justify-center gap-1">
                      <span className="text-3xl font-medium text-slate-300 dark:text-[#9C98C8]">R$</span>
                      <p className="font-heading font-medium text-5xl text-slate-800 dark:text-[#EDE9E3] tracking-tight">{amountInput}</p>
                    </div>
                  </div>

                  <div className="flex gap-3 w-full max-w-xs">
                    <div className="grid grid-cols-3 gap-3 flex-1">
                      {['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0'].map(d => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => pressAmountDigit(d)}
                          className={cn("h-16 rounded-2xl bg-slate-50 dark:bg-[#3B3874] text-slate-700 dark:text-[#EDEAF9] text-xl font-medium active:scale-95 transition-all", d === '0' && "col-span-2")}
                        >
                          {d}
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-col gap-3 w-16">
                      <button
                        type="button"
                        onClick={backspaceAmountDigit}
                        className="h-16 rounded-2xl bg-slate-50 dark:bg-[#3B3874] text-slate-400 dark:text-[#B4B0D8] flex items-center justify-center active:scale-95 transition-all"
                        aria-label="Apagar dígito"
                      >
                        <Delete size={20} />
                      </button>
                      <AmountCalculator
                        open={calcTarget === 'amountMobile'}
                        onOpenChange={(o) => setCalcTarget(o ? 'amountMobile' : null)}
                        initial={parseCurrency(amountInput)}
                        onApply={(v) => setAmountInput(maskCurrency(String(toCents(v))))}
                        triggerVariant="key"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {registrarStep === 1 && isSavingsMode && (
              <div className="space-y-5 pt-4">
                {savingsKindToggle}
                <div className="space-y-2">
                  <Label className={savingsLabel}>Data</Label>
                  <DateField
                    className="h-14 rounded-xl bg-slate-50 dark:bg-[#3B3874] text-base px-5"
                    value={(newTransaction.date as string) || ''}
                    onChange={(v) => setNewTransaction({ ...newTransaction, date: v })}
                  />
                </div>
                {savingsBankPicker}
                {!savingsBankPicker && (
                  <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8] bg-slate-50 dark:bg-[#3B3874] rounded-2xl px-4 py-3">Para guardar em mais de um banco, rode o arquivo <strong className="font-medium">supabase/savings.sql</strong> no Supabase.</p>
                )}
                {savingsNoteField}
              </div>
            )}
            {registrarStep === 1 && !isSavingsMode && (
              <div className="space-y-4 pt-4">
                <div className="space-y-2">
                  <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Descrição</Label>
                  <Input
                    placeholder="Ex: Aluguel"
                    className="h-14 rounded-xl border-none bg-slate-50 dark:bg-[#3B3874] font-normal text-base px-5"
                    value={newTransaction.description || ''}
                    onChange={(e) => setNewTransaction({...newTransaction, description: e.target.value})}
                    autoFocus
                  />
                </div>

                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">{newTransaction.cardId ? 'Data da compra' : 'Data'}</Label>
                    <DateField
                      className="h-14 rounded-xl text-sm bg-slate-50 dark:bg-[#3B3874]"
                      value={newTransaction.date || ''}
                      onChange={(v) => setTxDate(v)}
                    />
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Categoria</Label>
                      <button type="button" onClick={() => setQuickCategoryOpen(true)} className="text-[11px] font-medium text-primary flex items-center gap-1 pr-1">
                        <Plus size={12} strokeWidth={2.5} /> Nova categoria
                      </button>
                    </div>
                    <Select value={newTransaction.category || ''} onValueChange={(v) => setNewTransaction({...newTransaction, category: v})}>
                      <SelectTrigger className="h-14 border-none bg-slate-50 dark:bg-[#3B3874] rounded-xl font-normal text-sm px-5">
                        <SelectValue placeholder="Selecione..." />
                      </SelectTrigger>
                      <SelectContent className="rounded-xl border-none shadow-deep p-2">
                        {categories.filter(c => c.id !== 'all').map(cat => (
                          <SelectItem key={cat.id} value={cat.name} className="rounded-xl font-normal p-3">
                            <div className="flex items-center gap-3">
                              <div className="w-3 h-3 rounded-full" style={{ backgroundColor: cat.color }} />
                              <span>{cat.name}</span>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {(newTransaction.type === 'expense' || newTransaction.type === 'card_purchase') && cards.length > 0 && (
                  <div className="space-y-2">
                    <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">É no cartão de crédito?</Label>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setNewTransaction({ ...newTransaction, cardId: null, type: 'expense' })}
                        className={cn(
                          "h-10 px-4 rounded-full text-sm font-medium border-2 transition-all",
                          !newTransaction.cardId ? "bg-slate-50 dark:bg-[#3B3874] border-primary text-primary" : "bg-slate-50 dark:bg-[#3B3874] border-transparent text-slate-400 dark:text-[#B4B0D8]"
                        )}
                      >
                        Não
                      </button>
                      {cards.map(card => (
                        <button
                          key={card.id}
                          type="button"
                          onClick={() => setNewTransaction({ ...newTransaction, cardId: card.id, type: 'card_purchase' })}
                          className={cn(
                            "h-10 px-4 rounded-full text-sm font-medium border-2 transition-all flex items-center gap-2",
                            newTransaction.cardId === card.id ? "bg-slate-50 dark:bg-[#3B3874] border-primary text-primary" : "bg-slate-50 dark:bg-[#3B3874] border-transparent text-slate-400 dark:text-[#B4B0D8]"
                          )}
                        >
                          <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: card.color }} />
                          {card.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {repeatSection}
              </div>
            )}

            {registrarStep === 2 && !isSavingsMode && (
              <div className="space-y-6 pt-4">
              {peopleSection}

                {newTransaction.type === 'expense' && !newTransaction.cardId && personSplits.length > 0 && (
                  <div className="space-y-3 pt-6 border-t border-slate-100 dark:border-[#4C4887]">
                    <div className="flex items-center justify-between">
                      <Label className="text-sm font-medium text-slate-600 dark:text-[#D8D5F2]">Cobrar no próximo mês</Label>
                      <ToggleSwitch
                        checked={chargeNextMonth}
                        onChange={(checked) => {
                          setChargeNextMonth(checked);
                          setLinkedIncomeDate(checked ? nextMonthChargeDate(newTransaction.date as string) : (newTransaction.date as string) || format(new Date(), 'yyyy-MM-dd'));
                        }}
                      />
                    </div>
                    {chargeNextMonth && (
                      <div className="space-y-2">
                        <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Data da cobrança (5º dia útil)</Label>
                        <DateField
                          className="h-12 rounded-xl bg-slate-50 dark:bg-[#3B3874] text-sm"
                          value={linkedIncomeDate}
                          onChange={(v) => setLinkedIncomeDate(v)}
                        />
                      </div>
                    )}
                  </div>
                )}

                {newTransaction.type !== 'card_purchase' && !newTransaction.cardId && (
                  <div className="flex items-center justify-between pt-6 border-t border-slate-100 dark:border-[#4C4887]">
                    <Label htmlFor="status-m" className="text-sm font-medium text-slate-600 dark:text-[#D8D5F2] cursor-pointer">
                      {newTransaction.type === 'income' ? 'Já recebido?' : 'Já pago?'}
                    </Label>
                    <ToggleSwitch
                      checked={newTransaction.status === 'actual'}
                      onChange={(checked) => setNewTransaction({ ...newTransaction, status: checked ? 'actual' : 'planned' })}
                    />
                  </div>
                )}

                {editingTransaction?.linkedTransactionId && (() => {
                  const linked = transactions.find(t => t.id === editingTransaction.linkedTransactionId);
                  if (!linked) return null;
                  return (
                    <div className="pt-6 border-t border-slate-100 dark:border-[#4C4887]">
                      <div
                        onClick={() => handleEditClick(linked)}
                        className="flex items-center justify-between p-4 bg-indigo-50/50 dark:bg-indigo-950/20 rounded-2xl cursor-pointer hover:bg-indigo-50 dark:hover:bg-indigo-950/30 transition-all group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-8 h-8 rounded-lg bg-white dark:bg-[#312E68] shadow-sm flex items-center justify-center text-indigo-500 shrink-0">
                            {linked.type === 'income' ? <ArrowUpCircle size={16} strokeWidth={3} /> : <CreditCard size={16} strokeWidth={3} />}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-normal text-slate-700 dark:text-[#EDEAF9] truncate">Vinculado a: {linked.description}</p>
                            <p className="text-[10px] font-normal text-slate-400 dark:text-[#B4B0D8]">R$ {formatMoney(linked.amount)}</p>
                          </div>
                        </div>
                        <ChevronRight size={16} className="text-indigo-300 group-hover:translate-x-1 transition-transform shrink-0" />
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>

          <div className="p-6 pt-2 shrink-0">
            {registrarStep < (isSavingsMode ? 1 : 2) ? (
              <button
                type="button"
                onClick={() => setRegistrarStep(s => (s + 1) as 0 | 1 | 2)}
                disabled={registrarStep === 0 ? parseCurrency(amountInput) === 0 : !newTransaction.description}
                className="w-full h-14 rounded-full font-medium bg-primary text-white active:scale-95 transition-all disabled:opacity-40"
              >
                Próximo
              </button>
            ) : (
              <Button
                onClick={() => (isSavingsMode ? handleSaveSavings() : handleAddTransaction())}
                disabled={isSavingsMode && (svSaving || (savingsMode === 'legacy' && svKind === 'yield'))}
                className="w-full h-14 rounded-full font-medium bg-primary text-white hover:bg-primary/90 active:scale-95 transition-all disabled:opacity-40"
              >
                {isSavingsMode ? (svSaving ? 'Salvando…' : 'Salvar poupança') : 'Salvar lançamento'}
              </Button>
            )}
          </div>
          </DialogContent>
        </Dialog>

        {/* Categories Management Modal */}
        <Dialog open={isCategoriasOpen} onOpenChange={setIsCategoriasOpen}>
          <DialogContent className="max-w-none w-full h-[100dvh] top-0 bottom-0 left-0 right-0 rounded-none p-0 border-none shadow-deep flex flex-col overflow-hidden bg-[#F6F4FD] dark:bg-[#252257] sm:top-0 sm:bottom-0 sm:right-0 sm:left-auto sm:translate-x-0 sm:w-full sm:max-w-md sm:h-screen sm:rounded-l-[1.75rem] sm:rounded-r-none md:top-0 md:bottom-0 md:translate-y-0">
            <div className="p-6 shrink-0">
              <DialogHeader>
                <DialogTitle className="text-3xl font-heading font-normal text-slate-800 dark:text-[#EDE9E3] tracking-tighter">Categorias</DialogTitle>
                <DialogDescription className="font-normal text-sm text-slate-500 dark:text-[#C0BCE2] tracking-tight mt-1">Personalize sua organização</DialogDescription>
              </DialogHeader>
            </div>
            <div ref={categoriesScrollRef} className="flex-1 overflow-y-auto p-6 space-y-6 scrollbar-hide">
              <div className="space-y-4 p-6 bg-slate-50 dark:bg-[#3B3874] rounded-2xl">
                {editingCategory && (
                  <div className="flex items-center justify-between bg-primary/10 text-primary text-xs font-medium rounded-xl px-4 py-2.5">
                    <span>Editando "{editingCategory.name}"</span>
                    <button type="button" onClick={() => { setEditingCategory(null); setNewCategoryName(''); setNewCategoryColor('#8A7FF5'); setNewCategoryIcon(''); }} className="hover:text-primary/70">
                      Cancelar
                    </button>
                  </div>
                )}
                <div className="flex gap-3">
                  <div className="space-y-2">
                    <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Emoji</Label>
                    <button
                      type="button"
                      onClick={() => setShowEmojiPicker(v => !v)}
                      className={cn(
                        "h-12 w-16 rounded-xl bg-white dark:bg-[#312E68] text-center text-2xl shadow-sm flex items-center justify-center transition-all",
                        showEmojiPicker && "ring-2 ring-primary"
                      )}
                      aria-label="Escolher emoji"
                    >
                      {newCategoryIcon || <span className="opacity-40">{DEFAULT_CATEGORY_ICON}</span>}
                    </button>
                  </div>
                  <div className="flex-1 space-y-2">
                    <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Nome da categoria</Label>
                    <Input
                      placeholder="Ex: Assinaturas"
                      className="h-12 rounded-xl border-none bg-white dark:bg-[#312E68] font-normal text-sm px-5 shadow-sm"
                      value={newCategoryName || ''}
                      onChange={(e) => setNewCategoryName(e.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Orçamento mensal (opcional)</Label>
                  <div className="relative">
                    <span className="absolute left-5 top-1/2 -translate-y-1/2 text-sm text-slate-400 dark:text-[#B4B0D8] pointer-events-none">R$</span>
                    <Input
                      inputMode="numeric"
                      placeholder="0,00"
                      className="h-12 rounded-xl border-none bg-white dark:bg-[#312E68] font-normal text-sm pl-12 pr-5 shadow-sm"
                      value={newCategoryBudget}
                      onChange={(e) => setNewCategoryBudget(e.target.value.replace(/\D/g, '') ? maskCurrency(e.target.value) : '')}
                    />
                  </div>
                  <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] ml-1">O app mostra quanto já foi usado e avisa em 80% e 100%.</p>
                </div>
                {showEmojiPicker && (
                  <div className="bg-white dark:bg-[#312E68] rounded-2xl shadow-sm p-3 max-h-52 overflow-y-auto scrollbar-hide">
                    <div className="grid grid-cols-8 gap-1">
                      {CATEGORY_EMOJIS.map(emoji => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => { setNewCategoryIcon(emoji); setShowEmojiPicker(false); }}
                          className={cn(
                            "h-10 rounded-xl text-xl flex items-center justify-center hover:bg-slate-100 dark:hover:bg-[#46427F] transition-colors",
                            newCategoryIcon === emoji && "bg-primary/15"
                          )}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="space-y-2">
                  <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Cor</Label>
                  <div className="grid grid-cols-5 gap-2 bg-white dark:bg-[#312E68] p-3 rounded-2xl shadow-sm">
                    {['#8A7FF5', '#37D6A3', '#FDB8D7', '#FF6F61', '#FFC168', '#6FA8FF', '#B6ADFF', '#5FC9A8', '#F797C0'].map(color => (
                      <button
                        key={color}
                        type="button"
                        onClick={() => setNewCategoryColor(color)}
                        className={cn(
                          "w-8 h-8 rounded-full transition-all shrink-0",
                          newCategoryColor === color ? "ring-2 ring-primary ring-offset-2 scale-110" : "opacity-40"
                        )}
                        style={{ backgroundColor: color }}
                      />
                    ))}
                    <button
                      type="button"
                      onClick={() => colorInputRef.current?.click()}
                      className="w-8 h-8 rounded-full bg-slate-100 dark:bg-[#46427F] flex items-center justify-center text-slate-400 dark:text-[#B4B0D8] hover:text-slate-600 dark:hover:text-[#D8D5F2] transition-all border-2 border-dashed border-slate-300 dark:border-[#5a5a5a]"
                    >
                      <Plus size={16} />
                      <input 
                        ref={colorInputRef}
                        type="color" 
                        className="sr-only"
                        value={newCategoryColor}
                        onChange={(e) => setNewCategoryColor(e.target.value)}
                      />
                    </button>
                  </div>
                </div>
                <button onClick={handleAddCategory} className="w-full h-12 rounded-full font-medium bg-primary text-white hover:bg-primary/90 transition-all active:scale-95">
                  {editingCategory ? 'Salvar alterações' : 'Adicionar categoria'}
                </button>
              </div>

              <div className="space-y-3">
                <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] ml-2 tracking-widest">Suas categorias ({categories.length})</p>
                <div className="space-y-2">
                  {categories.map(cat => (
                    <div key={cat.id} className="flex items-center gap-3 pl-3 pr-2 py-2 bg-card rounded-2xl shadow-soft group">
                      <div className="w-10 h-10 rounded-full flex items-center justify-center text-base shrink-0" style={{ backgroundColor: cat.color }}>
                        {cat.icon || DEFAULT_CATEGORY_ICON}
                      </div>
                      <span className="flex-1 min-w-0">
                        <span className="block font-medium text-slate-700 dark:text-[#EDEAF9] text-sm truncate tracking-tight">{cat.name}</span>
                        {!!cat.monthlyBudget && <span className="block text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">Orçamento R$ {formatMoney(cat.monthlyBudget)}/mês</span>}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          className="h-9 w-9 flex items-center justify-center text-slate-300 dark:text-[#9C98C8] hover:text-primary rounded-full transition-all"
                          onClick={() => {
                            setEditingCategory(cat);
                            setNewCategoryName(cat.name);
                            setNewCategoryColor(cat.color);
                            setNewCategoryIcon(cat.icon);
                            setNewCategoryBudget(cat.monthlyBudget ? maskCurrency(String(toCents(cat.monthlyBudget))) : '');
                            setShowEmojiPicker(false);
                            categoriesScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          aria-label="Editar categoria"
                        >
                          <Pencil size={14} strokeWidth={2.5} />
                        </button>
                        <button
                          className="h-9 w-9 flex items-center justify-center text-slate-300 dark:text-[#9C98C8] hover:text-rose-400 rounded-full transition-all"
                          onClick={() => handleDeleteCategory(cat.id)}
                        >
                          <Trash2 size={14} strokeWidth={2.5} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      <div className="fixed bottom-6 right-8 z-50 hidden md:block">
        <Dialog open={isRegistrarOpen && window.innerWidth >= 768} onOpenChange={setIsRegistrarOpen}>
          {/* Desktop FAB */}
          <DialogTrigger 
            render={
              <Button 
                title="Adicionar despesa (Ctrl D)"
                aria-label="Adicionar lançamento"
                className="w-16 h-16 rounded-full bg-primary hover:active:scale-90 shadow-deep p-0 border-[6px] border-white dark:border-[#312E68] transition-all duration-500 overflow-hidden group"
                onClick={() => handleOpenRegistrar()}
              >
                <Plus size={32} className="text-white relative z-10 transition-transform duration-500 group-hover:rotate-90" strokeWidth={3} />
              </Button>
            }
          />
          <DialogContent className="max-w-none p-0 overflow-hidden border-none shadow-deep bg-[#F6F4FD] dark:bg-[#252257] flex flex-col sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:-translate-y-1/2 sm:w-[min(1080px,94vw)] sm:max-w-none sm:h-[min(760px,92vh)] sm:rounded-2xl">
            {/* Cabeçalho: título, tipo e valor numa linha só */}
            <div className="shrink-0 px-8 pt-7 pb-5 flex items-end justify-between gap-8 border-b border-slate-200/70 dark:border-white/[0.15]">
              <div className="min-w-0">
                <DialogHeader>
                  <DialogTitle className="text-3xl font-heading font-normal text-slate-800 dark:text-[#EDE9E3] tracking-tighter">{isSavingsMode ? (savingsEditing ? 'Editar poupança' : 'Poupança') : editingTransaction ? 'Editar lançamento' : 'Novo lançamento'}</DialogTitle>
                  <DialogDescription className="text-xs">{isSavingsMode ? 'Quanto você guardou nesta data. Não entra em receitas nem em despesas.' : 'Preencha o essencial à esquerda; repetição e pessoas ficam à direita.'}</DialogDescription>
                </DialogHeader>
                <div className="flex items-center gap-3 mt-4">
                <div className="flex bg-white dark:bg-[#312E68] rounded-xl p-1 w-fit shadow-sm">
                  <button
                    type="button"
                    onClick={() => { setIsSavingsMode(false); setNewTransaction({...newTransaction, type: 'expense', ...(editingTransaction ? {} : { status: 'actual' as const })}); }}
                    className={cn("h-9 px-5 rounded-lg text-sm font-medium flex items-center gap-2 transition-colors", !isSavingsMode && newTransaction.type !== 'income' ? "bg-rose-400 text-white" : "text-slate-400 dark:text-[#B4B0D8]")}
                  >
                    <ArrowDownCircle size={16} strokeWidth={2.5} /> Despesa
                  </button>
                  <button
                    type="button"
                    onClick={() => { setIsSavingsMode(false); setNewTransaction({...newTransaction, type: 'income', cardId: null, ...(editingTransaction ? {} : { status: 'planned' as const })}); }}
                    className={cn("h-9 px-5 rounded-lg text-sm font-medium flex items-center gap-2 transition-colors", !isSavingsMode && newTransaction.type === 'income' ? "bg-emerald-400 text-white" : "text-slate-400 dark:text-[#B4B0D8]")}
                  >
                    <ArrowUpCircle size={16} strokeWidth={2.5} /> Receita
                  </button>
                  {!editingTransaction && (
                    <button
                      type="button"
                      onClick={savingsFromRegistrar}
                      aria-pressed={isSavingsMode}
                      className={cn("h-9 w-9 rounded-lg flex items-center justify-center transition-colors", isSavingsMode ? "bg-primary text-white" : "text-slate-400 dark:text-[#B4B0D8] hover:text-primary hover:bg-primary/10")}
                      title="Registrar valor poupado nesta data"
                      aria-label="Registrar valor poupado"
                    >
                      <PiggyBank size={17} strokeWidth={2.25} />
                    </button>
                  )}
                  </div>
                  {!editingTransaction && !savingsEditing && (
                    <button
                      type="button"
                      onClick={() => { setIsRegistrarOpen(false); setIsBatchOpen(true); }}
                      className="h-11 px-4 rounded-xl bg-white dark:bg-[#312E68] shadow-sm text-sm font-medium text-slate-500 dark:text-[#C0BCE2] hover:text-primary flex items-center gap-2 transition-colors"
                      title="Lançar vários de uma vez (Ctrl L)"
                    >
                      <Table2 size={16} /> Lançar em lote
                    </button>
                  )}
                </div>
              </div>
              <div className="text-right shrink-0 pr-8">
                <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8]">Valor</Label>
                <div className="flex items-baseline justify-end gap-2">
                  <span className="text-2xl font-medium text-slate-300 dark:text-[#9C98C8]">R$</span>
                  <input
                    inputMode="decimal"
                    autoFocus
                    aria-label="Valor"
                    className="bg-transparent outline-none text-right font-heading font-medium text-5xl text-slate-800 dark:text-[#EDE9E3] tracking-tight"
                    style={{ width: `${Math.max(4, amountInput.length)}ch` }}
                    value={amountInput}
                    onChange={(e) => setAmountInput(maskCurrency(e.target.value))}
                    onKeyDown={(e) => { if (e.key === '=') { e.preventDefault(); setCalcTarget('amount'); } }}
                  />
                  <AmountCalculator
                    open={calcTarget === 'amount'}
                    onOpenChange={(o) => setCalcTarget(o ? 'amount' : null)}
                    initial={parseCurrency(amountInput)}
                    onApply={(v) => setAmountInput(maskCurrency(String(toCents(v))))}
                    triggerClassName="self-center"
                  />
                </div>
              </div>
            </div>

            {/* Corpo em duas colunas; cada uma rola sozinha se precisar */}
            {isSavingsMode ? (
              <div className="flex-1 min-h-0 grid grid-cols-2">
                <div className="min-h-0 overflow-y-auto px-8 py-6 space-y-5 border-r border-slate-200/70 dark:border-white/[0.15]">
                  {savingsKindToggle}
                  <div className="space-y-2">
                    <Label className={savingsLabel}>Data</Label>
                    <DateField
                      className="h-12 rounded-xl bg-white dark:bg-[#312E68] text-sm px-5 shadow-sm"
                      value={(newTransaction.date as string) || ''}
                      onChange={(v) => setNewTransaction({ ...newTransaction, date: v })}
                    />
                  </div>
                  {savingsNoteField}
                </div>
                <div className="min-h-0 overflow-y-auto px-8 py-6 space-y-5">
                  {savingsBankPicker ?? (
                    <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8] bg-white dark:bg-[#312E68] rounded-2xl px-4 py-3 shadow-sm">Para guardar em mais de um banco, rode o arquivo <strong className="font-medium">supabase/savings.sql</strong> no Supabase.</p>
                  )}
                </div>
              </div>
            ) : (
            <div className="flex-1 min-h-0 grid grid-cols-2">
              <div className="min-h-0 overflow-y-auto px-8 py-6 space-y-5 border-r border-slate-200/70 dark:border-white/[0.15]">
                <div className="space-y-2">
                  <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Descrição</Label>
                  <Input
                    placeholder="Ex: Aluguel"
                    className="h-12 rounded-xl border-none bg-white dark:bg-[#312E68] font-normal text-base px-5 shadow-sm"
                    value={newTransaction.description || ''}
                    onChange={(e) => setNewTransaction({...newTransaction, description: e.target.value})}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">{newTransaction.cardId ? 'Data da compra' : 'Data'}</Label>
                    <DateField
                      className="h-12 rounded-xl bg-white dark:bg-[#312E68] text-sm px-5 shadow-sm"
                      value={newTransaction.date || ''}
                      onChange={(v) => setTxDate(v)}
                    />
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Categoria</Label>
                      <button type="button" onClick={() => setQuickCategoryOpen(true)} className="text-[11px] font-medium text-primary flex items-center gap-1 pr-1">
                        <Plus size={12} strokeWidth={2.5} /> Nova
                      </button>
                    </div>
                    <Select value={newTransaction.category || ''} onValueChange={(v) => setNewTransaction({...newTransaction, category: v})}>
                      <SelectTrigger className="h-12 data-[size=default]:h-12 border-none bg-white dark:bg-[#312E68] rounded-xl font-normal text-sm px-5 shadow-sm">
                        <SelectValue placeholder="Selecione..." />
                      </SelectTrigger>
                      <SelectContent className="rounded-xl border-none shadow-deep p-2">
                        {categories.filter(c => c.id !== 'all').map(cat => (
                          <SelectItem key={cat.id} value={cat.name} className="rounded-xl font-normal p-3">
                            <div className="flex items-center gap-3">
                              <div className="w-3 h-3 rounded-full" style={{ backgroundColor: cat.color }} />
                              <span>{cat.name}</span>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {(newTransaction.type === 'expense' || newTransaction.type === 'card_purchase') && cards.length > 0 && (
                  <div className="space-y-2">
                    <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">No cartão de crédito?</Label>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setNewTransaction({ ...newTransaction, cardId: null, type: 'expense' })}
                        className={cn("h-10 px-4 rounded-full text-sm font-medium border-2 transition-colors", !newTransaction.cardId ? "bg-white dark:bg-[#312E68] border-primary text-primary" : "bg-white dark:bg-[#312E68] border-transparent text-slate-400 dark:text-[#B4B0D8]")}
                      >
                        Não
                      </button>
                      {cards.map(card => (
                        <button
                          key={card.id}
                          type="button"
                          onClick={() => setNewTransaction({ ...newTransaction, cardId: card.id, type: 'card_purchase' })}
                          className={cn("h-10 px-4 rounded-full text-sm font-medium border-2 transition-colors flex items-center gap-2", newTransaction.cardId === card.id ? "bg-white dark:bg-[#312E68] border-primary text-primary" : "bg-white dark:bg-[#312E68] border-transparent text-slate-400 dark:text-[#B4B0D8]")}
                        >
                          <span className="w-3 h-3 rounded-full" style={{ backgroundColor: card.color }} />
                          {card.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {repeatSection}

              </div>

              <div className="min-h-0 overflow-y-auto px-8 py-6 space-y-5">
                {peopleSection}

                {editingTransaction?.linkedTransactionId && (() => {
                  const linked = transactions.find(t => t.id === editingTransaction.linkedTransactionId);
                  if (!linked) return null;
                  return (
                    <button
                      type="button"
                      onClick={() => handleEditClick(linked)}
                      className="w-full flex items-center justify-between p-4 bg-indigo-50/50 dark:bg-indigo-950/20 rounded-2xl text-left group"
                    >
                      <span className="min-w-0">
                        <span className="block text-[10px] font-medium tracking-wider text-indigo-400">Lançamento vinculado</span>
                        <span className="block text-sm font-normal text-slate-700 dark:text-[#EDEAF9] truncate">{linked.description}</span>
                      </span>
                      <ChevronRight size={16} className="text-indigo-300 group-hover:translate-x-1 transition-transform shrink-0" />
                    </button>
                  );
                })()}
              </div>
            </div>
            )}

            {/* Rodapé fixo */}
            {isSavingsMode ? (
              <div className="shrink-0 px-8 py-4 border-t border-slate-200/70 dark:border-white/[0.15] flex items-center justify-between gap-3">
                {savingsEditing ? (
                  <button type="button" onClick={handleDeleteSavings} disabled={svSaving} className="h-11 px-4 rounded-full text-sm font-medium text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center gap-2 transition-colors">
                    <Trash2 size={16} /> Excluir
                  </button>
                ) : <span />}
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setIsRegistrarOpen(false)} className="h-11 px-5 rounded-full text-sm font-medium text-slate-500 dark:text-[#D8D5F2] hover:bg-slate-100 dark:hover:bg-[#3B3874] transition-colors">Cancelar</button>
                  <Button onClick={handleSaveSavings} disabled={svSaving || parseCurrency(amountInput) === 0 || (savingsMode === 'legacy' && svKind === 'yield')} className="h-11 px-8 rounded-full font-medium text-sm bg-primary text-white hover:bg-primary/90 active:scale-95 transition-all disabled:opacity-40">
                    {svSaving ? 'Salvando…' : 'Salvar poupança'}
                  </Button>
                </div>
              </div>
            ) : (
            <div className="shrink-0 px-8 py-4 border-t border-slate-200/70 dark:border-white/[0.15] flex items-center justify-between gap-3">
              {editingTransaction && !editingTransaction.id.startsWith('bill-') ? (
                <button
                  type="button"
                  onClick={() => { setTransactionToDelete(editingTransaction); setIsDeleteDialogOpen(true); }}
                  className="h-11 px-4 rounded-full text-sm font-medium text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center gap-2 transition-colors"
                >
                  <Trash2 size={16} /> Excluir
                </button>
              ) : <span />}
              <div className="flex items-center gap-2">
                {newTransaction.type === 'expense' && !newTransaction.cardId && personSplits.length > 0 && (
                  <div className="flex items-center gap-3 mr-3">
                    {chargeNextMonth && (
                      <DateField
                        className="h-10 rounded-xl bg-slate-50 dark:bg-[#3B3874] text-sm w-40"
                        value={linkedIncomeDate}
                        onChange={(v) => setLinkedIncomeDate(v)}
                      />
                    )}
                    <label className="flex items-center gap-2.5 text-sm font-medium text-slate-600 dark:text-[#D8D5F2] cursor-pointer">
                      Cobrar no próximo mês
                      <ToggleSwitch
                        checked={chargeNextMonth}
                        onChange={(checked) => {
                          setChargeNextMonth(checked);
                          setLinkedIncomeDate(checked ? nextMonthChargeDate(newTransaction.date as string) : (newTransaction.date as string) || format(new Date(), 'yyyy-MM-dd'));
                        }}
                      />
                    </label>
                  </div>
                )}
                {newTransaction.type !== 'card_purchase' && !newTransaction.cardId && (
                  <label className="flex items-center gap-2.5 mr-3 text-sm font-medium text-slate-600 dark:text-[#D8D5F2] cursor-pointer">
                    {newTransaction.type === 'income' ? 'Já recebido' : 'Já pago'}
                    <ToggleSwitch
                      checked={newTransaction.status === 'actual'}
                      onChange={(checked) => setNewTransaction({ ...newTransaction, status: checked ? 'actual' : 'planned' })}
                    />
                  </label>
                )}
                <button type="button" onClick={() => setIsRegistrarOpen(false)} className="h-11 px-5 rounded-full text-sm font-medium text-slate-500 dark:text-[#D8D5F2] hover:bg-slate-100 dark:hover:bg-[#3B3874] transition-colors">
                  Cancelar
                </button>
                <Button onClick={() => handleAddTransaction()} disabled={!newTransaction.description || parseCurrency(amountInput) === 0} className="h-11 px-8 rounded-full font-medium text-sm bg-primary text-white hover:bg-primary/90 active:scale-95 transition-all disabled:opacity-40">
                  Salvar lançamento
                </Button>
              </div>
            </div>
            )}
          </DialogContent>
        </Dialog>
      </div>

      {/* Bottom Navigation - Mobile */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 w-full bg-[#F6F4FD] dark:bg-[#252257] border-t border-slate-200/70 dark:border-white/[0.15] flex items-center justify-around px-4 pt-3 z-40 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <MobileNavItem
          active={activeTab === 'visao-geral'}
          onClick={() => setActiveTab('visao-geral')}
          icon={<Home />}
        />
        <MobileNavItem
          active={activeTab === 'receitas' || activeTab === 'despesas'}
          onClick={() => setActiveTab('despesas')}
          icon={<ArrowUpDown />}
        />
        <button
          onClick={() => handleOpenRegistrar()}
          className="flex items-center justify-center h-12 w-12 rounded-full bg-primary text-white shadow-bubbly shrink-0 active:scale-90 transition-transform"
          aria-label="Nova movimentação"
        >
          <Plus size={24} strokeWidth={2.5} />
        </button>
        <MobileNavItem
          active={activeTab === 'cartoes' || activeTab === 'poupanca'}
          onClick={() => setActiveTab(walletTab)}
          icon={<Wallet />}
        />
        <MobileNavItem
          active={activeTab === 'pessoas'}
          onClick={() => setActiveTab('pessoas')}
          icon={<Users />}
        />

        <Dialog open={isNotificationsOpen && !isDesktopView} onOpenChange={setIsNotificationsOpen}>
          <DialogContent className="max-w-none sm:max-w-md rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257] h-[85dvh] sm:h-auto sm:max-h-[85vh] flex flex-col">
            <div className="p-6 pb-3 pr-14 shrink-0">
              <DialogHeader>
                <DialogTitle className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Notificações</DialogTitle>
                <DialogDescription className="text-xs">Avisos de quem associa movimentações a você</DialogDescription>
              </DialogHeader>
              <div className="mt-3 flex items-center gap-4">
                {notifications.some(n => !n.read) && (
                  <button type="button" onClick={markAllNotificationsRead} className="text-xs font-medium text-primary">
                    Marcar todas como lidas
                  </button>
                )}
                {clearableNotifications.length > 0 && (
                  <button type="button" onClick={clearNotifications} className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] flex items-center gap-1">
                    <Trash2 size={12} /> Limpar
                  </button>
                )}
              </div>
            </div>
            {notificationsListBody}
          </DialogContent>
        </Dialog>

        <Dialog open={!!sharedTxDetail} onOpenChange={(open) => { if (!open) { setSharedTxDetail(null); setValueRequestOpen(false); } }}>
          <DialogContent className="max-w-none sm:max-w-sm rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257]">
            {sharedTxDetail && (() => {
              // Versão atual (o valor muda quando quem criou aceita um pedido de alteração).
              const t = transactions.find(x => x.id === sharedTxDetail.id) ?? sharedTxDetail;
              const iOwe = t.type !== 'income';
              const owner = people.find(pp => pp.id === t.payerPayee);
              const ownerName = owner?.name.split(' ')[0] || 'essa pessoa';

              // Tela de pedido de alteração de valor (troca o conteúdo do modal; "Voltar" retorna aos detalhes).
              if (valueRequestOpen && t.status !== 'actual' && !t.sharedPaidAt) {
                const money = formatBRL;
                const total = t.sharedTotal ?? null;
                const proposal = computeValueRequest(t);
                const baseValue = valueRequestMode === 'total' ? total ?? 0 : valueRequestMode === 'percent' ? (total ? (t.amount / total) * 100 : 0) : t.amount;
                const applyFactor = (factor: number) => {
                  const next = baseValue * factor;
                  setValueRequestAmount(valueRequestMode === 'percent' ? maskPercentage(String(toCents(next))) : maskCurrency(String(toCents(next))));
                };
                const delta = proposal ? round2(proposal.share - t.amount) : 0;
                const deltaPct = proposal && t.amount > 0 ? (proposal.share - t.amount) / t.amount : 0;
                const modes = [
                  ['share', 'Minha parte', `Hoje ${money(t.amount)}`],
                  ['percent', 'Percentual', total ? `Hoje ${formatPercent(t.amount / total)}` : ''],
                  ['total', 'Total da compra', total ? `Hoje ${money(total)}` : '']
                ] as const;
                const reasons = ['Não consumi tudo', 'Valor errado', 'Divisão diferente', 'Combinamos outro valor'];
                return (
                  <div className="p-7 pb-8 space-y-5 max-h-[88dvh] overflow-y-auto">
                    <DialogHeader className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => setValueRequestOpen(false)}
                        className="-ml-2 mb-1 h-8 pl-1.5 pr-3 rounded-full flex items-center gap-1 text-xs font-medium text-primary hover:bg-primary/10 w-fit active:scale-95 transition-all"
                      >
                        <ChevronLeft size={16} strokeWidth={2.5} /> Voltar
                      </button>
                      <DialogTitle className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Solicitar alteração</DialogTitle>
                      <DialogDescription className="text-xs leading-relaxed">
                        {t.description.split(' · ')[0]} · {format(parseISO(t.date), 'dd/MM/yyyy')}. {ownerName} recebe o pedido e escolhe se aceita{t.installments || t.seriesId ? ' (vale só para este mês)' : ''}.
                      </DialogDescription>
                    </DialogHeader>

                    {total ? (
                      <div className="grid grid-cols-3 gap-2" role="tablist" aria-label="O que alterar">
                        {modes.map(([mode, label, hint]) => {
                          const active = valueRequestMode === mode;
                          return (
                            <button
                              key={mode}
                              type="button"
                              role="tab"
                              aria-selected={active}
                              onClick={() => switchValueRequestMode(t, mode)}
                              className={cn(
                                "rounded-2xl px-2 py-2.5 text-center transition-all active:scale-95",
                                active ? "bg-primary text-white shadow-soft" : "bg-white dark:bg-[#312E68] text-slate-500 dark:text-[#D8D5F2]"
                              )}
                            >
                              <span className="block text-xs font-medium leading-tight">{label}</span>
                              <span className={cn("block text-[10px] font-normal mt-0.5 tabular-nums", active ? "text-white/75" : "text-slate-400 dark:text-[#B4B0D8]")}>{hint}</span>
                            </button>
                          );
                        })}
                      </div>
                    ) : null}

                    <div className="rounded-2xl bg-white dark:bg-[#312E68] px-5 pt-4 pb-4 space-y-3">
                      <p className="text-[11px] font-medium text-slate-400 dark:text-[#B4B0D8] tracking-wider text-center">
                        {valueRequestMode === 'percent' ? 'Quanto % da compra deveria ser seu' : valueRequestMode === 'total' ? 'Novo valor total da compra' : 'Novo valor da sua parte'}
                      </p>
                      <div className="flex items-baseline justify-center gap-2">
                        <span className="text-lg font-medium text-slate-400 dark:text-[#B4B0D8]">{valueRequestMode === 'percent' ? '%' : 'R$'}</span>
                        <input
                          autoFocus
                          inputMode="numeric"
                          aria-label="Novo valor"
                          placeholder="0,00"
                          className="w-full max-w-[11rem] bg-transparent border-none outline-none text-center font-heading font-medium tracking-tighter text-4xl text-slate-800 dark:text-[#EDE9E3] tabular-nums placeholder:text-slate-300"
                          value={valueRequestAmount}
                          onChange={(e) => setValueRequestAmount(e.target.value.replace(/\D/g, '') ? (valueRequestMode === 'percent' ? maskPercentage(e.target.value) : maskCurrency(e.target.value)) : '')}
                          onKeyDown={(e) => { if (e.key === 'Enter') submitValueRequest(t); }}
                        />
                      </div>
                      <div className="flex items-center justify-center gap-2 flex-wrap">
                        {([['Metade', 0.5], ['−10%', 0.9], ['+10%', 1.1]] as const).map(([label, factor]) => (
                          <button key={label} type="button" onClick={() => applyFactor(factor)} className="h-8 px-3.5 rounded-full bg-slate-50 dark:bg-[#3B3874] text-xs font-medium text-slate-500 dark:text-[#D8D5F2] active:scale-95 transition-all">
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-white dark:bg-[#312E68] p-4 space-y-2.5" aria-live="polite">
                      {proposal ? (
                        <>
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8]">Sua parte</span>
                            <span className="text-sm font-medium tabular-nums text-slate-700 dark:text-[#EDEAF9] flex items-center gap-2">
                              <span className="text-slate-400 dark:text-[#B4B0D8] line-through decoration-1">{money(t.amount)}</span>
                              <span className="text-slate-300 dark:text-[#7E7AB0]">→</span>
                              <span>{money(proposal.share)}</span>
                            </span>
                          </div>
                          {total && (
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8]">Total da compra</span>
                              <span className="text-sm font-medium tabular-nums text-slate-700 dark:text-[#EDEAF9]">
                                {proposal.total !== null ? <>{money(total)} <span className="text-slate-300 dark:text-[#7E7AB0]">→</span> {money(proposal.total)}</> : money(total)}
                              </span>
                            </div>
                          )}
                          <div className="flex items-center justify-between gap-3 pt-2.5 border-t border-slate-100 dark:border-[#46427F]">
                            <span className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8]">Diferença para você</span>
                            {delta === 0 ? (
                              <span className="text-sm font-medium text-slate-400 dark:text-[#B4B0D8]">nenhuma</span>
                            ) : (
                              <span className={cn("text-sm font-medium tabular-nums", (delta < 0) === (t.type !== 'income') ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500 dark:text-rose-400")}>
                                {delta > 0 ? '+' : '−'}{money(Math.abs(delta))} <span className="text-[11px] font-normal">({delta > 0 ? '+' : '−'}{formatPercent(Math.abs(deltaPct))})</span>
                              </span>
                            )}
                          </div>
                        </>
                      ) : (
                        <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8] text-center py-1">Digite o novo valor para ver como fica.</p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Motivo (opcional)</Label>
                      <div className="flex flex-wrap gap-1.5">
                        {reasons.map(r => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setValueRequestNote(valueRequestNote === r ? '' : r)}
                            className={cn(
                              "h-8 px-3 rounded-full text-xs font-medium transition-all active:scale-95",
                              valueRequestNote === r ? "bg-primary/15 text-primary ring-1 ring-primary/40" : "bg-white dark:bg-[#312E68] text-slate-500 dark:text-[#D8D5F2]"
                            )}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                      <Input
                        placeholder="Ou escreva o motivo"
                        maxLength={140}
                        className="h-11 rounded-xl border-none bg-white dark:bg-[#312E68] font-normal text-sm px-4 shadow-sm"
                        value={valueRequestNote}
                        onChange={(e) => setValueRequestNote(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') submitValueRequest(t); }}
                      />
                    </div>

                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        disabled={valueRequestBusy}
                        onClick={() => setValueRequestOpen(false)}
                        className="flex-1 h-12 rounded-full bg-secondary text-secondary-foreground text-sm font-medium disabled:opacity-50 active:scale-95 transition-all"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={valueRequestBusy || !proposal || (delta === 0 && proposal.total === null)}
                        onClick={() => submitValueRequest(t)}
                        className="flex-[1.4] h-12 rounded-full bg-primary text-white text-sm font-medium disabled:opacity-40 active:scale-95 transition-all"
                      >
                        {valueRequestBusy ? 'Enviando…' : 'Enviar pedido'}
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div className="p-7 space-y-5">
                  <DialogHeader>
                    <DialogTitle className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">{t.description.split(' · ')[0]}</DialogTitle>
                    <DialogDescription className="text-xs">Associada a você por {owner?.name || 'outra pessoa'} · {format(parseISO(t.date), 'dd/MM/yyyy')}</DialogDescription>
                  </DialogHeader>
                  <div className="rounded-2xl bg-white dark:bg-[#312E68] p-4 flex items-center justify-between">
                    <span className={cn("text-sm font-medium", iOwe ? "text-rose-500 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400")}>
                      {iOwe ? `Você deve a ${ownerName}` : `${ownerName} te deve`}
                    </span>
                    <span className="font-heading font-medium text-lg text-slate-800 dark:text-[#EDE9E3]">R$ {formatMoney(t.amount)}</span>
                  </div>
                  {(() => {
                    const chosen = t.sharedKey ? sharedCats[t.sharedKey] : undefined;
                    const auto = resolveSharedCategory(t, categories, {});
                    return (
                      <div className="space-y-1.5">
                        <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Categoria nas suas contas</Label>
                        <select
                          value={chosen ?? ''}
                          onChange={(e) => setSharedCategory(t, e.target.value || null)}
                          className="h-12 w-full rounded-xl border-none bg-white dark:bg-[#312E68] shadow-sm px-4 text-sm font-normal text-slate-700 dark:text-[#EDEAF9] outline-none focus:ring-2 focus:ring-primary/20"
                        >
                          <option value="">Automática · {auto}</option>
                          {categories.map(c => <option key={c.id} value={c.name}>{c.icon} {c.name}</option>)}
                          {!categories.some(c => c.name === 'Outras') && <option value="Outras">Outras</option>}
                        </select>
                        <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] ml-1 leading-relaxed">
                          {chosen ? 'Vale para todas as parcelas/repetições desta movimentação.' : t.sharedOwnerCategory ? `${ownerName} usou "${t.sharedOwnerCategory}". ${auto === 'Outras' ? 'Você não tem uma categoria com esse nome, então vai em "Outras".' : 'Você tem uma categoria com esse nome, então foi usada.'}` : 'Sem categoria de origem: vai em "Outras" até você escolher.'}
                          {sharedCatsLocal && ' Escolha guardada só neste aparelho (rode supabase/shared_categories.sql para sincronizar).'}
                        </p>
                      </div>
                    );
                  })()}
                  {iOwe && (t.status === 'actual'
                    ? <p className="text-sm font-normal text-emerald-600 dark:text-emerald-400 text-center">{t.sharedPaidAt ? `Você avisou que pagou. ${ownerName} foi notificado(a).` : 'Pago.'}</p>
                    : (
                      <button
                        type="button"
                        onClick={async () => { await signalSharedPayment(t); setSharedTxDetail(null); }}
                        className="w-full h-14 rounded-full bg-primary text-white font-medium active:scale-95 transition-all"
                      >
                        Avisar que já paguei
                      </button>
                    ))}
                  {(() => {
                    // Pedido de alteração de valor: eu peço, quem criou decide.
                    const realId = t.id.replace('shared-', '');
                    const mine = valueRequests.filter(r => r.transactionId === realId && r.requesterId === user?.id);
                    const pendingReq = mine.find(r => r.status === 'pending');
                    const lastReq = mine[0];
                    const money = formatBRL;
                    if (pendingReq) {
                      return (
                        <div className="rounded-2xl bg-white dark:bg-[#312E68] p-4 space-y-3">
                          <div className="flex items-start gap-3">
                            <span className="w-8 h-8 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0"><Clock size={15} /></span>
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9]">Pedido enviado · aguardando {ownerName}</p>
                              <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8] mt-0.5 tabular-nums">
                                {pendingReq.proposedTotal != null
                                  ? <>Total {money(pendingReq.currentTotal ?? 0)} → {money(pendingReq.proposedTotal)} · sua parte {money(pendingReq.proposedAmount)}</>
                                  : <>{money(pendingReq.currentAmount)} → {money(pendingReq.proposedAmount)}</>}
                              </p>
                              {pendingReq.note && <p className="text-xs font-normal text-slate-500 dark:text-[#C0BCE2] mt-1">“{pendingReq.note}”</p>}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={valueRequestBusy}
                            onClick={() => cancelValueRequest(pendingReq.id)}
                            className="w-full h-10 rounded-full bg-secondary text-secondary-foreground text-xs font-medium disabled:opacity-50 active:scale-95 transition-all"
                          >
                            Cancelar pedido
                          </button>
                        </div>
                      );
                    }
                    if (t.status === 'actual' || t.sharedPaidAt) return null;
                    return (
                      <div className="space-y-3">
                        {lastReq?.status === 'rejected' && (
                          <p className="text-xs font-normal text-rose-500 dark:text-rose-400 text-center leading-relaxed">
                            {ownerName} recusou seu pedido{lastReq.proposedTotal != null ? ` de total de ${money(lastReq.proposedTotal)}` : ` de ${money(lastReq.proposedAmount)}`}. O valor continua {money(lastReq.proposedTotal != null ? (lastReq.currentTotal ?? lastReq.currentAmount) : lastReq.currentAmount)}.
                          </p>
                        )}
                        <button
                          type="button"
                          onClick={() => { setValueRequestMode('share'); setValueRequestAmount(maskCurrency(String(toCents(t.amount)))); setValueRequestNote(''); setValueRequestOpen(true); }}
                          className="w-full h-12 rounded-full bg-white dark:bg-[#312E68] text-primary text-sm font-medium flex items-center justify-center gap-2 shadow-sm active:scale-95 transition-all"
                        >
                          <Pencil size={14} strokeWidth={2.5} /> Solicitar alteração de valor
                        </button>
                      </div>
                    );
                  })()}
                  <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] text-center">Só quem criou pode editar ou excluir essa movimentação.</p>
                </div>
              );
            })()}
          </DialogContent>
        </Dialog>

        <Dialog open={quickCategoryOpen} onOpenChange={setQuickCategoryOpen}>
          <DialogContent className="max-w-none sm:max-w-sm rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257] z-[80]">
            <div className="p-6 space-y-4">
              <DialogHeader>
                <DialogTitle className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Nova categoria</DialogTitle>
                <DialogDescription className="text-xs">Já fica selecionada neste lançamento.</DialogDescription>
              </DialogHeader>
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-xl flex items-center justify-center text-2xl shrink-0" style={{ backgroundColor: quickCategoryColor }}>{quickCategoryIcon}</div>
                <Input
                  placeholder="Ex: Pet"
                  className="h-12 rounded-xl border-none bg-white dark:bg-[#312E68] font-normal text-sm px-5 shadow-sm"
                  value={quickCategoryName}
                  onChange={(e) => setQuickCategoryName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleQuickCreateCategory()}
                  autoFocus
                />
              </div>
              <div className="bg-white dark:bg-[#312E68] rounded-2xl p-2 max-h-40 overflow-y-auto scrollbar-hide">
                <div className="grid grid-cols-8 gap-1">
                  {CATEGORY_EMOJIS.map(emoji => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => setQuickCategoryIcon(emoji)}
                      className={cn("h-9 rounded-xl text-lg flex items-center justify-center", quickCategoryIcon === emoji && "bg-primary/15")}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {CARD_COLOR_PRESETS.slice(0, 10).map(color => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setQuickCategoryColor(color)}
                    aria-label={`Cor ${color}`}
                    className={cn("w-7 h-7 rounded-full transition-all", quickCategoryColor === color ? "ring-2 ring-primary ring-offset-2 dark:ring-offset-[#252257]" : "opacity-60")}
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={handleQuickCreateCategory}
                disabled={!quickCategoryName.trim()}
                className="w-full h-12 rounded-full bg-primary text-white font-medium text-sm disabled:opacity-40 active:scale-95 transition-all"
              >
                Criar e usar
              </button>
            </div>
          </DialogContent>
        </Dialog>

        <Dialog open={isGlobalSearchOpen} onOpenChange={setIsGlobalSearchOpen}>
          <DialogContent showCloseButton={false} className="max-w-none sm:max-w-xl sm:top-[12vh] sm:bottom-auto rounded-2xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257] max-h-[70vh] flex flex-col">
            <DialogHeader className="sr-only">
              <DialogTitle>Buscar</DialogTitle>
              <DialogDescription>Procure movimentações, pessoas e cartões</DialogDescription>
            </DialogHeader>
            {(() => {
              type Hit = { key: string; icon: React.ReactNode; title: string; sub: string; right?: string; tone?: string; run: () => void };
              const q = globalQuery;
              const hits: Hit[] = [];
              if (q.trim()) {
                people.filter(pp => !pp.temporary && matchesQuery(q, pp.name)).slice(0, 4).forEach(pp => hits.push({
                  key: `p-${pp.id}`, icon: <PersonAvatar image={pp.image} className="w-7 h-7 rounded-full" />,
                  title: pp.name, sub: 'Pessoa', run: () => { setSelectedPersonId(pp.id); setActiveTab('pessoas'); }
                }));
                cards.filter(c => matchesQuery(q, c.name)).slice(0, 4).forEach(c => hits.push({
                  key: `c-${c.id}`, icon: <CreditCard size={16} />, title: c.name, sub: 'Cartão', run: () => { setSelectedCard(c.id); cardsDeepLink.current = true; setActiveTab('cartoes'); }
                }));
                [...transactions]
                  .filter(t => matchesQuery(q, t.description, t.category, people.find(pp => pp.id === t.payerPayee)?.name, cards.find(c => c.id === t.cardId)?.name))
                  .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
                  .slice(0, 30)
                  .forEach(t => hits.push({
                    key: `t-${t.id}`,
                    icon: <span className="text-base">{categories.find(c => c.name === t.category)?.icon || DEFAULT_CATEGORY_ICON}</span>,
                    title: t.description.replace(/^Pagamento Fatura\b/, 'Fatura').split(' · ')[0],
                    sub: `${format(parseISO(t.date), 'dd/MM/yyyy')} · ${t.category}${t.status === 'planned' ? ' · previsto' : ''}`,
                    right: `${t.type === 'income' ? '+' : '-'} R$ ${formatMoney(t.amount)}`,
                    tone: t.type === 'income' ? 'text-emerald-500' : 'text-rose-400',
                    run: () => { setCurrentDate(startOfMonth(getTransactionEffectiveMonth(t))); handleTransactionClick(t); }
                  }));
              }
              const active = Math.min(globalIndex, Math.max(hits.length - 1, 0));
              const pick = (h?: Hit) => { if (!h) return; setIsGlobalSearchOpen(false); h.run(); };
              return (
                <>
                  <div className="p-4 pb-2 shrink-0">
                    <div className="relative">
                      <Search size={16} strokeWidth={2.5} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-300 dark:text-[#9C98C8]" />
                      <Input
                        autoFocus
                        placeholder="Buscar movimentação, pessoa ou cartão…"
                        className="h-12 rounded-full border-none bg-white dark:bg-[#312E68] font-normal text-sm pl-11 shadow-sm"
                        value={globalQuery}
                        onChange={(e) => { setGlobalQuery(e.target.value); setGlobalIndex(0); }}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowDown') { e.preventDefault(); setGlobalIndex(Math.min(active + 1, hits.length - 1)); }
                          else if (e.key === 'ArrowUp') { e.preventDefault(); setGlobalIndex(Math.max(active - 1, 0)); }
                          else if (e.key === 'Enter') { e.preventDefault(); pick(hits[active]); }
                        }}
                      />
                    </div>
                  </div>
                  <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-3">
                    {!q.trim() ? (
                      <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8] text-center py-8">Digite para procurar. Setas para navegar, Enter para abrir.</p>
                    ) : hits.length === 0 ? (
                      <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8] text-center py-8">Nada encontrado.</p>
                    ) : hits.map((h, i) => (
                      <button
                        key={h.key}
                        type="button"
                        onMouseEnter={() => setGlobalIndex(i)}
                        onClick={() => pick(h)}
                        className={cn("w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors", i === active ? "bg-primary/10" : "hover:bg-slate-50 dark:hover:bg-[#3B3874]")}
                      >
                        <span className="w-8 h-8 rounded-full bg-white dark:bg-[#312E68] flex items-center justify-center shrink-0 overflow-hidden text-slate-500 dark:text-[#D8D5F2]">{h.icon}</span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm font-medium text-slate-800 dark:text-[#EDEAF9] truncate">{h.title}</span>
                          <span className="block text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] truncate">{h.sub}</span>
                        </span>
                        {h.right && <span className={cn("text-sm font-medium tabular-nums shrink-0", h.tone)}>{h.right}</span>}
                      </button>
                    ))}
                  </div>
                </>
              );
            })()}
          </DialogContent>
        </Dialog>

        {/* Barra de seleção para apagar vários */}
        {selectMode && createPortal(
          <div className="fixed bottom-24 md:bottom-8 left-1/2 md:left-[calc(50%+7.5rem)] -translate-x-1/2 z-[45] flex items-center gap-2 bg-slate-800 dark:bg-[#EDEAF9] text-white dark:text-[#252257] rounded-full pl-5 pr-2 py-2 shadow-deep max-w-[calc(100vw-2rem)]">
            <span className="text-sm font-medium whitespace-nowrap">{selectedTxIds.length === 0 ? 'Toque nos lançamentos' : `${selectedTxIds.length} ${selectedTxIds.length === 1 ? 'selecionado' : 'selecionados'}`}</span>
            <button type="button" onClick={exitSelectMode} className="h-9 px-3 rounded-full text-xs font-medium text-white/80 dark:text-[#252257]/80 hover:bg-white/10 dark:hover:bg-black/10">Cancelar</button>
            <button
              type="button"
              disabled={selectedTxIds.length === 0}
              onClick={() => setIsBulkDeleteOpen(true)}
              className="h-9 px-4 rounded-full bg-rose-400 hover:bg-rose-500 text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-40"
            >
              <Trash2 size={14} /> Apagar
            </button>
          </div>,
          document.body
        )}

        <Dialog open={isBulkDeleteOpen} onOpenChange={setIsBulkDeleteOpen}>
          <DialogContent className="max-w-none sm:max-w-sm rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257]">
            <div className="p-7 space-y-6 text-center">
              <div className="w-16 h-16 bg-rose-50 dark:bg-rose-500/10 rounded-full flex items-center justify-center mx-auto text-rose-400">
                <Trash2 size={28} strokeWidth={2.5} />
              </div>
              <div className="space-y-1.5">
                <DialogTitle className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Apagar {selectedTxs.length} {selectedTxs.length === 1 ? 'lançamento' : 'lançamentos'}</DialogTitle>
                <DialogDescription className="text-sm font-normal text-slate-400 dark:text-[#B4B0D8] leading-relaxed">
                  {selectedHaveSeries
                    ? 'Há lançamentos parcelados ou recorrentes entre os selecionados. Como deseja prosseguir?'
                    : 'Tem certeza? Esta ação não pode ser desfeita.'}
                </DialogDescription>
                <p className="text-xs font-normal text-rose-500/80 dark:text-rose-400/80">As receitas de reembolso vinculadas também serão apagadas.</p>
              </div>
              <div className="space-y-2">
                {selectedHaveSeries ? (
                  <>
                    <button onClick={() => handleBulkDelete(false)} disabled={isBulkDeleting} className="w-full h-14 rounded-full font-medium bg-secondary text-secondary-foreground hover:bg-secondary/70 transition-all active:scale-95 disabled:opacity-50">
                      Apagar somente os selecionados
                    </button>
                    <button onClick={() => handleBulkDelete(true)} disabled={isBulkDeleting} className="w-full h-14 rounded-full font-medium bg-rose-400 hover:bg-rose-500 text-white transition-all active:scale-95 disabled:opacity-50">
                      {isBulkDeleting ? 'Apagando...' : 'Apagar também todos os seguintes'}
                    </button>
                  </>
                ) : (
                  <button onClick={() => handleBulkDelete(false)} disabled={isBulkDeleting} className="w-full h-14 rounded-full font-medium bg-rose-400 hover:bg-rose-500 text-white transition-all active:scale-95 disabled:opacity-50">
                    {isBulkDeleting ? 'Apagando...' : 'Confirmar exclusão'}
                  </button>
                )}
                <button onClick={() => setIsBulkDeleteOpen(false)} disabled={isBulkDeleting} className="w-full h-12 rounded-full font-normal text-slate-400 dark:text-[#B4B0D8] hover:bg-black/5 dark:hover:bg-white/5 transition-colors disabled:opacity-50">
                  Voltar
                </button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Banco da poupança: nome e cor */}
        <Dialog open={isBankOpen} onOpenChange={setIsBankOpen}>
          <DialogContent className="max-w-none sm:max-w-sm rounded-t-3xl rounded-b-none md:rounded-2xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257]">
            <div className="p-6 space-y-5">
              <DialogHeader>
                <DialogTitle className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">{bankEditing ? 'Editar banco' : 'Novo banco'}</DialogTitle>
                <DialogDescription className="text-xs leading-relaxed">Onde o dinheiro está guardado. Você pode ter vários e ver tudo junto ou um de cada vez.</DialogDescription>
              </DialogHeader>
              <div className="space-y-1">
                <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Nome</Label>
                <Input autoFocus placeholder="Ex: Nubank, Inter, Caixa…" className="h-12 rounded-xl border-none bg-white dark:bg-[#312E68] font-normal text-sm px-5 shadow-sm" value={bankName} onChange={(e) => setBankName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') handleSaveBank(); }} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Cor</Label>
                <div className="flex flex-wrap gap-2.5">
                  {BANK_COLORS.map(c => (
                    <button key={c} type="button" onClick={() => setBankColor(c)} aria-label={`Cor ${c}`} aria-pressed={bankColor === c} className={cn("w-9 h-9 rounded-full transition-transform", bankColor === c ? "ring-2 ring-offset-2 ring-primary ring-offset-[#F6F4FD] dark:ring-offset-[#252257] scale-110" : "")} style={{ backgroundColor: c }} />
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2 pt-1">
                {bankEditing && (
                  <button type="button" onClick={handleDeleteBank} disabled={bankSaving} className="w-11 h-11 rounded-full text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center justify-center shrink-0" aria-label="Excluir banco" title="Excluir banco"><Trash2 size={18} /></button>
                )}
                <button type="button" onClick={() => setIsBankOpen(false)} className="ml-auto h-11 px-5 rounded-full text-sm font-medium text-slate-500 dark:text-[#C0BCE2] hover:bg-slate-100 dark:hover:bg-[#3B3874]">Cancelar</button>
                <Button onClick={handleSaveBank} disabled={bankSaving || !bankName.trim()} className="h-11 px-7 rounded-full font-medium text-sm bg-primary text-white hover:bg-primary/90 disabled:opacity-40">{bankSaving ? 'Salvando…' : 'Salvar'}</Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        <Dialog open={isPocketOpen} onOpenChange={setIsPocketOpen}>
          <DialogContent className="max-w-none sm:max-w-sm rounded-t-3xl rounded-b-none md:rounded-2xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257]">
            <div className="p-6 space-y-5">
              <DialogHeader>
                <DialogTitle className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">{pocketEditing ? 'Editar caixinha' : 'Nova caixinha'}</DialogTitle>
                <DialogDescription className="text-xs leading-relaxed">
                  Separe o valor guardado {savingsBanks.find(b => b.id === pocketBankId) ? `em ${savingsBanks.find(b => b.id === pocketBankId)!.name}` : 'no banco'} por objetivo, como no app do banco.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-1">
                <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Nome</Label>
                <Input autoFocus placeholder="Ex: Viagem, Emergência, Moto…" maxLength={40} className="h-12 rounded-xl border-none bg-white dark:bg-[#312E68] font-normal text-sm px-5 shadow-sm" value={pocketName} onChange={(e) => setPocketName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') handleSavePocket(); }} />
              </div>
              <div className="flex items-center gap-2 pt-1">
                {pocketEditing && (
                  <button type="button" onClick={handleDeletePocket} disabled={pocketSaving} aria-label="Apagar caixinha" className="w-11 h-11 rounded-full text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center justify-center shrink-0"><Trash2 size={16} /></button>
                )}
                <button type="button" onClick={() => setIsPocketOpen(false)} className="ml-auto h-11 px-5 rounded-full text-sm font-medium text-slate-500 dark:text-[#C0BCE2] hover:bg-slate-100 dark:hover:bg-[#3B3874]">Cancelar</button>
                <Button onClick={handleSavePocket} disabled={pocketSaving || !pocketName.trim()} className="h-11 px-7 rounded-full font-medium text-sm bg-primary text-white hover:bg-primary/90 disabled:opacity-40">{pocketSaving ? 'Salvando…' : 'Salvar'}</Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Estorno no cartão: valor que abate a fatura */}
        <Dialog open={isRefundOpen} onOpenChange={setIsRefundOpen}>
          <DialogContent className="sm:max-w-md rounded-2xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257]">
            {(() => {
              const card = cards.find(c => c.id === selectedCard) || cards[0];
              const billMonth = card && refundDate
                ? getTransactionEffectiveMonth({ type: 'card_purchase', cardId: card.id, date: refundDate, category: REFUND_CATEGORY } as Transaction)
                : null;
              return (
                <div className="p-6 space-y-5">
                  <DialogHeader>
                    <DialogTitle className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Registrar estorno</DialogTitle>
                    <DialogDescription className="text-xs leading-relaxed">
                      O valor é diminuído da fatura{card ? ` do ${card.name}` : ''}. Use para devoluções, cancelamentos e créditos que vieram na fatura.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-1">
                    <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Valor do estorno</Label>
                    <div className="relative">
                      <span className="absolute left-5 top-1/2 -translate-y-1/2 text-sm font-medium text-slate-400 dark:text-[#B4B0D8]">R$</span>
                      <Input
                        autoFocus
                        inputMode="numeric"
                        placeholder="0,00"
                        className="h-12 rounded-xl border-none bg-white dark:bg-[#312E68] font-medium text-lg pl-12 pr-5 shadow-sm tabular-nums"
                        value={refundAmount}
                        onChange={(e) => setRefundAmount(e.target.value.replace(/\D/g, '') ? maskCurrency(e.target.value) : '')}
                        onKeyDown={(e) => { if (e.key === 'Enter') handleSaveRefund(); }}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Descrição (opcional)</Label>
                    <Input
                      placeholder="Ex: Devolução da loja"
                      className="h-12 rounded-xl border-none bg-white dark:bg-[#312E68] font-normal text-sm px-5 shadow-sm"
                      value={refundDesc}
                      onChange={(e) => setRefundDesc(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') handleSaveRefund(); }}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Data</Label>
                    <DateField value={refundDate} onChange={setRefundDate} className="h-12 rounded-xl bg-white dark:bg-[#312E68] shadow-sm" />
                    {billMonth && (
                      <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] ml-1 pt-1">
                        Entra na fatura de <strong className="font-medium text-slate-600 dark:text-[#D8D5F2]">{format(billMonth, "MMMM 'de' yyyy", { locale: ptBR })}</strong>.
                      </p>
                    )}
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button type="button" onClick={() => setIsRefundOpen(false)} className="h-11 px-5 rounded-full text-sm font-medium text-slate-500 dark:text-[#D8D5F2] hover:bg-slate-100 dark:hover:bg-[#3B3874]">Cancelar</button>
                    <Button onClick={handleSaveRefund} disabled={refundSaving || !parseCurrency(refundAmount)} className="h-11 px-7 rounded-full font-medium text-sm bg-primary text-white hover:bg-primary/90 disabled:opacity-40">
                      {refundSaving ? 'Salvando…' : 'Registrar estorno'}
                    </Button>
                  </div>
                </div>
              );
            })()}
          </DialogContent>
        </Dialog>

        <BatchEntryDialog
          open={isBatchOpen}
          onOpenChange={setIsBatchOpen}
          categories={categories}
          cards={cards}
          onSave={async (rows) => {
            if (!user || !requireOnline('Lançar em lote')) return false;
            try {
              const full = rows.map(r => ({
                ...r,
                id: api.newTransactionId(),
                userId: user.id,
                recurrence: 'none' as RecurrenceType,
                recurrenceEndDate: null,
                installments: null,
                payerPayee: 'geral',
                assignments: [],
                linkedToCard: false,
                linkedTransactionId: null,
                seriesId: null,
                owedByPerson: r.type === 'income' ? true : null
              })) as Array<Transaction & { userId: string }>;
              await api.insertTransactions(full);
              setTransactions(prev => {
                const known = new Set(prev.map(t => t.id));
                return [...prev, ...full.filter(f => !known.has(f.id))];
              });
              await loadTransactions();
              return true;
            } catch (err) {
              showAlert('Não foi possível salvar o lote', extractErrorMessage(err));
              return false;
            }
          }}
        />

        <Dialog open={!!settleConfirm} onOpenChange={(open) => { if (!open) setSettleConfirm(null); }}>
          <DialogContent className="max-w-none sm:max-w-md rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257] h-[85dvh] sm:h-auto sm:max-h-[88dvh] flex flex-col">
            {settleConfirm && (() => {
              const { person, month, charges } = settleConfirm;
              const firstName = person.name.split(' ')[0];
              const brl = formatBRL;
              const toReceive = charges.pending.filter(t => !t.id.startsWith('person-bill-') && !t.id.startsWith('shared-'));
              const toPay = charges.payablePending.filter(t => !t.id.startsWith('shared-'));
              const toSignal = [...charges.pending, ...charges.payablePending].filter(t => t.id.startsWith('shared-') && t.type !== 'income');
              const sum = (list: Transaction[]) => sumMoney(list, t => t.amount);
              const included = (list: Transaction[]) => list.filter(t => !settleExcluded.includes(t.id));
              const toggleExcluded = (id: string) => setSettleExcluded(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
              const group = (title: string, hint: string, list: Transaction[], tone: string) => list.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9]">{title}</p>
                    <p className={cn("text-sm font-medium tabular-nums", tone)}>{brl(sum(included(list)))}</p>
                  </div>
                  <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] -mt-1">{hint}</p>
                  <div className="rounded-lg bg-white dark:bg-[#312E68] divide-y divide-slate-100 dark:divide-white/5 overflow-hidden">
                    {list.map(t => {
                      const on = !settleExcluded.includes(t.id);
                      return (
                        <button type="button" key={t.id} onClick={() => toggleExcluded(t.id)} className="w-full flex items-center gap-3 px-4 py-2.5 text-left">
                          <span className={cn("size-5 rounded-md border flex items-center justify-center shrink-0 transition-colors", on ? "bg-emerald-500 border-emerald-500 text-white" : "border-slate-300 dark:border-white/20")}>
                            {on && <Check className="size-3.5" />}
                          </span>
                          <span className={cn("flex-1 text-xs font-normal text-slate-600 dark:text-[#D8D5F2] truncate", !on && "text-slate-300 dark:text-[#8C88BC]")}>{t.description.split(' · ')[0]}</span>
                          <span className={cn("text-xs font-medium text-slate-700 dark:text-[#EDEAF9] tabular-nums shrink-0", !on && "text-slate-300 dark:text-[#8C88BC]")}>{brl(t.amount)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
              const nothingSelected = included([...toReceive, ...toPay, ...toSignal]).length === 0;
              // Acerto do mês só com o que está marcado: o que você recebe menos o que você paga.
              const receiveTotal = sum(included(toReceive));
              const payTotal = sum(included(toPay)) + sum(included(toSignal));
              const net = round2(receiveTotal - payTotal);
              return (
                <>
                  <div className="p-6 pb-3 pr-14 shrink-0">
                    <DialogHeader>
                      <DialogTitle className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Quitar {format(month, 'MMMM', { locale: ptBR })} com {firstName}?</DialogTitle>
                      <DialogDescription className="text-xs leading-relaxed">
                        Tudo o que está pendente entre vocês neste mês será marcado como resolvido, com a data de hoje. O saldo de {format(month, 'MMMM', { locale: ptBR })} fica zerado.
                      </DialogDescription>
                    </DialogHeader>
                  </div>
                  <div className="shrink-0 px-6 pb-3">
                    <div className={cn("rounded-2xl px-4 py-3 flex items-center justify-between gap-3", nothingSelected || net === 0 ? "bg-slate-100 dark:bg-[#3B3874]" : net > 0 ? "bg-emerald-50 dark:bg-emerald-500/10" : "bg-rose-50 dark:bg-rose-500/10")} aria-live="polite">
                      <div className="min-w-0">
                        <p className={cn("text-xs font-medium", nothingSelected || net === 0 ? "text-slate-500 dark:text-[#C0BCE2]" : net > 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-600 dark:text-rose-300")}>
                          {nothingSelected ? 'Nada marcado' : net > 0 ? `Você recebe de ${firstName}` : net < 0 ? `Você paga a ${firstName}` : `Você e ${firstName} ficam quites`}
                        </p>
                        <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] truncate">
                          {receiveTotal > 0 && `Receber ${brl(receiveTotal)}`}{receiveTotal > 0 && payTotal > 0 && ' · '}{payTotal > 0 && `Pagar ${brl(payTotal)}`}
                        </p>
                      </div>
                      <p className={cn("text-2xl font-heading font-medium tracking-tighter tabular-nums shrink-0", nothingSelected || net === 0 ? "text-slate-500 dark:text-[#C0BCE2]" : net > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500 dark:text-rose-400")}>{brl(Math.abs(net))}</p>
                    </div>
                  </div>
                  <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-6 pb-4 space-y-5">
                    {group(`Marcar como recebido`, `O que ${firstName} te devia`, toReceive, "text-emerald-600 dark:text-emerald-400")}
                    {group(`Marcar como pago`, `O que você devia a ${firstName}`, toPay, "text-rose-500 dark:text-rose-400")}
                    {group(`Avisar ${firstName} que você pagou`, `${firstName} recebe uma notificação para confirmar`, toSignal, "text-primary")}
                  </div>
                  <div className="shrink-0 p-6 pt-3 flex gap-2">
                    <button type="button" onClick={() => setSettleConfirm(null)} className="flex-1 h-12 rounded-full bg-secondary text-secondary-foreground font-medium text-sm">
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={nothingSelected}
                      onClick={async () => { const c = settleConfirm.charges; const ex = settleExcluded; setSettleConfirm(null); await settlePersonMonth(c, ex); }}
                      className="flex-1 h-12 rounded-full bg-emerald-500 text-white font-medium text-sm active:scale-95 transition-all disabled:opacity-50"
                    >
                      Quitar mês
                    </button>
                  </div>
                </>
              );
            })()}
          </DialogContent>
        </Dialog>

        {offlineBanner}

        <Dialog open={isAvisosOpen} onOpenChange={setIsAvisosOpen}>
          <DialogContent className="max-w-none sm:max-w-md rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257] h-[85dvh] sm:h-auto sm:max-h-[88dvh] flex flex-col z-[70]">
            <div className="p-6 pb-2 pr-14 shrink-0">
              <DialogHeader>
                <DialogTitle className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Avisos</DialogTitle>
                <DialogDescription className="text-xs leading-relaxed">
                  Os avisos aparecem no sino do app. Se quiser, eles também chegam como notificação no celular, mesmo com o app fechado.
                </DialogDescription>
              </DialogHeader>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y px-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-5" style={{ WebkitOverflowScrolling: 'touch' }}>
              <div className="rounded-2xl bg-white dark:bg-[#312E68] p-4 flex items-center gap-3">
                <span className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0"><Smartphone size={18} /></span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9]">Receber também no celular</p>
                  <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">
                    {pushSupport === 'supported'
                      ? (pushEnabled ? 'Ligado neste aparelho' : 'Vale só para este aparelho')
                      : pushSupport === 'needs-install'
                        ? 'No iPhone, instale o app na tela inicial para ligar'
                        : 'Este navegador não permite notificações'}
                  </p>
                </div>
                {pushSupport === 'supported' && (
                  <ToggleSwitch checked={pushEnabled} onChange={(v) => { if (!pushBusy) togglePush(v); }} />
                )}
              </div>

              <div className="space-y-2">
                <p className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">QUAIS AVISOS</p>
                <div className="rounded-2xl bg-white dark:bg-[#312E68] divide-y divide-slate-100 dark:divide-white/5">
                  {([
                    ['shared', 'Compartilhamentos', 'Alguém associou uma movimentação a você', Users],
                    ['payments', 'Pagamentos', '"Já paguei" e pagamento não reconhecido', CheckCircle2],
                    ['due', 'Vencimentos', 'Um dia antes de uma despesa vencer', Clock],
                    ['cards', 'Faturas', 'Três dias antes do vencimento da fatura', CreditCard],
                    ['budget', 'Orçamentos', 'Ao chegar em 80% e 100% do orçamento', PieChartIcon]
                  ] as const).map(([key, title, description, Icon]) => (
                    <label key={key} className="flex items-center gap-3 px-4 py-3 cursor-pointer">
                      <Icon size={18} className="text-primary shrink-0" />
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-medium text-slate-700 dark:text-[#EDEAF9]">{title}</span>
                        <span className="block text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">{description}</span>
                      </span>
                      <ToggleSwitch checked={notificationPrefs[key] !== false} onChange={(v) => setNotificationPref(key, v)} />
                    </label>
                  ))}
                </div>
                <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] leading-relaxed ml-1">
                  Desligar um aviso tira ele do sino e do celular. Compartilhamentos e pagamentos continuam no sino, porque podem pedir uma resposta sua; desligados, só deixam de chegar no celular.
                </p>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        <ImageCropper src={cropSrc} onCancel={() => setCropSrc(null)} onConfirm={handleCropConfirm} />

        <Dialog open={isProfileOpen} onOpenChange={setIsProfileOpen}>
          <DialogContent className="max-w-none sm:max-w-none w-screen h-[100dvh] top-0 bottom-0 left-0 right-0 rounded-none p-0 overflow-hidden border-none shadow-none flex flex-col bg-[#F6F4FD] dark:bg-[#252257] md:top-1/2 md:bottom-auto md:left-1/2 md:right-auto md:-translate-x-1/2 md:-translate-y-1/2 md:w-[min(960px,92vw)] md:max-w-none md:h-[min(640px,88vh)] md:rounded-2xl md:shadow-deep">
            <div className="flex flex-col flex-1 min-h-0 h-full md:flex-row">
            <div className="px-6 pt-6 pb-2 shrink-0 md:w-[290px] md:px-6 md:py-7 md:flex md:flex-col md:border-r md:border-slate-200/70 dark:md:border-white/[0.15] md:bg-white/60 dark:md:bg-white/[0.04]">
              <DialogHeader className="sr-only">
                <DialogTitle>Minha conta</DialogTitle>
                <DialogDescription>{userProfile?.username ? `@${userProfile.username} · ` : ''}{user?.email}</DialogDescription>
              </DialogHeader>
              <h1 className="text-4xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3] mb-6 md:text-xl md:mb-8">Minha conta</h1>
              <div className="flex items-center gap-4 md:flex-col md:text-center md:gap-4">
                <button
                  type="button"
                  onClick={() => profileImageInputRef.current?.click()}
                  className="relative w-14 h-14 md:w-24 md:h-24 rounded-full bg-primary flex items-center justify-center text-white font-medium text-xl md:text-4xl shrink-0 overflow-visible"
                  aria-label="Alterar foto de perfil"
                >
                  <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
                    {userProfile?.photoURL ? (
                      <img src={userProfile.photoURL} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                    ) : (
                      (userProfile?.nickname || user?.email || 'U').charAt(0).toUpperCase()
                    )}
                  </div>
                  <div className="absolute -bottom-0.5 -right-0.5 w-6 h-6 md:w-8 md:h-8 rounded-full bg-secondary text-secondary-foreground border-2 border-white dark:border-[#312E68] flex items-center justify-center shadow-sm">
                    <Camera size={11} className="md:w-[14px] md:h-[14px]" />
                  </div>
                </button>
                <input
                  type="file"
                  ref={profileImageInputRef}
                  className="hidden"
                  accept="image/*"
                  onChange={handleProfileImageChange}
                />
                <div className="flex-1 min-w-0 md:w-full md:flex-none">
                  <p className="font-medium text-slate-800 dark:text-[#EDE9E3] truncate md:text-lg">{userProfile?.nickname || user?.email?.split('@')[0] || 'Usuário'}</p>
                  <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8] truncate">
                    {userProfile?.username ? `@${userProfile.username} · ` : ''}{user?.email}
                  </p>
                </div>
                <button
                  onClick={handleOpenAccountEdit}
                  className="w-11 h-11 md:w-full md:h-10 md:px-4 md:gap-2 rounded-full bg-secondary text-secondary-foreground flex items-center justify-center shrink-0"
                  aria-label="Editar informações"
                >
                  <Pencil size={16} strokeWidth={2.5} />
                  <span className="hidden md:inline text-sm font-medium">Editar perfil</span>
                </button>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="hidden md:flex mt-auto h-10 w-full rounded-full items-center justify-center gap-2 text-sm font-medium text-rose-500 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-100 dark:hover:bg-rose-500/25 transition-colors"
              >
                <LogOut size={15} /> Sair do aplicativo
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-6 md:p-7">
              <div className="w-full space-y-8 md:space-y-0 md:grid md:grid-cols-2 md:gap-x-6 md:gap-y-6 md:items-start">

                <div className="space-y-8 md:space-y-6">
                <AccountSection label="Gerenciamento">
                  <AccountRow
                    icon={<Settings size={18} />}
                    title="Categorias"
                    description="Personalize as categorias de receitas e despesas"
                    onClick={() => { setIsProfileOpen(false); setIsCategoriasOpen(true); }}
                  />
                </AccountSection>

                <AccountSection label="Dados">
                  <AccountRow
                    icon={<Database size={18} />}
                    title="Opções de dados"
                    description="Exportar lançamentos em CSV ou apagar tudo"
                    onClick={() => { setIsProfileOpen(false); setIsDataModalOpen(true); }}
                  />
                </AccountSection>

                </div>

                <AccountSection label="Aplicativo">
                  <AccountRow
                    icon={<Bell size={18} />}
                    title="Avisos"
                    description={(() => {
                      const off = (['shared', 'payments', 'due', 'cards', 'budget'] as const).filter(k => notificationPrefs[k] === false).length;
                      const which = off === 0 ? 'Todos os avisos ligados' : `${5 - off} de 5 avisos ligados`;
                      return `${which} · ${pushEnabled ? 'também no celular' : 'só no app'}`;
                    })()}
                    onClick={() => setIsAvisosOpen(true)}
                  />
                  <AccountRow
                    icon={darkMode ? <Moon size={18} /> : <Sun size={18} />}
                    title="Modo escuro"
                    description="Reduz o brilho da interface"
                    right={<ToggleSwitch checked={darkMode} onChange={setDarkMode} />}
                  />
                  <AccountRow
                    icon={<Smartphone size={18} />}
                    title="Instalar aplicativo"
                    description={isStandalone ? 'Já instalado neste dispositivo' : 'Acesse o Financeiro direto da tela inicial'}
                    onClick={handleInstallApp}
                    disabled={isStandalone}
                  />
                </AccountSection>

                <AccountSection className="md:hidden">
                  <AccountRow
                    icon={<LogOut size={18} />}
                    title="Sair do aplicativo"
                    description="Encerra sua sessão neste dispositivo"
                    onClick={handleLogout}
                    danger
                  />
                </AccountSection>

                <AccountSection label="Atalhos do teclado" className="hidden md:block md:col-span-2">
                  <div className="grid grid-cols-2 gap-x-8 gap-y-2.5 p-5">
                    {SHORTCUTS.map(([keys, what]) => (
                      <div key={what} className="flex items-center justify-between gap-3 text-[13px] font-normal text-slate-600 dark:text-[#D8D5F2]">
                        <span>{what}</span>
                        <kbd className="text-[11px] whitespace-nowrap rounded-md px-2 py-0.5 border border-slate-200 dark:border-white/[0.18] text-slate-500 dark:text-[#C0BCE2] bg-slate-50 dark:bg-white/[0.05]">{keys}</kbd>
                      </div>
                    ))}
                  </div>
                </AccountSection>

              </div>
            </div>
            </div>
          </DialogContent>
        </Dialog>
      </nav>

      {/* iOS Install Instructions */}
      <Dialog open={showIOSInstallHelp} onOpenChange={setShowIOSInstallHelp}>
        <DialogContent className="max-w-none sm:max-w-sm rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257]">
          <DialogHeader className="sr-only">
            <DialogTitle>Instalar no iPhone/iPad</DialogTitle>
            <DialogDescription>Passos para adicionar o app à tela de início</DialogDescription>
          </DialogHeader>
          <div className="p-7 space-y-6 text-center">
            <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mx-auto text-primary">
              <Smartphone size={28} strokeWidth={2.5} />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Instalar no iPhone/iPad</h1>
              <p className="text-sm font-normal text-slate-400 dark:text-[#B4B0D8] leading-relaxed">
                O iOS não permite instalar apps direto pelo navegador. Siga os passos:
              </p>
            </div>
            <div className="text-left space-y-3 bg-card rounded-2xl p-5 shadow-soft">
              <p className="text-sm font-normal text-slate-700 dark:text-[#EDEAF9]">1. Toque no ícone de compartilhar (□↑) na barra do Safari.</p>
              <p className="text-sm font-normal text-slate-700 dark:text-[#EDEAF9]">2. Escolha "Adicionar à Tela de Início".</p>
              <p className="text-sm font-normal text-slate-700 dark:text-[#EDEAF9]">3. Toque em "Adicionar" no canto superior direito.</p>
            </div>
            <button onClick={() => setShowIOSInstallHelp(false)} className="w-full h-14 rounded-full font-medium bg-primary text-white hover:bg-primary/90 transition-all active:scale-95">
              Entendi
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Account Edit Dialog */}
      <Dialog open={isAccountEditOpen} onOpenChange={setIsAccountEditOpen}>
        <DialogContent className="max-w-none sm:max-w-md rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257] max-h-[85vh] flex flex-col">
          <div className="p-6 pb-2 shrink-0">
            <DialogHeader>
              <DialogTitle className="text-3xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Editar informações</DialogTitle>
              <DialogDescription className="font-normal text-sm text-slate-400 dark:text-[#B4B0D8] mt-1">Atualize seus dados de conta</DialogDescription>
            </DialogHeader>
          </div>
          <div className="flex-1 overflow-y-auto p-6 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] ml-4">Nome</Label>
                <Input
                  className="h-14 rounded-xl border border-slate-200/70 dark:border-white/[0.15] bg-white/60 dark:bg-white/5 focus:bg-white dark:focus:bg-white/10 font-normal text-sm px-6"
                  value={editFirstName}
                  onChange={(e) => setEditFirstName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] ml-4">Sobrenome</Label>
                <Input
                  className="h-14 rounded-xl border border-slate-200/70 dark:border-white/[0.15] bg-white/60 dark:bg-white/5 focus:bg-white dark:focus:bg-white/10 font-normal text-sm px-6"
                  value={editLastName}
                  onChange={(e) => setEditLastName(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] ml-4">Usuário</Label>
              <div className="relative">
                <AtSign size={15} className="absolute left-6 top-1/2 -translate-y-1/2 text-slate-300 dark:text-[#9C98C8]" />
                <Input
                  className="h-14 rounded-xl border border-slate-200/70 dark:border-white/[0.15] bg-white/60 dark:bg-white/5 focus:bg-white dark:focus:bg-white/10 font-normal text-sm pl-12 pr-6"
                  value={editUsername}
                  onChange={(e) => setEditUsername(e.target.value.trim().toLowerCase().replace(/[^a-z0-9_.]/g, ''))}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] ml-4">Apelido</Label>
              <Input
                placeholder="Como quer ser chamado no app"
                className="h-14 rounded-xl border border-slate-200/70 dark:border-white/[0.15] bg-white/60 dark:bg-white/5 focus:bg-white dark:focus:bg-white/10 font-normal text-sm px-6"
                value={editNickname}
                onChange={(e) => setEditNickname(e.target.value)}
              />
            </div>

            <div className="pt-4 space-y-3">
              <p className="text-xs font-medium tracking-widest text-slate-400 dark:text-[#B4B0D8] ml-4">Trocar senha (opcional)</p>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] ml-4">Nova senha</Label>
                <div className="relative">
                  <KeyRound size={15} className="absolute left-6 top-1/2 -translate-y-1/2 text-slate-300 dark:text-[#9C98C8]" />
                  <Input
                    type={showEditPassword ? 'text' : 'password'}
                    placeholder="••••••••"
                    className="h-14 rounded-xl border border-slate-200/70 dark:border-white/[0.15] bg-white/60 dark:bg-white/5 focus:bg-white dark:focus:bg-white/10 font-normal text-sm pl-12 pr-12"
                    value={editNewPassword}
                    onChange={(e) => setEditNewPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowEditPassword(v => !v)}
                    className="absolute right-5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-[#B4B0D8] hover:text-primary transition-colors"
                  >
                    {showEditPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
              {editNewPassword && (
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] ml-4">Confirmar nova senha</Label>
                  <Input
                    type={showEditPassword ? 'text' : 'password'}
                    placeholder="••••••••"
                    className="h-14 rounded-xl border border-slate-200/70 dark:border-white/[0.15] bg-white/60 dark:bg-white/5 focus:bg-white dark:focus:bg-white/10 font-normal text-sm px-6"
                    value={editConfirmPassword}
                    onChange={(e) => setEditConfirmPassword(e.target.value)}
                  />
                </div>
              )}
            </div>

            {editError && (
              <p className="text-xs font-normal text-rose-500 bg-rose-50 dark:bg-rose-500/10 dark:text-rose-400 rounded-2xl px-5 py-3">{editError}</p>
            )}
          </div>
          <div className="p-6 shrink-0 space-y-2">
            <button
              onClick={handleUpdateAccountInfo}
              disabled={editSubmitting}
              className="w-full h-14 rounded-full font-medium bg-primary text-white hover:bg-primary/90 disabled:opacity-50 transition-all active:scale-95"
            >
              Salvar alterações
            </button>
            <button onClick={() => setIsAccountEditOpen(false)} className="w-full h-12 rounded-full font-normal text-slate-400 dark:text-[#B4B0D8] hover:bg-black/5 dark:hover:bg-white/5 transition-colors">
              Cancelar
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Sidebar - Desktop */}
      <aside className={cn("hidden md:flex flex-col fixed left-0 top-0 bottom-0 bg-card border-r border-slate-200/70 dark:border-white/[0.15] z-50 transition-[width] duration-300", sidebarCollapsed ? "w-[72px] px-3 py-4" : "w-60 px-4 py-5")}>
        <div className={cn("flex items-center mb-6", sidebarCollapsed ? "flex-col gap-3" : "justify-between gap-2 px-1")}>
          <div className="flex items-center gap-3 min-w-0">
            <img src="/icon-192.png" alt="" className="w-10 h-10 rounded-xl object-cover shadow-soft shrink-0" />
            {!sidebarCollapsed && <h1 className="text-lg font-heading font-medium tracking-tight text-slate-800 dark:text-[#EDE9E3] truncate">Financeiro</h1>}
          </div>
          <button
            type="button"
            onClick={toggleSidebar}
            className="w-8 h-8 rounded-lg text-slate-400 dark:text-[#B4B0D8] hover:bg-slate-100 dark:hover:bg-[#3B3874] hover:text-slate-600 flex items-center justify-center shrink-0"
            aria-label={sidebarCollapsed ? 'Expandir menu' : 'Recolher menu'}
            title={sidebarCollapsed ? 'Expandir menu (Ctrl+B)' : 'Recolher menu (Ctrl+B)'}
          >
            {sidebarCollapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
        </div>

        <nav className="space-y-1">
          <NavItem
            collapsed={sidebarCollapsed}
            active={activeTab === 'visao-geral'}
            onClick={() => { setActiveTab('visao-geral'); setSelectedCard(null); }}
            icon={<Home size={19} />}
            label="Resumo"
            shortcut="Alt 1"
          />
          <NavItem
            collapsed={sidebarCollapsed}
            active={activeTab === 'receitas' || activeTab === 'despesas'}
            onClick={() => { setActiveTab('despesas'); setSelectedCard(null); }}
            icon={<ArrowUpDown size={19} />}
            label="Movimentações"
            shortcut="Alt 2"
          />
          <NavItem
            collapsed={sidebarCollapsed}
            active={activeTab === 'cartoes'}
            onClick={() => setActiveTab('cartoes')}
            icon={<CreditCard size={19} />}
            label="Cartões"
            shortcut="Alt 3"
          />
          <NavItem
            collapsed={sidebarCollapsed}
            active={activeTab === 'pessoas'}
            onClick={() => setActiveTab('pessoas')}
            icon={<Users size={19} />}
            label="Pessoas"
            shortcut="Alt 4"
          />
          <NavItem
            collapsed={sidebarCollapsed}
            active={activeTab === 'poupanca'}
            onClick={() => setActiveTab('poupanca')}
            icon={<PiggyBank size={19} />}
            label="Poupança"
            shortcut="Alt 5"
          />
        </nav>

        <div className="mt-6 pt-4 border-t border-slate-100 dark:border-white/[0.15] space-y-1">
          {!sidebarCollapsed && <p className="px-3.5 pb-1 text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#9C98C8]">Ações</p>}
          {(() => {
            const sideBtn = "w-full flex items-center gap-3 h-10 rounded-xl text-slate-500 dark:text-[#C0BCE2] hover:bg-slate-100 dark:hover:bg-[#3B3874] hover:text-slate-700 dark:hover:text-[#EDEAF9] transition-colors text-[13px] font-normal " + (sidebarCollapsed ? "justify-center" : "px-3.5");
            return (
              <>
                <button type="button" onClick={() => { setGlobalQuery(''); setGlobalIndex(0); setIsGlobalSearchOpen(true); }} className={sideBtn} aria-label="Buscar" title="Buscar (Ctrl+K ou /)">
                  <Search size={17} className="shrink-0" />
                  {!sidebarCollapsed && <><span className="flex-1 text-left">Buscar</span><kbd className="text-[10px] font-normal text-slate-400 dark:text-[#9C98C8] border border-slate-200/70 dark:border-white/[0.15] rounded px-1.5 py-0.5">Ctrl K</kbd></>}
                </button>
                <button type="button" onClick={() => setIsBatchOpen(true)} className={sideBtn} aria-label="Lançar em lote" title="Lançar vários de uma vez (Ctrl L)">
                  <Table2 size={17} className="shrink-0" />
                  {!sidebarCollapsed && <><span className="flex-1 text-left">Lançar em lote</span><kbd className="text-[10px] font-normal text-slate-400 dark:text-[#9C98C8] border border-slate-200/70 dark:border-white/[0.15] rounded px-1.5 py-0.5 whitespace-nowrap shrink-0">Ctrl L</kbd></>}
                </button>
              </>
            );
          })()}
        </div>

        <div className="mt-auto pt-4">
          <div className={cn("flex items-center gap-1", sidebarCollapsed && "flex-col")}>
          <button className={cn("flex-1 min-w-0 flex items-center gap-3 p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-[#3B3874] transition-colors", sidebarCollapsed && "justify-center flex-none w-full")} onClick={() => setIsProfileOpen(true)} title="Minha conta">
            <div className="w-9 h-9 rounded-full bg-primary flex items-center justify-center text-white font-medium text-sm shrink-0 overflow-hidden">
              {userProfile?.photoURL ? (
                <img src={userProfile.photoURL} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
              ) : (
                (userProfile?.nickname || user?.email || 'U').charAt(0).toUpperCase()
              )}
            </div>
            {!sidebarCollapsed && (
              <p className="flex-1 min-w-0 text-left text-sm text-slate-500 dark:text-[#C0BCE2] font-normal truncate">
                Oi, <span className="font-medium text-slate-800 dark:text-[#EDE9E3]">{userProfile?.nickname || user?.email?.split('@')[0] || 'de novo'}</span>!
              </p>
            )}
          </button>
          <button
            type="button"
            onClick={toggleHideValues}
            className={cn("w-10 h-10 rounded-xl shrink-0 flex items-center justify-center text-slate-400 dark:text-[#B4B0D8] hover:bg-slate-100 dark:hover:bg-[#3B3874] hover:text-slate-700 dark:hover:text-[#EDEAF9] transition-colors", hideValues && "text-primary dark:text-primary")}
            aria-label={hideValues ? 'Mostrar valores' : 'Ocultar valores'}
            title={hideValues ? 'Mostrar valores' : 'Ocultar valores'}
          >
            {hideValues ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
          </div>
          {!sidebarCollapsed && (
            <p className="mt-2 text-center text-[10px] font-normal text-slate-300 dark:text-[#7E7AB0] select-none">Feito com carinho, por Edinho.</p>
          )}
        </div>
      </aside>

      {/* Notificações: canto superior direito (computador) */}
      <div className="hidden md:block fixed top-2.5 right-4 z-30">
        <Popover open={isNotificationsOpen && isDesktopView} onOpenChange={setIsNotificationsOpen}>
          <PopoverTrigger
            render={
              <button
                type="button"
                className="group/bell relative w-10 h-10 rounded-full flex items-center justify-center text-slate-500 dark:text-[#C0BCE2] bg-white/70 dark:bg-white/[0.08] hover:bg-white dark:hover:bg-white/15 hover:text-primary shadow-soft backdrop-blur transition-colors"
                aria-label="Notificações"
              >
                <Bell size={18} />
                {notifications.some(n => !n.read) && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-400 text-white text-[10px] font-medium flex items-center justify-center ring-2 ring-[#F6F4FD] dark:ring-[#252257]">{notifications.filter(n => !n.read).length}</span>
                )}
                <span role="tooltip" className="pointer-events-none absolute top-full right-0 mt-2 whitespace-nowrap rounded-lg bg-slate-800 dark:bg-[#EDEAF9] text-white dark:text-[#252257] text-[11px] font-medium px-2.5 py-1.5 shadow-deep opacity-0 group-hover/bell:opacity-100 transition-opacity delay-100">Notificações <kbd className="ml-1.5 opacity-70 font-normal">Alt N</kbd></span>
              </button>
            }
          />
          <PopoverContent side="bottom" align="end" sideOffset={10} className="w-[420px] max-h-[min(640px,80vh)] p-0 gap-0 rounded-2xl border-none shadow-deep bg-[#F6F4FD] dark:bg-[#252257] ring-1 ring-slate-200/70 dark:ring-white/[0.15] overflow-hidden flex flex-col">
            {notificationsPopoverBody}
          </PopoverContent>
        </Popover>
      </div>

      {/* Main Content */}
      <main className="flex-1 p-6 pt-4 md:p-10 md:pt-8 max-w-[1600px] w-full pb-48 md:pb-32 lg:pb-8 text-slate-400 dark:text-[#B4B0D8]">
        {installBanner}
        <AnimatePresence mode="wait">
          {activeTab === 'visao-geral' && (
            <motion.div
              key="visao-geral"
              initial={{ opacity: 0, x: 6 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12, ease: 'easeOut' }}
              className="space-y-8 pb-32 lg:pb-14 lg:space-y-0 lg:grid lg:grid-cols-12 lg:gap-8 lg:items-start lg:grid-flow-row-dense"
            >
              <div className="hidden">
                <div>
                  <h2 className="text-3xl font-heading font-medium tracking-tighter text-slate-800 dark:text-[#EDE9E3]">
                    Olá, {userProfile?.nickname || 'de novo'} 👋
                  </h2>
                  <p className="text-slate-400 dark:text-[#B4B0D8] font-normal text-sm mt-1">{monthLabel(currentDate)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1 bg-white dark:bg-[#312E68] px-1.5 py-1.5 rounded-full shadow-soft">
                    <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-primary/10 text-primary transition-all active:scale-95" onClick={prevMonth}>
                      <ChevronLeft size={18} strokeWidth={3} />
                    </Button>
                    <button
                      type="button"
                      onClick={() => {
                        setPickerMonth(format(currentDate, 'MM'));
                        setPickerYear(format(currentDate, 'yyyy'));
                        setIsMonthPickerOpen(true);
                      }}
                      className="text-sm font-normal text-center capitalize text-slate-700 dark:text-[#EDEAF9] font-heading tracking-tight px-2 hover:text-primary transition-colors whitespace-nowrap"
                    >
                      {format(currentDate, 'MMMM yyyy', { locale: ptBR })}
                    </button>
                    <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-primary/10 text-primary transition-all active:scale-95" onClick={nextMonth}>
                      <ChevronRight size={18} strokeWidth={3} />
                    </Button>
                  </div>
                  {!isSameMonth(currentDate, new Date()) && (
                    <button
                      type="button"
                      onClick={() => setCurrentDate(new Date())}
                      className="h-11 px-4 rounded-full bg-white dark:bg-[#312E68] shadow-soft text-xs font-medium text-primary shrink-0"
                    >
                      Hoje
                    </button>
                  )}
                </div>
              </div>

              {/* Hero de saldo — no computador vira a faixa de cima do painel */}
              <div className="space-y-5 lg:space-y-0 lg:contents">
                <div className="lg:col-span-12 lg:order-1 md:hidden">{mobileTopHeader}</div>

                <div className="lg:col-span-5 lg:order-2 lg:self-end">
                  <p className="md:hidden text-xs font-medium text-slate-400 dark:text-[#B4B0D8] tracking-tight mb-1">{monthLabel(currentDate)}</p>
                  <h1 className="text-3xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Balanço do mês</h1>
                  <div className="flex items-center gap-3 mt-1 flex-wrap">
                    {(() => {
                      const [intPart, decPart] = formatMoney(Math.abs(homeBalance)).split(',');
                      return (
                        <p className="text-4xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">
                          {homeBalance < 0 && '-'}R$ {intPart}<span className="text-slate-300 dark:text-[#8985B8]">,{decPart}</span>
                        </p>
                      );
                    })()}
                    <span className={cn(
                      "text-[11px] font-medium px-2.5 py-1 rounded-full",
                      homeBalance >= 0 ? "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "bg-rose-50 dark:bg-rose-500/10 text-rose-500 dark:text-rose-400"
                    )}>
                      {homeBalance >= 0 ? '↑ Positivo' : '↓ Negativo'}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={onlyCompleted}
                    onClick={toggleOnlyCompleted}
                    className="mt-3 inline-flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-[#C0BCE2]"
                  >
                    <span className={cn("w-9 h-5 rounded-full relative transition-colors shrink-0", onlyCompleted ? "bg-primary" : "bg-slate-200 dark:bg-[#57529A]")}>
                      <span className={cn("absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-transform", onlyCompleted && "translate-x-4")} />
                    </span>
                    Só concluídos
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 lg:col-span-7 lg:gap-4 lg:order-3 lg:self-end">
                  {(() => {
                    const [ii, id] = formatMoney(homeIncome).split(',');
                    const [ei, ed] = formatMoney(homeExpense).split(',');
                    return (
                      <>
                        <div className="bg-secondary dark:bg-[#312E68] shadow-soft rounded-xl p-4 lg:p-6">
                          <p className="text-sm font-normal text-emerald-600/70 dark:text-emerald-400/70 truncate">Receita</p>
                          <p className={cn("font-heading font-medium tracking-tighter whitespace-nowrap mt-1 text-emerald-600 dark:text-emerald-400", moneyFit(ii, id))}>
                            R$ {ii}<span className="opacity-50 font-normal">,{id}</span>
                          </p>
                        </div>
                        <div className="bg-secondary dark:bg-[#312E68] shadow-soft rounded-xl p-4 lg:p-6">
                          <p className="text-sm font-normal text-rose-500/70 dark:text-rose-400/70 truncate">Despesa</p>
                          <p className={cn("font-heading font-medium tracking-tighter whitespace-nowrap mt-1 text-rose-500 dark:text-rose-400", moneyFit(ei, ed))}>
                            R$ {ei}<span className="opacity-50 font-normal">,{ed}</span>
                          </p>
                        </div>
                      </>
                    );
                  })()}
                </div>

                {(() => {
                  const thumbLabel = "text-[10px] font-normal text-slate-500 dark:text-[#C0BCE2] truncate w-14 text-center";
                  const addButton = (onClick: () => void, label: string) => (
                    <button type="button" onClick={onClick} className="flex flex-col items-center gap-1.5 shrink-0" aria-label={label}>
                      <span className="w-12 h-12 rounded-full border-2 border-dashed border-slate-200 dark:border-[#57529A] text-slate-400 dark:text-[#B4B0D8] flex items-center justify-center">
                        <Plus size={18} strokeWidth={2.5} />
                      </span>
                      <span className={thumbLabel}>Adicionar</span>
                    </button>
                  );
                  const visiblePeople = sortPeopleByBalance(people.filter(p => p.visible !== false && isPersonShownIn(p, currentDate)), currentDate);
                  return (
                    <div className="space-y-8 lg:space-y-0 lg:gap-6 lg:flex lg:flex-col lg:self-stretch lg:col-span-4 lg:order-5">
                      <div className="lg:bg-card lg:rounded-2xl lg:shadow-soft lg:p-5">
                        <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] tracking-tight mb-3">Pessoas</p>
                        <div className="flex items-start gap-3 overflow-x-auto scrollbar-hide pb-1 lg:flex-wrap lg:overflow-visible lg:gap-x-4 lg:gap-y-5">
                          {visiblePeople.map(p => {
                            const debt = getPersonMonthlyCharges(p.id, currentDate).balance;
                            return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => { setSelectedPersonId(p.id); setActiveTab('pessoas'); }}
                              className="flex flex-col items-center gap-1.5 shrink-0"
                            >
                              <span className="relative">
                                <span className={cn("block w-12 h-12 rounded-full overflow-hidden shadow-soft", debt > 0 && "ring-2 ring-emerald-400 ring-offset-2 ring-offset-background", debt < 0 && "ring-2 ring-rose-400 ring-offset-2 ring-offset-background")}>
                                  <PersonAvatar image={p.image} className="w-full h-full" />
                                </span>
                                {debt !== 0 && (
                                  <span className={cn("absolute left-1/2 -translate-x-1/2 -bottom-2 whitespace-nowrap rounded-full text-white text-[9px] font-medium leading-none px-1.5 py-[3px] tabular-nums shadow-soft", debt > 0 ? "bg-emerald-500" : "bg-rose-500")}>
                                    {formatBRL(debt)}
                                  </span>
                                )}
                              </span>
                              <span className={cn(thumbLabel, debt !== 0 && "mt-1")}>{p.name.split(' ')[0]}</span>
                            </button>
                            );
                          })}
                          {addButton(() => { setActiveTab('pessoas'); handleCancelEditPerson(); setShowPersonForm(true); }, 'Adicionar pessoa')}
                        </div>
                      </div>

                      <div className="lg:bg-card lg:rounded-2xl lg:shadow-soft lg:p-5">
                        <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] tracking-tight mb-3">Cartões</p>
                        <div className="flex items-start gap-3 overflow-x-auto scrollbar-hide pb-1 lg:flex-wrap lg:overflow-visible lg:gap-x-4 lg:gap-y-5">
                          {cards.map(c => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => { setSelectedCard(c.id); setShowCardForm(false); cardsDeepLink.current = true; setActiveTab('cartoes'); }}
                              className="flex flex-col items-center gap-1.5 shrink-0"
                              aria-label={`Abrir cartão ${c.name}`}
                            >
                              <span className="h-12 flex items-center">
                                <span
                                  className="relative w-[66px] h-[42px] rounded-lg overflow-hidden shadow-soft"
                                  style={{ background: `linear-gradient(135deg, rgba(255,255,255,0.28), rgba(255,255,255,0) 60%), ${c.color}` }}
                                >
                                  <span className="absolute left-[7px] top-[8px] w-[11px] h-[8px] rounded-[2px] bg-white/55" />
                                  <span className="absolute right-[13px] bottom-[6px] w-[11px] h-[11px] rounded-full bg-white/45" />
                                  <span className="absolute right-[6px] bottom-[6px] w-[11px] h-[11px] rounded-full bg-white/30" />
                                </span>
                              </span>
                              <span className={cn(thumbLabel, "w-[66px]")}>{c.name}</span>
                            </button>
                          ))}
                          {addButton(() => {
                            setEditingCard(null);
                            setNewCardName('');
                            setLimitInput('0,00');
                            setNewCardClosingDay('');
                            setNewCardDueDay('');
                            setNewCardColor('#8A7FF5');
                            setShowCardForm(true);
                            setActiveTab('cartoes');
                          }, 'Adicionar cartão')}
                        </div>
                      </div>

                      {(() => {
                        const mk = format(currentDate, 'yyyy-MM');
                        const total = sumMoney(savingsEntries, e => (e.kind === 'withdraw' ? -e.amount : e.amount));
                        const monthNet = sumMoney(savingsEntries.filter(e => e.date.slice(0, 7) === mk), e => (e.kind === 'deposit' ? e.amount : e.kind === 'withdraw' ? -e.amount : 0));
                        const monthYield = sumMoney(savingsEntries.filter(e => e.date.slice(0, 7) === mk && e.kind === 'yield'), e => e.amount);
                        const money = formatBRL;
                        return (
                          <>
                          <div className="hidden lg:block lg:flex-1"><SavingsSummaryCard entries={savingsEntries} banks={savingsBanks} month={currentDate} onOpen={() => setActiveTab('poupanca')} /></div>
                          <div className="lg:hidden">
                            <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] tracking-tight mb-3">Poupança</p>
                            <button
                              type="button"
                              onClick={() => setActiveTab('poupanca')}
                              className="w-full flex items-center gap-3 text-left rounded-2xl bg-card lg:bg-transparent shadow-soft lg:shadow-none p-4 lg:p-0 active:scale-[0.99] transition-transform"
                              aria-label="Abrir poupança"
                            >
                              <span className="w-11 h-11 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0"><PiggyBank size={20} /></span>
                              <span className="flex-1 min-w-0">
                                <span className="block text-xl font-heading font-medium tracking-tighter tabular-nums text-slate-800 dark:text-[#EDE9E3] whitespace-nowrap">{money(total)}</span>
                                <span className="block text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] truncate">
                                  {savingsEntries.length === 0
                                    ? 'Toque para registrar o que você guarda'
                                    : `${monthNet >= 0 ? '+' : ''}${money(monthNet)} no mês${monthYield > 0 ? ` · ${money(monthYield)} de rendimento` : ''}`}
                                </span>
                              </span>
                              <ChevronRight size={18} className="text-slate-300 dark:text-[#9C98C8] shrink-0" />
                            </button>
                          </div>
                          </>
                        );
                      })()}
                    </div>
                  );
                })()}
              </div>

              {floatingMonthPicker}

              <div className="hidden">
                <StatCard
                  title="Receitas confirmadas"
                  value={stats.incomeActual}
                  icon={<ArrowUpCircle />}
                  subValue={stats.incomePlanned > 0 ? `+ R$ ${formatMoney(stats.incomePlanned)} previstas` : undefined}
                />
                <StatCard
                  title="Despesas confirmadas"
                  value={stats.expensesActual}
                  icon={<ArrowDownCircle />}
                  subValue={stats.expensesPlanned > 0 ? `+ R$ ${formatMoney(stats.expensesPlanned)} previstas` : undefined}
                />
                <StatCard title="Saldo do mês" value={homeBalance} icon={<Wallet />} subValue={onlyCompleted ? 'Só concluídos' : 'Previsto, pago ou não'} />
                <StatCard
                  title="Faturas em aberto"
                  value={sumMoney(stats.cardTotals, c => c.total)}
                  icon={<CreditCard />}
                  subValue={cards.length > 0 ? `${cards.length} cartão(ões)` : undefined}
                />
              </div>

              <div className="grid grid-cols-1 gap-6 lg:flex lg:flex-col lg:self-stretch lg:col-span-8 lg:order-4">
                <ShadcnCard className="border-none shadow-soft rounded-2xl bg-white dark:bg-[#312E68] py-0 gap-0">
                  <CardContent className="px-5 py-4">
                    {(() => {
                      // Previsão integrada: saldo previsto do mês (pago ou não) no topo do gráfico.
                      const projected = monthTotals(currentDate).balance;
                      return (
                        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 mb-2">
                          <div className="min-w-0">
                            <h3 className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9]">Receitas x despesas</h3>
                            <div className="flex items-center gap-3 mt-1 text-[10px] font-medium text-slate-400 dark:text-[#B4B0D8]">
                              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#37D6A3]" />Receitas</span>
                              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#FF6F61]" />Despesas</span>
                              <span className="flex items-center gap-1"><span className="w-3 border-t-2 border-dashed border-[#8A7FF5]" />Saldo</span>
                            </div>
                          </div>
                          <div className="min-w-0">
                            <p className="text-[10px] font-normal text-slate-400 dark:text-[#B4B0D8]">Previsto para o fim de {format(currentDate, 'MMMM', { locale: ptBR })}</p>
                            <p className={cn("text-base font-heading font-medium tracking-tight tabular-nums", projected >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500 dark:text-rose-400")}>
                              {projected < 0 ? '-' : ''}R$ {formatMoney(Math.abs(projected))}
                            </p>
                          </div>
                        </div>
                      );
                    })()}
                    <ChartTouchGuard>{(chartKey) => (
                    <ResponsiveContainer key={chartKey} width="100%" height={150}>
                      <ComposedChart data={evolutionData}>
                        <defs>
                          <linearGradient id="colorReceitas" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#37D6A3" stopOpacity={0.35} />
                            <stop offset="95%" stopColor="#37D6A3" stopOpacity={0} />
                          </linearGradient>
                          <linearGradient id="colorDespesas" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#FF6F61" stopOpacity={0.35} />
                            <stop offset="95%" stopColor="#FF6F61" stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <XAxis
                          dataKey="name"
                          tickLine={false}
                          axisLine={false}
                          interval={0}
                          tick={(props: { x: number; y: number; index: number; payload: { value: string } }) => {
                            const isCurrent = evolutionData[props.index]?.current;
                            return (
                              <text x={props.x} y={props.y + 12} textAnchor="middle" fontSize={11} fontWeight={isCurrent ? 700 : 500} fill={isCurrent ? '#8A7FF5' : '#A0947F'}>
                                {props.payload.value}
                              </text>
                            );
                          }}
                        />
                        <YAxis hide />
                        <ReferenceLine x={evolutionData[3]?.name} stroke="#8A7FF5" strokeOpacity={0.35} strokeDasharray="3 3" />
                        <Tooltip formatter={(v: number) => `R$ ${formatMoney(v)}`} contentStyle={{ borderRadius: 16, border: 'none', boxShadow: '0 10px 30px rgba(0,0,0,0.1)' }} />
                        <Area type="monotone" dataKey="receitas" name="Receitas" stroke="#37D6A3" strokeWidth={3} fill="url(#colorReceitas)" />
                        <Area type="monotone" dataKey="despesas" name="Despesas" stroke="#FF6F61" strokeWidth={3} fill="url(#colorDespesas)" />
                        <Line type="monotone" dataKey="saldo" name="Saldo" stroke="#8A7FF5" strokeWidth={2} strokeDasharray="5 4" dot={{ r: 3, fill: '#8A7FF5', strokeWidth: 0 }} />
                      </ComposedChart>
                    </ResponsiveContainer>
                    )}</ChartTouchGuard>
                  </CardContent>
                </ShadcnCard>

                <ShadcnCard className="border-none shadow-soft rounded-2xl bg-white dark:bg-[#312E68] py-0 gap-0 lg:flex-1">
                  <CardContent className="px-5 py-4 lg:grid lg:grid-cols-2 lg:gap-8 lg:items-start">
                    <div>
                    <h3 className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9] mb-3">Principais categorias de despesas</h3>
                    {chartData.length === 0 ? (
                      <p className="text-xs font-normal text-slate-300 dark:text-[#9C98C8] py-16 text-center">Sem despesas neste mês.</p>
                    ) : (() => {
                      // Barra segmentada (a divisão do mês num relance) + ranking em
                      // barras horizontais. Mesma regra do diagrama: as maiores categorias e uma só "Outras".
                      const grouped = groupCategories(chartData);
                      const total = sumMoney(grouped, c => c.value);
                      const groups = grouped.map((g, idx) => {
                        const cat = categories.find(cc => cc.name === g.name);
                        return g.isOther
                          ? { name: g.name, value: g.value, icon: cat?.icon || '🏷️', color: cat?.color || '#B9B4D0' }
                          : { name: g.name, value: g.value, icon: cat?.icon || DEFAULT_CATEGORY_ICON, color: cat?.color || COLORS[idx % COLORS.length] };
                      });
                      const max = Math.max(1, ...groups.map(g => g.value));
                      const pct = (v: number) => formatPercent(v / total);
                      const brl = formatBRL;
                      return (
                        <div className="space-y-4">
                          <div>
                            <p className="text-2xl font-heading font-medium tracking-tighter text-slate-800 dark:text-[#EDE9E3]">{brl(total)}</p>
                            <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">em despesas do mês · {chartData.length} {chartData.length === 1 ? 'categoria' : 'categorias'}</p>
                          </div>
                          <div className="flex h-2.5 gap-[2px] rounded-full overflow-hidden" role="img" aria-label={groups.map(g => `${g.name} ${pct(g.value)}`).join(', ')}>
                            {groups.map(g => (
                              <span key={g.name} title={`${g.name}: ${pct(g.value)}`} style={{ width: `${(g.value / total) * 100}%`, backgroundColor: g.color }} />
                            ))}
                          </div>
                          <div className="space-y-1.5 lg:space-y-1">
                            {groups.map(g => (
                              <div key={g.name} className="flex items-center gap-3" title={`${g.name}: ${brl(g.value)} (${pct(g.value)})`}>
                                <div className="relative flex-1 min-w-0 h-9 lg:h-7 rounded-xl bg-slate-50 dark:bg-[#3B3874] overflow-hidden">
                                  <div
                                    className="absolute inset-y-0 left-0 rounded-xl"
                                    style={{ width: `${Math.max(6, (g.value / max) * 100)}%`, backgroundColor: `${g.color}40` }}
                                  />
                                  <div className="relative h-full flex items-center gap-2 px-3">
                                    <span className="text-sm shrink-0">{g.icon}</span>
                                    <span className="text-xs font-medium text-slate-700 dark:text-[#EDEAF9] truncate">{g.name}</span>
                                  </div>
                                </div>
                                <div className="text-right shrink-0 w-20">
                                  <p className="text-xs font-medium text-slate-800 dark:text-[#EDE9E3] tabular-nums">{brl(g.value)}</p>
                                  <p className="text-[10px] font-normal text-slate-400 dark:text-[#B4B0D8] tabular-nums">{pct(g.value)}</p>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })()}
                    </div>
                    <div className="mt-5 pt-5 border-t border-slate-100 dark:border-white/5 lg:mt-0 lg:pt-0 lg:border-t-0 lg:border-l lg:pl-8">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9]">Orçamentos</h3>
                  <button type="button" onClick={() => setIsCategoriasOpen(true)} className="text-xs font-medium text-primary">
                    {budgetProgress.length > 0 ? 'Editar' : 'Definir'}
                  </button>
                </div>
                {budgetProgress.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => setIsCategoriasOpen(true)}
                    className="w-full bg-slate-50 dark:bg-[#3B3874] rounded-2xl p-4 text-left flex items-center gap-4"
                  >
                    <span className="w-11 h-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0"><PieChartIcon size={20} /></span>
                    <span className="text-sm font-normal text-slate-500 dark:text-[#C0BCE2]">Defina quanto quer gastar por mês em cada categoria e acompanhe aqui.</span>
                  </button>
                ) : (
                  <div className="grid gap-4">
                    {budgetProgress.map(({ category, spent, budget, pct }) => {
                      const tone = pct >= 1 ? 'bg-rose-500' : pct >= 0.8 ? 'bg-amber-500' : 'bg-primary';
                      const left = budget - spent;
                      return (
                        <div key={category.id} className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9] truncate">{category.icon} {category.name}</span>
                            <span className={cn("text-[11px] font-medium shrink-0", pct >= 1 ? "text-rose-500 dark:text-rose-400" : pct >= 0.8 ? "text-amber-600 dark:text-amber-400" : "text-slate-400 dark:text-[#B4B0D8]")}>
                              {formatPercent(pct)}
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-100 dark:bg-[#3B3874] overflow-hidden">
                            <div className={cn("h-full rounded-full transition-all", tone)} style={{ width: `${Math.min(100, pct * 100)}%` }} />
                          </div>
                          <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">
                            R$ {formatMoney(spent)} de R$ {formatMoney(budget)}
                            {' · '}{left >= 0 ? `restam R$ ${formatMoney(left)}` : `passou R$ ${formatMoney((-left))}`}
                          </p>
                        </div>
                      );
                    })}
                    {/* Maiores gastos do mês que ainda não têm orçamento: atalho para definir. */}
                    {(() => {
                      const budgeted = new Set(budgetProgress.map(b => b.category.name));
                      const open = groupCategories(chartData).filter(g => !g.isOther && !budgeted.has(g.name)).slice(0, 4);
                      if (open.length === 0) return null;
                      return (
                        <div className="pt-3 border-t border-slate-100 dark:border-white/5 space-y-2">
                          <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">Sem orçamento</p>
                          <div className="flex flex-wrap gap-1.5">
                            {open.map(g => (
                              <button key={g.name} type="button" onClick={() => setIsCategoriasOpen(true)} className="h-7 px-3 rounded-full bg-slate-50 dark:bg-[#3B3874] text-[11px] font-medium text-slate-500 dark:text-[#C0BCE2] hover:text-primary hover:bg-primary/10 transition-colors">
                                {categories.find(c => c.name === g.name)?.icon || DEFAULT_CATEGORY_ICON} {g.name}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}
                    </div>
                  </CardContent>
                </ShadcnCard>

              </div>

              {/* Para onde foi o dinheiro: Sankey, na largura toda (só no computador) */}
              <ShadcnCard className="hidden lg:block lg:col-span-12 lg:order-6 border-none shadow-soft rounded-2xl bg-white dark:bg-[#312E68] py-0 gap-0">
                <CardContent className="px-6 py-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-2">
                    <h3 className="text-sm font-medium text-slate-700 dark:text-[#EDEAF9]">Para onde foi o dinheiro</h3>
                    <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">
                      Receitas {brlFmt(homeIncome)} − despesas {brlFmt(homeExpense)} = balanço {brlFmt(homeBalance)}
                      {sankeySaved !== 0 && <> · poupado {brlFmt(sankeySaved)} · <strong className="font-medium text-slate-500 dark:text-[#D8D5F2]">sobra {brlFmt(homeBalance - sankeySaved)}</strong></>}
                    </p>
                  </div>
                  <ExpenseSankey income={sankeyIncome} credits={sankeyCredits} incomeSources={sankeyIncomeSources} saved={sankeySaved} flows={sankeyFlows} categoryColor={sankeyCategoryColor} />
                  {Math.abs(sankeyIncome - homeIncome) > 0.01 && (
                    <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] mt-1">
                      As receitas do diagrama ({brlFmt(sankeyIncome)}) incluem {brlFmt(sankeyIncome - homeIncome)} que se anulam com pessoas (reembolsos de despesas que você pagou); por isso aparecem acima do card "Receita" do topo. A sobra continua sendo o balanço menos o poupado.
                    </p>
                  )}
                </CardContent>
              </ShadcnCard>

            </motion.div>
          )}
          {(activeTab === 'receitas' || activeTab === 'despesas') && (
            <motion.div 
              key="grouped-list"
              initial={{ opacity: 0, x: 6 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12, ease: 'easeOut' }}
              className="space-y-6 pb-32 lg:pb-0 lg:space-y-0 lg:grid lg:grid-cols-12 lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-x-8 lg:gap-y-6 lg:h-[calc(100dvh-4rem)] lg:overflow-hidden lg:-mx-3 lg:px-3"
            >
              <div className="space-y-5 lg:space-y-0 lg:col-span-12 lg:p-1 lg:flex lg:flex-wrap lg:items-center lg:gap-x-8 lg:gap-y-3">
                {mobileTopHeader}
                <div className="space-y-5 lg:space-y-0 lg:basis-full lg:flex lg:items-baseline lg:gap-8">
                <h1 className="text-4xl lg:text-3xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">
                  Movimentações
                </h1>
                <div className="flex items-center gap-5 lg:gap-1 lg:rounded-full lg:bg-slate-100/80 dark:lg:bg-[#3B3874] lg:p-1">
                  <button
                    onClick={() => setMovTab('movimentacoes')}
                    className={cn(
                      "text-base transition-colors lg:text-sm lg:px-4 lg:py-1.5 lg:rounded-full",
                      movTab === 'movimentacoes' ? "font-medium text-slate-800 dark:text-[#EDE9E3] lg:bg-white dark:lg:bg-[#4C4887] lg:shadow-sm" : "font-normal text-slate-400 dark:text-[#9C98C8] lg:hover:text-slate-600 dark:lg:hover:text-[#EDEAF9]"
                    )}
                  >
                    Tudo
                  </button>
                  <button
                    onClick={() => setMovTab('apagar')}
                    className={cn(
                      "text-base transition-colors lg:text-sm lg:px-4 lg:py-1.5 lg:rounded-full",
                      movTab === 'apagar' ? "font-medium text-slate-800 dark:text-[#EDE9E3] lg:bg-white dark:lg:bg-[#4C4887] lg:shadow-sm" : "font-normal text-slate-400 dark:text-[#9C98C8] lg:hover:text-slate-600 dark:lg:hover:text-[#EDEAF9]"
                    )}
                  >
                    A pagar
                  </button>
                  <button
                    onClick={() => setMovTab('areceber')}
                    className={cn(
                      "text-base transition-colors lg:text-sm lg:px-4 lg:py-1.5 lg:rounded-full",
                      movTab === 'areceber' ? "font-medium text-slate-800 dark:text-[#EDE9E3] lg:bg-white dark:lg:bg-[#4C4887] lg:shadow-sm" : "font-normal text-slate-400 dark:text-[#9C98C8] lg:hover:text-slate-600 dark:lg:hover:text-[#EDEAF9]"
                    )}
                  >
                    A receber
                  </button>
                </div>
                </div>

                {/* Barra de ferramentas: busca, filtro de situação, ordenar e selecionar */}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-3 lg:basis-full lg:gap-3">
                  <SearchBar value={movSearchQuery} onChange={setMovSearchQuery} placeholder="Buscar movimentação ou valor" className="w-full lg:w-80 lg:flex-none" />
                  {movTab === 'movimentacoes' && (
                    <div className="flex items-center bg-slate-100 dark:bg-[#3B3874] p-1 rounded-full min-w-0" role="group" aria-label="Filtrar Tudo por situação" title="Filtrar por situação">
                      <Filter size={13} strokeWidth={2.5} className="mx-2 shrink-0 text-slate-400 dark:text-[#B4B0D8]" aria-hidden="true" />
                      {([['all', 'Todas'], ['planned', 'Previstas'], ['actual', 'Pagas']] as const).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setMovStatusFilter(key)}
                          aria-pressed={movStatusFilter === key}
                          className={cn("h-8 px-2.5 sm:px-3 lg:px-3.5 rounded-full text-xs font-medium transition-all", movStatusFilter === key ? "bg-white dark:bg-[#4C4887] text-primary shadow-sm" : "text-slate-500 dark:text-[#B4B0D8] hover:text-slate-700 dark:hover:text-[#EDEAF9]")}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                  {movTab === 'movimentacoes' && (
                    <div className="flex items-center gap-1 ml-auto">
                      <SortMenu by={movSortBy} dir={movSortDir} dateLabel="Vencimento" onChange={(by, dir) => { setMovSortBy(by); setMovSortDir(dir); }} />
                      <SelectToggle active={selectMode} onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))} />
                    </div>
                  )}
                </div>
              </div>

              <div className="hidden">
                <div className="flex items-center gap-2 flex-1 relative">
                  <div className="flex bg-slate-100 dark:bg-[#46427F] p-1 rounded-full shadow-inner">
                    <button 
                      onClick={() => setTransactionFilter('all')}
                      className={cn(
                        "px-6 py-2.5 rounded-full text-xs font-medium transition-all",
                        transactionFilter === 'all' ? "bg-white dark:bg-[#312E68] text-primary shadow-sm" : "text-slate-400 dark:text-[#B4B0D8] hover:text-slate-600 dark:hover:text-[#D8D5F2]"
                      )}
                    >
                      Todas
                    </button>
                    <button 
                      onClick={() => setTransactionFilter('pending')}
                      className={cn(
                        "px-6 py-2.5 rounded-full text-xs font-medium transition-all",
                        transactionFilter === 'pending' ? "bg-white dark:bg-[#312E68] text-primary shadow-sm" : "text-slate-400 dark:text-[#B4B0D8] hover:text-slate-600 dark:hover:text-[#D8D5F2]"
                      )}
                    >
                      Pendentes
                    </button>
                  </div>

                  <div className="ml-auto flex items-center gap-2">
                    <Popover>
                      <PopoverTrigger render={
                        <Button variant="outline" className="h-11 w-11 p-0 border-none bg-slate-100/50 dark:bg-[#46427F]/50 hover:bg-slate-100 dark:hover:bg-[#46427F] rounded-xl shadow-sm">
                          <LayoutDashboard size={18} strokeWidth={3} className="text-primary" />
                        </Button>
                      } />
                      <PopoverContent className="w-64 p-5 rounded-2xl border-none shadow-deep bg-white dark:bg-[#312E68] z-50">
                        <div className="space-y-3">
                          <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Agrupamento</Label>
                          <div className="flex flex-col gap-2">
                            <button 
                              onClick={() => setGroupMode('date')}
                              className={cn(
                                "w-full py-3 px-4 rounded-xl text-xs font-normal text-left transition-all",
                                groupMode === 'date' ? "bg-primary/10 text-primary" : "text-slate-600 dark:text-[#D8D5F2] hover:bg-slate-50 dark:hover:bg-[#3B3874]"
                              )}
                            >
                              Agrupar por data
                            </button>
                            <button 
                              onClick={() => setGroupMode('category')}
                              className={cn(
                                "w-full py-3 px-4 rounded-xl text-xs font-normal text-left transition-all",
                                groupMode === 'category' ? "bg-primary/10 text-primary" : "text-slate-600 dark:text-[#D8D5F2] hover:bg-slate-50 dark:hover:bg-[#3B3874]"
                              )}
                            >
                              Agrupar por categoria
                            </button>
                            <button 
                              onClick={() => setGroupMode('person')}
                              className={cn(
                                "w-full py-3 px-4 rounded-xl text-xs font-normal text-left transition-all",
                                groupMode === 'person' ? "bg-primary/10 text-primary" : "text-slate-600 dark:text-[#D8D5F2] hover:bg-slate-50 dark:hover:bg-[#3B3874]"
                              )}
                            >
                              Agrupar por pessoa
                            </button>
                          </div>
                        </div>
                      </PopoverContent>
                    </Popover>

                    <Popover>
                      <PopoverTrigger render={
                        <Button variant="outline" className="h-11 w-11 p-0 border-none bg-slate-100/50 dark:bg-[#46427F]/50 hover:bg-slate-100 dark:hover:bg-[#46427F] rounded-xl shadow-sm">
                          <ArrowUpDown size={18} strokeWidth={3} className="text-primary" />
                        </Button>
                      } />
                      <PopoverContent className="w-64 p-5 rounded-2xl border-none shadow-deep bg-white dark:bg-[#312E68] z-50">
                        <div className="space-y-3">
                          <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Ordenamento</Label>
                          <div className="flex flex-col gap-2">
                            <button 
                              onClick={() => setSortMode('date')}
                              className={cn(
                                "w-full py-3 px-4 rounded-xl text-xs font-normal text-left transition-all",
                                sortMode === 'date' ? "bg-primary/10 text-primary" : "text-slate-600 dark:text-[#D8D5F2] hover:bg-slate-50 dark:hover:bg-[#3B3874]"
                              )}
                            >
                              Por data (mais antigos primeiro)
                            </button>
                            <button 
                              onClick={() => setSortMode('min')}
                              className={cn(
                                "w-full py-3 px-4 rounded-xl text-xs font-normal text-left transition-all",
                                sortMode === 'min' ? "bg-primary/10 text-primary" : "text-slate-600 dark:text-[#D8D5F2] hover:bg-slate-50 dark:hover:bg-[#3B3874]"
                              )}
                            >
                              Menor valor
                            </button>
                            <button 
                              onClick={() => setSortMode('max')}
                              className={cn(
                                "w-full py-3 px-4 rounded-xl text-xs font-normal text-left transition-all",
                                sortMode === 'max' ? "bg-primary/10 text-primary" : "text-slate-600 dark:text-[#D8D5F2] hover:bg-slate-50 dark:hover:bg-[#3B3874]"
                              )}
                            >
                              Maior valor
                            </button>
                          </div>
                        </div>
                      </PopoverContent>
                    </Popover>
                  </div>
                </div>

                <div className="flex-1 bg-white dark:bg-[#312E68] px-6 py-4 rounded-2xl border border-white dark:border-[#312E68] shadow-soft flex justify-between items-center relative overflow-hidden">
                  <div className="absolute top-0 right-0 w-32 h-32 bg-primary/2 rounded-full -mr-16 -mt-16 transition-transform group-hover:scale-125 duration-700"></div>
                  <div>
                    <p className="text-[9px] font-medium text-slate-400 dark:text-[#B4B0D8] tracking-widest opacity-60">Total</p>
                    <p className={cn(
                      "text-lg font-heading font-bold tracking-tighter",
                      activeTab === 'receitas' ? "text-emerald-500" : "text-rose-400"
                    )}>
                      R$ {formatMoney((activeTab === 'receitas' ? stats.incomeTotal : stats.expenseTotal))}
                    </p>
                  </div>
                  <div className="w-px h-8 bg-slate-100 dark:bg-[#46427F] mx-2" />
                  <div className="text-right">
                    <p className="text-[9px] font-medium text-slate-400 dark:text-[#B4B0D8] tracking-widest opacity-60">Pendente</p>
                    <p className={cn(
                      "text-lg font-heading font-bold tracking-tighter",
                      activeTab === 'receitas' ? "text-emerald-500" : "text-rose-400"
                    )}>
                      R$ {formatMoney((activeTab === 'receitas' ? stats.incomePlanned : stats.expensesPlanned))}
                    </p>
                  </div>
                </div>
              </div>

              {/* Movimentações */}
              <div className="space-y-6 lg:col-span-8 lg:h-full lg:min-h-0 lg:overflow-y-auto scroll-quiet lg:overscroll-contain lg:px-3 lg:-mx-3 lg:pt-1 lg:pb-20">
                {movTab === 'movimentacoes' && (
                  <>
                    <div className="grid grid-cols-2 gap-3 lg:hidden">
                      <div className="bg-secondary dark:bg-[#312E68] shadow-soft rounded-xl p-4">
                        <p className="text-sm font-normal text-emerald-600/70 dark:text-emerald-400/70 truncate">Receita</p>
                        {(() => {
                          const [i, d] = formatMoney((movStatusFilter === 'actual' ? stats.incomeActual : movStatusFilter === 'planned' ? stats.incomePlanned : stats.incomeTotal)).split(',');
                          return (
                            <p className={cn("font-heading font-medium tracking-tighter whitespace-nowrap mt-1 text-emerald-600 dark:text-emerald-400", moneyFit(i, d))}>
                              R$ {i}<span className="opacity-50 font-normal">,{d}</span>
                            </p>
                          );
                        })()}
                      </div>
                      <div className="bg-secondary dark:bg-[#312E68] shadow-soft rounded-xl p-4">
                        <p className="text-sm font-normal text-rose-500/70 dark:text-rose-400/70 truncate">Despesa</p>
                        {(() => {
                          const [i, d] = formatMoney((movStatusFilter === 'actual' ? stats.expensesActual : movStatusFilter === 'planned' ? stats.expensesPlanned : stats.expenseTotal)).split(',');
                          return (
                            <p className={cn("font-heading font-medium tracking-tighter whitespace-nowrap mt-1 text-rose-500 dark:text-rose-400", moneyFit(i, d))}>
                              R$ {i}<span className="opacity-50 font-normal">,{d}</span>
                            </p>
                          );
                        })()}
                      </div>
                    </div>

                    <div className="space-y-2">
                      {(() => {
                        const filtered = movimentacoesLists.all
                          .filter(t => movStatusFilter === 'all' ? true : t.status === movStatusFilter)
                          .filter(t => matchesQuery(movSearchQuery, t.description, t.category, t.amount));
                        const renderRow = (t: Transaction) => {
                          const card = cards.find(c => c.id === t.cardId);
                          return (
                            <div key={t.id}>
                              <TransactionItem
                                transaction={t}
                                sharedWith={sharedWithOf(t)}
                                cardName={card?.name}
                                cardColor={card?.color}
                                onClick={() => handleTransactionClick(t)}
                                onQuickConfirm={() => handleQuickConfirm(t)}
                                selection={selectMode ? { checked: selectedTxIds.includes(t.id), disabled: !isSelectable(t), onToggle: () => toggleSelected(t.id) } : undefined}
 onLongPress={() => startSelectWith(t)}
                              />
                            </div>
                          );
                        };
                        // Na ordem por data, uma divisão marca onde um dia termina e outro começa.
                        const renderDays = (list: Transaction[]) => list.map((t, i) => (
                          <React.Fragment key={t.id}>
                            {movSortBy === 'date' && (i === 0 || list[i - 1].date !== t.date) && <DayDivider date={t.date} first={i === 0} />}
                            {renderRow(t)}
                          </React.Fragment>
                        ));
                        if (filtered.length === 0) {
                          return <p className="text-sm font-normal text-slate-300 dark:text-[#9C98C8] text-center py-12">Nenhuma movimentação neste mês.</p>;
                        }
                        // Em cima o que ainda está previsto; embaixo o que já foi pago/recebido.
                        const planned = filtered.filter(t => t.status === 'planned');
                        const done = filtered.filter(t => t.status !== 'planned');
                        const heading = (label: string, count: number) => (
                          <p className="text-[11px] font-medium text-slate-400 dark:text-[#B4B0D8] tracking-wider ml-2 pt-1">{label} · {count}</p>
                        );
                        return (
                          <div className="space-y-6">
                            {planned.length > 0 && (
                              <div className="space-y-2">
                                {heading('Previstas', planned.length)}
                                {renderDays(planned)}
                              </div>
                            )}
                            {done.length > 0 && (
                              <div className="space-y-2">
                                {heading('Pagas e recebidas', done.length)}
                                {renderDays(done)}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </>
                )}

                {(movTab === 'apagar' || movTab === 'areceber') && (() => {
                  const isPay = movTab === 'apagar';
                  const list = (isPay ? movimentacoesLists.aPagar : movimentacoesLists.aReceber)
                    .filter(t => matchesQuery(movSearchQuery, t.description, t.category, t.amount))
                    .slice()
                    .sort((a, b) => a.date.localeCompare(b.date));
                  const today = startOfDay(new Date());
                  const total = sumMoney(list, t => t.amount);
                  const overdue = list.filter(t => differenceInCalendarDays(parseISO(t.date), today) < 0);
                  const brl = formatBRL;
                  const dueInfo = (t: Transaction) => {
                    const d = differenceInCalendarDays(parseISO(t.date), today);
                    if (d < 0) return { label: `Atrasado há ${-d} ${-d === 1 ? 'dia' : 'dias'}`, cls: "bg-rose-50 dark:bg-rose-500/10 text-rose-500 dark:text-rose-400" };
                    if (d === 0) return { label: isPay ? 'Vence hoje' : 'Hoje', cls: "bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400" };
                    if (d === 1) return { label: isPay ? 'Vence amanhã' : 'Amanhã', cls: "bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400" };
                    return { label: `${format(parseISO(t.date), "dd 'de' MMM", { locale: ptBR })} · em ${d} dias`, cls: "bg-slate-100 dark:bg-[#46427F] text-slate-500 dark:text-[#C0BCE2]" };
                  };
                  return (
                    <div className="space-y-3">
                      {list.length > 0 && (
                        <div className="flex items-end justify-between px-2 pb-1">
                          <div>
                            <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8]">{isPay ? 'Total a pagar' : 'Total a receber'} · {list.length} {list.length === 1 ? 'item' : 'itens'}</p>
                            <p className={cn("text-2xl font-heading font-medium tracking-tighter", isPay ? "text-rose-400" : "text-emerald-500")}>{brl(total)}</p>
                          </div>
                          {overdue.length > 0 && (
                            <span className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-rose-50 dark:bg-rose-500/10 text-rose-500 dark:text-rose-400">
                              {overdue.length} {overdue.length === 1 ? 'atrasado' : 'atrasados'}
                            </span>
                          )}
                        </div>
                      )}
                      {list.length === 0 ? (
                        <div className="border border-dashed border-slate-200/70 dark:border-white/[0.15] rounded-2xl p-10 text-center space-y-2">
                          <div className="w-12 h-12 mx-auto rounded-full bg-emerald-50 dark:bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
                            <Check size={22} strokeWidth={2.5} />
                          </div>
                          <p className="text-sm font-normal text-slate-400 dark:text-[#B4B0D8]">
                            {isPay ? 'Nada pendente para pagar neste mês.' : 'Nada pendente para receber neste mês.'}
                          </p>
                        </div>
                      ) : (
                        list.map((t, idx) => {
                          const category = categories.find(c => c.name === t.category);
                          const card = t.id.startsWith('bill-') ? cards.find(c => c.id === t.cardId) : undefined;
                          const billPerson = t.id.startsWith('person-bill-') ? people.find(pp => pp.id === t.id.replace('person-bill-', '')) : undefined;
                          const meta = [
                            card ? 'Fatura do cartão' : billPerson ? 'Reembolsos' : (t.category || 'Sem categoria'),
                            t.installments ? `Parcela ${t.installments.current}/${t.installments.total}` : t.recurrence === 'monthly' ? 'Mensal' : null
                          ].filter(Boolean).join(' · ');
                          const due = dueInfo(t);
                          return (
                            <React.Fragment key={t.id}>
                            {(idx === 0 || list[idx - 1].date !== t.date) && <DayDivider date={t.date} first={idx === 0} />}
                            <div
                              role="button"
                              tabIndex={0}
                              onClick={() => handleTransactionClick(t)}
                              className="border border-slate-200/70 dark:border-white/[0.15] rounded-2xl p-4 space-y-3 cursor-pointer active:scale-[0.99] transition-transform"
                            >
                              <div className="flex items-center gap-3">
                                {billPerson ? (
                                  <PersonAvatar image={billPerson.image} className="w-11 h-11 rounded-xl" />
                                ) : card ? (
                                  <div className="w-11 h-11 rounded-xl flex items-center justify-center text-white shrink-0" style={{ backgroundColor: card.color }}>
                                    <CreditCard size={18} />
                                  </div>
                                ) : (
                                  <div className="w-11 h-11 rounded-xl flex items-center justify-center text-lg shrink-0" style={{ backgroundColor: category?.color || '#9C93BE' }}>
                                    {category?.icon || DEFAULT_CATEGORY_ICON}
                                  </div>
                                )}
                                <div className="flex-1 min-w-0">
                                  <p className="text-[15px] font-medium text-slate-800 dark:text-[#EDEAF9] tracking-tight truncate">{t.description}</p>
                                  <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8] truncate">{meta}</p>
                                </div>
                                <p className={cn("font-heading font-medium tracking-tighter whitespace-nowrap text-base shrink-0", isPay ? "text-rose-400" : "text-emerald-500")}>
                                  {brl(t.amount)}
                                </p>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className={cn("text-[11px] font-medium px-2.5 py-1 rounded-full truncate", due.cls)}>{due.label}</span>
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); handleQuickConfirm(t); }}
                                  className={cn(
                                    "h-9 px-4 rounded-full font-medium text-xs flex items-center gap-1.5 shrink-0 active:scale-95 transition-all",
                                    isPay ? "bg-primary text-white" : "bg-emerald-500 text-white"
                                  )}
                                >
                                  <Check size={14} strokeWidth={2.5} />
                                  {isPay ? 'Marcar pago' : 'Marcar recebido'}
                                </button>
                              </div>
                            </div>
                            </React.Fragment>
                          );
                        })
                      )}
                    </div>
                  );
                })()}
              </div>


              {/* Resumo lateral (só no computador) */}
              <aside className="hidden lg:block lg:col-span-4 lg:h-full lg:min-h-0 lg:overflow-y-auto scroll-quiet lg:pb-20 lg:px-3 lg:-mx-3 lg:pt-1 space-y-3">
                {(() => {
                  const brl = formatBRL;
                  const pay = movimentacoesLists.aPagar;
                  const receive = movimentacoesLists.aReceber;
                  const sum = (list: Transaction[]) => sumMoney(list, t => t.amount);
                  const total = homeIncome + homeExpense;
                  const incomePct = total > 0 ? Math.round((homeIncome / total) * 100) : 50;
                  const listRow = (label: string, hint: string, value: number, count: number, icon: React.ReactNode, iconTone: string, valueTone: string, onClick: () => void, active: boolean) => (
                    <button
                      type="button"
                      onClick={onClick}
                      className={cn(
                        "w-full flex items-center gap-3.5 text-left rounded-2xl px-3.5 py-3 transition-all",
                        active ? "bg-primary/10 ring-1 ring-primary/40" : "hover:bg-slate-50 dark:hover:bg-[#3B3874]"
                      )}
                    >
                      <span className={cn("w-10 h-10 rounded-full flex items-center justify-center shrink-0", iconTone)}>{icon}</span>
                      <span className="flex-1 min-w-0">
                        <span className={cn("block text-sm font-medium", active ? "text-primary" : "text-slate-700 dark:text-[#EDEAF9]")}>{label}</span>
                        <span className="block text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">{count === 0 ? 'Nada pendente' : `${count} ${count === 1 ? hint : hint.replace('item', 'itens').replace('pendente', 'pendentes')}`}</span>
                      </span>
                      <span className={cn("text-base font-heading font-medium tabular-nums shrink-0", valueTone)}>{brl(value)}</span>
                    </button>
                  );
                  return (
                    <>
                      <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] tracking-tight ml-1">{monthLabel(currentDate)}</p>
                      <button
                        type="button"
                        onClick={() => setMovTab('movimentacoes')}
                        className={cn("w-full text-left bg-card rounded-2xl shadow-soft p-5 transition-all hover:shadow-deep", movTab === 'movimentacoes' && "ring-2 ring-primary")}
                      >
                        <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8]">Saldo do mês <span className="opacity-70">· {onlyCompleted ? 'só concluídos' : 'previsto, pago ou não'}</span></p>
                        <p className={cn("text-3xl font-heading font-medium tracking-tighter mt-1 tabular-nums", homeBalance >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500 dark:text-rose-400")}>
                          {homeBalance < 0 ? '-' : ''}{brl(Math.abs(homeBalance))}
                        </p>
                        <div className="mt-4 h-2 rounded-full overflow-hidden flex bg-slate-100 dark:bg-[#46427F]" aria-hidden="true">
                          {total > 0 && <>
                            <div className="h-full bg-emerald-400" style={{ width: `${incomePct}%` }} />
                            <div className="h-full bg-rose-400" style={{ width: `${100 - incomePct}%` }} />
                          </>}
                        </div>
                        <div className="mt-3 grid grid-cols-2 gap-3">
                          <div>
                            <p className="flex items-center gap-1.5 text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]"><span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />Receitas</p>
                            <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">{brl(homeIncome)}</p>
                          </div>
                          <div>
                            <p className="flex items-center gap-1.5 text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]"><span className="w-1.5 h-1.5 rounded-full bg-rose-400" />Despesas</p>
                            <p className="text-sm font-medium text-rose-500 dark:text-rose-400 tabular-nums mt-0.5">{brl(homeExpense)}</p>
                          </div>
                        </div>
                      </button>
                      <div className="bg-card rounded-2xl shadow-soft p-2 space-y-1">
                        {listRow('A pagar', 'item pendente', sum(pay), pay.length, <ArrowUpCircle size={20} />, 'bg-rose-50 dark:bg-rose-500/15 text-rose-500 dark:text-rose-300', 'text-slate-800 dark:text-[#EDE9E3]', () => setMovTab('apagar'), movTab === 'apagar')}
                        {listRow('A receber', 'item pendente', sum(receive), receive.length, <ArrowDownCircle size={20} />, 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-300', 'text-slate-800 dark:text-[#EDE9E3]', () => setMovTab('areceber'), movTab === 'areceber')}
                      </div>
                    </>
                  );
                })()}
              </aside>
              <div className="hidden">
              {Object.entries(groupedTransactions as Record<string, Transaction[]>).map(([date, items], groupIndex) => (
                <div key={date} className="space-y-4">
                  <div className={cn("flex items-center gap-3 ml-2 group", groupIndex > 0 && "md:hidden")}>
                    <div className="w-1.5 h-6 rounded-full bg-primary/20 group-hover:bg-primary transition-colors"></div>
                    <h3 className="text-sm font-medium tracking-tight text-slate-400 dark:text-[#B4B0D8] lowercase first-letter:uppercase">
                      {sortMode !== 'date' || groupMode === 'category' || groupMode === 'person' || activeTab === 'visao-geral' ? date : format(parseISO(date), "EEEE, dd 'de' MMMM", { locale: ptBR })}
                    </h3>
                  </div>
                  <ShadcnCard className="border-none shadow-none md:shadow-soft rounded-2xl overflow-visible md:overflow-hidden py-0 md:py-4 bg-transparent md:bg-white dark:bg-transparent md:dark:bg-[#312E68]">
                    {/* Mobile: card list */}
                    <div className="md:hidden space-y-2">
                      {items.map(t => {
                        const person = people.find(p => p.id === t.payerPayee);
                        const card = cards.find(c => c.id === t.cardId);
                        return (
                          <div key={t.id}>
                            <TransactionItem
                              transaction={t}
                              sharedWith={sharedWithOf(t)}
                              cardName={card?.name}
                              cardColor={card?.color}
                              onClick={() => handleTransactionClick(t)}
                              onQuickConfirm={() => handleQuickConfirm(t)}
                              hideDate={groupMode === 'date'}
                            />
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop: table */}
                    <Table className="hidden md:table">
                      <TableHeader>
                        <TableRow className="hover:bg-transparent border-slate-100 dark:border-[#4C4887]">
                          <TableHead className="w-10 pl-6"></TableHead>
                          <TableHead className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8]">Data</TableHead>
                          <TableHead className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8]">Descrição</TableHead>
                          <TableHead className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8]">Categoria</TableHead>
                          <TableHead className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8]">Pessoa</TableHead>
                          <TableHead className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8]">Status</TableHead>
                          <TableHead className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] text-right pr-6">Valor</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {items.map(t => {
                          const person = people.find(p => p.id === t.payerPayee);
                          const card = cards.find(c => c.id === t.cardId);
                          const isBill = t.id.startsWith('bill-');
                          return (
                            <TableRow
                              key={t.id}
                              onClick={() => handleTransactionClick(t)}
                              className="cursor-pointer border-slate-50 dark:border-[#46427F] hover:bg-slate-50 dark:hover:bg-[#3B3874]"
                            >
                              <TableCell className="pl-6">
                                {t.status === 'actual' ? (
                                  <div className={cn("w-5 h-5 rounded-full flex items-center justify-center", t.type === 'income' ? "text-emerald-500" : "text-rose-400")}>
                                    <CheckCircle2 size={18} strokeWidth={3} />
                                  </div>
                                ) : !isBill && (
                                  <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); handleQuickConfirm(t); }}
                                    title={t.type === 'income' ? 'Marcar como recebido' : 'Marcar como pago'}
                                    className="w-5 h-5 rounded-full border-2 border-slate-200 dark:border-[#57529A] hover:border-primary hover:bg-primary/10 active:scale-90 transition-all flex items-center justify-center text-transparent hover:text-primary"
                                  >
                                    <CheckCircle2 size={14} strokeWidth={3} />
                                  </button>
                                )}
                              </TableCell>
                              <TableCell className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8]">{format(parseISO(t.date), 'dd/MM/yyyy')}</TableCell>
                              <TableCell className="font-normal text-slate-700 dark:text-[#EDEAF9] max-w-xs truncate">
                                <span className="flex items-center gap-2">
                                  {t.description}
                                  {card && <Badge variant="outline" className="rounded-md text-[9px] border-none px-2 h-4 bg-indigo-50 dark:bg-indigo-500/10 text-indigo-500 dark:text-indigo-400 font-medium shrink-0">{card.name}</Badge>}
                                </span>
                              </TableCell>
                              <TableCell className="text-xs font-normal text-slate-500 dark:text-[#C0BCE2]">{t.category}</TableCell>
                              <TableCell className="text-xs font-normal text-slate-500 dark:text-[#C0BCE2]">{person?.name || '—'}</TableCell>
                              <TableCell>
                                <Badge variant="outline" className={cn(
                                  "rounded-md text-[9px] border-none px-2 h-5 font-medium",
                                  t.status === 'actual' ? "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "bg-slate-100 dark:bg-[#46427F] text-slate-400 dark:text-[#B4B0D8]"
                                )}>
                                  {t.status === 'actual' ? 'Confirmado' : 'Planejado'}
                                </Badge>
                              </TableCell>
                              <TableCell className={cn(
                                "text-right font-bold font-heading tracking-tight pr-6",
                                t.type === 'income' ? "text-emerald-500" : "text-rose-400"
                              )}>
                                R$ {formatMoney(t.amount)}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </ShadcnCard>
                </div>
              ))}
              </div>

              {floatingMonthPicker}
            </motion.div>
          )}

          {activeTab === 'cartoes' && (
            <motion.div 
              key="cartoes-list"
              initial={{ opacity: 0, x: 6 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12, ease: 'easeOut' }}
              className="space-y-6 pb-32 lg:flex lg:flex-col lg:h-[calc(100dvh-4rem)] lg:overflow-hidden lg:pb-0 lg:space-y-4 lg:-mx-3 lg:px-3"
            >
              {!showCardForm && floatingMonthPicker}
              <div className="space-y-5">
                {mobileTopHeader}
                {!showCardForm && (
                  <>
                    <h1 className="text-4xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]"><span className="md:hidden">Carteira</span><span className="hidden md:inline">Cartões</span></h1>
                    {walletSwitch}
                  </>
                )}
                {!showCardForm && cards.length > 0 && (
                  <SearchBar value={cardSearchQuery} onChange={setCardSearchQuery} placeholder="Buscar compra ou valor" className="lg:hidden" />
                )}
              </div>

              <div className="space-y-6 lg:space-y-0 lg:flex-1 lg:min-h-0 lg:overflow-hidden">
                {showCardForm ? (
                  <div className="space-y-4 lg:max-w-xl lg:h-full lg:overflow-y-auto scroll-quiet lg:pb-8">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => { setShowCardForm(false); setEditingCard(null); }}
                        className="w-11 h-11 rounded-full border border-slate-200/70 dark:border-white/[0.15] flex items-center justify-center text-slate-600 dark:text-[#D8D5F2] shrink-0"
                      >
                        <ChevronLeft size={20} />
                      </button>
                      <h1 className="text-2xl font-heading font-normal text-slate-800 dark:text-[#EDE9E3] tracking-tighter truncate">
                        {editingCard ? 'Editar cartão' : 'Novo cartão'}
                      </h1>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Nome do cartão</Label>
                        <Input
                          placeholder="Ex: Nubank"
                          className="h-11 rounded-xl border-none bg-slate-50 dark:bg-[#3B3874] font-normal text-sm shadow-sm"
                          value={newCardName || ''}
                          onChange={(e) => setNewCardName(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Limite</Label>
                        <Input
                          placeholder="0,00"
                          className="h-11 rounded-xl border-none bg-slate-50 dark:bg-[#3B3874] font-medium text-sm px-4 shadow-sm"
                          inputMode="decimal"
                          value={limitInput || ''}
                          onChange={(e) => setLimitInput(maskCurrency(e.target.value))}
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Fechamento</Label>
                        <Input
                          type="number"
                          placeholder="1"
                          className="h-11 rounded-xl border-none bg-slate-50 dark:bg-[#3B3874] font-normal text-sm shadow-sm"
                          value={newCardClosingDay || ''}
                          onChange={(e) => setNewCardClosingDay(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Vencimento</Label>
                        <Input
                          type="number"
                          placeholder="10"
                          className="h-11 rounded-xl border-none bg-slate-50 dark:bg-[#3B3874] font-normal text-sm shadow-sm"
                          value={newCardDueDay || ''}
                          onChange={(e) => setNewCardDueDay(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Visual do cartão</Label>
                      <div
                        className="rounded-2xl h-24 shadow-sm flex items-end p-4 transition-colors duration-300 relative overflow-hidden"
                        style={{ backgroundColor: newCardColor }}
                      >
                        <svg className="absolute -right-2 top-3 w-24 h-12 opacity-25" viewBox="0 0 100 50" fill="none">
                          <path d="M0 25 Q 12.5 8 25 25 T 50 25 T 75 25 T 100 25" stroke="white" strokeWidth="5" strokeLinecap="round" />
                        </svg>
                        <span className="text-white font-medium text-sm drop-shadow-sm truncate relative z-10">{newCardName || 'Novo cartão'}</span>
                      </div>
                      <div className="grid grid-cols-6 gap-2 bg-slate-50 dark:bg-[#3B3874] p-3 rounded-2xl shadow-sm">
                        {CARD_COLOR_PRESETS.map(color => (
                          <button
                            key={color}
                            type="button"
                            onClick={() => setNewCardColor(color)}
                            className={cn(
                              "aspect-square rounded-xl transition-all relative flex items-center justify-center",
                              newCardColor === color ? "ring-2 ring-offset-2 ring-primary scale-105" : "hover:scale-105 opacity-80 hover:opacity-100"
                            )}
                            style={{ backgroundColor: color }}
                          >
                            {newCardColor === color && <CheckCircle2 size={14} className="text-white drop-shadow" strokeWidth={3} />}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => colorInputRef.current?.click()}
                          className={cn(
                            "aspect-square rounded-xl border-2 border-dashed flex items-center justify-center transition-all",
                            !CARD_COLOR_PRESETS.includes(newCardColor) ? "border-primary text-primary ring-2 ring-offset-2 ring-primary" : "border-slate-200 dark:border-[#57529A] text-slate-400 dark:text-[#B4B0D8] hover:border-primary hover:text-primary"
                          )}
                          style={{ backgroundColor: !CARD_COLOR_PRESETS.includes(newCardColor) ? newCardColor : undefined }}
                        >
                          <Palette size={14} className={cn(!CARD_COLOR_PRESETS.includes(newCardColor) && "text-white")} />
                        </button>
                        <input type="color" ref={colorInputRef} className="sr-only" value={newCardColor} onChange={(e) => setNewCardColor(e.target.value)} />
                      </div>
                    </div>
                    <button onClick={handleAddCard} disabled={isSubmittingCard} className="w-full h-12 rounded-full font-medium bg-primary text-white hover:bg-primary/90 active:scale-95 transition-all disabled:opacity-60">
                      {editingCard ? 'Salvar alterações' : 'Adicionar cartão'}
                    </button>
                    {editingCard && (
                      <button
                        type="button"
                        onClick={() => setCardToDelete(editingCard)}
                        className="w-full h-12 rounded-full font-medium bg-rose-50 dark:bg-rose-500/10 text-rose-500 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-500/20 flex items-center justify-center gap-2 transition-colors"
                      >
                        <Trash2 size={16} strokeWidth={2.5} />
                        Excluir cartão
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-6 lg:space-y-0 lg:grid lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-10 lg:items-stretch lg:h-full lg:grid-rows-[minmax(0,1fr)]">
                  <div className="space-y-6 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:scrollbar-hide lg:p-2.5">
                    <div
                      ref={cardsCarouselRef}
                      onScroll={handleCardsCarouselScroll}
                      {...carouselDrag}
                      className="flex gap-4 overflow-x-auto snap-x snap-mandatory scrollbar-hide -mx-6 px-6 pt-1 pb-10 -mb-8 cursor-grab lg:flex-col lg:overflow-visible lg:snap-none lg:mx-0 lg:px-0 lg:pt-0 lg:pb-0 lg:mb-0 lg:cursor-default"
                    >
                      {cards.map(card => (
                        <div key={card.id} className={cn("w-[280px] shrink-0 snap-center lg:w-full rounded-2xl transition-shadow", (selectedCard || cards[0]?.id) === card.id && "lg:ring-2 lg:ring-primary lg:ring-offset-4 lg:ring-offset-[#F6F4FD] dark:lg:ring-offset-[#252257]")}>
                          <div
                            onClick={() => setSelectedCard(card.id)}
                            role="button"
                            tabIndex={0}
                            className="rounded-2xl h-44 lg:h-32 p-5 lg:p-4 relative overflow-hidden flex flex-col justify-between shadow-bubbly cursor-pointer active:scale-[0.98] transition-transform"
                            style={{ backgroundColor: card.color }}
                          >
                            <svg className="absolute -right-3 top-10 w-40 h-16 opacity-20" viewBox="0 0 160 60" fill="none">
                              <path d="M0 30 Q 20 10 40 30 T 80 30 T 120 30 T 160 30" stroke="white" strokeWidth="6" strokeLinecap="round" />
                            </svg>
                            <div className="flex items-center justify-between relative z-10">
                              <span className="text-white font-medium text-sm drop-shadow-sm">{card.name}</span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEditingCard(card);
                                  setNewCardName(card.name);
                                  setLimitInput(maskCurrency(String(card.limit * 100)));
                                  setNewCardClosingDay(String(card.closingDay));
                                  setNewCardDueDay(String(card.dueDay));
                                  setNewCardColor(card.color);
                                  setShowCardForm(true);
                                }}
                                className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center text-white shrink-0"
                                aria-label="Editar cartão"
                              >
                                <Pencil size={14} strokeWidth={2.5} />
                              </button>
                            </div>
                            <div className="relative z-10 space-y-2">
                              <p className="text-white/90 font-mono text-lg tracking-widest lg:hidden">•••• •••• •••• ••••</p>
                              <div className="flex items-center justify-between">
                                <span className="text-white/70 text-[10px] tracking-wider">Limite</span>
                                <span className="text-white text-xs font-medium">{formatBRL(card.limit)}</span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-white/70 text-[10px] tracking-wider">Vencimento</span>
                                <span className="text-white text-xs font-medium">{card.dueDay ? `Dia ${card.dueDay}` : '—'}</span>
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                      <div className="w-[280px] shrink-0 snap-center lg:w-full">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCard(null);
                            setNewCardName('');
                            setLimitInput('0,00');
                            setNewCardClosingDay('');
                            setNewCardDueDay('');
                            setNewCardColor('#8A7FF5');
                            setShowCardForm(true);
                          }}
                          className="w-full h-44 lg:h-24 rounded-2xl border-2 border-dashed border-slate-200 dark:border-[#57529A] flex flex-col items-center justify-center gap-2 text-slate-400 dark:text-[#B4B0D8] hover:border-primary hover:text-primary transition-all"
                        >
                          <div className="w-11 h-11 rounded-full bg-slate-100 dark:bg-[#46427F] flex items-center justify-center">
                            <Plus size={20} strokeWidth={2.5} />
                          </div>
                          <span className="text-sm font-medium">Adicionar cartão</span>
                        </button>
                      </div>
                    </div>

                    {cards.length > 1 && (
                      <div className="flex items-center justify-center gap-1.5 -mt-3 lg:hidden">
                        {cards.map(card => (
                          <div
                            key={card.id}
                            className={cn(
                              "h-1.5 rounded-full transition-all",
                              (selectedCard || cards[0].id) === card.id ? "w-5 bg-primary" : "w-1.5 bg-slate-200 dark:bg-[#57529A]"
                            )}
                          />
                        ))}
                      </div>
                    )}

                  </div>
                  <div className="space-y-6 min-w-0 lg:h-full lg:min-h-0 lg:overflow-y-auto scroll-quiet lg:pb-20 lg:px-3 lg:-mx-3 lg:pt-1">
                    {cards.length > 0 && (() => {
                      const activeCard = cards.find(c => c.id === selectedCard) || cards[0];
                      const selectedMonthKey = format(selectedBillDate, 'yyyy-MM');
                      const billTotal = Math.max(0, round2(sumMoney(cardBillItems.filter(t => !isPrepaidPurchase(t)), t => billAmount(t))));
                      const prepaidItems = cardBillItems.filter(isPrepaidPurchase);
                      const prepaidTotal = round2(sumMoney(prepaidItems, t => t.amount));
                      const billPaid = isCardBillPaid(activeCard.id, selectedBillDate);
                      return (
                        <>
                          <div className="space-y-3">
                            <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] ml-2 tracking-widest">Evolução da fatura</p>
                            <div className="bg-card rounded-2xl shadow-soft p-5 pb-2 overflow-hidden">
                              <div ref={billChartScrollRef} className="overflow-x-auto scrollbar-hide" style={{ scrollBehavior: 'smooth' }}>
                                <ComposedChart key={`${activeCard.id}-${cardBillHistory.length}`} width={cardBillHistory.length * CHART_BAR_WIDTH} height={130} data={cardBillHistory}>
                                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fontWeight: 500, fill: '#9C93BE' }} />
                                  <Bar
                                    dataKey="amount"
                                    radius={[8, 8, 8, 8]}
                                    cursor="pointer"
                                    onClick={(data: any) => setCurrentDate(parseISO(`${data.monthKey}-01`))}
                                  >
                                    {cardBillHistory.map(entry => (
                                      <Cell key={entry.monthKey} fill={activeCard.color} fillOpacity={entry.monthKey === selectedMonthKey ? 1 : 0.25} />
                                    ))}
                                  </Bar>
                                </ComposedChart>
                              </div>
                            </div>
                          </div>

                          <div className="space-y-3" id="fatura-detalhes">
                            {(() => {
                              const startPay = () => {
                                const bill = computeCardBill(activeCard, selectedBillDate, true);
                                setConfirmingTransaction(bill);
                                setConfirmAmount(bill.amount);
                                setConfirmDate(format(new Date(), 'yyyy-MM-dd'));
                              };
                              const brl = formatBRL;
                              const paidAmount = sumMoney(transactions
                                .filter(t => isBillPaymentRow(t) && t.status === 'actual' && t.cardId === activeCard.id && format(parseISO(t.date), 'yyyy-MM') === selectedMonthKey)
                                , t => t.amount);
                              const diff = round2(paidAmount - billTotal);
                              // Pagamentos da fatura entram na lista, no dia em que foram feitos (data do pagamento, não do mês de referência).
                              const billPayments = transactions
                                .filter(t => isBillPaymentRow(t) && t.status === 'actual' && t.cardId === activeCard.id && format(parseISO(t.date), 'yyyy-MM') === selectedMonthKey)
                                .map(t => ({ ...t, date: t.actualDate || t.date }));
                              const partialPaid = sumMoney(transactions
                                .filter(t => isPartialBillPayment(t) && t.status === 'actual' && t.cardId === activeCard.id && format(parseISO(t.date), 'yyyy-MM') === selectedMonthKey)
                                , t => t.amount);
                              // Compras divididas: o toggle só aparece quando a fatura do mês tem alguma.
                              const hasSplit = cardBillItems.some(t => othersShareOf(t) > 0.004);
                              const onlyMine = hasSplit && cardOnlyMine;
                              const myTotal = Math.max(0, round2(sumMoney(cardBillItems.filter(t => !isPrepaidPurchase(t)), t => myBillAmount(t))));
                              const shownAmount = (t: Transaction) => (onlyMine ? Math.max(0, t.amount - othersShareOf(t)) : t.amount);
                              const visibleItems = [...cardBillItems, ...(onlyMine ? [] : billPayments)]
                                .filter(t => isBillPaymentRow(t) || !onlyMine || isCardRefund(t) || shownAmount(t) > 0.004)
                                .filter(t => matchesQuery(cardSearchQuery, t.description, t.category, t.amount))
                                .sort((a, b) => {
                                  if (cardSortBy === 'amount') {
                                    const diff = shownAmount(a) - shownAmount(b);
                                    return diff !== 0 ? (cardSortDir === 'asc' ? diff : -diff) : compareByPurchaseDesc(a, b);
                                  }
                                  const diff = compareByPurchaseDesc(a, b);
                                  return cardSortDir === 'asc' ? -diff : diff;
                                });
                              const openItems = visibleItems.filter(t => !isPrepaidPurchase(t));
                              const prepaidVisible = visibleItems.filter(isPrepaidPurchase);
                              const renderBillItems = (list: Transaction[], prepaid: boolean) => (
                                <div className="space-y-2">
                                  {list.map((t, idx) => {
                                    // Pequena divisão onde um dia termina e outro começa (só na ordem por data).
                                    const day = purchaseDateOf(t);
                                    const showDay = cardSortBy === 'date' && (idx === 0 || purchaseDateOf(list[idx - 1]) !== day);
                                    return (
                                      <React.Fragment key={t.id}>
                                        {showDay && (
                                          <div className={cn("flex items-center gap-3 px-2", idx > 0 && "pt-3")}>
                                            <span className="text-[11px] font-medium text-slate-400 dark:text-[#B4B0D8] inline-block first-letter:uppercase whitespace-nowrap">
                                              {format(parseISO(day), "EEE, dd 'de' MMM", { locale: ptBR })}
                                            </span>
                                            <span className="h-px flex-1 bg-slate-200/70 dark:bg-white/10" />
                                          </div>
                                        )}
                                        <div className={cn(prepaid && "opacity-70")}>
                                          {isBillPaymentRow(t) ? (
                                            // Pagamento da fatura: aparece como um abatimento (verde, com "−"), igual ao estorno.
                                            <TransactionItem
                                              transaction={{ ...t, type: 'card_purchase', category: REFUND_CATEGORY, description: isPartialBillPayment(t) ? 'Pagamento parcial' : 'Pagamento final' }}
                                              onClick={() => { const orig = transactions.find(x => x.id === t.id); if (orig) handleTransactionClick(orig); }}
                                              hideStatus
                                              categoryIcon="💸"
                                              selection={selectMode ? { checked: selectedTxIds.includes(t.id), disabled: !isSelectable(t), onToggle: () => toggleSelected(t.id) } : undefined}
                                              onLongPress={() => startSelectWith(t)}
                                            />
                                          ) : (
                                          <TransactionItem
                                            transaction={onlyMine ? { ...t, amount: shownAmount(t) } : t}
                                            onClick={() => handleTransactionClick(t)}
                                            hideStatus
                                            sharedWith={sharedWithOf(t)}
                                            categoryIcon={isCardRefund(t) ? '↩️' : (categories.find(c => c.name === t.category)?.icon || DEFAULT_CATEGORY_ICON)}
                                            selection={selectMode ? { checked: selectedTxIds.includes(t.id), disabled: !isSelectable(t), onToggle: () => toggleSelected(t.id) } : undefined}
                                            onLongPress={() => startSelectWith(t)}
                                            statusBadge={prepaid ? { label: t.actualDate ? `Paga em ${format(parseISO(t.actualDate), 'dd/MM')}` : 'Paga antecipada', tone: 'done' } : undefined}
                                          />
                                          )}
                                        </div>
                                      </React.Fragment>
                                    );
                                  })}
                                </div>
                              );
                              return (
                                <>
                                  <div className="flex flex-wrap items-center justify-between ml-2 gap-x-3 gap-y-2">
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                                      <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] tracking-widest shrink-0">
                                        Fatura de {format(selectedBillDate, "MMMM", { locale: ptBR })}
                                      </p>
                                      <span className={cn(
                                        "flex items-center gap-1.5 text-[11px] font-medium pl-2.5 pr-3 py-1.5 rounded-full shrink-0",
                                        billPaid
                                          ? "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                                          : "bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400"
                                      )}>
                                        <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", billPaid ? "bg-emerald-500" : "bg-amber-500")} />
                                        {billPaid ? 'Paga' : 'Em aberto'}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                      <button
                                        type="button"
                                        onClick={openRefund}
                                        title="Registrar um estorno: abate o valor da fatura"
                                        className="h-9 px-3.5 rounded-full bg-white dark:bg-[#312E68] border border-slate-200/70 dark:border-white/[0.15] text-slate-600 dark:text-[#D8D5F2] hover:border-primary hover:text-primary font-medium text-xs active:scale-95 transition-all flex items-center gap-1.5"
                                      >
                                        <Undo2 size={13} strokeWidth={2.5} /> Estorno
                                      </button>
                                      {!billPaid && cardBillItems.some(t => !isPrepaidPurchase(t)) && (
                                        <button
                                          type="button"
                                          onClick={startPay}
                                          className="h-9 px-5 rounded-full bg-primary text-white font-medium text-xs active:scale-95 transition-all shrink-0"
                                        >
                                          Pagar fatura
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                  <div className="ml-2">
                                    <p className="text-2xl font-heading font-medium tracking-tighter text-slate-800 dark:text-[#EDE9E3]">
                                      {brl(onlyMine ? myTotal : (billPaid && paidAmount > 0 ? paidAmount : (partialPaid > 0.004 ? Math.max(0, round2(billTotal - partialPaid)) : billTotal)))}
                                    </p>
                                    {!onlyMine && !billPaid && partialPaid > 0.004 && (
                                      <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] mt-0.5">
                                        em aberto · total da fatura {brl(billTotal)} · <span className="text-emerald-600 dark:text-emerald-400">{brl(partialPaid)} já pagos</span>
                                      </p>
                                    )}
                                    {onlyMine && (
                                      <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] mt-0.5">
                                        Só a sua parte · fatura completa: {brl(billTotal)}
                                      </p>
                                    )}
                                    {prepaidTotal > 0.004 && (
                                      <p className="text-[11px] font-normal text-emerald-600 dark:text-emerald-400 mt-0.5">
                                        {brl(prepaidTotal)} já {prepaidItems.length === 1 ? 'pago' : 'pagos'} antecipadamente (fora do valor a pagar)
                                      </p>
                                    )}
                                    {!onlyMine && billPaid && paidAmount > 0 && (
                                      <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] mt-0.5">
                                        Valor pago · compras registradas: {brl(billTotal)}
                                      </p>
                                    )}
                                    {!onlyMine && billPaid && diff > 0.005 && (
                                      <p className="text-xs font-normal text-amber-600 dark:text-amber-400 mt-1.5 leading-relaxed">
                                        {brl(diff)} a mais que as compras registradas: são gastos que não foram informados no aplicativo.
                                      </p>
                                    )}
                                    {!onlyMine && billPaid && diff < -0.005 && (
                                      <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8] mt-1.5 leading-relaxed">
                                        Pago {brl(-diff)} a menos que a soma das compras registradas.
                                      </p>
                                    )}
                                  </div>
                                  {(cardBillItems.length > 0 || billPayments.length > 0) && (
                                    <div className="flex items-center gap-2">
                                      <SearchBar value={cardSearchQuery} onChange={setCardSearchQuery} placeholder="Buscar compra ou valor" className="hidden lg:block lg:w-72" />
                                      {hasSplit && (
                                        <div className="flex items-center gap-2 ml-2 min-w-0" title="Tira a parte que outras pessoas dividiram com você">
                                          <ToggleSwitch small label="Mostrar somente meus gastos" checked={cardOnlyMine} onChange={setCardOnlyMine} />
                                          <span className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] truncate">Mostrar somente meus gastos</span>
                                        </div>
                                      )}
                                      <div className="flex items-center gap-1 ml-auto shrink-0">
                                        <SortMenu by={cardSortBy} dir={cardSortDir} dateLabel="Data" onChange={(by, dir) => { setCardSortBy(by); setCardSortDir(dir); }} />
                                        <SelectToggle active={selectMode} onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))} />
                                      </div>
                                    </div>
                                  )}
                                  {cardBillItems.length === 0 && billPayments.length === 0 ? (
                                    <div className="bg-card rounded-2xl shadow-soft p-8 text-center">
                                      <p className="text-sm font-normal text-slate-300 dark:text-[#9C98C8]">Nenhuma compra nesta fatura.</p>
                                    </div>
                                  ) : visibleItems.length === 0 ? (
                                    <div className="bg-card rounded-2xl shadow-soft p-8 text-center">
                                      <p className="text-sm font-normal text-slate-300 dark:text-[#9C98C8]">Nenhuma compra encontrada.</p>
                                    </div>
                                  ) : (
                                    <>
                                      {openItems.length > 0 && renderBillItems(openItems, false)}
                                      {prepaidVisible.length > 0 && (
                                        <div className="space-y-3 pt-2">
                                          <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] tracking-widest ml-2">
                                            Pagas antecipadamente · {prepaidVisible.length} {prepaidVisible.length === 1 ? 'item' : 'itens'} (fora do valor a pagar)
                                          </p>
                                          {renderBillItems(prepaidVisible, true)}
                                        </div>
                                      )}
                                    </>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                        </>
                      );
                    })()}
                  </div>
                  </div>
                )}
              </div>

              <div className="hidden">
              <div className="flex items-center gap-2 w-full overflow-hidden px-1">
                <div className="flex gap-2.5 items-center overflow-x-auto pb-2 pt-1 scrollbar-hide flex-1 relative fade-edge-x px-4 -mx-4">
                  <button
                    onClick={() => setSelectedCard(null)}
                    className={cn(
                      "px-5 py-2.5 rounded-full text-xs font-medium whitespace-nowrap transition-all shrink-0",
                      !selectedCard ? "bg-primary text-white scale-105" : "bg-card text-slate-400 dark:text-[#B4B0D8] hover:bg-slate-50 dark:hover:bg-[#3B3874] shadow-soft"
                    )}
                  >
                    Meus Cartões
                  </button>
                  {cards.map(card => (
                    <button
                      key={card.id}
                      onClick={() => setSelectedCard(card.id)}
                      className={cn(
                        "px-5 py-2.5 rounded-full text-xs font-medium whitespace-nowrap transition-all shrink-0",
                        selectedCard === card.id ? "text-white scale-105" : "bg-card text-slate-400 dark:text-[#B4B0D8] hover:bg-slate-50 dark:hover:bg-[#3B3874] shadow-soft"
                      )}
                      style={{ 
                        backgroundColor: selectedCard === card.id ? card.color : undefined,
                        boxShadow: selectedCard === card.id ? `0 10px 15px -3px ${card.color}40` : undefined
                      }}
                    >
                      {card.name}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2 pl-2 shrink-0 border-l border-slate-100/50 dark:border-[#4C4887]/50">
                  <Popover>
                    <PopoverTrigger render={
                      <Button variant="outline" className="h-10 w-10 p-0 border-none bg-slate-100/50 dark:bg-[#46427F]/50 hover:bg-slate-100 dark:hover:bg-[#46427F] rounded-xl transition-all active:scale-95">
                        <ArrowUpDown size={16} strokeWidth={3} className="text-primary" />
                      </Button>
                    } />
                    <PopoverContent className="w-64 p-5 rounded-2xl border-none shadow-deep bg-white dark:bg-[#312E68] z-50">
                      <div className="space-y-3">
                        <Label className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Ordenamento</Label>
                        <div className="flex flex-col gap-2">
                          <button 
                            onClick={() => setSortMode('date')}
                            className={cn(
                              "w-full py-3.5 px-4 rounded-xl text-xs font-normal text-left transition-all",
                              sortMode === 'date' ? "bg-primary/10 text-primary" : "text-slate-600 dark:text-[#D8D5F2] hover:bg-slate-50 dark:hover:bg-[#3B3874]"
                            )}
                          >
                            Por data (mais antigos primeiro)
                          </button>
                          <button 
                            onClick={() => setSortMode('min')}
                            className={cn(
                              "w-full py-3.5 px-4 rounded-xl text-xs font-normal text-left transition-all",
                              sortMode === 'min' ? "bg-primary/10 text-primary" : "text-slate-600 dark:text-[#D8D5F2] hover:bg-slate-50 dark:hover:bg-[#3B3874]"
                            )}
                          >
                            Menor valor
                          </button>
                          <button 
                            onClick={() => setSortMode('max')}
                            className={cn(
                              "w-full py-3.5 px-4 rounded-xl text-xs font-normal text-left transition-all",
                              sortMode === 'max' ? "bg-primary/10 text-primary" : "text-slate-600 dark:text-[#D8D5F2] hover:bg-slate-50 dark:hover:bg-[#3B3874]"
                            )}
                          >
                            Maior valor
                          </button>
                        </div>
                      </div>
                    </PopoverContent>
                  </Popover>
                </div>
              </div>

              {Object.entries(groupedTransactions as Record<string, Transaction[]>).map(([date, items], groupIndex) => (
                <div key={date} className="space-y-3">
                  <h3 className={cn("text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-2", groupIndex > 0 && "md:hidden")}>
                    {sortMode !== 'date' || groupMode === 'category' || groupMode === 'person' ? date : format(parseISO(date), "dd 'de' MMMM", { locale: ptBR })}
                  </h3>
                  <ShadcnCard className="border-none shadow-none md:shadow-sm rounded-2xl overflow-visible md:overflow-hidden py-0 md:py-4 bg-transparent md:bg-card">
                    {/* Mobile: card list */}
                    <div className="md:hidden space-y-2">
                      {items.map(t => {
                        const person = people.find(p => p.id === t.payerPayee);
                        const card = cards.find(c => c.id === t.cardId);
                        return (
                          <div key={t.id}>
                            <TransactionItem
                              transaction={t}
                              sharedWith={sharedWithOf(t)}
                              cardName={card?.name}
                              cardColor={card?.color}
                              onClick={() => handleTransactionClick(t)}
                              onQuickConfirm={() => handleQuickConfirm(t)}
                              hideDate={groupMode === 'date'}
                            />
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop: table */}
                    <Table className="hidden md:table">
                      <TableHeader>
                        <TableRow className="hover:bg-transparent border-slate-100 dark:border-[#4C4887]">
                          <TableHead className="w-10 pl-6"></TableHead>
                          <TableHead className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8]">Data</TableHead>
                          <TableHead className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8]">Descrição</TableHead>
                          <TableHead className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8]">Categoria</TableHead>
                          <TableHead className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8]">Cartão</TableHead>
                          <TableHead className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8]">Pessoa</TableHead>
                          <TableHead className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] text-right pr-6">Valor</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {items.map(t => {
                          const person = people.find(p => p.id === t.payerPayee);
                          const card = cards.find(c => c.id === t.cardId);
                          return (
                            <TableRow
                              key={t.id}
                              onClick={() => handleTransactionClick(t)}
                              className="cursor-pointer border-slate-50 dark:border-[#46427F] hover:bg-slate-50 dark:hover:bg-[#3B3874]"
                            >
                              <TableCell className="pl-6">
                                {t.status === 'actual' ? (
                                  <div className="w-5 h-5 rounded-full flex items-center justify-center text-rose-400">
                                    <CheckCircle2 size={18} strokeWidth={3} />
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); handleQuickConfirm(t); }}
                                    title="Marcar como pago"
                                    className="w-5 h-5 rounded-full border-2 border-slate-200 dark:border-[#57529A] hover:border-primary hover:bg-primary/10 active:scale-90 transition-all flex items-center justify-center text-transparent hover:text-primary"
                                  >
                                    <CheckCircle2 size={14} strokeWidth={3} />
                                  </button>
                                )}
                              </TableCell>
                              <TableCell className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8]">{format(parseISO(t.date), 'dd/MM/yyyy')}</TableCell>
                              <TableCell className="font-normal text-slate-700 dark:text-[#EDEAF9] max-w-xs truncate">{t.description}</TableCell>
                              <TableCell className="text-xs font-normal text-slate-500 dark:text-[#C0BCE2]">{t.category}</TableCell>
                              <TableCell className="text-xs font-normal text-slate-500 dark:text-[#C0BCE2]">
                                {card && (
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: card.color }} />
                                    {card.name}
                                  </span>
                                )}
                              </TableCell>
                              <TableCell className="text-xs font-normal text-slate-500 dark:text-[#C0BCE2]">{person?.name || '—'}</TableCell>
                              <TableCell className="text-right font-bold font-heading tracking-tight text-rose-400 pr-6">
                                R$ {formatMoney(t.amount)}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </ShadcnCard>
                </div>
              ))}
              </div>
            </motion.div>
          )}

          {activeTab === 'poupanca' && (
            <motion.div
              key="poupanca"
              initial={{ opacity: 0, x: 6 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12, ease: 'easeOut' }}
              className="space-y-6 pb-32 lg:pb-14"
            >
              {floatingMonthPicker}
              <div className="space-y-5">
                {mobileTopHeader}
                <h1 className="text-4xl lg:text-3xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]"><span className="md:hidden">Carteira</span><span className="hidden md:inline">Poupança</span></h1>
                {walletSwitch}
              </div>
              <SavingsView
                entries={savingsEntries}
                banks={savingsBanks}
                banksReady={savingsMode === 'table' && banksReady}
                pockets={savingsPockets}
                pocketsReady={savingsMode === 'table' && banksReady && pocketsReady}
                month={currentDate}
                onMonthChange={setCurrentDate}
                onNew={(kind, bankId, pocketId) => openSavings({ kind, bankId, pocketId })}
                onEdit={(e) => openSavings({ entry: e })}
                onNewBank={() => openBank()}
                onEditBank={(b) => openBank(b)}
                onNewPocket={(bankId) => openPocket({ bankId })}
                onEditPocket={(p) => openPocket({ pocket: p })}
              />
            </motion.div>
          )}

          {activeTab === 'pessoas' && (
            <motion.div
              key="pessoas-list"
              initial={{ opacity: 0, x: 6 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12, ease: 'easeOut' }}
              className="space-y-6 pb-32 lg:flex lg:flex-col lg:h-[calc(100dvh-4rem)] lg:overflow-hidden lg:pb-0 lg:space-y-4 lg:-mx-3 lg:px-3"
            >
              {!showPersonForm && floatingMonthPicker}
              <div className="space-y-5">
                {mobileTopHeader}
                {!showPersonForm && (
                  <h1 className="text-4xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Pessoas</h1>
                )}
                {!showPersonForm && sortedPeople.length > 0 && (
                  <SearchBar value={personSearchQuery} onChange={setPersonSearchQuery} placeholder="Buscar lançamentos com a pessoa" className="lg:hidden" />
                )}
              </div>

              <div className="space-y-6 lg:space-y-0 lg:flex-1 lg:min-h-0 lg:overflow-hidden">
                {showPersonForm ? (
                  <div className="space-y-4 lg:max-w-xl lg:h-full lg:overflow-y-auto scroll-quiet lg:pb-8">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => { setShowPersonForm(false); handleCancelEditPerson(); }}
                        className="w-11 h-11 rounded-full border border-slate-200/70 dark:border-white/[0.15] flex items-center justify-center text-slate-600 dark:text-[#D8D5F2] shrink-0"
                      >
                        <ChevronLeft size={20} />
                      </button>
                      <h1 className="text-2xl font-heading font-normal text-slate-800 dark:text-[#EDE9E3] tracking-tighter truncate">
                        {editingPerson ? 'Editar pessoa' : 'Nova pessoa'}
                      </h1>
                    </div>
{personFormFields}
                                        <button
                      onClick={async () => { await handleAddPerson(); setShowPersonForm(false); }}
                      className={cn("w-full h-12 rounded-full font-medium bg-primary text-white hover:bg-primary/90 active:scale-95 transition-all", !editingPerson && personMode === 'ask' && "hidden")}
                    >
                      {editingPerson ? 'Salvar alterações' : 'Adicionar pessoa'}
                    </button>
                    {editingPerson && (
                      <button
                        type="button"
                        onClick={() => setPersonToDelete(editingPerson)}
                        className="w-full h-12 rounded-full font-medium bg-rose-50 dark:bg-rose-500/10 text-rose-500 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-500/20 flex items-center justify-center gap-2 transition-colors"
                      >
                        <Trash2 size={16} strokeWidth={2.5} />
                        Excluir pessoa
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-6 lg:space-y-0 lg:grid lg:grid-cols-[280px_minmax(0,1fr)] lg:gap-8 lg:items-stretch lg:h-full lg:grid-rows-[minmax(0,1fr)]">
                  <div className="space-y-6 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:scrollbar-hide lg:p-2.5">
                    <div
                      ref={peopleCarouselRef}
                      onScroll={handlePeopleCarouselScroll}
                      {...carouselDrag}
                      className="flex gap-4 overflow-x-auto snap-x snap-mandatory scrollbar-hide -mx-6 px-6 pt-1 pb-10 -mb-8 cursor-grab lg:flex lg:flex-col lg:gap-1.5 lg:overflow-visible lg:snap-none lg:mx-0 lg:px-0 lg:pt-0 lg:pb-0 lg:mb-0 lg:cursor-default"
                    >
                      {sortedPeople.map(person => {
                        const monthCharges = getPersonMonthlyCharges(person.id, selectedChargeDate);
                        return (
                          <div key={person.id} className="w-[210px] shrink-0 snap-center lg:w-auto rounded-2xl">
                            {/* Desktop: linha compacta (foto, nome, saldo do mês) */}
                            {(() => {
                              const selected = (sortedPeople.some(p => p.id === selectedPersonId) ? selectedPersonId : sortedPeople[0]?.id) === person.id;
                              const firstName = person.name.split(' ')[0];
                              return (
                                <div
                                  onClick={() => setSelectedPersonId(person.id)}
                                  role="button"
                                  tabIndex={0}
                                  className={cn(
                                    "relative hidden lg:flex items-center gap-3 rounded-2xl px-3 py-2 cursor-pointer group transition-all",
                                    selected ? "bg-primary/10 ring-1 ring-primary/40" : "bg-card shadow-soft hover:bg-slate-50 dark:hover:bg-[#3B3874]"
                                  )}
                                >
                                  <span className="shrink-0 flex rounded-full p-[2px] leading-none" style={{ backgroundColor: getPersonColor(person) }}>
                                    <PersonAvatar image={person.image} className="w-9 h-9 rounded-full border-2 border-white dark:border-[#312E68]" />
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <p className={cn("text-sm truncate flex items-center gap-1.5", selected ? "font-medium text-primary" : "font-medium text-slate-700 dark:text-[#EDEAF9]")}>
                                      <span className="truncate">{person.name}</span>
                                      {person.temporary && <Hourglass size={12} strokeWidth={2.5} className="shrink-0 opacity-70" aria-label="Pessoa temporária" />}
                                    </p>
                                    <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] truncate">
                                      {monthCharges.balance > 0 ? 'Te deve' : monthCharges.balance < 0 ? 'Você deve' : 'Quites'}
                                    </p>
                                  </div>
                                  <span className={cn("text-sm font-medium tabular-nums shrink-0 text-right", monthCharges.balance > 0 ? "text-emerald-500" : monthCharges.balance < 0 ? "text-rose-400" : "text-slate-300 dark:text-[#7E7AB0]")}>
                                    {monthCharges.balance === 0 ? '—' : `R$ ${formatMoney(Math.abs(monthCharges.balance))}`}
                                  </span>
                                  {!person.temporary && (
                                    <button
                                      type="button"
                                      onClick={(e) => { e.stopPropagation(); handleEditPersonClick(person); setShowPersonForm(true); }}
                                      className="absolute -top-2 -right-1.5 w-6 h-6 rounded-full bg-white dark:bg-[#46427F] shadow-soft flex items-center justify-center text-slate-400 dark:text-[#C0BCE2] opacity-0 group-hover:opacity-100 hover:text-primary transition-opacity"
                                      aria-label="Editar pessoa"
                                      title="Editar pessoa"
                                    >
                                      <Pencil size={11} strokeWidth={2.5} />
                                    </button>
                                  )}
                                </div>
                              );
                            })()}
                            {/* Celular: cartão colorido do carrossel */}
                            <div
                              onClick={() => setSelectedPersonId(person.id)}
                              role="button"
                              tabIndex={0}
                              className="lg:hidden rounded-2xl h-[230px] p-4 relative overflow-hidden flex flex-col shadow-bubbly group cursor-pointer active:scale-[0.98] transition-transform"
                              style={{ backgroundColor: getPersonColor(person) }}
                            >
                              <svg className="absolute -right-4 -bottom-6 w-32 h-16 opacity-20" viewBox="0 0 160 60" fill="none">
                                <path d="M0 30 Q 20 10 40 30 T 80 30 T 120 30 T 160 30" stroke="white" strokeWidth="6" strokeLinecap="round" />
                              </svg>
                              <div className="flex items-center justify-between relative z-10 gap-2 min-h-8">
                                {person.temporary ? (
                                  <span className="w-8 h-8 rounded-full bg-white/25 text-white flex items-center justify-center" title="Pessoa temporária: só aparece nos meses com valores" aria-label="Pessoa temporária"><Hourglass size={14} strokeWidth={2.5} /></span>
                                ) : (
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); handleEditPersonClick(person); setShowPersonForm(true); }}
                                  className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center text-white shrink-0 transition-all"
                                  aria-label="Editar pessoa"
                                >
                                  <Pencil size={14} strokeWidth={2.5} />
                                </button>
                                )}
                              </div>
                              <div className="relative z-10 flex-1 flex flex-col items-center justify-center gap-2 min-h-0 w-full min-w-0 text-center">
                                <PersonAvatar image={person.image} className="w-20 h-20 rounded-full" bgClassName="bg-white/20" silhouetteClassName="text-white/85" />
                                <span className="text-white font-medium text-sm drop-shadow-sm line-clamp-2 text-center leading-tight break-words max-w-full">{person.name}</span>
                              </div>
                              <div className="relative z-10 flex justify-center">
                                <span className="px-3 py-1 rounded-full bg-white/25 text-white text-sm font-medium tabular-nums">
                                  {monthCharges.balance < 0 ? '-' : ''}R$ {formatMoney(Math.abs(monthCharges.balance))}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                      <div className="w-[210px] shrink-0 snap-center lg:w-auto">
                        <button
                          type="button"
                          onClick={() => { handleCancelEditPerson(); setShowPersonForm(true); }}
                          className="w-full h-[230px] lg:h-14 rounded-2xl border-2 border-dashed border-slate-200 dark:border-[#57529A] flex flex-col lg:flex-row items-center justify-center gap-2 text-slate-400 dark:text-[#B4B0D8] hover:border-primary hover:text-primary transition-all"
                        >
                          <div className="w-11 h-11 lg:w-8 lg:h-8 rounded-full bg-slate-100 dark:bg-[#46427F] flex items-center justify-center">
                            <Plus size={20} strokeWidth={2.5} />
                          </div>
                          <span className="text-sm font-medium">Adicionar pessoa</span>
                        </button>
                      </div>
                    </div>

                    {sortedPeople.length > 1 && (
                      // Bolinhas: toque numa para ir até ela, ou arraste o dedo por esta faixa
                      // para correr pelas pessoas rápido (a faixa toda funciona como uma barra).
                      <div
                        className="flex items-center justify-center gap-2 -mt-3 py-3 -mx-6 px-6 lg:hidden touch-none select-none cursor-pointer"
                        role="slider"
                        aria-label="Pessoas: arraste para trocar rápido"
                        aria-valuemin={1}
                        aria-valuemax={sortedPeople.length}
                        aria-valuenow={Math.max(1, sortedPeople.findIndex(p => p.id === selectedPersonId) + 1)}
                        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); scrubPeople(e, true); }}
                        onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) scrubPeople(e); }}
                        onPointerUp={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); endScrubPeople(); }}
                        onPointerCancel={endScrubPeople}
                      >
                        {sortedPeople.map(person => (
                          <div
                            key={person.id}
                            className={cn(
                              "h-2 rounded-full transition-all",
                              (sortedPeople.some(p => p.id === selectedPersonId) ? selectedPersonId : sortedPeople[0]?.id) === person.id ? "w-6 bg-primary" : "w-2 bg-slate-200 dark:bg-[#57529A]"
                            )}
                          />
                        ))}
                      </div>
                    )}

                  </div>
                  <div className="space-y-6 min-w-0 lg:h-full lg:min-h-0 lg:overflow-y-auto scroll-quiet lg:pb-20 lg:px-3 lg:-mx-3 lg:pt-1">
                    {sortedPeople.length > 0 && (() => {
                      const activePerson = sortedPeople.find(p => p.id === selectedPersonId) || sortedPeople[0];
                      const selectedMonthKey = format(selectedChargeDate, 'yyyy-MM');
                      const charges = getPersonMonthlyCharges(activePerson.id, selectedChargeDate);
                      const personColor = getPersonColor(activePerson);
                      return (
                        <>
                          <div className="space-y-3">
                            <div className="flex items-center justify-between ml-2 mr-2">
                              <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] tracking-widest">Evolução</p>
                              {personChargeHistory.some(p => p.open) && (
                                <p className="flex items-center gap-1.5 text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">
                                  <span className="w-2 h-2 rounded-full bg-amber-400" /> mês com algo em aberto
                                </p>
                              )}
                            </div>
                            <div className="bg-card rounded-2xl shadow-soft p-5 pb-2 overflow-hidden">
                              <div ref={personChargeScrollRef} className="overflow-x-auto scrollbar-hide" style={{ scrollBehavior: 'smooth' }}>
                                <ComposedChart key={`${activePerson.id}-${personChargeHistory.length}`} width={personChargeHistory.length * CHART_BAR_WIDTH} height={146} data={personChargeHistory}>
                                  <XAxis
                                    dataKey="label"
                                    tickLine={false}
                                    axisLine={false}
                                    height={34}
                                    tick={(props: any) => {
                                      const entry = personChargeHistory[props.index];
                                      return (
                                        <g transform={`translate(${props.x},${props.y})`}>
                                          <text x={0} y={0} dy={12} textAnchor="middle" fontSize={11} fontWeight={entry?.monthKey === selectedMonthKey ? 700 : 500} fill={entry?.monthKey === selectedMonthKey ? '#7A6FE0' : '#9C93BE'}>{props.payload.value}</text>
                                          {entry?.open && <circle cx={0} cy={24} r={3} fill="#FBBF24" />}
                                        </g>
                                      );
                                    }}
                                  />
                                  <Bar
                                    dataKey="amount"
                                    radius={[8, 8, 8, 8]}
                                    cursor="pointer"
                                    onClick={(data: any) => setCurrentDate(parseISO(`${data.monthKey}-01`))}
                                  >
                                    {personChargeHistory.map(entry => (
                                      <Cell key={entry.monthKey} fill={personColor} fillOpacity={entry.monthKey === selectedMonthKey ? 1 : 0.25} />
                                    ))}
                                  </Bar>
                                </ComposedChart>
                              </div>
                            </div>
                          </div>

                          {(() => {
                            const firstName = activePerson.name.split(' ')[0];
                            const brl = formatBRL;
                            const hasAny = charges.items.length > 0 || charges.payableItems.length > 0;
                            const hasPending = charges.pending.length > 0 || charges.payablePending.length > 0;
                            // Tudo o que está em aberto com a pessoa, em qualquer mês.
                            const allCharges = getPersonMonthlyCharges(activePerson.id, null);
                            const openMonths = new Set([...allCharges.pending, ...allCharges.payablePending].map(t => format(getTransactionEffectiveMonth(t), 'yyyy-MM'))).size;
                            const hasAnyOpen = allCharges.pending.length > 0 || allCharges.payablePending.length > 0;
                            // Em cima só o que ainda está em aberto (é o que forma o saldo), das
                            // duas direções; tudo o que já foi recebido/pago vai junto no fim,
                            // marcado e esmaecido.
                            const sortAndFilter = (fullList: typeof charges.items) => {
                              const sign = personSortDir === 'asc' ? 1 : -1;
                              return fullList
                                .filter(t => matchesQuery(personSearchQuery, t.description, t.category, t.amount))
                                .slice()
                                .sort((a, b) => sign * (personSortBy === 'amount' ? a.amount - b.amount : a.date.localeCompare(b.date)));
                            };
                            const renderRows = (list: typeof charges.items, owedToMe: boolean) => {
                              const row = (t: typeof list[number]) => (
                                <div key={t.id} className={cn("relative", t.status === 'actual' && "opacity-60")}>
                                  <TransactionItem
                                    transaction={t}
                                    onClick={() => handleTransactionClick(t)}
                                    hideStatus
                                    categoryIcon={categories.find(c => c.name === t.category)?.icon || DEFAULT_CATEGORY_ICON}
                                    selection={selectMode ? { checked: selectedTxIds.includes(t.id), disabled: !isSelectable(t), onToggle: () => toggleSelected(t.id) } : undefined}
 onLongPress={() => startSelectWith(t)}
                                    statusBadge={t.status === 'actual'
                                      ? { label: owedToMe ? 'Recebido' : 'Pago', tone: 'done' }
                                      : t.sharedPaidAt
                                        ? { label: 'Aguardando confirmação', tone: 'waiting' }
                                        : { label: 'Em aberto', tone: 'open' }}
                                  />
                                </div>
                              );
                              return <div className="space-y-2">{list.map(row)}</div>;
                            };
                            const receivableList = sortAndFilter(charges.items);
                            const payableList = sortAndFilter(charges.payableItems);
                            const openReceivable = receivableList.filter(t => t.status !== 'actual');
                            const openPayable = payableList.filter(t => t.status !== 'actual');
                            const doneReceivable = receivableList.filter(t => t.status === 'actual');
                            const donePayable = payableList.filter(t => t.status === 'actual');
                            const doneCount = doneReceivable.length + donePayable.length;
                            return (
                              <div className="space-y-5">
                                <div className="bg-card rounded-2xl shadow-soft p-5 space-y-3 lg:space-y-0 lg:rounded-2xl lg:py-3 lg:px-4 lg:flex lg:items-center lg:justify-between lg:gap-4">
                                  <div className="space-y-3 lg:space-y-0.5 lg:min-w-0">
                                    <div className="flex items-center justify-between gap-3 lg:justify-start lg:gap-2.5">
                                      <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] tracking-widest">
                                        Saldo de {format(selectedChargeDate, "MMMM", { locale: ptBR })}
                                      </p>
                                      <span className={cn(
                                        "flex items-center gap-1.5 text-[11px] font-medium pl-2.5 pr-3 py-1.5 lg:py-0.5 rounded-full shrink-0",
                                        charges.balance === 0
                                          ? "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                                          : "bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400"
                                      )}>
                                        <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", charges.balance === 0 ? "bg-emerald-500" : "bg-amber-500")} />
                                        {charges.balance === 0 ? (hasAny ? 'Quites' : 'Sem lançamentos') : 'Em aberto'}
                                      </span>
                                    </div>
                                    <div className="lg:flex lg:items-baseline lg:gap-2.5 lg:flex-wrap">
                                      <p className={cn(
                                        "text-3xl lg:text-2xl font-heading font-medium tracking-tighter",
                                        charges.balance > 0 ? "text-emerald-500" : charges.balance < 0 ? "text-rose-400" : "text-slate-800 dark:text-[#EDE9E3]"
                                      )}>
                                        {brl(Math.abs(charges.balance))}
                                      </p>
                                      <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8] mt-0.5 lg:mt-0">
                                        {charges.balance > 0 ? `${firstName} te deve` : charges.balance < 0 ? `Você deve a ${firstName}` : `Você e ${firstName} estão quites`}
                                      </p>
                                    </div>
                                    {charges.pendingTotal > 0 && charges.payablePendingTotal > 0 && (
                                      <p className="hidden lg:flex flex-wrap items-center gap-x-3 text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] pt-0.5">
                                        {charges.pendingTotal > 0 && <span>{firstName} te deve <strong className="font-medium text-emerald-600 dark:text-emerald-400 tabular-nums">{brl(charges.pendingTotal)}</strong></span>}
                                        {charges.payablePendingTotal > 0 && <span>Você deve <strong className="font-medium text-rose-500 dark:text-rose-400 tabular-nums">{brl(charges.payablePendingTotal)}</strong></span>}
                                      </p>
                                    )}
                                  </div>
                                  {(charges.pendingTotal > 0 || charges.payablePendingTotal > 0) && (
                                    <div className="grid grid-cols-2 gap-2 pt-1 lg:hidden">
                                      <div className="rounded-2xl bg-emerald-50/70 dark:bg-emerald-500/10 px-3 py-2">
                                        <p className="text-[10px] text-emerald-600/70 dark:text-emerald-400/70">{firstName} te deve</p>
                                        <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400">{brl(charges.pendingTotal)}</p>
                                      </div>
                                      <div className="rounded-2xl bg-rose-50/70 dark:bg-rose-500/10 px-3 py-2">
                                        <p className="text-[10px] text-rose-500/70 dark:text-rose-400/70">Você deve</p>
                                        <p className="text-sm font-medium text-rose-500 dark:text-rose-400">{brl(charges.payablePendingTotal)}</p>
                                      </div>
                                    </div>
                                  )}
                                  {hasAny && (
                                    <div className="flex gap-2 pt-1 lg:pt-0 lg:shrink-0">
                                      <button
                                        onClick={() => shareChargeOnWhatsApp(activePerson, charges)}
                                        className="flex-1 h-11 lg:h-9 lg:flex-none lg:px-4 rounded-full bg-primary text-white font-medium text-sm lg:text-[13px] active:scale-95 transition-all whitespace-nowrap"
                                      >
                                        {charges.balance > 0 ? 'Cobrar no WhatsApp' : 'Enviar resumo'}
                                      </button>
                                      {hasPending && (
                                        <button
                                          onClick={() => setSettleConfirm({ person: activePerson, month: selectedChargeDate, charges })}
                                          className="flex-1 h-11 lg:h-9 lg:flex-none lg:px-4 rounded-full bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-medium text-sm lg:text-[13px] active:scale-95 transition-all whitespace-nowrap"
                                        >
                                          Quitar mês
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>

                                {hasAnyOpen && !showAllOpen && (
                                  <button
                                    type="button"
                                    onClick={() => setShowAllOpen(true)}
                                    className="ml-2 flex items-center gap-1 text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] hover:text-primary transition-colors self-start"
                                  >
                                    <ChevronDown size={12} strokeWidth={2.5} /> Ver total em aberto de todos os meses
                                  </button>
                                )}
                                {hasAnyOpen && showAllOpen && (
                                  <div className="rounded-2xl border border-slate-200/70 dark:border-white/[0.12] px-4 py-3 space-y-1.5">
                                    <button type="button" onClick={() => setShowAllOpen(false)} className="w-full flex items-center justify-between gap-2 text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] hover:text-primary transition-colors">
                                      <span>Total em aberto · todos os meses</span>
                                      <ChevronUp size={12} strokeWidth={2.5} />
                                    </button>
                                    <div className="flex items-start justify-between gap-3">
                                      <div className="min-w-0">
                                        <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] mt-0.5">
                                          {allCharges.pending.length + allCharges.payablePending.length} {allCharges.pending.length + allCharges.payablePending.length === 1 ? 'item' : 'itens'} em {openMonths} {openMonths === 1 ? 'mês' : 'meses'}
                                        </p>
                                      </div>
                                      <div className="text-right shrink-0">
                                        <p className={cn("text-base font-heading font-medium tracking-tighter tabular-nums", allCharges.balance > 0 ? "text-emerald-500" : allCharges.balance < 0 ? "text-rose-400" : "text-slate-800 dark:text-[#EDE9E3]")}>
                                          {brl(Math.abs(allCharges.balance))}
                                        </p>
                                        <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">
                                          {allCharges.balance > 0 ? `${firstName} te deve` : allCharges.balance < 0 ? `Você deve a ${firstName}` : 'Quites'}
                                        </p>
                                      </div>
                                    </div>
                                    {allCharges.pendingTotal > 0 && allCharges.payablePendingTotal > 0 && (
                                      <p className="flex flex-wrap items-center gap-x-3 text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8]">
                                        <span>{firstName} te deve <strong className="font-medium text-emerald-600 dark:text-emerald-400 tabular-nums">{brl(allCharges.pendingTotal)}</strong></span>
                                        <span>Você deve <strong className="font-medium text-rose-500 dark:text-rose-400 tabular-nums">{brl(allCharges.payablePendingTotal)}</strong></span>
                                      </p>
                                    )}
                                  </div>
                                )}

                                {hasAny && (
                                  <div className="flex flex-wrap items-center gap-2">
                                    <SearchBar value={personSearchQuery} onChange={setPersonSearchQuery} placeholder="Buscar lançamento ou valor" className="hidden lg:block lg:w-72" />
                                    <div className="flex items-center gap-1 ml-auto">
                                      <SortMenu by={personSortBy} dir={personSortDir} dateLabel="Data" onChange={(by, dir) => { setPersonSortBy(by); setPersonSortDir(dir); }} />
                                      <SelectToggle active={selectMode} onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))} />
                                    </div>
                                  </div>
                                )}

                                {!hasAny && (
                                  <div className="bg-card rounded-2xl shadow-soft p-8 text-center">
                                    <p className="text-sm font-normal text-slate-300 dark:text-[#9C98C8]">Nada com {firstName} neste mês.</p>
                                  </div>
                                )}

                                {openReceivable.length > 0 && (
                                  <div className="space-y-3">
                                    <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] tracking-widest ml-2">{firstName} te deve</p>
                                    {renderRows(openReceivable, true)}
                                  </div>
                                )}

                                {openPayable.length > 0 && (
                                  <div className="space-y-3">
                                    <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] tracking-widest ml-2">Você deve a {firstName}</p>
                                    {renderRows(openPayable, false)}
                                  </div>
                                )}

                                {hasAny && openReceivable.length === 0 && openPayable.length === 0 && doneCount > 0 && !personSearchQuery && (
                                  <p className="text-sm font-normal text-slate-400 dark:text-[#B4B0D8] text-center py-2">Nada em aberto neste mês.</p>
                                )}

                                {doneCount > 0 && (
                                  <div className="space-y-3">
                                    <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] tracking-widest ml-2">
                                      Já quitado · {doneCount} {doneCount === 1 ? 'item' : 'itens'} (fora do saldo)
                                    </p>
                                    {doneReceivable.length > 0 && (
                                      <div className="space-y-2">
                                        {donePayable.length > 0 && <p className="text-[11px] font-medium text-slate-400 dark:text-[#B4B0D8] ml-2">{firstName} te pagou</p>}
                                        {renderRows(doneReceivable, true)}
                                      </div>
                                    )}
                                    {donePayable.length > 0 && (
                                      <div className="space-y-2">
                                        {doneReceivable.length > 0 && <p className="text-[11px] font-medium text-slate-400 dark:text-[#B4B0D8] ml-2">Você pagou a {firstName}</p>}
                                        {renderRows(donePayable, false)}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </>
                      );
                    })()}
                  </div>
                  </div>
                )}
              </div>

              <div className="hidden">
                <p className="text-sm font-normal text-slate-400 dark:text-[#B4B0D8]">
                  Use o menu lateral "Pessoas" para gerenciar contatos no desktop.
                </p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <p className="mt-10 text-center text-[10px] font-normal text-slate-300 dark:text-[#7E7AB0] select-none md:hidden">Feito com carinho, por Edinho.</p>
      </main>

      {/* Pessoas Management Modal */}
      <Dialog open={isPessoasOpen} onOpenChange={(open) => { setIsPessoasOpen(open); if (!open) handleCancelEditPerson(); }}>
        <DialogContent className="max-w-none w-full h-[100dvh] top-0 bottom-0 left-0 right-0 rounded-none overflow-hidden flex flex-col p-0 border-none shadow-deep z-[60] bg-[#F6F4FD] dark:bg-[#252257] sm:top-0 sm:bottom-0 sm:right-0 sm:left-auto sm:translate-x-0 sm:w-full sm:max-w-md sm:h-screen sm:rounded-l-[1.75rem] sm:rounded-r-none md:top-0 md:bottom-0 md:translate-y-0">
          <div className="p-8 bg-white dark:bg-[#312E68] flex flex-col h-full overflow-hidden">
            <DialogHeader className="shrink-0 mb-6">
              <DialogTitle className="text-3xl font-heading font-normal text-slate-800 dark:text-[#EDE9E3] tracking-tighter">Pessoas</DialogTitle>
              <DialogDescription className="font-normal text-sm text-slate-500 dark:text-[#C0BCE2] tracking-tight mt-1">Sua rede de contatos</DialogDescription>
            </DialogHeader>

            <ScrollArea className="flex-1 -mx-2 px-2 overflow-y-auto">
              <div className="space-y-8 pr-2 pb-10">
                <div className="space-y-5 p-6 bg-slate-50 dark:bg-[#3B3874] rounded-2xl border-none shadow-inner">
                  {editingPerson && (
                    <div className="flex items-center justify-between bg-primary/10 text-primary text-xs font-medium rounded-xl px-4 py-2.5">
                      <span>Editando "{editingPerson.name}"</span>
                      <button type="button" onClick={handleCancelEditPerson} className="hover:text-primary/70">
                        Cancelar
                      </button>
                    </div>
                  )}
{personFormFields}
                                      <Button onClick={handleAddPerson} className={cn("w-full h-14 rounded-full font-medium text-base bg-primary text-white hover:bg-primary/90 active:scale-95 transition-all", !editingPerson && personMode === 'ask' && "hidden")}>
                    {editingPerson ? <Settings size={20} className="mr-2" strokeWidth={3} /> : <Plus size={20} className="mr-2" strokeWidth={4} />}
                    {editingPerson ? 'Salvar alterações' : 'Adicionar Pessoa'}
                  </Button>
                </div>

                <div className="space-y-4">
                  <p className="text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1">Pessoas cadastradas ({people.length})</p>
                  <div className="grid grid-cols-1 gap-3">
                    {people.map(p => (
                      <div key={p.id} className="flex items-center gap-4 p-4 bg-white dark:bg-[#312E68] rounded-2xl border border-slate-50 dark:border-[#46427F] shadow-soft group hover:bg-slate-50 dark:hover:bg-[#3B3874] transition-colors">
                        <PersonAvatar image={p.image} className="w-12 h-12 rounded-xl shadow-sm transition-transform group-hover:scale-105" />
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-slate-800 dark:text-[#EDE9E3] text-sm truncate flex items-center gap-1.5">
                            {p.name}
                            {p.linkedUserId && <UserCheck size={12} className="text-primary shrink-0" />}
                          </p>
                          <p className="text-[10px] font-normal text-slate-400 dark:text-[#B4B0D8] truncate tracking-tight">{p.phone || (p.linkedUserId ? 'Usa o Financeiro' : '')}</p>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => handleTogglePersonVisibility(p)}
                            className={cn(
                              "h-10 px-3 rounded-xl text-[9px] font-medium transition-all flex flex-col items-center justify-center gap-0.5 shrink-0",
                              p.visible !== false ? "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-100 dark:border-emerald-500/20" : "bg-slate-100 dark:bg-[#46427F] text-slate-400 dark:text-[#B4B0D8] border border-slate-200 dark:border-[#57529A]"
                            )}
                          >
                            <div className={cn("w-1.5 h-1.5 rounded-full", p.visible !== false ? "bg-emerald-500" : "bg-slate-400 dark:bg-[#555555]")} />
                            {p.visible !== false ? 'Visível' : 'Oculto'}
                          </button>
                          <Button variant="ghost" size="icon" className="h-10 w-10 text-slate-300 dark:text-[#9C98C8] hover:text-primary rounded-xl transition-all" onClick={() => handleEditPersonClick(p)}>
                            <Settings size={14} strokeWidth={2.5} />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-10 w-10 text-slate-200 dark:text-[#8985B8] hover:text-rose-400 hover:bg-rose-50 rounded-xl transition-all" onClick={() => setPersonToDelete(p)}>
                            <Trash2 size={16} strokeWidth={2.5} />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </ScrollArea>
          </div>
        </DialogContent>
      </Dialog>

      {/* Pessoas Modal */}
      <Dialog open={isPessoasSummaryOpen} onOpenChange={(open) => {
        setIsPessoasSummaryOpen(open);
        if (!open) setSelectedPersonId(null);
      }}>
        <DialogContent className="max-w-none w-full h-[100dvh] top-0 bottom-0 left-0 right-0 rounded-none p-0 border-none shadow-deep overflow-hidden flex flex-col bg-[#F6F4FD] dark:bg-[#252257] sm:top-auto sm:bottom-4 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:w-full sm:max-w-4xl sm:h-auto sm:max-h-[85vh] sm:rounded-3xl">
          <div className="p-6 md:p-8 shrink-0 flex items-center justify-between gap-3">
            <div className="flex items-center gap-4 min-w-0">
              {selectedPersonId && (
                <button
                  className="w-11 h-11 rounded-full border border-slate-200/70 dark:border-white/[0.15] flex items-center justify-center text-slate-600 dark:text-[#D8D5F2] shrink-0"
                  onClick={() => setSelectedPersonId(null)}
                >
                  <ChevronLeft size={20} />
                </button>
              )}
              <div className="min-w-0">
                <DialogTitle className="text-3xl md:text-4xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3] leading-none truncate">
                  {selectedPersonId ? people.find(p => p.id === selectedPersonId)?.name : 'Pessoas'}
                </DialogTitle>
                <p className="text-sm font-normal text-slate-500 dark:text-[#C0BCE2] mt-1.5 capitalize">
                  {selectedPersonId ? format(currentDate, "MMMM 'de' yyyy", { locale: ptBR }) : `Pendências de ${format(currentDate, "MMMM 'de' yyyy", { locale: ptBR })}`}
                </p>
              </div>
            </div>
            {!selectedPersonId && (
              <button
                onClick={() => setIsPessoasOpen(true)}
                className="w-11 h-11 rounded-full bg-secondary text-secondary-foreground flex items-center justify-center shrink-0"
                aria-label="Gerenciar pessoas"
              >
                <Users size={18} strokeWidth={2.5} />
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-6 md:p-8 scrollbar-hide">
            {!selectedPersonId ? (
              <div className="space-y-2 max-w-2xl mx-auto">
                {people.length === 0 && (
                  <p className="text-sm font-normal text-slate-300 dark:text-[#9C98C8] text-center py-12">Nenhuma pessoa cadastrada ainda.</p>
                )}
                {people.map(p => {
                  const charges = getPersonMonthlyCharges(p.id, currentDate);
                  return (
                    <div key={p.id} className="bg-card rounded-2xl pl-2 pr-2 py-2 shadow-soft flex items-center gap-3">
                      <button
                        onClick={() => setSelectedPersonId(p.id)}
                        className="flex-1 min-w-0 text-left flex items-center gap-3"
                      >
                        <div className="w-11 h-11 rounded-full overflow-hidden shrink-0">
                          <PersonAvatar image={p.image} alt={p.name} className="w-full h-full" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-slate-800 dark:text-[#EDEAF9] truncate tracking-tight flex items-center gap-1.5">
                            {p.name}
                            {p.linkedUserId && <UserCheck size={12} className="text-primary shrink-0" />}
                          </p>
                          <p className={cn(
                            "text-xs font-normal tracking-tight",
                            charges.pendingTotal > 0 ? "text-rose-400" : "text-emerald-500"
                          )}>
                            {charges.pendingTotal > 0
                              ? `Deve R$ ${formatMoney(charges.pendingTotal)}`
                              : 'Sem pendências'}
                          </p>
                        </div>
                      </button>
                      {charges.pendingTotal > 0 ? (
                        <button
                          onClick={() => shareChargeOnWhatsApp(p, charges)}
                          className="w-11 h-11 rounded-full bg-emerald-400 text-white flex items-center justify-center shrink-0"
                          aria-label="Cobrar no WhatsApp"
                        >
                          <MessageCircle size={16} strokeWidth={2.5} />
                        </button>
                      ) : (
                        <button
                          onClick={() => setSelectedPersonId(p.id)}
                          className="w-11 h-11 rounded-full flex items-center justify-center text-slate-300 dark:text-[#9C98C8] shrink-0"
                          aria-label="Ver detalhes"
                        >
                          <ChevronRight size={18} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (() => {
              const p = people.find(p => p.id === selectedPersonId);
              // Pessoa selecionada que não existe mais (ex.: guardada no aparelho por outra conta).
              if (!p) return null;
              const charges = getPersonMonthlyCharges(p.id, currentDate);

              return (
                <div className="space-y-6 max-w-2xl mx-auto">
                  <div className="flex items-center gap-5 bg-card p-6 rounded-2xl shadow-soft">
                    <div className="w-16 h-16 rounded-full overflow-hidden shrink-0">
                      <PersonAvatar image={p.image} className="w-full h-full" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8]">Total do mês</p>
                      <p className={cn("text-3xl font-heading font-medium tracking-tighter", charges.pendingTotal > 0 ? "text-rose-400" : "text-emerald-500")}>
                        R$ {formatMoney(charges.pendingTotal)}
                      </p>
                      {charges.paidTotal > 0 && (
                        <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8] mt-0.5">
                          + R$ {formatMoney(charges.paidTotal)} já confirmado
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-medium text-slate-400 dark:text-[#B4B0D8] px-2 tracking-widest">Despesas do mês ({charges.items.length})</p>
                    {charges.items.length > 0 ? (
                      charges.items.map(t => (
                        <div key={t.id} className="flex items-center justify-between gap-3 bg-card rounded-2xl pl-3 pr-4 py-3 shadow-soft">
                          <div className="min-w-0 flex-1 pr-2">
                            <p className="text-sm font-medium text-slate-800 dark:text-[#EDEAF9] truncate tracking-tight">{t.description}</p>
                            <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8] mt-0.5">{format(parseISO(t.date), 'dd/MM/yyyy')} · {t.category}</p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Badge variant="outline" className={cn(
                              "rounded-md text-[8px] border-none px-2 leading-none h-4 font-medium",
                              t.status === 'actual' ? "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "bg-slate-100 dark:bg-[#46427F] text-slate-400 dark:text-[#B4B0D8]"
                            )}>
                              {t.status === 'actual' ? 'Pago' : 'Pendente'}
                            </Badge>
                            <p className="text-base font-heading font-medium tracking-tighter text-rose-400 whitespace-nowrap">
                              R$ {formatMoney(t.amount)}
                            </p>
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="py-12 text-center">
                        <p className="text-slate-300 dark:text-[#9C98C8] font-normal italic text-sm">Nenhuma despesa vinculada a {p.name.split(' ')[0]} neste mês.</p>
                      </div>
                    )}
                  </div>

                  <button
                    onClick={() => shareChargeOnWhatsApp(p, charges)}
                    disabled={charges.items.length === 0}
                    className="w-full h-14 rounded-full bg-emerald-400 hover:bg-emerald-500 text-white font-medium gap-2 flex items-center justify-center transition-all active:scale-95 disabled:opacity-40"
                  >
                    <MessageCircle size={18} />
                    Cobrar no WhatsApp
                  </button>
                </div>
              );
            })()}
          </div>
        </DialogContent>
      </Dialog>
        {/* Alert Popup */}
        <Dialog open={alertConfig.open} onOpenChange={(open) => setAlertConfig({ ...alertConfig, open })}>
          <DialogContent className="max-w-none sm:max-w-sm rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257]">
            <div className="p-7 space-y-6 text-center">
              <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mx-auto text-primary">
                <Info size={28} strokeWidth={2.5} />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">{alertConfig.title}</h1>
                <p className="text-sm font-normal text-slate-400 dark:text-[#B4B0D8] leading-relaxed">{alertConfig.message}</p>
              </div>
              <button onClick={() => setAlertConfig({ ...alertConfig, open: false })} className="w-full h-14 rounded-full font-medium bg-primary text-white hover:bg-primary/90 transition-all active:scale-95">
                Entendi
              </button>
            </div>
          </DialogContent>
        </Dialog>

        {/* Delete Transaction Modal */}
        <Dialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
          <DialogContent className="max-w-none sm:max-w-sm rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257]">
            <div className="p-7 space-y-6 text-center">
              <div className="w-16 h-16 bg-rose-50 dark:bg-rose-500/10 rounded-full flex items-center justify-center mx-auto text-rose-400">
                <Trash2 size={28} strokeWidth={2.5} />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Excluir lançamento</h1>
                <p className="text-sm font-normal text-slate-400 dark:text-[#B4B0D8] leading-relaxed">
                  {(transactionToDelete?.recurrence && transactionToDelete?.recurrence !== 'none') || transactionToDelete?.installments
                    ? "Este lançamento é parcelado ou recorrente. Como deseja prosseguir?"
                    : "Tem certeza que deseja apagar este lançamento? Esta ação não pode ser desfeita."}
                </p>
              </div>

              {transactionToDelete && transactions.some(tx => tx.linkedTransactionId === transactionToDelete.id) && (
                <p className="text-xs font-normal text-rose-500/80 dark:text-rose-400/80">
                  As receitas de reembolso vinculadas também serão apagadas.
                </p>
              )}

              <div className="space-y-2">
                {(transactionToDelete?.recurrence && transactionToDelete?.recurrence !== 'none') || transactionToDelete?.installments ? (
                  <>
                    <button
                      onClick={() => transactionToDelete && handleDeleteTransaction(transactionToDelete.id, false)}
                      disabled={isDeletingTransaction}
                      className="w-full h-14 rounded-full font-medium bg-secondary text-secondary-foreground hover:bg-secondary/70 transition-all active:scale-95 disabled:opacity-50"
                    >
                      Excluir somente este
                    </button>
                    <button
                      onClick={() => transactionToDelete && handleDeleteTransaction(transactionToDelete.id, true)}
                      disabled={isDeletingTransaction}
                      className="w-full h-14 rounded-full font-medium bg-rose-400 hover:bg-rose-500 text-white transition-all active:scale-95 disabled:opacity-50"
                    >
                      {isDeletingTransaction ? 'Excluindo...' : 'Excluir todos os seguintes'}
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => transactionToDelete && handleDeleteTransaction(transactionToDelete.id, false)}
                    disabled={isDeletingTransaction}
                    className="w-full h-14 rounded-full font-medium bg-rose-400 hover:bg-rose-500 text-white transition-all active:scale-95 disabled:opacity-50"
                  >
                    {isDeletingTransaction ? 'Excluindo...' : 'Confirmar exclusão'}
                  </button>
                )}
                <button
                  onClick={() => setIsDeleteDialogOpen(false)}
                  disabled={isDeletingTransaction}
                  className="w-full h-12 rounded-full font-normal text-slate-400 dark:text-[#B4B0D8] hover:bg-black/5 dark:hover:bg-white/5 transition-colors disabled:opacity-50"
                >
                  Cancelar
                </button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        <Dialog open={!!personToDelete} onOpenChange={(open) => !open && setPersonToDelete(null)}>
          <DialogContent className="max-w-none sm:max-w-sm rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257]">
            <div className="p-7 space-y-6 text-center">
              <div className="w-16 h-16 bg-rose-50 dark:bg-rose-500/10 rounded-full flex items-center justify-center mx-auto text-rose-400">
                <Trash2 size={28} strokeWidth={2.5} />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Excluir pessoa</h1>
                <p className="text-sm font-normal text-slate-400 dark:text-[#B4B0D8] leading-relaxed">
                  Tem certeza que deseja remover {personToDelete?.name}? Os lançamentos já atribuídos a ela não serão apagados.
                </p>
              </div>
              <div className="space-y-2">
                <button
                  onClick={() => personToDelete && handleDeletePerson(personToDelete.id)}
                  className="w-full h-14 rounded-full font-medium bg-rose-400 hover:bg-rose-500 text-white transition-all active:scale-95"
                >
                  Confirmar exclusão
                </button>
                <button
                  onClick={() => setPersonToDelete(null)}
                  className="w-full h-12 rounded-full font-normal text-slate-400 dark:text-[#B4B0D8] hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                >
                  Cancelar
                </button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        <Dialog open={!!cardToDelete} onOpenChange={(open) => !open && setCardToDelete(null)}>
          <DialogContent className="max-w-none sm:max-w-sm rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257]">
            <div className="p-7 space-y-6 text-center">
              <div className="w-16 h-16 bg-rose-50 dark:bg-rose-500/10 rounded-full flex items-center justify-center mx-auto text-rose-400">
                <Trash2 size={28} strokeWidth={2.5} />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Excluir cartão</h1>
                <p className="text-sm font-normal text-slate-400 dark:text-[#B4B0D8] leading-relaxed">
                  Tem certeza que deseja excluir {cardToDelete?.name}? As compras já lançadas nele não serão apagadas.
                </p>
              </div>
              <div className="space-y-2">
                <button
                  onClick={async () => {
                    if (!cardToDelete) return;
                    await handleDeleteCard(cardToDelete.id);
                    setCardToDelete(null);
                    setShowCardForm(false);
                    setEditingCard(null);
                  }}
                  className="w-full h-14 rounded-full font-medium bg-rose-400 hover:bg-rose-500 text-white transition-all active:scale-95"
                >
                  Confirmar exclusão
                </button>
                <button
                  onClick={() => setCardToDelete(null)}
                  className="w-full h-12 rounded-full font-normal text-slate-400 dark:text-[#B4B0D8] hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                >
                  Cancelar
                </button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        <Dialog open={isDeleteAllConfirmOpen} onOpenChange={setIsDeleteAllConfirmOpen}>
          <DialogContent className="max-w-none sm:max-w-sm rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257]">
            <div className="p-7 space-y-6 text-center">
              <div className="w-16 h-16 bg-rose-50 dark:bg-rose-500/10 rounded-full flex items-center justify-center mx-auto text-rose-400">
                <Trash2 size={28} strokeWidth={2.5} />
              </div>
              <div className="space-y-2">
                <h1 className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Apagar tudo</h1>
                <p className="text-sm font-normal text-slate-400 dark:text-[#B4B0D8] leading-relaxed">
                  Tem certeza? Isso apagará TODOS os seus lançamentos, cartões, categorias e pessoas para sempre. Sua conta e login continuam ativos.
                </p>
                <div className="pt-4 space-y-2 text-left">
                  <Label className="text-xs font-medium tracking-widest text-slate-400 dark:text-[#B4B0D8] ml-1">Para confirmar, digite:</Label>
                  <p className="text-xs font-medium text-slate-700 dark:text-[#EDE9E3] bg-card p-3 rounded-2xl shadow-soft">
                    Eu {userProfile?.nickname || 'usuário'}, sei que não é possível recuperar os dados apagados
                  </p>
                  <Input
                    value={deleteConfirmText || ''}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder="Digite a frase acima..."
                    className="h-12 rounded-full border border-slate-200/70 dark:border-white/[0.15] bg-white/60 dark:bg-white/5 font-normal px-5 focus:border-rose-300"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <button
                  disabled={deleteConfirmText !== `Eu ${userProfile?.nickname || 'usuário'}, sei que não é possível recuperar os dados apagados`}
                  onClick={handleDeleteAllTransactions}
                  className="w-full h-14 rounded-full font-medium bg-rose-400 hover:bg-rose-500 text-white transition-all active:scale-95 disabled:opacity-30"
                >
                  Confirmar exclusão total
                </button>
                <button
                  onClick={() => { setIsDeleteAllConfirmOpen(false); setDeleteConfirmText(''); }}
                  className="w-full h-12 rounded-full font-normal text-slate-400 dark:text-[#B4B0D8] hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                >
                  Cancelar
                </button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Data Options Modal */}
        <Dialog open={isDataModalOpen} onOpenChange={setIsDataModalOpen}>
          <DialogContent className="max-w-none sm:max-w-sm rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257]">
            <div className="p-7 space-y-6">
              <div className="text-center space-y-1.5">
                <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mx-auto text-primary">
                  <Database size={28} strokeWidth={2.5} />
                </div>
                <h1 className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Opções de dados</h1>
                <p className="text-sm font-normal text-slate-400 dark:text-[#B4B0D8] leading-relaxed">Gerencie seus lançamentos e backups</p>
              </div>

              <div className="space-y-2 pt-2">
                <button className="w-full h-14 rounded-full font-medium bg-card shadow-soft hover:bg-slate-50 dark:hover:bg-[#3B3874] flex items-center justify-between px-6 transition-colors" onClick={() => { setIsDataModalOpen(false); setIsExportOpen(true); }}>
                  <div className="flex items-center gap-3">
                    <Download size={18} className="text-primary" />
                    <span>Exportar CSV</span>
                  </div>
                  <ChevronRight size={18} className="text-slate-300 dark:text-[#9C98C8]" />
                </button>

                <button
                  className="w-full h-14 rounded-full font-medium text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center justify-between px-6 mt-2 transition-colors"
                  onClick={() => { setIsDataModalOpen(false); setIsDeleteAllConfirmOpen(true); }}
                >
                  <div className="flex items-center gap-3">
                    <Trash2 size={18} />
                    <span>Apagar tudo</span>
                  </div>
                  <ChevronRight size={18} />
                </button>
              </div>

              <button onClick={() => setIsDataModalOpen(false)} className="w-full h-12 rounded-full font-normal text-slate-400 dark:text-[#B4B0D8] hover:bg-black/5 dark:hover:bg-white/5 transition-colors mt-2">
                Voltar
              </button>
            </div>
          </DialogContent>
        </Dialog>

        {/* Exportar CSV com filtros */}
        <Dialog open={isExportOpen} onOpenChange={setIsExportOpen}>
          <DialogContent className="max-w-none sm:max-w-md rounded-t-3xl rounded-b-none md:rounded-2xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257] max-h-[90dvh] flex flex-col">
            <div className="p-6 pb-3 shrink-0">
              <DialogHeader>
                <DialogTitle className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Exportar CSV</DialogTitle>
                <DialogDescription className="text-xs leading-relaxed">Escolha o que entra no arquivo. Estornos saem com sinal de menos.</DialogDescription>
              </DialogHeader>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto px-6 pb-2 space-y-4">
              {(() => {
                const field = "h-11 w-full rounded-xl border-none bg-white dark:bg-[#312E68] shadow-sm px-3 text-sm font-normal text-slate-700 dark:text-[#EDEAF9] outline-none focus:ring-2 focus:ring-primary/20";
                const lab = "text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] ml-1";
                return (
                  <>
                    <div className="space-y-1.5">
                      <Label className={lab}>Período</Label>
                      <div className="flex bg-slate-100 dark:bg-[#46427F] p-1 rounded-full">
                        {([['all', 'Tudo'], ['month', 'Um mês'], ['range', 'Entre datas']] as const).map(([k, l]) => (
                          <button key={k} type="button" onClick={() => setExPeriod(k)} className={cn("flex-1 h-9 rounded-full text-xs font-medium transition-all", exPeriod === k ? "bg-white dark:bg-[#312E68] text-primary shadow-sm" : "text-slate-400 dark:text-[#B4B0D8]")}>{l}</button>
                        ))}
                      </div>
                      {exPeriod === 'month' && <input type="month" className={field} value={exMonth} onChange={(e) => setExMonth(e.target.value)} />}
                      {exPeriod === 'range' && (
                        <div className="grid grid-cols-2 gap-2">
                          <label className="space-y-1"><span className="text-[10px] text-slate-400 dark:text-[#B4B0D8] ml-1">De</span><input type="date" className={field} value={exFrom} onChange={(e) => setExFrom(e.target.value)} /></label>
                          <label className="space-y-1"><span className="text-[10px] text-slate-400 dark:text-[#B4B0D8] ml-1">Até</span><input type="date" className={field} value={exTo} onChange={(e) => setExTo(e.target.value)} /></label>
                        </div>
                      )}
                      {exPeriod === 'month' && <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] ml-1">Compras no cartão entram pelo mês da fatura.</p>}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label className={lab}>Cartão</Label>
                        <select className={field} value={exCard} onChange={(e) => setExCard(e.target.value)}>
                          <option value="all">Todos</option>
                          <option value="none">Sem cartão</option>
                          {cards.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                      </div>
                      <div className="space-y-1.5">
                        <Label className={lab}>Pessoa</Label>
                        <select className={field} value={exPerson} onChange={(e) => setExPerson(e.target.value)}>
                          <option value="all">Todas</option>
                          {people.map(pp => <option key={pp.id} value={pp.id}>{pp.name}</option>)}
                        </select>
                      </div>
                      <div className="space-y-1.5">
                        <Label className={lab}>Categoria</Label>
                        <select className={field} value={exCategory} onChange={(e) => setExCategory(e.target.value)}>
                          <option value="all">Todas</option>
                          {categories.map(c => <option key={c.id} value={c.name}>{c.icon} {c.name}</option>)}
                        </select>
                      </div>
                      <div className="space-y-1.5">
                        <Label className={lab}>Tipo</Label>
                        <select className={field} value={exType} onChange={(e) => setExType(e.target.value as typeof exType)}>
                          <option value="all">Receitas e despesas</option>
                          <option value="income">Só receitas</option>
                          <option value="expense">Só despesas</option>
                        </select>
                      </div>
                      <div className="space-y-1.5 col-span-2">
                        <Label className={lab}>Situação</Label>
                        <select className={field} value={exStatus} onChange={(e) => setExStatus(e.target.value as typeof exStatus)}>
                          <option value="all">Todas</option>
                          <option value="actual">Só pagos / recebidos</option>
                          <option value="planned">Só previstos</option>
                        </select>
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>
            <div className="p-6 pt-3 shrink-0 space-y-2">
              <p className="text-xs font-normal text-slate-400 dark:text-[#B4B0D8] text-center">{exportList.length} {exportList.length === 1 ? 'lançamento será exportado' : 'lançamentos serão exportados'}</p>
              <button onClick={handleExportCSV} disabled={exportList.length === 0} className="w-full h-13 py-3.5 rounded-full font-medium bg-primary text-white hover:bg-primary/90 disabled:opacity-40 transition-all active:scale-95 flex items-center justify-center gap-2">
                <Download size={16} /> Baixar CSV
              </button>
              <button onClick={() => { setIsExportOpen(false); setIsDataModalOpen(true); }} className="w-full h-11 rounded-full text-sm font-normal text-slate-400 dark:text-[#B4B0D8] hover:bg-black/5 dark:hover:bg-white/5 transition-colors">Voltar</button>
            </div>
          </DialogContent>
        </Dialog>

        {/* Series Edit Choice Dialog */}
        <Dialog open={showSeriesEditDialog} onOpenChange={setShowSeriesEditDialog}>
          <DialogContent className="max-w-none sm:max-w-sm rounded-t-3xl rounded-b-none md:rounded-3xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257]">
            <DialogHeader className="sr-only">
              <DialogTitle>Lançamento em série</DialogTitle>
              <DialogDescription>Escolha como aplicar as alterações</DialogDescription>
            </DialogHeader>
            <div className="p-7 space-y-6">
              <div className="text-center space-y-1.5">
                <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mx-auto text-primary">
                  <Repeat size={28} strokeWidth={2.5} />
                </div>
                <h1 className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Lançamento em série</h1>
                <p className="text-sm font-normal text-slate-400 dark:text-[#B4B0D8] leading-relaxed px-2">
                  Este lançamento faz parte de uma sequência. Como deseja aplicar as alterações?
                </p>
              </div>

              <div className="space-y-2">
                <button
                  onClick={() => {
                    setShowSeriesEditDialog(false);
                    handleAddTransaction('single');
                  }}
                  className="w-full h-14 rounded-full font-medium bg-secondary text-secondary-foreground hover:bg-secondary/70 transition-all active:scale-95"
                >
                  Editar somente este
                </button>
                <button
                  onClick={() => {
                    setShowSeriesEditDialog(false);
                    handleAddTransaction('future');
                  }}
                  className="w-full h-14 rounded-full font-medium bg-primary text-white hover:bg-primary/90 transition-all active:scale-95"
                >
                  Editar sequência
                </button>
                <button
                  onClick={() => {
                    setShowSeriesEditDialog(false);
                    setIsRegistrarOpen(true);
                  }}
                  className="w-full h-12 rounded-full font-normal text-slate-400 dark:text-[#B4B0D8] hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                >
                  Voltar e revisar
                </button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
    </div>
  );
}

type BatchRow = { type: 'expense' | 'income'; description: string; amount: string; date: string; category: string; cardId: string; paid: boolean };
type BatchField = 'description' | 'amount' | 'date';

function BatchEntryDialog({
  open,
  onOpenChange,
  categories,
  cards,
  onSave
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: Category[];
  cards: Card[];
  onSave: (rows: Array<{ type: TransactionType; description: string; amount: number; date: string; category: string; status: 'planned' | 'actual'; cardId: string | null; actualDate: string | null }>) => Promise<boolean>;
}) {
  const ROWS = 12;
  const today = format(new Date(), 'yyyy-MM-dd');
  const blank = (prev?: BatchRow): BatchRow => ({ type: prev?.type ?? 'expense', description: '', amount: '', date: prev?.date ?? today, category: prev?.category ?? '', cardId: prev?.cardId ?? '', paid: prev?.paid ?? true });
  const [rows, setRows] = useState<BatchRow[]>(() => Array.from({ length: ROWS }, () => blank()));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [invalid, setInvalid] = useState<Record<number, BatchField[]>>({});
  const fileRef = React.useRef<HTMLInputElement>(null);
  const tableRef = React.useRef<HTMLTableElement>(null);

  useEffect(() => {
    if (open) { setRows(Array.from({ length: ROWS }, () => blank())); setError(''); setNotice(''); setInvalid({}); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const update = (i: number, patch: Partial<BatchRow>) => {
    setRows(prev => prev.map((r, idx) => idx === i ? { ...r, ...patch } : r));
    if (invalid[i]) setInvalid(prev => { const n = { ...prev }; delete n[i]; return n; });
  };
  const applyAll = (patch: Partial<BatchRow>) => setRows(prev => prev.map(r => ({ ...r, ...patch })));
  const isFilled = (r: BatchRow) => r.description.trim() !== '' || r.amount.trim() !== '';
  const parseDate = (raw: string) => {
    const v = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    const m = v.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
    if (!m) return '';
    const year = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : String(new Date().getFullYear());
    const d = new Date(Number(year), Number(m[2]) - 1, Number(m[1]));
    return isNaN(d.getTime()) ? '' : format(d, 'yyyy-MM-dd');
  };
  const parseAmount = (raw: string) => {
    // Aceita contas direto na célula (ex: 12,50+30*2); a tecla "=" calcula na hora.
    if (/[+*/×÷()]|\d\s*-/.test(raw)) { const r = evaluateExpression(raw); if (r !== null) return Math.abs(r); }
    const v = raw.replace(/[^\d,.-]/g, '');
    if (!v) return 0;
    const normalized = v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v;
    const n = parseFloat(normalized);
    return isNaN(n) ? 0 : Math.abs(n);
  };
  const brl = formatMoney;
  // Máscara ao digitar: os dígitos entram pelos centavos e "." e "," aparecem sozinhos
  // (1 → 0,01 · 1250 → 12,50 · 123456 → 1.234,56). Se houver uma conta (+ − × ÷), deixa como está.
  const maskAmount = (raw: string) => {
    if (/[+*/×÷()]|\d\s*-/.test(raw)) return raw;
    const digits = raw.replace(/\D/g, '').replace(/^0+/, '').slice(0, 12);
    if (!digits) return '';
    const padded = digits.padStart(3, '0');
    return `${padded.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${padded.slice(-2)}`;
  };

  // Colar linhas de uma planilha: Descrição ⇥ Valor ⇥ Data ⇥ Categoria.
  const handlePaste = (i: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!text.includes('\t') && !text.includes('\n')) return;
    e.preventDefault();
    const lines = text.split(/\r?\n/).filter(l => l.trim() !== '');
    setRows(prev => {
      const next = [...prev];
      lines.forEach((line, k) => {
        const [description = '', amount = '', date = '', category = ''] = line.split('\t');
        const idx = i + k;
        while (next.length <= idx) next.push(blank(next[next.length - 1]));
        const cat = categories.find(c => normalizeText(c.name) === normalizeText(category.trim()))?.name ?? next[idx].category;
        next[idx] = { ...next[idx], description: description.trim(), amount: amount.trim(), date: parseDate(date) || next[idx].date, category: cat };
      });
      return next;
    });
  };

  // Modelo em CSV (separador ";" e BOM, para abrir certo no Excel em português) e importação.
  const CSV_HEADER = ['Tipo', 'Descrição', 'Valor', 'Data', 'Categoria', 'Cartão', 'Pago'];
  const downloadTemplate = () => {
    const cat = categories[0]?.name ?? 'Alimentação';
    const card = cards[0]?.name ?? '';
    const sample = [
      ['Despesa', 'Mercado', '152,30', format(new Date(), 'dd/MM/yyyy'), cat, '', 'Sim'],
      ['Despesa', 'Compra no cartão', '89,90', format(new Date(), 'dd/MM/yyyy'), cat, card, 'Não'],
      ['Receita', 'Salário', '3500,00', format(new Date(), 'dd/MM/yyyy'), '', '', 'Sim']
    ];
    const csv = Papa.unparse([CSV_HEADER, ...sample], { delimiter: ';', newline: '\r\n' });
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'modelo-lancamentos-em-lote.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const importCsv = async (file: File) => {
    setError(''); setNotice('');
    try {
      const buf = await file.arrayBuffer();
      let text: string;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
      catch { text = new TextDecoder('windows-1252').decode(buf); } // CSV salvo pelo Excel antigo
      text = text.replace(/^\uFEFF/, '');
      const parsed = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
      let data = parsed.data.filter(r => Array.isArray(r) && r.some(c => String(c ?? '').trim() !== ''));
      if (data.length === 0) { setError('O arquivo está vazio.'); return; }
      const keyOf = (h: string) => {
        const n = normalizeCategoryText(h);
        if (n.startsWith('tipo')) return 'type';
        if (n.startsWith('desc')) return 'description';
        if (n.startsWith('valor')) return 'amount';
        if (n.startsWith('data')) return 'date';
        if (n.startsWith('categ')) return 'category';
        if (n.startsWith('cart')) return 'card';
        if (n.startsWith('pag')) return 'paid';
        return '';
      };
      let order = ['type', 'description', 'amount', 'date', 'category', 'card', 'paid'];
      const headerKeys = data[0].map(h => keyOf(String(h ?? '')));
      if (headerKeys.filter(Boolean).length >= 2) { order = headerKeys; data = data.slice(1); }
      const imported: BatchRow[] = [];
      for (const line of data) {
        const get = (k: string) => String(line[order.indexOf(k)] ?? '').trim();
        const description = get('description');
        const amountRaw = get('amount');
        if (!description && !amountRaw) continue;
        const t = normalizeCategoryText(get('type'));
        const type: 'expense' | 'income' = t.startsWith('rec') || t.startsWith('ent') || t === 'income' ? 'income' : 'expense';
        const value = parseAmount(amountRaw);
        const cat = categories.find(c => normalizeCategoryText(c.name) === normalizeCategoryText(get('category')));
        const card = cards.find(c => normalizeCategoryText(c.name) === normalizeCategoryText(get('card')));
        const paidRaw = normalizeCategoryText(get('paid'));
        const paid = !['nao', 'n', '0', 'false', 'pendente', 'a pagar'].includes(paidRaw);
        imported.push({
          type,
          description,
          amount: value > 0 ? brl(value) : amountRaw,
          date: parseDate(get('date')),
          category: cat?.name ?? '',
          cardId: type === 'expense' && card ? card.id : '',
          paid
        });
      }
      if (imported.length === 0) { setError('Nenhuma linha preenchida foi encontrada. Use o modelo (Descrição e Valor são obrigatórios).'); return; }
      setInvalid({});
      setRows(prev => {
        const merged = [...prev.filter(isFilled), ...imported];
        while (merged.length < ROWS) merged.push(blank(merged[merged.length - 1]));
        return merged;
      });
      setNotice(`${imported.length} ${imported.length === 1 ? 'linha importada' : 'linhas importadas'} de "${file.name}". Confira e clique em Salvar.`);
    } catch {
      setError('Não foi possível ler esse arquivo. Salve-o como CSV e tente de novo.');
    }
  };

  // Enter desce para a mesma coluna da linha seguinte (como numa planilha).
  const focusCell = (row: number, col: string) => {
    requestAnimationFrame(() => {
      tableRef.current?.querySelector<HTMLElement>(`[data-cell="${row}:${col}"]`)?.focus();
    });
  };
  const onCellEnter = (e: React.KeyboardEvent, i: number, col: string) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (i === rows.length - 1) setRows(prev => [...prev, blank(prev[prev.length - 1])]);
    focusCell(i + 1, col);
  };

  const filled = rows.filter(isFilled);
  const signed = (r: BatchRow) => (r.type === 'income' ? 1 : -1) * parseAmount(r.amount);
  const incomeTotal = sumMoney(filled.filter(r => r.type === 'income'), r => parseAmount(r.amount));
  const expenseTotal = sumMoney(filled.filter(r => r.type === 'expense'), r => parseAmount(r.amount));
  const total = sumMoney(filled, r => signed(r));

  const save = async () => {
    setError('');
    const out: Parameters<typeof onSave>[0] = [];
    const bad: Record<number, BatchField[]> = {};
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!isFilled(r)) continue;
      const amount = parseAmount(r.amount);
      const date = parseDate(r.date);
      const missing: BatchField[] = [];
      if (!r.description.trim()) missing.push('description');
      if (amount <= 0) missing.push('amount');
      if (!date) missing.push('date');
      if (missing.length) { bad[i] = missing; continue; }
      const onCard = r.type === 'expense' && !!r.cardId;
      const paid = !onCard && r.paid;
      out.push({
        type: onCard ? 'card_purchase' : r.type,
        description: r.description.trim(),
        amount,
        date,
        category: r.category || 'Outras',
        status: paid ? 'actual' : 'planned',
        cardId: onCard ? r.cardId : null,
        actualDate: paid ? date : null
      });
    }
    if (Object.keys(bad).length > 0) {
      setInvalid(bad);
      const first = Number(Object.keys(bad)[0]);
      setError(`${Object.keys(bad).length === 1 ? `Linha ${first + 1} incompleta` : `${Object.keys(bad).length} linhas incompletas`}: preencha descrição, valor e data (destacados em vermelho).`);
      focusCell(first, bad[first][0]);
      return;
    }
    if (out.length === 0) { setError('Preencha ao menos uma linha.'); return; }
    setInvalid({});
    setSaving(true);
    const ok = await onSave(out);
    setSaving(false);
    if (ok) onOpenChange(false);
  };

  const cell = "w-full h-9 bg-transparent px-2.5 text-sm font-normal text-slate-700 dark:text-[#EDEAF9] outline-none rounded border border-transparent hover:border-slate-200 dark:hover:border-white/[0.15] focus:border-primary focus:bg-white dark:focus:bg-[#252257] focus:ring-2 focus:ring-primary/15 placeholder:text-slate-300 dark:placeholder:text-[#8985B8]";
  const cellBox = cell.replace(/focus:/g, 'focus-within:') + " flex items-center";
  const bad = (i: number, f: BatchField) => invalid[i]?.includes(f) ? "border-rose-400 bg-rose-50/60 dark:bg-rose-500/10" : "";
  const th = "px-1.5 py-2.5 text-[10px] font-medium tracking-wider text-slate-400 dark:text-[#B4B0D8] bg-slate-50 dark:bg-[#3B3874] sticky top-0 z-10";
  const bulk = "h-8 rounded-lg bg-white dark:bg-[#312E68] border border-slate-200/70 dark:border-white/[0.15] px-2 text-xs font-normal text-slate-600 dark:text-[#D8D5F2] outline-none focus:border-primary";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-none sm:max-w-none md:w-[min(1180px,95vw)] md:h-[min(760px,92vh)] rounded-2xl border-none shadow-deep p-0 overflow-hidden bg-[#F6F4FD] dark:bg-[#252257] flex flex-col">
        <div className="px-7 pt-6 pb-4 pr-16 shrink-0">
          <DialogHeader>
            <DialogTitle className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3]">Lançar em lote</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              Preencha como uma planilha e salve tudo de uma vez. <kbd className="font-sans">Enter</kbd> desce para a próxima linha; cole linhas de uma planilha (descrição, valor, data, categoria) na coluna Descrição ou suba um CSV.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" onClick={downloadTemplate} className="h-8 px-3 rounded-full bg-white dark:bg-[#312E68] border border-slate-200/70 dark:border-white/[0.15] text-xs font-medium text-slate-600 dark:text-[#D8D5F2] hover:border-primary hover:text-primary flex items-center gap-1.5">
              <FileDown size={14} /> Baixar modelo (CSV)
            </button>
            <button type="button" onClick={() => fileRef.current?.click()} className="h-8 px-3 rounded-full bg-white dark:bg-[#312E68] border border-slate-200/70 dark:border-white/[0.15] text-xs font-medium text-slate-600 dark:text-[#D8D5F2] hover:border-primary hover:text-primary flex items-center gap-1.5">
              <Upload size={14} /> Subir planilha preenchida
            </button>
            <input ref={fileRef} type="file" accept=".csv,text/csv,text/plain" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importCsv(f); }} />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="text-[11px] font-medium text-slate-400 dark:text-[#B4B0D8]">Aplicar a todas as linhas:</span>
            <label className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-[#C0BCE2]">Data
              <input className={cn(bulk, "w-28")} placeholder="dd/mm/aaaa" inputMode="numeric" onChange={(e) => { const dg = e.target.value.replace(/\D/g, '').slice(0, 8); e.target.value = dg.length > 4 ? `${dg.slice(0, 2)}/${dg.slice(2, 4)}/${dg.slice(4)}` : dg.length > 2 ? `${dg.slice(0, 2)}/${dg.slice(2)}` : dg; }} onBlur={(e) => { const d = parseDate(e.target.value); if (d) { applyAll({ date: d }); e.target.value = ''; } }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-[#C0BCE2]">Categoria
<div className="w-40"><CategoryCombobox className={cn(bulk, "w-full")} value="" categories={categories} emptyLabel="Buscar…" onChange={(name) => name && applyAll({ category: name })} /></div>
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-[#C0BCE2]">Cartão
              <CardPicker className={cn(bulk, "w-36")} value="" cards={cards} emptyLabel="Escolher…" noneLabel="Conta (sem cartão)" onChange={(id) => { if (id === '') applyAll({ cardId: '' }); else setRows(prev => prev.map(r => r.type === 'expense' ? { ...r, cardId: id } : r)); }} />
            </label>
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-auto px-7">
          <table ref={tableRef} className="w-full table-fixed text-left border-separate border-spacing-0 bg-white dark:bg-[#312E68] rounded-md shadow-soft">
            <thead>
              <tr>
                <th className={cn(th, "w-9 text-center rounded-tl-md")}>#</th>
                <th className={cn(th, "w-[128px]")}>TIPO</th>
                <th className={th}>DESCRIÇÃO</th>
                <th className={cn(th, "w-[120px]")}>VALOR (R$)</th>
                <th className={cn(th, "w-[136px]")}>DATA</th>
                <th className={cn(th, "w-[190px]")}>CATEGORIA</th>
                <th className={cn(th, "w-[150px]")}>CARTÃO</th>
                <th className={cn(th, "w-[88px] text-center")}>PAGO</th>
                <th className={cn(th, "w-9 rounded-tr-md")} />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const onCard = r.type === 'expense' && !!r.cardId;
                const rowFilled = isFilled(r);
                return (
                  <tr key={i} className={cn("group [&>td]:border-t [&>td]:border-slate-100 dark:[&>td]:border-white/5", rowFilled ? "bg-primary/[0.03]" : "")}>
                    <td className="text-center text-[11px] text-slate-300 dark:text-[#8985B8] tabular-nums">{i + 1}</td>
                    <td className="px-1.5 py-1">
                      <select
                        data-cell={`${i}:type`}
                        className={cn(cell, "font-medium", r.type === 'income' ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500 dark:text-rose-400")}
                        value={r.type}
                        onChange={(e) => update(i, { type: e.target.value as 'expense' | 'income', cardId: e.target.value === 'income' ? '' : r.cardId })}
                      >
                        <option value="expense">Despesa</option>
                        <option value="income">Receita</option>
                      </select>
                    </td>
                    <td className="px-1.5 py-1">
                      <input
                        data-cell={`${i}:description`}
                        className={cn(cell, bad(i, 'description'))}
                        value={r.description}
                        placeholder="Ex: Mercado"
                        onChange={(e) => update(i, { description: e.target.value })}
                        onPaste={(e) => handlePaste(i, e)}
                        onKeyDown={(e) => onCellEnter(e, i, 'description')}
                      />
                    </td>
                    <td className="px-1.5 py-1">
                      <input
                        data-cell={`${i}:amount`}
                        className={cn(cell, "tabular-nums text-right", bad(i, 'amount'))}
                        inputMode="decimal"
                        value={r.amount}
                        placeholder="0,00"
                        onChange={(e) => update(i, { amount: maskAmount(e.target.value) })}
                        onPaste={(e) => {
                          const t = e.clipboardData.getData('text').trim();
                          if (/^[\d.,\s]+$/.test(t)) { e.preventDefault(); const v = parseAmount(t); if (v > 0) update(i, { amount: brl(v) }); }
                        }}
                        onBlur={() => { const v = parseAmount(r.amount); if (v > 0) update(i, { amount: brl(v) }); }}
                        onKeyDown={(e) => {
                          if (e.key === '=') {
                            e.preventDefault();
                            const res = evaluateExpression(r.amount);
                            if (res !== null) update(i, { amount: brl(Math.abs(res)) });
                            return;
                          }
                          onCellEnter(e, i, 'amount');
                        }}
                      />
                    </td>
                    <td className="px-1.5 py-1">
                      <SegmentedDateInput
                        dataCell={`${i}:date`}
                        value={r.date}
                        onChange={(d) => update(i, { date: d })}
                        onKeyDown={(e) => onCellEnter(e, i, 'date')}
                        className={cn(cellBox, "px-2", bad(i, 'date'))}
                        inputClassName="bg-transparent outline-none text-sm font-normal text-slate-700 dark:text-[#EDEAF9]"
                      />
                    </td>
                    <td className="px-1.5 py-1">
                      <CategoryCombobox
                        dataCell={`${i}:category`}
                        className={cell}
                        value={r.category}
                        categories={categories}
                        onChange={(name) => update(i, { category: name })}
                        onKeyDown={(e) => onCellEnter(e, i, 'category')}
                      />
                    </td>
                    <td className="px-1.5 py-1">
                      <CardPicker dataCell={`${i}:card`} className={cn(cell, "cursor-pointer", r.type === 'income' && "opacity-40")} value={r.cardId} cards={cards} disabled={r.type === 'income'} onChange={(id) => update(i, { cardId: id })} />
                    </td>
                    <td className="text-center">
                      <input type="checkbox" className="size-4 accent-primary cursor-pointer disabled:opacity-30" checked={!onCard && r.paid} disabled={onCard} onChange={(e) => update(i, { paid: e.target.checked })} title={onCard ? 'Compra no cartão: pago junto com a fatura' : undefined} />
                    </td>
                    <td className="text-center">
                      <button type="button" onClick={() => setRows(prev => prev.length > 1 ? prev.filter((_, idx) => idx !== i) : prev)} className="w-7 h-7 rounded-full text-slate-300 dark:text-[#8985B8] opacity-0 group-hover:opacity-100 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center justify-center transition-opacity" aria-label="Remover linha">
                        <X size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <button type="button" onClick={() => setRows(prev => [...prev, ...Array.from({ length: 5 }, () => blank(prev[prev.length - 1]))])} className="mt-3 mb-5 text-xs font-medium text-primary hover:underline">+ Adicionar 5 linhas</button>
        </div>
        <div className="shrink-0 px-7 py-4 border-t border-slate-200/70 dark:border-white/[0.15] flex items-center justify-between gap-4 bg-[#F6F4FD] dark:bg-[#252257]">
          <div className="min-w-0 text-xs font-normal">
            {error ? (
              <p className="text-rose-500">{error}</p>
            ) : notice ? (
              <p className="text-emerald-600 dark:text-emerald-400">{notice}</p>
            ) : (
              <p className="text-slate-400 dark:text-[#B4B0D8] flex flex-wrap items-center gap-x-4 gap-y-1">
                <span><strong className="font-medium text-slate-600 dark:text-[#D8D5F2]">{filled.length}</strong> {filled.length === 1 ? 'linha' : 'linhas'}</span>
                <span>Receitas <strong className="font-medium text-emerald-600 dark:text-emerald-400 tabular-nums">R$ {brl(incomeTotal)}</strong></span>
                <span>Despesas <strong className="font-medium text-rose-500 dark:text-rose-400 tabular-nums">R$ {brl(expenseTotal)}</strong></span>
                <span>Saldo <strong className={cn("font-medium tabular-nums", total >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500 dark:text-rose-400")}>{total < 0 ? '-' : ''}R$ {brl(Math.abs(total))}</strong></span>
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button type="button" onClick={() => onOpenChange(false)} className="h-11 px-5 rounded-full text-sm font-medium text-slate-500 dark:text-[#D8D5F2] hover:bg-slate-100 dark:hover:bg-[#3B3874]">Cancelar</button>
            <Button onClick={save} disabled={saving || filled.length === 0} className="h-11 px-8 rounded-full font-medium text-sm bg-primary text-white hover:bg-primary/90 disabled:opacity-40">
              {saving ? 'Salvando…' : filled.length > 0 ? `Salvar ${filled.length} ${filled.length === 1 ? 'lançamento' : 'lançamentos'}` : 'Salvar lançamentos'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Escolha de cartão com o ícone do cartão (lançamento em lote). `value` '' = conta, sem cartão.
 * `emptyLabel` é o texto quando nada está escolhido; `noneLabel` (opcional) cria a opção "sem cartão".
 */
function CardPicker({
  value,
  cards,
  onChange,
  className,
  dataCell,
  disabled,
  emptyLabel = 'Conta',
  noneLabel
}: {
  value: string;
  cards: Card[];
  onChange: (cardId: string) => void;
  className?: string;
  dataCell?: string;
  disabled?: boolean;
  emptyLabel?: string;
  noneLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const current = cards.find(c => c.id === value);
  const optionCls = "w-full h-9 px-2.5 rounded-lg flex items-center gap-2 text-sm font-normal text-slate-700 dark:text-[#EDEAF9] hover:bg-slate-100 dark:hover:bg-[#3B3874] text-left";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={
        <button type="button" data-cell={dataCell} disabled={disabled} className={cn("flex items-center gap-2 text-left", className)}>
          {current ? <CardGlyph color={current.color} /> : <Wallet size={13} className="shrink-0 text-slate-400 dark:text-[#B4B0D8]" />}
          <span className={cn("flex-1 min-w-0 truncate", !current && "text-slate-400 dark:text-[#B4B0D8]")}>{current ? current.name : emptyLabel}</span>
          <ChevronDown size={13} className="shrink-0 text-slate-300 dark:text-[#8985B8]" />
        </button>
      } />
      <PopoverContent className="w-48 p-1.5 rounded-xl border-none shadow-deep bg-white dark:bg-[#312E68] z-[80]">
        {(noneLabel ?? emptyLabel) && (
          <button type="button" className={optionCls} onClick={() => { onChange(''); setOpen(false); }}>
            <Wallet size={13} className="shrink-0 text-slate-400 dark:text-[#B4B0D8]" /> {noneLabel ?? emptyLabel}
          </button>
        )}
        {cards.map(c => (
          <button key={c.id} type="button" className={cn(optionCls, c.id === value && "bg-primary/10 text-primary font-medium")} onClick={() => { onChange(c.id); setOpen(false); }}>
            <CardGlyph color={c.color} /> <span className="truncate">{c.name}</span>
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

function NavItem({ active, onClick, icon, label, collapsed = false, shortcut }: { active: boolean, onClick: () => void, icon: React.ReactNode, label: string, collapsed?: boolean, shortcut?: string }) {
  const hint = shortcut ? `${label} (${shortcut})` : label;
  return (
    <button
      onClick={onClick}
      title={shortcut || collapsed ? hint : undefined}
      aria-current={active ? 'page' : undefined}
      className={cn(
        "relative w-full flex items-center gap-3 h-11 rounded-xl text-sm transition-colors",
        collapsed ? "justify-center" : "px-3.5",
        active
          ? "bg-primary/10 text-primary font-medium"
          : "text-slate-500 dark:text-[#C0BCE2] font-normal hover:bg-slate-100 dark:hover:bg-[#3B3874] hover:text-slate-700 dark:hover:text-[#EDEAF9]"
      )}
    >
      {/* Marcador: pílula pequena dentro do item (some e aparece suavemente). */}
      <span className={cn("pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 w-1 rounded-full bg-primary transition-all duration-200", active ? "h-5 opacity-100" : "h-2 opacity-0")} />
      <span className="shrink-0 flex items-center justify-center">{icon}</span>
      {!collapsed && <span className="flex-1 text-left tracking-tight">{label}</span>}
      {!collapsed && shortcut && (
        <kbd className={cn("text-[10px] font-normal rounded px-1.5 py-0.5 border whitespace-nowrap shrink-0", active ? "border-primary/25 text-primary/70" : "border-slate-200/70 dark:border-white/[0.15] text-slate-400 dark:text-[#9C98C8]")}>{shortcut}</kbd>
      )}
    </button>
  );
}

function MobileNavItem({ active, onClick, icon }: { active: boolean, onClick: () => void, icon: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className="flex items-center justify-center h-11 w-11 shrink-0 active:scale-90 transition-transform"
    >
      <div className={cn("transition-colors duration-300", active ? "text-slate-800 dark:text-white" : "text-slate-400 dark:text-[#9C98C8]")}>
        {React.cloneElement(icon as React.ReactElement, { strokeWidth: active ? 2.25 : 1.75, size: 26 })}
      </div>
    </button>
  );
}

function StatCard({ title, value, icon, trend, subValue }: { title: string, value: number, icon: React.ReactNode, trend?: 'up' | 'down', subValue?: string }) {
  const [intPart, decPart] = formatMoney(value).split(',');
  return (
    <ShadcnCard className="border-none shadow-soft hover:shadow-deep transition-all duration-500 rounded-2xl group bg-white dark:bg-[#312E68] overflow-hidden relative">
      <div className="absolute top-0 right-0 w-32 h-32 bg-primary/5 rounded-full -mr-16 -mt-16 transition-transform group-hover:scale-125 duration-700"></div>
      <CardContent className="p-6 relative z-10">
        <div className="flex items-center gap-4 mb-3">
          <div className="p-3 bg-accent/80 rounded-2xl group-hover:bg-primary group-hover:text-white transition-all duration-500 shadow-sm shrink-0">
            {React.cloneElement(icon as React.ReactElement, { strokeWidth: 2.5, size: 20 })}
          </div>
          <p className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] tracking-tight truncate flex-1">{title}</p>
        </div>
        <p className="text-2xl font-heading font-normal tracking-tighter text-slate-800 dark:text-[#EDE9E3] truncate">
          R$ {intPart}<span className="text-slate-300 dark:text-[#8985B8]">,{decPart}</span>
        </p>
        {subValue && (
          <p className="text-[11px] font-normal text-slate-500 dark:text-[#C0BCE2] mt-4 flex items-center gap-2 truncate bg-slate-50 dark:bg-[#3B3874] px-4 py-2 rounded-full w-fit group-hover:bg-primary/5 group-hover:text-primary transition-colors">
            <span className="w-2 h-2 rounded-full bg-primary/40"></span>
            {subValue}
          </p>
        )}
      </CardContent>
    </ShadcnCard>
  );
}

function SwipeToConfirm({
  enabled,
  actionLabel,
  colorClass,
  onConfirm,
  children
}: {
  enabled: boolean,
  actionLabel: string,
  colorClass: string,
  onConfirm: () => void,
  children: React.ReactNode
}) {
  const dragX = useMotionValue(0);
  const revealScale = useTransform(dragX, [0, 45], [0.7, 1]);
  const [confirmed, setConfirmed] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  if (!enabled) return <div className="relative">{children}</div>;

  return (
    <div className="relative rounded-2xl overflow-hidden">
      {(isDragging || confirmed) && (
        <motion.div style={{ width: dragX }} className={cn("absolute inset-y-0 left-0 flex items-center rounded-2xl overflow-hidden", colorClass)}>
          <motion.div style={{ scale: revealScale }} className="flex items-center gap-2 ml-6 text-white font-medium text-sm whitespace-nowrap shrink-0">
            <CheckCircle2 size={18} strokeWidth={2.5} />
            {actionLabel}
          </motion.div>
        </motion.div>
      )}
      <motion.div
        drag={confirmed ? false : "x"}
        dragDirectionLock
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={{ left: 0, right: 0.6 }}
        dragMomentum={false}
        style={{ x: dragX }}
        onDragStart={() => setIsDragging(true)}
        onDragEnd={(_, info) => {
          setIsDragging(false);
          if (info.offset.x > 56) {
            setConfirmed(true);
            setTimeout(() => onConfirm(), 450);
          }
        }}
        className="relative rounded-2xl"
      >
        <div className={cn("transition-opacity duration-200", confirmed && "opacity-0")}>
          {children}
        </div>
        <AnimatePresence>
          {confirmed && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className={cn("absolute inset-0 flex items-center justify-center gap-2 text-white font-medium text-sm rounded-2xl", colorClass)}
            >
              <motion.div initial={{ scale: 0.4 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 400, damping: 15 }}>
                <CheckCircle2 size={22} strokeWidth={2.5} />
              </motion.div>
              {actionLabel}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}

function TransactionItem({
  transaction,
  personName,
  cardName,
  cardColor,
  onClick,
  onQuickConfirm,
  hideDate = false,
  hideStatus = false,
  categoryIcon,
  statusBadge,
  sharedWith,
  selection,
  onLongPress
}: {
  /** Segurar com o dedo (celular): entra no modo de seleção com este item marcado. */
  onLongPress?: () => void,
  transaction: Transaction,
  selection?: { checked: boolean; disabled?: boolean; onToggle: () => void },
  personName?: string,
  sharedWith?: Array<{ name: string; image?: string }>,
  cardName?: string,
  cardColor?: string,
  onClick?: () => void,
  onQuickConfirm?: () => void,
  hideDate?: boolean,
  hideStatus?: boolean,
  categoryIcon?: string,
  statusBadge?: { label: string; tone: 'done' | 'open' | 'waiting' }
}) {
  const formattedDate = format(parseISO(transaction.date), 'dd/MM/yyyy', { locale: ptBR });
  const canConfirm = !selection && !!onQuickConfirm && transaction.status !== 'actual' && !transaction.id.startsWith('bill-') && !transaction.id.startsWith('person-bill-') && !(transaction.id.startsWith('shared-') && transaction.type === 'income');
  // No computador não há arrastar: um "check" à direita pede confirmação.
  const isDesktop = typeof window !== 'undefined' && window.matchMedia('(min-width: 768px) and (pointer: fine)').matches;
  const [asking, setAsking] = useState(false);
  const lp = useRef<{ timer: ReturnType<typeof setTimeout> | null; x: number; y: number; fired: boolean }>({ timer: null, x: 0, y: 0, fired: false });
  const clearLongPress = () => { if (lp.current.timer) { clearTimeout(lp.current.timer); lp.current.timer = null; } };
  const doneLabel = transaction.type === 'income' ? 'recebido' : 'pago';

  return (
    <SwipeToConfirm
      enabled={canConfirm && !isDesktop}
      actionLabel={transaction.type === 'income' ? 'Recebido' : 'Pago'}
      colorClass={transaction.type === 'income' ? 'bg-emerald-400' : 'bg-primary'}
      onConfirm={() => onQuickConfirm?.()}
    >
      <div
        onClick={selection ? (selection.disabled ? undefined : selection.onToggle) : onClick}
        onPointerDown={(e) => {
          if (!onLongPress || selection || e.pointerType !== 'touch') return;
          clearLongPress();
          lp.current = { timer: setTimeout(() => { lp.current.timer = null; lp.current.fired = true; navigator.vibrate?.(15); onLongPress(); }, 450), x: e.clientX, y: e.clientY, fired: false };
        }}
        onPointerMove={(e) => { if (lp.current.timer && Math.hypot(e.clientX - lp.current.x, e.clientY - lp.current.y) > 10) clearLongPress(); }}
        onPointerUp={clearLongPress}
        onPointerCancel={clearLongPress}
        onPointerLeave={clearLongPress}
        onClickCapture={(e) => { if (lp.current.fired) { lp.current.fired = false; e.stopPropagation(); e.preventDefault(); } }}
        onContextMenu={onLongPress ? (e) => e.preventDefault() : undefined}
        className={cn(
          onLongPress && "select-none [-webkit-touch-callout:none]",
          "flex items-center justify-between gap-3 border rounded-2xl pl-3 pr-4 py-3 active:scale-[0.99] transition-all",
          selection?.disabled ? "opacity-50 cursor-not-allowed border-slate-200/70 dark:border-white/[0.15]" : "cursor-pointer",
          selection?.checked ? "border-primary bg-primary/5 dark:bg-primary/10" : !selection?.disabled && "border-slate-200/70 dark:border-white/[0.15]"
        )}
      >
        <div className="flex items-center gap-3 overflow-hidden flex-1 min-w-0">
          {selection && (
            <span
              role="checkbox"
              aria-checked={selection.checked}
              aria-disabled={selection.disabled}
              className={cn("w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors", selection.checked ? "bg-primary border-primary text-white" : "border-slate-300 dark:border-[#7E7AB0]")}
            >
              {selection.checked && <Check size={13} strokeWidth={3.5} />}
            </span>
          )}
          {categoryIcon ? (
            <div className="w-6 h-6 flex items-center justify-center shrink-0 text-base">
              {categoryIcon}
            </div>
          ) : !hideStatus && (
            canConfirm ? (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); if (isDesktop) setAsking(true); else onQuickConfirm?.(); }}
                title={transaction.type === 'income' ? 'Marcar como recebido' : 'Marcar como pago'}
                className={cn(
                  "w-6 h-6 flex items-center justify-center shrink-0 rounded-full active:scale-90 transition-transform",
                  transaction.type === 'income' ? "text-emerald-400" : "text-rose-400"
                )}
              >
                <Clock size={19} strokeWidth={2.5} />
              </button>
            ) : (
              <div className={cn(
                "w-6 h-6 flex items-center justify-center shrink-0",
                transaction.type === 'income' ? "text-emerald-400" : "text-rose-400"
              )}>
                {transaction.status === 'actual' ? (
                  <Check size={20} strokeWidth={2.5} />
                ) : (
                  <Clock size={19} strokeWidth={2.5} />
                )}
              </div>
            )
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 overflow-hidden">
              {!hideDate && (
                <span className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] tracking-tight shrink-0">
                  {formattedDate}
                </span>
              )}
              {transaction.installments && (
                <span className="text-[10px] font-semibold text-primary bg-primary/10 px-1.5 py-0.5 rounded-full shrink-0">
                  {transaction.installments.current}/{transaction.installments.total}
                </span>
              )}
              {sharedWith && sharedWith.length > 0 ? (
                <span
                  className="flex items-center gap-1 pl-1.5 pr-0.5 py-0.5 rounded-full bg-primary/10 shrink-0"
                  title={`Dividido com ${sharedWith.map(p => p.name).join(', ')}`}
                >
                  <span className="text-[11px] leading-none">🤝</span>
                  <span className="flex -space-x-1.5">
                    {sharedWith.slice(0, 3).map((p, i) => (
                      <PersonAvatar key={i} image={p.image} className="w-4 h-4 rounded-full ring-1 ring-white dark:ring-[#312E68]" />
                    ))}
                  </span>
                </span>
              ) : personName && (
                <span className="text-[11px] font-normal text-slate-400 dark:text-[#B4B0D8] truncate">· {personName}</span>
              )}
              {(cardName || transaction.linkedToCard) && (
                <span
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-[#3B3874] shrink-0"
                  title={[transaction.linkedToCard ? 'Receita vinculada à despesa' : '', cardName ? `Cartão ${cardName}` : ''].filter(Boolean).join(' · ')}
                >
                  {transaction.linkedToCard && <span className="text-[11px] leading-none">🔗</span>}
                  {cardName && (
                    <CardGlyph color={cardColor} />
                  )}
                </span>
              )}
              {transaction.pendingSync && (
                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full shrink-0 bg-slate-500/15 text-slate-500 dark:text-[#C0BCE2]">
                  Aguardando envio
                </span>
              )}
              {statusBadge && (
                <span className={cn(
                  "text-[10px] font-medium px-1.5 py-0.5 rounded-full shrink-0 flex items-center gap-0.5",
                  statusBadge.tone === 'done' && "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
                  statusBadge.tone === 'open' && "bg-amber-500/15 text-amber-600 dark:text-amber-400",
                  statusBadge.tone === 'waiting' && "bg-primary/15 text-primary"
                )}>
                  {statusBadge.tone === 'done' && <Check size={10} strokeWidth={3} />}
                  {statusBadge.label}
                </span>
              )}
            </div>
            <p className="text-base font-medium text-slate-800 dark:text-[#EDEAF9] tracking-tight truncate mt-0.5">{transaction.description.replace(/^Pagamento Fatura\b/, 'Fatura')}</p>
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <p className={cn(
            "font-heading font-medium tracking-tighter whitespace-nowrap text-base",
            transaction.type === 'income' || isCardRefund(transaction) ? "text-emerald-500" : "text-rose-400"
          )}>
            {isCardRefund(transaction) ? '−' : ''}R$ {formatMoney(transaction.amount)}
          </p>
          {isDesktop && canConfirm && (asking ? (
            <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => { setAsking(false); onQuickConfirm?.(); }}
                className={cn("h-8 px-3 rounded-full text-xs font-medium flex items-center gap-1", transaction.type === 'income' ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-rose-500/15 text-rose-500 dark:text-rose-400")}
              >
                <Check size={13} strokeWidth={3} /> Marcar como {doneLabel}
              </button>
              <button
                type="button"
                onClick={() => setAsking(false)}
                className="w-8 h-8 rounded-full text-slate-400 dark:text-[#B4B0D8] hover:bg-slate-100 dark:hover:bg-[#3B3874] flex items-center justify-center"
                aria-label="Cancelar"
              >
                <X size={14} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setAsking(true); }}
              title={`Marcar como ${doneLabel}`}
              aria-label={`Marcar como ${doneLabel}`}
              className={cn(
                "w-7 h-7 rounded-full border-[1.5px] border-dashed flex items-center justify-center transition-colors",
                transaction.type === 'income'
                  ? "border-emerald-400/70 text-emerald-400/0 hover:text-emerald-500 hover:bg-emerald-500/10"
                  : "border-rose-400/70 text-rose-400/0 hover:text-rose-500 hover:bg-rose-500/10"
              )}
            >
              <Check size={13} strokeWidth={3} />
            </button>
          ))}
        </div>
      </div>
    </SwipeToConfirm>
  );
}
