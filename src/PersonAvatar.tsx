import { cn } from '@/lib/utils';

/** Devolve a foto só se for uma foto de verdade (ignora os placeholders aleatórios antigos). */
export const personImageOrNull = (image?: string | null): string | null =>
  image && !/picsum\.photos/i.test(image) ? image : null;

/**
 * Foto da pessoa. Sem foto, mostra uma silhueta genérica (cabeça + ombros).
 * O tamanho e o formato vêm do `className` (ex.: "w-10 h-10 rounded-full").
 */
export function PersonAvatar({
  image,
  className,
  bgClassName = 'bg-slate-300 dark:bg-[#5B5698]',
  silhouetteClassName = 'text-white dark:text-white/70',
  alt = ''
}: {
  image?: string | null;
  className?: string;
  bgClassName?: string;
  silhouetteClassName?: string;
  alt?: string;
}) {
  const src = personImageOrNull(image);
  return (
    <span className={cn('relative inline-flex items-center justify-center overflow-hidden shrink-0', !src && bgClassName, className)}>
      {src ? (
        <img src={src} alt={alt} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
      ) : (
        <svg viewBox="0 0 24 24" className={cn('w-full h-full', silhouetteClassName)} aria-hidden="true" focusable="false">
          <circle cx="12" cy="9.2" r="4.1" fill="currentColor" />
          <path d="M3.2 24.5c0-5.3 3.9-8.6 8.8-8.6s8.8 3.3 8.8 8.6z" fill="currentColor" />
        </svg>
      )}
    </span>
  );
}
