// ── lib/comprasExport.ts ────────────────────────────────────────────────────
// Export PDF/Excel de Compras B — opción (a): SIN dependencias nuevas.
//   · Excel = CSV con BOM UTF-8, separador ';' y decimal coma (convención
//     es-AR: Excel lo abre directo con columnas y acentos correctos).
//   · PDF = ventana de impresión del navegador con documento print-friendly
//     (el usuario elige "Guardar como PDF"). El documento impreso NO es UI de
//     la app: usa estilos de papel propios (blanco/negro), excepción declarada
//     al sistema de tokens (igual criterio que el backdrop de CenteredOverlay).
// Fuente única consumida por CasePanel (planilla) y OrdersStage (orden).

export type CsvCell = string | number | null | undefined;

function csvCell(v: CsvCell): string {
  if (v == null) return '';
  if (typeof v === 'number') {
    // Decimal coma, sin separador de miles (Excel es-AR lo parsea como número).
    return String(Math.round(v * 100) / 100).replace('.', ',');
  }
  const s = String(v);
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Descarga un CSV apto Excel (BOM + ';'). rows[0] = encabezados. */
export function downloadCsv(filename: string, rows: CsvCell[][]): void {
  const body = rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
  const blob = new Blob(['﻿' + body], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Escapa texto para interpolar en el HTML del documento imprimible. */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// C5 — mecanismo de impresión por IFRAME OCULTO (fix del bug about:blank).
// El mecanismo anterior (`window.open('', '_blank', 'noopener')`) está roto en
// Chrome: con `noopener` el handle devuelto es null → se abría la ventana vacía
// y la función retornaba sin escribir el documento ni disparar print(). El
// iframe oculto no depende de popups ni de handles: se escribe el documento en
// su contentDocument y se imprime desde su contentWindow. El iframe es un
// SINGLETON persistente (se reescribe en cada impresión, nunca se remueve):
// así no hay carrera entre el diálogo de impresión y la limpieza del DOM.
let printFrame: HTMLIFrameElement | null = null;

/** Imprime un documento print-friendly (diálogo del navegador → Guardar como
 *  PDF) usando un iframe oculto. Robusto: sin popups, sin document.write en
 *  ventana nueva. */
export function openPrintWindow(title: string, bodyHtml: string): void {
  if (!printFrame || !printFrame.isConnected) {
    printFrame = document.createElement('iframe');
    printFrame.setAttribute('aria-hidden', 'true');
    printFrame.tabIndex = -1;
    // Oculto pero renderizable (display:none impide el layout de impresión).
    printFrame.style.position = 'fixed';
    printFrame.style.right = '0';
    printFrame.style.bottom = '0';
    printFrame.style.width = '0';
    printFrame.style.height = '0';
    printFrame.style.border = '0';
    printFrame.style.visibility = 'hidden';
    document.body.appendChild(printFrame);
  }
  const doc = printFrame.contentDocument;
  const win = printFrame.contentWindow;
  if (!doc || !win) return;
  doc.open();
  doc.write(`<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: #111;
         margin: 24px; font-size: 12px; }
  h1 { font-size: 16px; margin: 0 0 2px; }
  h2 { font-size: 13px; margin: 16px 0 6px; }
  p.meta { color: #555; margin: 0 0 4px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 1px solid #bbb; padding: 4px 6px; text-align: left; vertical-align: top; }
  th { background: #f0f0f0; font-size: 10px; text-transform: uppercase; letter-spacing: .04em; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  tr.total td { font-weight: 700; background: #f7f7f7; }
  .muted { color: #777; }
  .warn { color: #a15c00; }
  @media print { body { margin: 10mm; } }
</style>
</head>
<body>${bodyHtml}</body>
</html>`);
  doc.close();
  // Dar un tick para que el layout del documento asiente antes del diálogo.
  setTimeout(() => {
    try {
      win.focus();
      win.print();
    } catch { /* iframe reescrito o navegación en curso */ }
  }, 150);
}

/** Monto ARS para el documento imprimible (entero, es-AR). */
export function printMoney(n: number): string {
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}

/** Cantidad es-AR para el documento imprimible. */
export function printQty(q: number): string {
  return Number.isInteger(q) ? q.toLocaleString('es-AR') : q.toFixed(2).replace('.', ',');
}

/** Fecha date-only o ISO → DD/MM/YY (sin sorpresas de TZ). */
export function printDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = iso.slice(0, 10).split('-');
  if (d.length !== 3) return '—';
  return `${d[2]}/${d[1]}/${d[0].slice(2)}`;
}
