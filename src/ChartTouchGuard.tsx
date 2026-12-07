import type { ReactNode } from 'react';
import { useTransientTooltip } from './useTransientTooltip';

/**
 * Envolve um gráfico do recharts para o pop-up não ficar preso na tela do celular.
 * O filho recebe uma `key` que muda quando o pop-up precisa sumir (remonta o gráfico).
 */
export function ChartTouchGuard({ children, className }: { children: (chartKey: number) => ReactNode; className?: string }) {
  const tip = useTransientTooltip();
  return (
    <div ref={tip.ref} {...tip.touchProps} className={className}>
      {children(tip.chartKey)}
    </div>
  );
}
