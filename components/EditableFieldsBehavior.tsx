'use client';

// ── Comportamiento GLOBAL de campos editables (fuente única, punto 8) ───────
// Aplica a TODOS los inputs de texto/número de la aplicación, por delegación
// de eventos (sin tocar cada componente):
//   · Al recibir foco (click o tab), el contenido queda SELECCIONADO: tipear
//     reemplaza, no concatena.
//   · Escape restaura el valor que tenía el campo al recibir el foco.
//   · Enter confirma (blur) — los onKeyDown locales existentes siguen valiendo.
//   · Pegar un número con separador de miles en un campo numérico
//     (inputmode decimal/numeric) lo normaliza vía normalizePastedNumber:
//     "1.500.000" pegado = un millón quinientos mil (sólo en el paste).
// Compatible con inputs controlados de React: la restauración usa el setter
// nativo + evento 'input' burbujeante para que React re-renderice su estado.

import { useEffect } from 'react';
import { normalizePastedNumber } from '@/lib/parseDecimalAr';

const SKIP_TYPES = new Set(['checkbox', 'radio', 'file', 'date', 'month', 'color', 'range', 'button', 'submit', 'reset', 'hidden']);

function isEditableInput(el: EventTarget | null): el is HTMLInputElement {
  return el instanceof HTMLInputElement && !SKIP_TYPES.has(el.type) && !el.readOnly && !el.disabled;
}

function setNativeValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

export function EditableFieldsBehavior() {
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target;
      if (!isEditableInput(el)) return;
      el.dataset.prevValue = el.value;
      // select() directo puede perderse contra el click que dio el foco.
      requestAnimationFrame(() => {
        if (document.activeElement === el) el.select();
      });
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target;
      if (!isEditableInput(el)) return;
      if (e.key === 'Escape') {
        const prev = el.dataset.prevValue;
        if (prev !== undefined && prev !== el.value) {
          setNativeValue(el, prev);
          // La restauración consume el Escape (no cierra el modal de arriba).
          e.stopPropagation();
        }
      } else if (e.key === 'Enter' && !e.shiftKey) {
        // Confirmar = blur (los commits existentes viven en onBlur). No se
        // frena el default: un form con submit nativo sigue submiteando.
        el.blur();
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      const el = e.target;
      if (!isEditableInput(el)) return;
      const mode = (el.getAttribute('inputmode') ?? '').toLowerCase();
      if (mode !== 'decimal' && mode !== 'numeric') return;
      const text = e.clipboardData?.getData('text') ?? '';
      const normalized = normalizePastedNumber(text);
      if (normalized === text.trim()) return;
      e.preventDefault();
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? el.value.length;
      setNativeValue(el, el.value.slice(0, start) + normalized + el.value.slice(end));
    };

    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('paste', onPaste, true);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('paste', onPaste, true);
    };
  }, []);
  return null;
}
