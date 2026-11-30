import React, { useMemo, useRef, useState } from 'react';
import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { cn } from '@/lib/utils';

type Cat = { id: string; name: string; icon?: string };

/** Minúsculas, sem acento e sem emoji/símbolos do começo ("🛒 Mercado" → "mercado"). */
export const normalizeCategoryText = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .toLowerCase()
    .trim();

/**
 * Campo de categoria com busca: digite parte do nome (o emoji do começo é ignorado)
 * e escolha na lista. ↑/↓ navegam, Enter escolhe, Esc fecha.
 * `value` é o nome da categoria ('' = "Outras").
 */
export function CategoryCombobox({
  value,
  categories,
  onChange,
  onKeyDown,
  className,
  dataCell,
  emptyLabel = 'Outras'
}: {
  value: string;
  categories: Cat[];
  onChange: (name: string) => void;
  /** Recebe as teclas que o campo não tratou (ex.: Enter com a lista fechada). */
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  className?: string;
  dataCell?: string;
  emptyLabel?: string;
}) {
  const current = categories.find(c => c.name === value);
  const label = current ? `${current.icon ? `${current.icon} ` : ''}${current.name}` : '';
  const [query, setQuery] = useState<string | null>(null); // null = não está editando
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const anchor = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const matches = useMemo(() => {
    const q = normalizeCategoryText(query ?? '');
    const list = categories.filter(c => !q || normalizeCategoryText(c.name).includes(q));
    // Quem começa com o texto vem primeiro.
    return q ? [...list].sort((a, b) => Number(!normalizeCategoryText(a.name).startsWith(q)) - Number(!normalizeCategoryText(b.name).startsWith(q))) : list;
  }, [categories, query]);

  const pick = (name: string) => {
    onChange(name);
    setQuery(null);
    setOpen(false);
  };

  const scrollTo = (i: number) => {
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-idx="${i}"]`)?.scrollIntoView({ block: 'nearest' }));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { setOpen(true); setHi(0); return; }
      const n = Math.max(0, Math.min(matches.length - 1, hi + (e.key === 'ArrowDown' ? 1 : -1)));
      setHi(n);
      scrollTo(n);
      return;
    }
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setQuery(null);
      setOpen(false);
      return;
    }
    if (e.key === 'Enter' && open) {
      e.preventDefault();
      if (matches[hi]) { pick(matches[hi].name); onKeyDown?.(e); }
      return;
    }
    onKeyDown?.(e);
  };

  return (
    <div ref={anchor} className="relative w-full">
      <input
        data-cell={dataCell}
        type="text"
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        className={cn(className)}
        value={query ?? label}
        placeholder={emptyLabel}
        onFocus={(e) => { e.currentTarget.select(); }}
        onClick={() => { if (!open) { setQuery(''); setOpen(true); setHi(0); } }}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); setHi(0); }}
        onBlur={() => {
          // Ao sair: com texto digitado, escolhe a 1ª opção da lista; vazio = "Outras".
          if (query !== null) {
            if (query.trim() === '') { if (value !== '') onChange(''); }
            else if (matches[hi]) onChange(matches[hi].name);
          }
          setQuery(null);
          setOpen(false);
        }}
        onKeyDown={handleKeyDown}
      />
      <PopoverPrimitive.Root open={open && matches.length > 0}>
        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Positioner anchor={anchor} side="bottom" align="start" sideOffset={4} className="isolate z-[90]">
            <PopoverPrimitive.Popup
              initialFocus={false}
              finalFocus={false}
              className="w-[220px] max-h-56 overflow-hidden rounded-xl bg-white dark:bg-[#312E68] shadow-deep ring-1 ring-black/5 dark:ring-white/[0.15] outline-hidden"
              onMouseDown={(e) => e.preventDefault()}
            >
              <div ref={listRef} className="max-h-56 overflow-y-auto p-1">
                {matches.map((c, i) => (
                  <button
                    key={c.id}
                    type="button"
                    tabIndex={-1}
                    data-idx={i}
                    onMouseEnter={() => setHi(i)}
                    onClick={() => pick(c.name)}
                    className={cn(
                      "w-full flex items-center gap-2 rounded-lg px-2.5 h-8 text-left text-sm font-normal text-slate-700 dark:text-[#EDEAF9]",
                      i === hi && "bg-primary/10 text-primary dark:text-white",
                      c.name === value && "font-medium"
                    )}
                  >
                    <span className="w-5 text-center shrink-0">{c.icon}</span>
                    <span className="truncate">{c.name}</span>
                  </button>
                ))}
              </div>
            </PopoverPrimitive.Popup>
          </PopoverPrimitive.Positioner>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
    </div>
  );
}
