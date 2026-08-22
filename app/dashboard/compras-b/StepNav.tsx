'use client';

import { ChevronRight } from 'lucide-react';
import type { CaseStageKey } from './caseShared';

// ── StepNav — el TREN DE ETAPAS de la solicitud (reestructura B.1) ──────────
// Seis tarjetas numeradas, prominentes, en la parte superior del espacio de
// trabajo: se leen como un flujo (1 → 6), no como filtros perdidos entre
// datos. Señal de activo = la del sistema (barra de acento con navglow +
// bg-nav-on, patrón del rail/árbol cascada — DS §7); el resto de la tarjeta
// queda neutra (el acento es firma, no relleno). Cada tarjeta lleva una
// sub-línea de pulso (conteo vivo) para que el tren también cuente el estado.

export type StepDef = {
  key: CaseStageKey;
  label: string;
  /** Pulso del paso (conteo corto, vivo). */
  sub: string;
};

export function StepNav({ steps, active, onChange }: {
  steps: StepDef[];
  active: CaseStageKey;
  onChange: (s: CaseStageKey) => void;
}) {
  return (
    <nav aria-label="Pasos de la solicitud" className="mb-4">
      <ol className="flex items-stretch gap-1 overflow-x-auto pb-0.5">
        {steps.map((s, i) => {
          const on = active === s.key;
          return (
            <li key={s.key} className="flex min-w-0 flex-1 items-center gap-1">
              <button
                type="button"
                onClick={() => onChange(s.key)}
                aria-current={on ? 'step' : undefined}
                title={s.label}
                className={[
                  'relative flex h-full w-full min-w-0 items-center gap-2.5 overflow-hidden rounded-card border px-3 py-2 text-left transition-theme',
                  on ? 'border-line-2 bg-nav-on' : 'border-line bg-surface-2 hover:bg-raise',
                ].join(' ')}
              >
                {on && (
                  <span aria-hidden className="absolute bottom-1.5 left-0 top-1.5 w-[2.5px] rounded bg-accent animate-navglow" />
                )}
                <span
                  className={[
                    'grid h-6 w-6 shrink-0 place-items-center rounded-input border text-ui-sm font-semibold tabular-nums transition-theme',
                    on
                      ? 'border-transparent bg-accent-soft text-accent-ink'
                      : 'border-line bg-inset text-muted',
                  ].join(' ')}
                >
                  {i + 1}
                </span>
                <span className="min-w-0">
                  <span className={`block truncate text-ui-base font-semibold leading-tight ${on ? 'text-accent-ink' : 'text-fg'}`}>
                    {s.label}
                  </span>
                  <span className="block truncate text-ui-label tabular-nums leading-tight text-faint">
                    {s.sub}
                  </span>
                </span>
              </button>
              {i < steps.length - 1 && (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-faint" strokeWidth={2} aria-hidden />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
