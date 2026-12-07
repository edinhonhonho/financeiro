import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * No celular, o recharts abre o pop-up ao tocar/arrastar o dedo no gráfico, mas nunca recebe
 * o "mouseleave" — então ele fica preso na tela. Este hook some com o pop-up:
 *  - um instante depois de tirar o dedo do gráfico;
 *  - na hora, ao tocar em qualquer lugar fora dele.
 *
 * Para limpar por completo (pop-up, cursor e ponto destacado), o gráfico é remontado
 * trocando a `key` (use `chartKey` no <ResponsiveContainer>).
 *
 * Uso:
 *   const tip = useTransientTooltip();
 *   <div ref={tip.ref} {...tip.touchProps}>
 *     <ResponsiveContainer key={tip.chartKey}>…</ResponsiveContainer>
 *   </div>
 */
export function useTransientTooltip(delayMs = 1200) {
  const ref = useRef<HTMLDivElement>(null);
  const [chartKey, setChartKey] = useState(0);
  const timer = useRef<number | undefined>(undefined);
  const touched = useRef(false);

  const cancel = useCallback(() => window.clearTimeout(timer.current), []);
  const reset = useCallback(() => {
    window.clearTimeout(timer.current);
    if (!touched.current) return;
    touched.current = false;
    setChartKey(k => k + 1);
  }, []);

  useEffect(() => {
    const onOutside = (e: TouchEvent) => {
      if (!touched.current) return;
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return;
      reset();
    };
    document.addEventListener('touchstart', onOutside, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onOutside);
      window.clearTimeout(timer.current);
    };
  }, [reset]);

  const start = useCallback(() => { touched.current = true; cancel(); }, [cancel]);
  const end = useCallback(() => {
    cancel();
    timer.current = window.setTimeout(reset, delayMs);
  }, [cancel, reset, delayMs]);

  return {
    ref,
    chartKey,
    touchProps: { onTouchStart: start, onTouchMove: start, onTouchEnd: end, onTouchCancel: end },
  };
}
