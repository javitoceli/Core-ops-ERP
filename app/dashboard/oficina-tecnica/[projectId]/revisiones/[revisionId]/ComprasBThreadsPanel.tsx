'use client';

// ── ComprasBThreadsPanel — pestaña espejo del chat por línea de Compras B ────
// (Tanda 3 Compras B, mig 062). Compras B pregunta parado en una línea de su
// planilla congelada; OT lee y responde acá, sin salir de la revisión. Panel
// modal centrado (CenteredOverlay, patrón Solicitud de precio / Resumen),
// hilo compartido ConsultaThread (display: compras_b → burbuja 'compras').
// El estado local es espejo de props (resync por useEffect) + optimista en el
// envío; la llegada de mensajes nuevos entra por realtime → router.refresh.

import { useMemo, useState, useEffect } from 'react';
import { MessageSquare, Search } from 'lucide-react';
import { CenteredOverlay } from '@/components/ui/CenteredOverlay';
import { ConsultaThread, type ThreadMessage, type ThreadAttachment } from '@/components/ui/ConsultaThread';
import { matchesQuery } from '@/lib/textSearch';
import { postComprasBLineMessage } from './actions';
import { getLineAttachmentUrl } from '@/app/dashboard/compras-b/actions';

export type ComprasBLineLite = {
  id: string;
  designation: string;
  category_name: string | null;
  qty_total: number;
  unit_symbol: string | null;
  brand: string | null;
  last_read_ot_at: string | null;
};

export type ComprasBLineMessageRow = {
  id: string;
  line_id: string;
  author_role: 'compras_b' | 'ot';
  body: string;
  created_at: string;
  /** Adjuntos del mensaje (A4, mig 064) — metadata embebida; URL perezosa. */
  attachments?: { id: string; file_name: string; mime_type: string; storage_path: string }[];
};

/** No-leídos por línea para el lado OT (mensajes de Compras B posteriores al
 *  sello, con override optimista local). Exportado para el badge de la topbar. */
export function otUnreadByLine(
  lines: ComprasBLineLite[],
  messages: ComprasBLineMessageRow[],
  readOverride: Record<string, string>,
): Map<string, number> {
  const lastRead = new Map<string, string | null>();
  for (const l of lines) lastRead.set(l.id, readOverride[l.id] ?? l.last_read_ot_at);
  const out = new Map<string, number>();
  for (const m of messages) {
    if (m.author_role !== 'compras_b') continue;
    const seal = lastRead.get(m.line_id);
    if (seal && m.created_at <= seal) continue;
    if (!lastRead.has(m.line_id)) continue;
    out.set(m.line_id, (out.get(m.line_id) ?? 0) + 1);
  }
  return out;
}

