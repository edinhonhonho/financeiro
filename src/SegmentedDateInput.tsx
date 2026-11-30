import React, { useEffect, useRef, useState } from 'react';
import { format, getDaysInMonth, isValid, parse } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { Calendar as CalendarIcon } from 'lucide-react';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

type Parts = { d: string; m: string; y: string };
type Seg = 0 | 1 | 2;
const KEYS = ['d', 'm', 'y'] as const;
const RANGES: Array<[number, number]> = [[0, 2], [3, 5], [6, 10]];
const LENGTHS = [2, 2, 4];
const EMPTY: Parts = { d: '', m: '', y: '' };

const partsFromISO = (v: string): Parts => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split('-');
    return { d, m, y };
  }
  return EMPTY;
};

const toISO = (p: Parts): string => {
  if (p.d.length !== 2 || p.m.length !== 2 || p.y.length !== 4) return '';
  const date = parse(`${p.d}/${p.m}/${p.y}`, 'dd/MM/yyyy', new Date());
  return isValid(date) ? format(date, 'yyyy-MM-dd') : '';
};

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Mostra "dd/mm/aaaa", com `_` nos dígitos ainda não digitados de um campo parcial. */
const render = (p: Parts) => {
  const seg = (v: string, len: number, placeholder: string) => (v === '' ? placeholder : v.padEnd(len, '_'));
  return `${seg(p.d, 2, 'dd')}/${seg(p.m, 2, 'mm')}/${seg(p.y, 4, 'aaaa')}`;
};

/** Se dia/mês/ano estão completos, ajusta o dia ao último dia do mês (31/04 → 30/04). */
const clampDay = (p: Parts): Parts => {
  if (p.d.length === 2 && p.m.length === 2 && p.y.length === 4) {
    const last = getDaysInMonth(new Date(Number(p.y), Number(p.m) - 1, 1));
    if (Number(p.d) > last) return { ...p, d: pad2(last) };
  }
  return p;
};

/** Interpreta texto colado: dd/mm/aaaa, dd/mm (ano atual) ou aaaa-mm-dd. */
const parsePasted = (raw: string): Parts | null => {
  const v = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return partsFromISO(v);
  const m = v.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/);
  if (!m) return null;
  const year = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : String(new Date().getFullYear());
  const p = clampDay({ d: pad2(Number(m[1])), m: pad2(Number(m[2])), y: year });
  return toISO(p) ? p : null;
};

/**
 * Campo de data com segmentos (dia / mês / ano), como o <input type="date"> nativo:
 * clicar (ou usar ←/→) seleciona um segmento e o que for digitado edita só ele.
 * As barras já vêm no lugar, ↑/↓ ajustam o segmento e o botão abre o calendário.
 * `value` e `onChange` usam ISO (yyyy-MM-dd); '' quando a data está incompleta.
 */
