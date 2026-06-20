'use client';

// ── PedidoDrawer — detalle de un pedido (carril) ────────────────────────────
// Overlay lateral (excepción declarada al click-to-open inline, DS §7: un board
// no expande inline; su detalle es un drawer). Cabecera (etapa, urgencia, mensaje
// de OT) + tabla de ítems (marcar pedido al proveedor, precio vivo, consultar,
// cargar precio reusando PriceAddForm) + footer (faltan N por pedir, cancelar).
// Optimistic en toda mutación (lo orquesta SolicitudesClient).

import { useEffect, useState } from 'react';
import { X, MessageSquare, Check, Ban, Clock, StickyNote, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { IN, SEL } from '@/lib/ui-classes';
import { fmtArsInt } from '../helpers';
import { PriceAddForm } from '../PriceAddForm';
import { ConsultaThread } from '@/components/ui/ConsultaThread';
import { HoverTooltip } from '@/components/ui/HoverTooltip';
import { postRequestItemMessage } from './actions';
import { ReasonPromptModal } from './ReasonPromptModal';
import type { UsdRateInfo } from '@/lib/usd-rate';
import type { Supplier, Unit } from '../types';
import type { ObraVM, CarrilVM, ItemVM, MessageVM, CarrilStage } from './types';
import { STAGE_LABEL } from './types';

type AskSupplier = { id: string | null; text: string | null };

// Tono del pill de etapa en la cabecera (mismos colores que el tablero).
const STAGE_PILL: Record<CarrilStage, string> = {
  solicitud: 'border-line-2 bg-surface-2 text-muted',
  proceso:   'border-transparent bg-info-soft text-info',
  prov:      'border-transparent bg-warn-soft text-warn',
  listo:     'border-transparent bg-accent-soft text-accent-ink',
  cancelado: 'border-transparent bg-neg-soft text-neg',
};

function fmtAskedAr(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('es-AR', {
    day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}
function fmtDateAr(iso: string): string {
  const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso);
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

export function PedidoDrawer({
  obra, carril, suppliers, units, usdRateInfo,
  onClose, onToggleAsked, onPriceSaved, onCancelItem, onCancelPedido,
  onSaveDraft, onClearDraft,
}: {
  obra: ObraVM;
  carril: CarrilVM;
  suppliers: Supplier[];
  units: Unit[];
  usdRateInfo: UsdRateInfo;
  onClose: () => void;
  onToggleAsked: (itemId: string, asked: boolean, supplier: AskSupplier) => void;
  onPriceSaved: (resolvedItemIds: string[]) => void;
  onCancelItem: (itemId: string) => void;
  onCancelPedido: (reason: string) => void;
  onSaveDraft: (itemId: string, currency: 'ARS' | 'USD', price: number, note: string | null) => void;
  onClearDraft: (itemId: string) => void;
}) {
  const [cancelOpen, setCancelOpen] = useState(false);
  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') onClose(); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const live = carril.items.filter((i) => i.status !== 'cancelled');
  const faltanPorPedir = live.filter((i) => i.status === 'open' && !i.askedAt).length;
  const isActive = carril.headerStatus === 'open' || carril.headerStatus === 'in_progress';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-sm motion-safe:animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={`Pedido de ${obra.name}`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="flex h-full w-full max-w-2xl flex-col bg-surface shadow-modal transition-theme">
        {/* Cabecera */}
        <header className="shrink-0 border-b border-line px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-ui-heading font-semibold tracking-ui-tight text-fg">
                  {carril.revisionLabel ?? (carril.requestType === 'composition' ? 'Compuesto' : 'Solicitud')}
                </h2>
                <span className={`shrink-0 rounded-chip border px-1.5 py-0.5 text-ui-label font-medium ${STAGE_PILL[carril.stage]}`}>
                  {STAGE_LABEL[carril.stage]}
                </span>
              </div>
              <p className="mt-0.5 truncate text-ui-base text-muted">{obra.name}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar"
              className="shrink-0 rounded-btn p-1 text-muted transition-theme hover:bg-row-hover hover:text-fg"
            >
              <X className="h-5 w-5" strokeWidth={2} />
            </button>
          </div>

          {/* Urgencia — SÓLO LECTURA del lado Compras (la fija OT, no Compras). */}
          {carril.isUrgent && (
            <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-btn border border-warn bg-warn-soft px-2.5 py-1 text-ui-base font-medium text-warn">
              <Clock className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
              Urgente{carril.targetDate ? ` · vence ${fmtDateAr(carril.targetDate)}` : ''}
            </div>
          )}

          {/* Mensaje de OT */}
          {carril.note && (
            <p className="mt-2.5 rounded-input border border-line bg-inset px-2.5 py-1.5 text-ui-base italic text-muted">
              &ldquo;{carril.note}&rdquo;
            </p>
          )}

          {/* Sub-tanda D — OT solicitó cancelar este pedido (señal; Compras decide). */}
          {carril.cancelRequested && isActive && (
            <div className="mt-2.5 flex items-start gap-2 rounded-input border border-neg bg-neg-soft px-3 py-2 text-ui-base text-neg">
              <Ban className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              <div className="min-w-0">
                <p className="font-medium">Oficina Técnica solicitó cancelar este pedido.</p>
                {carril.cancelRequestReason && <p className="mt-0.5 text-muted">&ldquo;{carril.cancelRequestReason}&rdquo;</p>}
                <p className="mt-0.5 text-muted">Revisá y decidí: cancelalo abajo o seguí trabajándolo.</p>
              </div>
            </div>
          )}
        </header>

        {/* Tabla de ítems */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
          {/* Leyenda del resalte de "dato cambiado por OT" (Opción C). */}
          {live.some((i) => i.slotChanges.length > 0) && (
            <p className="mb-2 flex flex-wrap items-center gap-1.5 rounded-input border-l-2 border-l-info bg-info-soft/40 px-2.5 py-1.5 text-ui-sm text-muted">
              <span className="text-faint line-through">anterior</span>
              <ArrowRight className="h-3.5 w-3.5 text-info" strokeWidth={2} aria-hidden />
              <span className="font-medium text-fg">nuevo</span>
              <span>= dato cambiado por Oficina Técnica · conseguí el valor nuevo.</span>
            </p>
          )}
          {live.length === 0 ? (
            <p className="py-8 text-center text-ui-base text-faint">Este pedido no tiene ítems vivos.</p>
          ) : (
            <ul className="divide-y divide-line rounded-card border border-line">
              {live.map((it) => (
                <ItemRow
                  key={it.id}
                  item={it}
                  suppliers={suppliers}
                  units={units}
                  usdRateInfo={usdRateInfo}
                  canAct={isActive}
                  onToggleAsked={(asked, supplier) => onToggleAsked(it.id, asked, supplier)}
                  onPriceSaved={onPriceSaved}
                  onCancel={() => onCancelItem(it.id)}
                  onSaveDraft={(currency, price, note) => onSaveDraft(it.id, currency, price, note)}
                  onClearDraft={() => onClearDraft(it.id)}
                />
              ))}
            </ul>
          )}
        </div>

        {/* Footer — avance de la cotización + cancelar */}
        <footer className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-5 py-3">
          {(() => {
            const total = live.length;
            const conPrecio = live.filter((i) => i.status === 'resolved').length;
            const esperando = live.filter((i) => i.status === 'open' && i.askedAt).length;
            return (
              <div className="min-w-[200px] flex-1">
                <div className="flex items-center justify-between text-ui-sm text-muted">
                  <span>Avance</span>
                  <span className="tabular-nums">
                    <b className="font-medium text-fg">{conPrecio}/{total}</b> con precio
                  </span>
                </div>
                <div className="mt-1 flex h-2 gap-0.5 overflow-hidden rounded-full bg-bar-track">
                  <div className="h-full bg-pos" style={{ width: `${total ? (conPrecio / total) * 100 : 0}%` }} />
                  <div className="h-full bg-warn" style={{ width: `${total ? (esperando / total) * 100 : 0}%` }} />
                </div>
              </div>
            );
          })()}
          <span className={`text-ui-base font-medium tabular-nums ${faltanPorPedir > 0 ? 'text-warn' : 'text-accent-ink'}`}>
            {faltanPorPedir > 0 ? `Faltan ${faltanPorPedir} por pedir` : 'Todo pedido'}
          </span>
          {isActive && (
            <Button variant="danger" size="sm" onClick={() => setCancelOpen(true)}>
              Cancelar pedido
            </Button>
          )}
        </footer>
      </div>

      {cancelOpen && (
        <ReasonPromptModal
          title="Cancelar pedido"
          message="Se cancela el pedido y sus ítems sin precio. Podés dejar un motivo (opcional)."
          confirmLabel="Cancelar pedido"
          danger
          placeholder="Motivo de la cancelación (opcional)…"
          onConfirm={(reason) => { onCancelPedido(reason); setCancelOpen(false); }}
          onClose={() => setCancelOpen(false)}
        />
      )}
    </div>
  );
}

// ── Fila de ítem ────────────────────────────────────────────────────────────
function fmtDraftAmount(price: number, currency: 'ARS' | 'USD' | null): string {
  if (currency === 'USD') return `US$ ${price.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;
  return `$ ${fmtArsInt(price)}`;
}

function ItemRow({
  item, suppliers, units, usdRateInfo, canAct, onToggleAsked, onPriceSaved, onCancel,
  onSaveDraft, onClearDraft,
}: {
  item: ItemVM;
  suppliers: Supplier[];
  units: Unit[];
  usdRateInfo: UsdRateInfo;
  canAct: boolean;
  onToggleAsked: (asked: boolean, supplier: AskSupplier) => void;
  onPriceSaved: (resolvedItemIds: string[]) => void;
  onCancel: () => void;
  onSaveDraft: (currency: 'ARS' | 'USD', price: number, note: string | null) => void;
  onClearDraft: () => void;
}) {
  const [loadingPrice, setLoadingPrice] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);
  const [messages, setMessages] = useState<MessageVM[]>(item.messages);
  const [threadOpen, setThreadOpen] = useState(false);
  const [msgError, setMsgError] = useState<string | null>(null);
  const supplierName = item.askedSupplierId
    ? suppliers.find((s) => s.id === item.askedSupplierId)?.name ?? 'proveedor'
    : item.askedSupplierText;

  // Hilo de consulta: append optimista; revert + aviso inline si el server falla.
  async function sendMessage(body: string) {
    const tmpId = `tmp-${Date.now()}`;
    const temp: MessageVM = { id: tmpId, authorRole: 'compras', body, createdAt: new Date().toISOString() };
    setMessages((prev) => [...prev, temp]);
    setMsgError(null);
    const res = await postRequestItemMessage(item.id, body);
    if ('error' in res) {
      setMessages((prev) => prev.filter((m) => m.id !== tmpId));
      setMsgError(res.error);
    } else {
      setMessages((prev) => prev.map((m) => (m.id === tmpId ? res.message : m)));
    }
  }

  const showThreadToggle = canAct || messages.length > 0;

  return (
    <li className="px-3 py-2.5">
      <div className="flex items-start gap-2.5">
        {/* Columna de NOTA de OT (E1): ámbar + tooltip si hay comentario; gris si no. */}
        <NoteIcon otNote={item.otNote} />

        <div className="min-w-0 flex-1">
          <p className="text-ui-body text-fg">{item.designation}</p>

          {/* Slots que OT modificó vs el oficial previo (Opción C, borde frío). */}
          {item.slotChanges.length > 0 && (
            <div className="mt-1 space-y-0.5">
              {item.slotChanges.map((ch) => (
                <div
                  key={ch.label}
                  className="flex flex-wrap items-center gap-1.5 rounded-r border-l-2 border-l-info bg-info-soft/40 py-0.5 pl-2 pr-1.5 text-ui-sm"
                >
                  <span className="text-ui-label uppercase tracking-label text-faint">{ch.label}</span>
                  {ch.before && <span className="text-faint line-through">{ch.before}</span>}
                  <ArrowRight className="h-3 w-3 shrink-0 text-info" strokeWidth={2} aria-hidden />
                  <span className="font-medium text-fg">{ch.after}</span>
                </div>
              ))}
            </div>
          )}

          {item.unitSymbol && item.slotChanges.every((c) => c.label !== 'Unidad') && (
            <span className="mt-0.5 inline-block text-ui-sm text-muted">un: {item.unitSymbol}</span>
          )}

          {/* Precio BORRADOR (sub-tanda F) — claramente distinto del oficial. */}
          {item.draftPrice != null && (
            <div className="mt-1 inline-flex items-center gap-1.5 rounded-chip border border-warn bg-warn-soft px-2 py-0.5 text-ui-sm text-warn">
              <span className="h-1.5 w-1.5 rounded-full bg-warn" />
              <span className="font-semibold uppercase tracking-label text-ui-label">Borrador</span>
              <span className="font-medium tabular-nums">{fmtDraftAmount(item.draftPrice, item.draftCurrency)}</span>
              {item.draftAt && <span className="text-faint tabular-nums">· {fmtDateAr(item.draftAt)}</span>}
              {item.draftNote && (
                <HoverTooltip label={item.draftNote}>
                  <StickyNote className="h-3 w-3 cursor-help" strokeWidth={2} aria-label={`Nota del borrador: ${item.draftNote}`} />
                </HoverTooltip>
              )}
              {canAct && (
                <button
                  type="button"
                  onClick={onClearDraft}
                  title="Quitar el borrador"
                  className="ml-0.5 hover:brightness-110"
                >
                  <X className="h-3 w-3" strokeWidth={2} />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Precio vivo (sin estado técnico interno — punto 7c). */}
        <div className="shrink-0 text-right">
          {item.status === 'resolved' ? (
            <span className="text-ui-body font-medium text-accent-ink tabular-nums">
              {item.resolvedPriceArs != null ? `$ ${fmtArsInt(item.resolvedPriceArs)}` : 'Resuelto'}
            </span>
          ) : item.askedAt ? (
            <span className="text-ui-sm text-warn">esperando…</span>
          ) : (
            <span className="text-ui-sm text-faint">— por pedir</span>
          )}
        </div>
      </div>

      {/* Acciones (sólo si el pedido está activo y el ítem abierto) */}
      {canAct && item.status === 'open' && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {/* Marcar pedido al proveedor */}
          <AskControl
            asked={!!item.askedAt}
            askedAt={item.askedAt}
            supplierName={supplierName}
            suppliers={suppliers}
            onToggle={onToggleAsked}
          />

          {/* Cargar precio (reusa el sistema existente) */}
          {item.catalogItemId && (
            <button
              type="button"
              onClick={() => { setLoadingPrice((p) => !p); setDraftOpen(false); }}
              className="inline-flex items-center gap-1 rounded-btn border border-cta-border bg-cta-bg px-2.5 py-1 text-ui-sm font-semibold text-white transition-theme hover:brightness-110"
            >
              {loadingPrice ? 'Cerrar' : 'Cargar precio'}
            </button>
          )}

          {/* Cargar como BORRADOR (precio informal por ítem; salida puntual, el
              default sigue siendo oficial). */}
          <button
            type="button"
            onClick={() => { setDraftOpen((p) => !p); setLoadingPrice(false); }}
            className="inline-flex items-center gap-1 rounded-btn border border-warn bg-warn-soft px-2.5 py-1 text-ui-sm font-medium text-warn transition-theme hover:brightness-110"
          >
            {draftOpen ? 'Cerrar' : item.draftPrice != null ? 'Editar borrador' : 'Borrador'}
          </button>

          {/* Cancelar ítem */}
          <button
            type="button"
            onClick={onCancel}
            title="Dar de baja este ítem"
            className="ml-auto rounded-btn px-1.5 py-1 text-ui-sm text-neg transition-theme hover:brightness-110"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
      )}

      {/* Hilo de consulta por ítem (Compras↔OT) */}
      {showThreadToggle && (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setThreadOpen((p) => !p)}
            className={`inline-flex items-center gap-1 rounded-btn border px-2 py-1 text-ui-sm transition-theme ${
              threadOpen
                ? 'border-accent bg-accent-soft text-accent-ink'
                : 'border-line-2 bg-surface-2 text-muted hover:text-fg'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" strokeWidth={2} />
            Consultar{messages.length > 0 ? ` (${messages.length})` : ''}
          </button>
          {threadOpen && (
            <ConsultaThread
              messages={messages}
              canPost={canAct}
              onSend={sendMessage}
              error={msgError}
              placeholder="Consulta para OT (ej. esta UPS, ¿online o interactiva?)…"
            />
          )}
        </div>
      )}

      {/* Form de carga de precio (inline, reuso) */}
      {loadingPrice && item.catalogItemId && (
        <div className="mt-2 rounded-card border border-cta-border bg-accent-soft p-3">
          <PriceAddForm
            itemId={item.catalogItemId}
            requestItemId={item.id}
            suppliers={suppliers}
            usdRateInfo={usdRateInfo}
            itemUnitSymbol={item.unitSymbol}
            units={units}
            // Componente de receta (recipeIdSnapshot) → marca fija, sin variante.
            // Ítem simple → variante habilitada si OT fijó una marca.
            lockedBrand={item.brandLocked ? (item.brandSnapshot ?? undefined) : undefined}
            allowVariant={!item.recipeIdSnapshot}
            onDone={() => setLoadingPrice(false)}
            onSaved={(ids) => { onPriceSaved(ids); setLoadingPrice(false); }}
          />
        </div>
      )}

      {/* Form de precio BORRADOR (simplificado: moneda + precio + origen) */}
      {draftOpen && canAct && item.status === 'open' && (
        <DraftPriceForm
          initialCurrency={item.draftCurrency ?? 'ARS'}
          initialPrice={item.draftPrice}
          initialNote={item.draftNote}
          onSave={(currency, price, note) => { onSaveDraft(currency, price, note); setDraftOpen(false); }}
          onCancel={() => setDraftOpen(false)}
        />
      )}
    </li>
  );
}

// ── Form de precio BORRADOR (sub-tanda F) — simplificado a moneda + precio ────
function DraftPriceForm({
  initialCurrency, initialPrice, initialNote, onSave, onCancel,
}: {
  initialCurrency: 'ARS' | 'USD';
  initialPrice: number | null;
  initialNote: string | null;
  onSave: (currency: 'ARS' | 'USD', price: number, note: string | null) => void;
  onCancel: () => void;
}) {
  const [currency, setCurrency] = useState<'ARS' | 'USD'>(initialCurrency);
  const [price, setPrice] = useState(initialPrice != null ? String(initialPrice) : '');
  const [note, setNote] = useState(initialNote ?? '');
  const [err, setErr] = useState<string | null>(null);

  function submit() {
    const p = Number(price);
    if (!Number.isFinite(p) || p <= 0) { setErr('Ingresá un precio mayor a 0'); return; }
    onSave(currency, p, note.trim() || null);
  }

  return (
    <div className="mt-2 space-y-2 rounded-card border border-warn/40 bg-warn-soft/40 p-3">
      <p className="text-ui-sm text-muted">
        Precio <b className="text-warn">borrador</b> (informal, no oficial). No cuenta para el
        catálogo y vive sólo en este pedido — empujá a cargar el oficial cuando lo consigas.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-0.5 text-ui-sm text-muted">
          Moneda
          <select value={currency} onChange={(e) => setCurrency(e.target.value as 'ARS' | 'USD')} className={`${SEL} w-24`}>
            <option value="ARS">ARS</option>
            <option value="USD">USD</option>
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-ui-sm text-muted">
          Precio
          <input
            type="number"
            step="0.01"
            min="0"
            value={price}
            onChange={(e) => { setPrice(e.target.value); setErr(null); }}
            placeholder="0,00"
            className={`${IN} w-32`}
          />
        </label>
        <label className="flex min-w-[140px] flex-1 flex-col gap-0.5 text-ui-sm text-muted">
          Origen (opcional)
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="ej. Mercado Libre"
            className={IN}
          />
        </label>
      </div>
      {err && <p className="text-ui-sm text-neg">{err}</p>}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-btn px-2.5 py-1 text-ui-sm text-muted transition-theme hover:text-fg"
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={submit}
          className="rounded-btn border border-warn bg-warn-soft px-3 py-1 text-ui-sm font-semibold text-warn transition-theme hover:brightness-110"
        >
          Guardar borrador
        </button>
      </div>
    </div>
  );
}

// ── Columna de NOTA de OT (E1) ──────────────────────────────────────────────
// Ícono de nota: ÁMBAR + tooltip (por encima de todo) cuando OT dejó un comentario
// ("OT te quiere decir algo"); gris/atenuado cuando no hay nota. Distinto del
// resalte de slot modificado (Opción C, borde frío).
function NoteIcon({ otNote }: { otNote: string | null }) {
  if (!otNote) {
    return <StickyNote className="mt-0.5 h-4 w-4 shrink-0 text-faint/30" strokeWidth={2} aria-hidden />;
  }
  return (
    <HoverTooltip label={otNote} className="mt-0.5">
      <StickyNote
        className="h-4 w-4 shrink-0 cursor-help text-warn"
        strokeWidth={2}
        aria-label={`Nota de Oficina Técnica: ${otNote}`}
      />
    </HoverTooltip>
  );
}

// ── Control "marcar pedido al proveedor" ────────────────────────────────────
function AskControl({
  asked, askedAt, supplierName, suppliers, onToggle,
}: {
  asked: boolean;
  askedAt: string | null;
  supplierName: string | null;
  suppliers: Supplier[];
  onToggle: (asked: boolean, supplier: AskSupplier) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [supplierId, setSupplierId] = useState<string>('');
  const [otherText, setOtherText] = useState('');

  if (asked) {
    // Estado "Pedido" en NARANJA (warn) + fecha/hora del pedido (para reclamar al proveedor).
    return (
      <span className="inline-flex flex-col gap-0.5">
        <span className="inline-flex items-center gap-1.5 rounded-btn border border-warn bg-warn-soft px-2 py-1 text-ui-sm font-medium text-warn">
          <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
          Pedido{supplierName ? ` a ${supplierName}` : ''}
          <button
            type="button"
            onClick={() => onToggle(false, { id: null, text: null })}
            title="Deshacer pedido"
            className="ml-0.5 text-warn hover:brightness-110"
          >
            <Ban className="h-3.5 w-3.5" strokeWidth={2} />
          </button>
        </span>
        {askedAt && (
          <span className="pl-1 text-ui-label text-faint tabular-nums">{fmtAskedAr(askedAt)}</span>
        )}
      </span>
    );
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className="inline-flex items-center gap-1 rounded-btn border border-line-2 bg-surface-2 px-2 py-1 text-ui-sm text-muted transition-theme hover:text-fg"
      >
        Marcar pedido
      </button>
    );
  }

  function confirm() {
    if (supplierId === '__other__') {
      const text = otherText.trim();
      if (!text) return;
      onToggle(true, { id: null, text });
    } else if (supplierId) {
      onToggle(true, { id: supplierId, text: null });
    } else {
      return;
    }
    setEditing(false);
  }

  return (
    <span className="inline-flex items-center gap-1.5">
      <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className={`${SEL} w-auto`}>
        <option value="">Proveedor…</option>
        {suppliers.map((s) => (
          <option key={s.id} value={s.id}>{s.name}</option>
        ))}
        <option value="__other__">Otro (texto)…</option>
      </select>
      {supplierId === '__other__' && (
        <input
          value={otherText}
          onChange={(e) => setOtherText(e.target.value)}
          placeholder="Proveedor"
          className={`${IN} w-32`}
        />
      )}
      <button
        type="button"
        onClick={confirm}
        className="rounded-btn border border-cta-border bg-cta-bg px-2 py-1 text-ui-sm font-semibold text-white hover:brightness-110"
      >
        OK
      </button>
      <button
        type="button"
        onClick={() => setEditing(false)}
        className="rounded-btn px-1.5 py-1 text-ui-sm text-muted hover:text-fg"
      >
        <X className="h-3.5 w-3.5" strokeWidth={2} />
      </button>
    </span>
  );
}