export default function ComprasBThreadsPanel(props: {
  open: boolean;
  onClose: () => void;
  revisionLabel: string;
  lines: ComprasBLineLite[];
  messages: ComprasBLineMessageRow[];
  readOverride: Record<string, string>;
  onMarkRead: (lineId: string) => void;
}) {
  const { open, onClose, revisionLabel, lines, messages, readOverride, onMarkRead } = props;

  // Espejo local de mensajes: refleja el envío optimista de OT; los mensajes
  // nuevos de Compras B llegan por resync de props (realtime → refresh).
  const [localMsgs, setLocalMsgs] = useState<ComprasBLineMessageRow[]>(messages);
  useEffect(() => { setLocalMsgs(messages); }, [messages]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A4 — cache local de URLs firmadas (carga perezosa al tocar el adjunto).
  const [attUrlById, setAttUrlById] = useState<Record<string, string>>({});

  async function openAttachment(att: ThreadAttachment) {
    if (att.url) { window.open(att.url, '_blank', 'noopener'); return; }
    const res = await getLineAttachmentUrl(att.id);
    if ('error' in res) { setError(res.error); return; }
    setAttUrlById((prev) => ({ ...prev, [att.id]: res.url }));
    window.open(res.url, '_blank', 'noopener');
  }

  const msgsByLine = useMemo(() => {
    const m = new Map<string, ComprasBLineMessageRow[]>();
    for (const msg of localMsgs) {
      if (!m.has(msg.line_id)) m.set(msg.line_id, []);
      m.get(msg.line_id)!.push(msg);
    }
    return m;
  }, [localMsgs]);

  const unreadByLine = useMemo(
    () => otUnreadByLine(lines, localMsgs, readOverride),
    [lines, localMsgs, readOverride],
  );

  // Con consultas: orden no-leídos primero, después último mensaje más reciente.
  const withThread = useMemo(() => {
    const list = lines.filter((l) => (msgsByLine.get(l.id)?.length ?? 0) > 0);
    const lastAt = (id: string) => {
      const ms = msgsByLine.get(id) ?? [];
      return ms.length ? ms[ms.length - 1].created_at : '';
    };
    return list.sort((a, b) => {
      const ua = unreadByLine.get(a.id) ?? 0;
      const ub = unreadByLine.get(b.id) ?? 0;
      if ((ua > 0) !== (ub > 0)) return ua > 0 ? -1 : 1;
      return lastAt(b.id).localeCompare(lastAt(a.id));
    });
  }, [lines, msgsByLine, unreadByLine]);

  const others = useMemo(() => {
    const q = query.trim();
    return lines
      .filter((l) => (msgsByLine.get(l.id)?.length ?? 0) === 0)
      .filter((l) => !q || matchesQuery(`${l.designation} ${l.category_name ?? ''} ${l.brand ?? ''}`, q))
      .sort((a, b) => a.designation.localeCompare(b.designation));
  }, [lines, msgsByLine, query]);

  if (!open) return null;

  function toggleLine(l: ComprasBLineLite) {
    const opening = expanded !== l.id;
    if (opening && (unreadByLine.get(l.id) ?? 0) > 0) onMarkRead(l.id);
    setExpanded(opening ? l.id : null);
    setError(null);
  }

  function handleSend(line: ComprasBLineLite, body: string) {
    const tmp: ComprasBLineMessageRow = {
      id: `tmp-otmsg-${Math.random().toString(36).slice(2)}`,
      line_id: line.id,
      author_role: 'ot',
      body,
      created_at: new Date().toISOString(),
    };
    setLocalMsgs((prev) => [...prev, tmp]);
    void (async () => {
      const r = await postComprasBLineMessage(line.id, body);
      if ('error' in r) {
        // Revert + aviso inline (patrón optimista con revert).
        setLocalMsgs((prev) => prev.filter((m) => m.id !== tmp.id));
        setError(r.error);
        return;
      }
      setLocalMsgs((prev) => prev.map((m) => (m.id === tmp.id
        ? { ...m, id: r.message.id, created_at: r.message.createdAt }
        : m)));
    })();
  }

  function renderLineRow(l: ComprasBLineLite) {
    const ms = msgsByLine.get(l.id) ?? [];
    const unread = unreadByLine.get(l.id) ?? 0;
    const isOpen = expanded === l.id;
    return (
      <li key={l.id} className="border-t border-line first:border-t-0">
        <button
          type="button"
          onClick={() => toggleLine(l)}
          className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-row-hover transition-theme"
        >
          <MessageSquare
            className={`h-3.5 w-3.5 shrink-0 ${unread > 0 ? 'text-info motion-safe:animate-pulse' : ms.length > 0 ? 'text-muted' : 'text-faint'}`}
            strokeWidth={2}
            aria-hidden
          />
          <span className="min-w-0 flex-1 truncate text-ui-base text-fg" title={l.designation}>
            {l.designation}
            {l.brand && <span className="ml-1.5 text-ui-sm text-muted">{l.brand}</span>}
          </span>
          <span className="shrink-0 text-ui-label text-faint">{l.category_name ?? '—'}</span>
          {ms.length > 0 && (
            <span className="shrink-0 text-ui-label tabular-nums text-muted">{ms.length} msj</span>
          )}
          {unread > 0 && (
            <span className="shrink-0 rounded-chip bg-info-soft border border-info px-1.5 py-0.5 text-[9px] font-semibold tabular-nums text-info">
              {unread} sin leer
            </span>
          )}
        </button>
        {isOpen && (
          <div className="px-3 pb-3">
            <ConsultaThread
              messages={ms.map((m): ThreadMessage => ({
                id: m.id,
                authorRole: m.author_role === 'compras_b' ? 'compras' : 'ot',
                body: m.body,
                createdAt: m.created_at,
                attachments: m.attachments?.map((a): ThreadAttachment => ({
                  id: a.id, name: a.file_name, mimeType: a.mime_type,
                  url: attUrlById[a.id] ?? null,
                })),
              }))}
              canPost
              onSend={(body) => handleSend(l, body)}
              onOpenAttachment={openAttachment}
              error={error}
              placeholder="Responder a Compras B…"
            />
          </div>
        )}
      </li>
    );
  }

  return (
    <CenteredOverlay onClose={onClose} ariaLabel="Consultas de Compras B">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-card border border-line-2 bg-surface shadow-modal motion-safe:animate-pop-in">
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 border-b border-line bg-surface-2 px-5 py-3">
          <div className="min-w-0">
            <h2 className="text-ui-body font-semibold text-fg">Consultas de Compras B</h2>
            <p className="truncate text-ui-sm text-muted">
              {revisionLabel} — hilos por ítem de la planilla de compra (en vivo)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 text-ui-sm text-faint hover:text-fg transition-theme"
          >
            Cerrar ✕
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {withThread.length === 0 ? (
            <p className="rounded-md border border-dashed border-line bg-surface-2 py-8 text-center text-ui-sm text-faint italic">
              Sin consultas de Compras B todavía. Cuando Compras pregunte sobre un
              ítem de su planilla, el hilo aparece acá en vivo.
            </p>
          ) : (
            <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
              <div className="px-3 py-1.5 bg-inset border-b border-line">
                <h3 className="text-ui-label font-semibold uppercase tracking-label text-muted">
                  Con consultas
                </h3>
              </div>
              <ul>{withThread.map(renderLineRow)}</ul>
            </div>
          )}

          {/* Iniciar hilo en cualquier otra línea de la planilla */}
          <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              aria-expanded={showAll}
              className="w-full flex items-center justify-between px-3 py-1.5 bg-inset hover:bg-row-hover transition-theme"
            >
              <h3 className="text-ui-label font-semibold uppercase tracking-label text-muted">
                Otras líneas de la planilla
              </h3>
              <span className="text-ui-label text-faint">{showAll ? 'ocultar' : `mostrar (${others.length})`}</span>
            </button>
            {showAll && (
              <>
                <div className="flex items-center gap-1.5 border-t border-line px-3 py-1.5">
                  <Search className="h-3.5 w-3.5 shrink-0 text-faint" strokeWidth={2} aria-hidden />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Buscar línea…"
                    className="w-full bg-transparent text-ui-sm text-fg placeholder:text-faint focus:outline-none"
                  />
                </div>
                <ul className="max-h-64 overflow-y-auto">{others.map(renderLineRow)}</ul>
              </>
            )}
          </div>
        </div>
      </div>
    </CenteredOverlay>
  );
}