export function SegmentedDateInput({
  value,
  onChange,
  onKeyDown,
  className,
  inputClassName,
  dataCell
}: {
  value: string;
  onChange: (iso: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  className?: string;
  inputClassName?: string;
  dataCell?: string;
}) {
  const [parts, setParts] = useState<Parts>(() => partsFromISO(value));
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const seg = useRef<Seg>(0);
  const fresh = useRef(true); // o próximo dígito começa o segmento do zero
  const clicking = useRef(false);

  // Mudanças vindas de fora (calendário, "aplicar a todas", importação de CSV…).
  useEffect(() => {
    if (value) {
      if (toISO(parts) !== value) setParts(partsFromISO(value));
    } else if (toISO(parts) !== '') {
      setParts(EMPTY);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const text = render(parts);

  // Mantém a seleção visível no segmento ativo depois de cada renderização.
  useEffect(() => {
    const el = inputRef.current;
    if (el && document.activeElement === el) {
      const [a, b] = RANGES[seg.current];
      el.setSelectionRange(a, b);
    }
  });

  const commit = (next: Parts) => {
    const fixed = clampDay(next);
    setParts(fixed);
    onChange(toISO(fixed));
  };

  const go = (to: number) => {
    seg.current = Math.max(0, Math.min(2, to)) as Seg;
    fresh.current = true;
    const [a, b] = RANGES[seg.current];
    inputRef.current?.setSelectionRange(a, b);
  };

  const segFromCaret = () => {
    const pos = inputRef.current?.selectionStart ?? 0;
    return pos <= 2 ? 0 : pos <= 5 ? 1 : 2;
  };

  const typeDigit = (digit: string) => {
    const i = seg.current;
    const key = KEYS[i];
    const cur = fresh.current ? '' : parts[key];
    let next = cur + digit;
    let advance = false;
    if (key === 'd') {
      if (cur === '' && Number(digit) > 3) { next = `0${digit}`; advance = true; }
      else if (next.length === 2) { next = pad2(Math.min(31, Math.max(1, Number(next)))); advance = true; }
    } else if (key === 'm') {
      if (cur === '' && Number(digit) > 1) { next = `0${digit}`; advance = true; }
      else if (next.length === 2) { next = pad2(Math.min(12, Math.max(1, Number(next)))); advance = true; }
    } else if (next.length >= 4) {
      next = next.slice(0, 4);
    }
    commit({ ...parts, [key]: next });
    if (advance && i < 2) { go(i + 1); } else { fresh.current = false; }
  };

  const step = (dir: 1 | -1) => {
    const i = seg.current;
    const key = KEYS[i];
    const now = new Date();
    const month = Number(parts.m) || now.getMonth() + 1;
    const year = Number(parts.y) || now.getFullYear();
    const cur = Number(parts[key]) || (key === 'd' ? now.getDate() : key === 'm' ? now.getMonth() + 1 : now.getFullYear()) - (parts[key] ? 0 : dir);
    let n = cur + dir;
    if (key === 'd') { const last = getDaysInMonth(new Date(year, month - 1, 1)); n = n < 1 ? last : n > last ? 1 : n; }
    else if (key === 'm') n = n < 1 ? 12 : n > 12 ? 1 : n;
    else n = Math.min(9999, Math.max(1, n));
    commit({ ...parts, [key]: key === 'y' ? String(n).padStart(4, '0') : pad2(n) });
    fresh.current = true;
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) { onKeyDown?.(e); return; }
    const k = e.key;
    if (/^\d$/.test(k)) { e.preventDefault(); typeDigit(k); return; }
    if (k === 'ArrowLeft') { e.preventDefault(); go(seg.current - 1); return; }
    if (k === 'ArrowRight') { e.preventDefault(); go(seg.current + 1); return; }
    if (k === 'ArrowUp') { e.preventDefault(); step(1); return; }
    if (k === 'ArrowDown') { e.preventDefault(); step(-1); return; }
    if (k === '/' || k === '.' || k === '-' || k === ' ') { e.preventDefault(); go(seg.current + 1); return; }
    if (k === 'Backspace' || k === 'Delete') {
      e.preventDefault();
      const key = KEYS[seg.current];
      if (parts[key] === '' && k === 'Backspace') { go(seg.current - 1); return; }
      commit({ ...parts, [key]: '' });
      fresh.current = true;
      return;
    }
    if (k === 'Tab') {
      if (!e.shiftKey && seg.current < 2) { e.preventDefault(); go(seg.current + 1); return; }
      if (e.shiftKey && seg.current > 0) { e.preventDefault(); go(seg.current - 1); return; }
      return;
    }
    if (k.length === 1) { e.preventDefault(); return; } // outras letras/símbolos não entram
    onKeyDown?.(e);
  };

  const selected = (() => { const iso = toISO(parts); return iso ? parse(iso, 'yyyy-MM-dd', new Date()) : undefined; })();

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className={cn("flex items-center gap-1", className)}>
        <input
          ref={inputRef}
          data-cell={dataCell}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={text}
          aria-label="Data (dia, mês e ano)"
          className={cn("flex-1 min-w-0 tabular-nums", inputClassName)}
          onChange={() => { /* controlado por onKeyDown */ }}
          onMouseDown={() => { clicking.current = true; }}
          onClick={() => { clicking.current = false; go(segFromCaret()); }}
          onFocus={() => { if (!clicking.current) setTimeout(() => go(seg.current), 0); }}
          onBlur={() => {
            clicking.current = false;
            // Data incompleta volta para a última data válida (ou fica vazia).
            if (toISO(parts) === '') setParts(partsFromISO(value));
          }}
          onKeyDown={handleKeyDown}
          onPaste={(e) => {
            const p = parsePasted(e.clipboardData.getData('text'));
            e.preventDefault();
            if (p) commit(p);
          }}
        />
        <PopoverTrigger render={
          <button type="button" tabIndex={-1} className="shrink-0 w-7 h-7 rounded-md flex items-center justify-center text-slate-400 dark:text-[#B4B0D8] hover:text-primary hover:bg-slate-100 dark:hover:bg-white/10" aria-label="Abrir calendário">
            <CalendarIcon size={14} />
          </button>
        } />
      </div>
      <PopoverContent className="w-auto p-2 rounded-2xl border-none shadow-deep bg-white dark:bg-[#312E68] z-[80]">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected}
          locale={ptBR}
          onSelect={(date) => {
            if (date) {
              const p = partsFromISO(format(date, 'yyyy-MM-dd'));
              setParts(p);
              onChange(format(date, 'yyyy-MM-dd'));
              setOpen(false);
              requestAnimationFrame(() => inputRef.current?.focus());
            }
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
