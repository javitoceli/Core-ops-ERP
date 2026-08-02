'use client';

// Switch base reutilizable (§4) — toggle booleano de un click, denso, por
// tokens (3 temas). Accesible: role="switch" + aria-checked, operable por
// teclado (button nativo). Tamaño pensado para forms compactos de planilla.

export function Switch(props: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  /** Etiqueta corta a la derecha del toggle (opcional). */
  label?: string;
  title?: string;
  className?: string;
}) {
  const { checked, onChange, disabled, label, title, className } = props;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      title={title}
      onClick={() => onChange(!checked)}
      className={[
        'inline-flex items-center gap-1.5 select-none disabled:opacity-50 disabled:cursor-not-allowed',
        className ?? '',
      ].join(' ')}
    >
      <span
        aria-hidden
        className={[
          'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-theme',
          checked ? 'bg-accent-deep border-transparent' : 'bg-inset border-line-2',
        ].join(' ')}
      >
        <span
          className={[
            'absolute h-3 w-3 rounded-full bg-white shadow-sm transition-all',
            checked ? 'left-3.5' : 'left-0.5',
          ].join(' ')}
        />
      </span>
      {label && (
        <span className={`text-[10px] ${checked ? 'text-fg font-medium' : 'text-muted'}`}>
          {label}
        </span>
      )}
    </button>
  );
}
