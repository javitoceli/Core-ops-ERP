'use client';

// ── PedidoDrawer — detalle de un pedido (carril), LISTA FUSIONADA ───────────
// Drawer lateral ancho (excepción declarada al click-to-open inline, DS §7: un
// board no expande inline; su detalle es un drawer). Replica la maqueta aprobada
// `docs/bocetos/lista-pedidos-fusionada.html` en tokens semánticos del Design
// System (nunca color crudo). Planilla densa de 8 columnas:
//   Ítem (designación + categoría·familia + "parte de <compuesto>") · Cant. ·
//   Unidad · Marca (candado si OT fijó) · Estado (chip de madurez + referencia en
//   tooltip) · Obs (nota ámbar) · Gestión (bloque entre divisorias) · Acciones
//   (slots fijos).
// Acciones cableadas a la lógica viva: markRequestItemAsked, PriceAddForm/
// addSupplierPrice (+ variante), PriceEditForm/updateSupplierPrice (sobrescribe el
// precio vivo), saveDraftPrice/clearDraftPrice, cancelar. Optimistic UI (lo
// orquesta SolicitudesClient). Madurez = lib/priceAging (precio referenciado).

import { Fragment, useEffect, useState } from 'react';
import {
  X, Mail, MessageSquare, Check, Ban, Clock, StickyNote, Lock,
  Pencil, Plus, Truck, Trash2, Layers,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { IN, SEL } from '@/lib/ui-classes';
import { fmtArsInt } from '../helpers';
import { maturityLabel, maturityTone, MATURITY_LABEL } from '@/lib/priceMaturity';
import { PriceAddForm } from '../PriceAddForm';
import { PriceEditForm } from '../PriceEditForm';
import { PriceMutationContext } from '../PriceMutationContext';
import { ConsultaThread, type ThreadAttachment } from '@/components/ui/ConsultaThread';
import { HoverTooltip } from '@/components/ui/HoverTooltip';
import { postConsultaMessage, getConsultaAttachmentUrl, markThreadReadCompras } from './actions';
import { ReasonPromptModal } from './ReasonPromptModal';
import type { UsdRateInfo } from '@/lib/usd-rate';
import type { Supplier, Unit, Price } from '../types';
import type { ObraVM, CarrilVM, ItemVM, MessageVM, CarrilStage, SlotChange } from './types';
import { STAGE_LABEL } from './types';
import { bucketCarril } from './carrilSummary';

type AskSupplier = { id: string | null; text: string | null };
type Panel = 'price' | 'update' | 'draft' | 'consult' | null;

// Grilla compartida cabecera + filas (px fijos = columnas alineadas como tabla;
// Ítem flexible). Gestión y Acciones quedan encerradas por divisorias verticales.
// Cant. (cifra a la derecha) antes de Unidad. Unidad/Marca/Estado angostas (su
// contenido es corto); Obs ensanchada porque aloja la nota + el ícono de
// consultar.
const GRID =
  'minmax(220px,1fr) 52px 84px 132px 104px 72px 196px 472px';
// Acciones: slots de ancho FIJO (mismo lugar/ancho en toda fila, no bailan entre
// estados): [Pedir/Pedido] [Cargar oficial | Actualizar + Nuevo] [Borrador] [eliminar].
// El 2.º slot aloja un botón (Cargar oficial) o el par Actualizar/Nuevo cuando el
// ítem ya referencia un precio editable.
const ACT_GRID = '152px 172px 82px 34px';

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
  onClose, onToggleAsked, onPriceSaved, onPriceUpdated, onCancelItem, onCancelPedido,
  onSaveDraft, onClearDraft,
}: {
  obra: ObraVM;
  carril: CarrilVM;
  suppliers: Supplier[];
  units: Unit[];
  usdRateInfo: UsdRateInfo;
  onClose: () => void;
  onToggleAsked: (instanceIds: string[], asked: boolean, supplier: AskSupplier) => void;
  onPriceSaved: (resolvedItemIds: string[]) => void;
  onPriceUpdated: (itemId: string, price: Price) => void;
  onCancelItem: (instanceIds: string[]) => void;
  onCancelPedido: (reason: string) => void;
  onSaveDraft: (instanceIds: string[], currency: 'ARS' | 'USD', price: number, note: string | null) => void;
  onClearDraft: (instanceIds: string[]) => void;
}) {
  const [cancelOpen, setCancelOpen] = useState(false);
  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') onClose(); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const live = carril.items.filter((i) => i.status !== 'cancelled');
  const total = live.length;
  const conPrecio = live.filter((i) => i.status === 'resolved').length;
  const pedidos = live.filter((i) => i.status === 'resolved' || i.askedAt).length;
  const faltanPorPedir = total - pedidos;
  const isActive = carril.headerStatus === 'open' || carril.headerStatus === 'in_progress';
  // Listo con borradores: misma marca que el tablero (tono warn, ≠ listo oficial).
  const borradores = bucketCarril(carril).borrador;
  const listoConBorrador = carril.stage === 'listo' && borradores > 0;

  // Agrupar: los ítems simples por categoría (mismo patrón que OT · Análisis:
  // encabezado de grupo sobrio + filas debajo); los COMPONENTES de un compuesto
  // bajo un encabezado «Compuesto · <nombre>» (clave = receta pedida), no
  // repartidos por categoría ni en "Sin categoría". Preserva el orden de aparición
  // de los ítems dentro de cada grupo → pedir/cargar NO reordena ni manda el ítem
  // al fondo: sólo cambia su estado de Gestión en su lugar, dentro de su grupo.
  const itemGroups: { key: string; name: string; composite: boolean; items: ItemVM[] }[] = [];
  {
    const idxByKey = new Map<string, number>();
    for (const it of live) {
      const composite = !!it.recipeIdSnapshot;
      const key = composite ? `recipe:${it.recipeIdSnapshot}` : `cat:${it.categoryName ?? ''}`;
      const name = composite ? (it.compositeName ?? 'Compuesto') : (it.categoryName ?? 'Sin categoría');
      let idx = idxByKey.get(key);
      if (idx === undefined) {
        idx = itemGroups.length;
        idxByKey.set(key, idx);
        itemGroups.push({ key, name, composite, items: [] });
      }
      itemGroups[idx].items.push(it);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-sm motion-safe:animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={`Pedido de ${obra.name}`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="flex h-full w-[95vw] max-w-[1500px] flex-col bg-surface shadow-modal transition-theme">
        {/* Cabecera */}
        <header className="shrink-0 border-b border-line px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-ui-heading font-semibold tracking-ui-tight text-fg">
                  {carril.revisionLabel ?? (carril.requestType === 'composition' ? 'Compuesto' : 'Solicitud')}
                </h2>
                <span className={`shrink-0 rounded-chip border px-1.5 py-0.5 text-ui-label font-medium ${listoConBorrador ? STAGE_PILL.prov : STAGE_PILL[carril.stage]}`}>
                  {STAGE_LABEL[carril.stage]}
                  {listoConBorrador ? ` · ${borradores} borrador${borradores !== 1 ? 'es' : ''}` : ''}
                </span>
              </div>
              <p className="mt-0.5 truncate text-ui-base text-muted">
                de Oficina Técnica · {obra.name}{obra.client ? ` · ${obra.client}` : ''}
              </p>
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
            <div className="mt-2.5 flex items-start gap-2 rounded-input border border-line bg-inset px-3 py-2 text-ui-base text-fg">
              <Mail className="mt-0.5 h-4 w-4 shrink-0 text-muted" strokeWidth={2} aria-hidden />
              <span className="italic text-muted">&ldquo;{carril.note}&rdquo;</span>
            </div>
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

        {/* Planilla fusionada */}
        <div className="min-h-0 flex-1 overflow-auto">
          {/* Cabecera de columnas (sticky) */}
          <div
            className="sticky top-0 z-10 grid items-center gap-3 border-b border-line bg-inset px-4 py-2.5 text-ui-label font-semibold uppercase tracking-label text-faint"
            style={{ gridTemplateColumns: GRID }}
          >
            <div>Ítem · categoría · familia</div>
            <div className="text-right">Cant.</div>
            <div>Unidad</div>
            <div>Marca</div>
            <div>Estado</div>
            <div className="text-center">Obs.</div>
            <div className="-ml-px border-l border-line-2 pl-3">Gestión</div>
            <div className="-ml-px border-l border-line-2 pl-3">Acciones</div>
          </div>

          {live.length === 0 ? (
            <p className="py-10 text-center text-ui-base text-faint">Este pedido no tiene ítems vivos.</p>
          ) : (
            <ul>
              {itemGroups.map((g) => (
                <Fragment key={g.key}>
                  {/* Encabezado de grupo (sobrio, como OT · Análisis): categoría, o
                      «Compuesto · <nombre>» para los componentes de un compuesto. */}
                  <li className="border-b border-line bg-raise px-4 py-1.5">
                    {g.composite && (
                      <span className="mr-1.5 inline-flex items-center gap-1 text-ui-label font-semibold uppercase tracking-label text-accent-ink">
                        <Layers className="h-3 w-3" strokeWidth={2} aria-hidden /> Compuesto ·
                      </span>
                    )}
                    <span className="text-ui-sm font-semibold text-fg">{g.name}</span>
                    <span className="ml-2 text-ui-label tabular-nums text-muted">
                      {g.items.length} {g.composite ? `componente${g.items.length !== 1 ? 's' : ''}` : `ítem${g.items.length !== 1 ? 's' : ''}`}
                    </span>
                  </li>
                  {g.items.map((it) => (
                    <ItemRow
                      key={it.id}
                      item={it}
                      suppliers={suppliers}
                      units={units}
                      usdRateInfo={usdRateInfo}
                      canAct={isActive}
                      onToggleAsked={(asked, supplier) => onToggleAsked(it.instanceIds, asked, supplier)}
                      onPriceSaved={onPriceSaved}
                      onPriceUpdated={(price) => onPriceUpdated(it.id, price)}
                      onCancel={() => onCancelItem(it.instanceIds)}
                      onSaveDraft={(currency, price, note) => onSaveDraft(it.instanceIds, currency, price, note)}
                      onClearDraft={() => onClearDraft(it.instanceIds)}
                    />
                  ))}
                </Fragment>
              ))}
            </ul>
          )}
        </div>

        {/* Footer — avance de la cotización con camión + cancelar */}
        <footer className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 border-t border-line bg-surface-2 px-5 py-3">
          <div className="min-w-[230px] flex-1">
            <div className="flex items-center justify-between text-ui-sm text-muted">
              <span>Avance de la cotización</span>
              <span className="tabular-nums">
                pedí <b className="font-medium text-fg">{pedidos}/{total}</b> · con precio{' '}
                <b className="font-medium text-fg">{conPrecio}/{total}</b>
              </span>
            </div>
            <div className="mt-1.5 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-bar-track">
              <div className="h-full bg-pos" style={{ width: `${total ? (conPrecio / total) * 100 : 0}%` }} />
              <div className="h-full bg-warn" style={{ width: `${total ? Math.max(0, pedidos - conPrecio) / total * 100 : 0}%` }} />
            </div>
          </div>
          <span className={`inline-flex items-center gap-1.5 text-ui-base font-medium tabular-nums ${faltanPorPedir > 0 ? 'text-warn' : 'text-accent-ink'}`}>
            <Truck className="h-4 w-4" strokeWidth={2} aria-hidden />
            {faltanPorPedir > 0 ? `Faltan ${faltanPorPedir} ítem${faltanPorPedir !== 1 ? 's' : ''} por pedir` : 'Todo pedido · esperando precios'}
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

// ── Fila de ítem (7 columnas + panel desplegable) ───────────────────────────
function fmtDraftAmount(price: number, currency: 'ARS' | 'USD' | null): string {
  if (currency === 'USD') return `US$ ${price.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;
  return fmtArsInt(price); // fmtArsInt ya antepone "$ "
}

function ItemRow({
  item, suppliers, units, usdRateInfo, canAct, onToggleAsked, onPriceSaved, onPriceUpdated,
  onCancel, onSaveDraft, onClearDraft,
}: {
  item: ItemVM;
  suppliers: Supplier[];
  units: Unit[];
  usdRateInfo: UsdRateInfo;
  canAct: boolean;
  onToggleAsked: (asked: boolean, supplier: AskSupplier) => void;
  onPriceSaved: (resolvedItemIds: string[]) => void;
  onPriceUpdated: (price: Price) => void;
  onCancel: () => void;
  onSaveDraft: (currency: 'ARS' | 'USD', price: number, note: string | null) => void;
  onClearDraft: () => void;
}) {
  const [panel, setPanel] = useState<Panel>(null);
  const [messages, setMessages] = useState<MessageVM[]>(item.messages);
  const [msgError, setMsgError] = useState<string | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);
  // Marca de lectura local (optimista): mensajes de OT posteriores a `readAt` siguen
  // contando como nuevos (así una respuesta que llega DESPUÉS de leer vuelve a latir).
  const [readAt, setReadAt] = useState<string | null>(null);

  const open = item.status === 'open';
  const togglePanel = (p: Exclude<Panel, null>) => setPanel((cur) => (cur === p ? null : p));

  // No leídos: hasta abrir el hilo, el conteo del server (item.unreadCount); luego de
  // abrir, sólo los mensajes de OT más nuevos que la lectura.
  const unread = readAt
    ? messages.filter((m) => m.authorRole === 'ot' && m.createdAt > readAt).length
    : item.unreadCount;

  function openConsult() {
    const opening = panel !== 'consult';
    togglePanel('consult');
    if (opening) {
      setReadAt(new Date().toISOString());
      void markThreadReadCompras([item.id]); // sella la lectura (instancia representativa)
    }
  }

  // Resync del hilo desde props (espejo): al refrescar por Realtime/navegación, los
  // mensajes del server entran y el hilo abierto los muestra solo; se conservan los
  // optimistas en vuelo (tmp-) que el server aún no devolvió.
  useEffect(() => {
    setMessages((prev) => {
      const serverIds = new Set(item.messages.map((m) => m.id));
      const pendingTemps = prev.filter((m) => m.id.startsWith('tmp-') && !serverIds.has(m.id));
      return [...item.messages, ...pendingTemps];
    });
  }, [item.messages]);

  // Hilo de consulta: append optimista (con preview local de adjuntos); revert +
  // aviso inline si el server falla. En éxito se reemplaza por el mensaje real (URLs
  // firmadas). El cuerpo del mensaje + los adjuntos viajan en un FormData.
  async function sendMessage(body: string, files: File[]) {
    const tmpId = `tmp-${Date.now()}`;
    const tempAtts: ThreadAttachment[] = files.map((f, i) => ({
      id: `${tmpId}-a${i}`, name: f.name, mimeType: f.type, url: URL.createObjectURL(f),
    }));
    const temp: MessageVM = {
      id: tmpId, authorRole: 'compras', body, createdAt: new Date().toISOString(), attachments: tempAtts,
    };
    setMessages((prev) => [...prev, temp]);
    setMsgError(null);
    const fd = new FormData();
    fd.set('requestItemId', item.id);
    fd.set('body', body);
    for (const f of files) fd.append('files', f);
    const res = await postConsultaMessage(fd);
    if ('error' in res) {
      setMessages((prev) => prev.filter((m) => m.id !== tmpId));
      setMsgError(res.error);
    } else {
      setMessages((prev) => prev.map((m) => (m.id === tmpId ? res.message : m)));
    }
  }

  // Abre un adjunto ya guardado (sin url): pide la URL firmada y la abre.
  async function openAttachment(att: ThreadAttachment) {
    if (att.url) { window.open(att.url, '_blank', 'noopener'); return; }
    const res = await getConsultaAttachmentUrl(att.id);
    if ('error' in res) setMsgError(res.error);
    else window.open(res.url, '_blank', 'noopener');
  }

  const brandMod = item.slotChanges.find((c) => c.label === 'Marca') ?? null;
  const unitMod = item.slotChanges.find((c) => c.label === 'Unidad') ?? null;
  const canUpdate = (item.maturity === 'proyectado' || item.maturity === 'desactualizado') && !!item.referencedPrice;
  const supplierName = item.askedSupplierId
    ? (suppliers.find((s) => s.id === item.askedSupplierId)?.name ?? 'proveedor')
    : item.askedSupplierText;

  return (
    <li className="border-b border-line last:border-0">
      <div
        className="grid items-start gap-2.5 px-4 py-2 transition-theme hover:bg-row-hover"
        style={{ gridTemplateColumns: GRID }}
      >
        {/* 1 · Ítem + categoría·familia (+ "parte de <compuesto>" si es componente) */}
        <div className="min-w-0">
          <p className="truncate text-ui-body font-medium text-fg" title={item.designation}>{item.designation}</p>
          <p className="mt-0.5 truncate text-ui-sm text-faint">
            {item.categoryName ?? '—'}
            {item.familyCode ? <span className="px-1 opacity-50">·</span> : null}
            {item.familyCode}
            {item.recipeIdSnapshot && (
              <span className="ml-1.5 inline-flex items-center gap-1 rounded-chip border border-line-2 bg-surface-2 px-1.5 text-ui-label text-muted">
                parte de <span className="font-medium text-fg">{item.compositeName ?? 'un compuesto'}</span>
              </span>
            )}
          </p>
        </div>

        {/* 2 · Cantidad pedida (instancias en la cotización; un solo precio resuelve todas) */}
        <div className="text-right">
          <HoverTooltip label={`Usado ${item.count} ${item.count === 1 ? 'vez' : 'veces'} en la cotización · un solo precio resuelve todas`}>
            <span className="cursor-help text-ui-body font-medium tabular-nums text-fg">{item.count}</span>
          </HoverTooltip>
        </div>

        {/* 3 · Unidad */}
        <div className="min-w-0 text-ui-sm tabular-nums text-muted">
          {unitMod
            ? <ModChip kind="un." change={unitMod} />
            : <span className="whitespace-nowrap">{item.unitSymbol ?? '—'}</span>}
        </div>

        {/* 4 · Marca */}
        <div className="min-w-0 text-ui-sm">
          <BrandCell item={item} brandMod={brandMod} />
        </div>

        {/* 5 · Estado (madurez + referencia en tooltip) */}
        <div className="min-w-0">
          <MaturityChip maturity={item.maturity} referenceArs={item.referenceArs} />
        </div>

        {/* 6 · Observación (nota de OT) + consultar a OT — íconos chicos, prolijos */}
        <div className="flex items-center justify-center gap-2.5 pt-0.5">
          <NoteIcon otNote={item.otNote} />
          <ConsultIconButton
            unread={unread}
            total={messages.length}
            active={panel === 'consult'}
            onClick={openConsult}
          />
        </div>

        {/* 7 · Gestión (bloque encerrado entre divisorias) */}
        <div className="-ml-px min-w-0 border-l border-line-2 pl-3">
          <GestionCell item={item} supplierName={supplierName} canAct={canAct} onEditDraft={() => setPanel('draft')} />
        </div>

        {/* 8 · Acciones (slots fijos) */}
        <div className="-ml-px min-w-0 border-l border-line-2 pl-3">
          {open && canAct ? (
            <div className="grid items-start gap-1.5" style={{ gridTemplateColumns: ACT_GRID }}>
              <AskControl
                asked={!!item.askedAt}
                suppliers={suppliers}
                onToggle={onToggleAsked}
              />
              {item.catalogItemId ? (
                canUpdate ? (
                  // Par explícito: Actualizar REEMPLAZA el precio vigente (mismo ID);
                  // Nuevo AGREGA un precio (marca pedida u otro proveedor) sin tocarlo.
                  <div className="grid grid-cols-[1fr_auto] gap-1">
                    <HoverTooltip
                      className="min-w-0"
                      label={`Reemplaza el precio vigente${item.referencedPrice?.brand ? ` (marca ${item.referencedPrice.brand})` : ''}: lo sobrescribe, no agrega uno nuevo.`}
                    >
                      <button
                        type="button"
                        onClick={() => togglePanel('update')}
                        aria-pressed={panel === 'update'}
                        className="inline-flex h-[30px] w-full items-center justify-center gap-1 truncate rounded-btn border border-info bg-info-soft px-2 text-ui-sm font-medium text-info transition-theme hover:brightness-110"
                      >
                        <Pencil className="h-3.5 w-3.5 shrink-0" strokeWidth={2} /> Actualizar
                      </button>
                    </HoverTooltip>
                    <HoverTooltip label={`Agrega un precio nuevo${item.brandSnapshot ? ` para la marca pedida (${item.brandSnapshot})` : ''} u otro proveedor, sin tocar el vigente.`}>
                      <button
                        type="button"
                        onClick={() => togglePanel('price')}
                        aria-pressed={panel === 'price'}
                        className="inline-flex h-[30px] items-center justify-center gap-1 whitespace-nowrap rounded-btn border border-cta-border bg-cta-bg px-2 text-ui-sm font-semibold text-white transition-theme hover:brightness-110"
                      >
                        <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} /> Nuevo
                      </button>
                    </HoverTooltip>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => togglePanel('price')}
                    className={`inline-flex h-[30px] w-full items-center justify-center truncate rounded-btn border border-cta-border bg-cta-bg px-2 text-ui-sm font-semibold text-white transition-theme hover:brightness-110 ${item.maturity === 'oficial' ? 'opacity-60' : ''}`}
                  >
                    Cargar oficial
                  </button>
                )
              ) : <span />}
              <button
                type="button"
                onClick={() => togglePanel('draft')}
                className="inline-flex h-[30px] w-full items-center justify-center truncate rounded-btn border border-warn bg-warn-soft px-2 text-ui-sm font-medium text-warn transition-theme hover:brightness-110"
              >
                {item.draftPrice != null ? 'Editar' : 'Borrador'}
              </button>
              <button
                type="button"
                onClick={onCancel}
                title="Dar de baja este ítem"
                aria-label="Dar de baja este ítem"
                className="inline-flex h-[30px] w-full items-center justify-center rounded-btn text-neg transition-theme hover:bg-neg-soft"
              >
                <Trash2 className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>
          ) : (
            <span className="text-ui-sm text-faint">—</span>
          )}
        </div>
      </div>

      {/* Panel desplegable (mismo ítem; uno por vez) */}
      {panel && (
        <div className="px-4 pb-3">
          {panel === 'price' && item.catalogItemId && (
            <div className="rounded-card border border-cta-border bg-accent-soft p-3">
              {canUpdate && (
                <p className="mb-2 flex items-start gap-2 rounded-input border border-line bg-inset px-2.5 py-1.5 text-ui-sm text-muted">
                  <Plus className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-ink" strokeWidth={2.5} aria-hidden />
                  <span>
                    Se <b className="text-fg">agrega un precio nuevo</b> al ítem; el vigente
                    {item.referencedPrice?.brand ? <> (marca <b className="text-fg">{item.referencedPrice.brand}</b>)</> : null} no se toca.
                  </span>
                </p>
              )}
              <PriceAddForm
                itemId={item.catalogItemId}
                requestItemId={item.id}
                suppliers={suppliers}
                usdRateInfo={usdRateInfo}
                itemUnitSymbol={item.unitSymbol}
                units={units}
                // La marca PEDIDA (fijada o no) es la identidad que cierra el pedido
                // (trigger 029: match por marca): viaja prefijada y de sólo lectura;
                // para cargar OTRA marca se tilda "Asignar variante" (ítems simples).
                lockedBrand={item.brandSnapshot ?? undefined}
                allowVariant={!item.recipeIdSnapshot}
                currentBestArs={item.referenceArs}
                onDone={() => setPanel(null)}
                onSaved={(ids) => { onPriceSaved(ids); setPanel(null); }}
              />
            </div>
          )}

          {panel === 'update' && item.referencedPrice && (
            <div className="rounded-card border border-info bg-info-soft p-3">
              <div className="mb-2 flex items-start gap-2 rounded-input border border-warn bg-warn-soft px-2.5 py-1.5 text-ui-sm text-warn">
                <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                <span>
                  Estás <b className="text-fg">sobrescribiendo el precio vivo</b> de este ítem (mismo ID):
                  el cambio se propaga a todas las cotizaciones vivas que lo usan. No se crea un ítem nuevo.
                </span>
              </div>
              <PriceMutationContext.Provider value={(m) => { if (m.kind === 'update') onPriceUpdated(m.price); }}>
                <PriceEditForm
                  price={item.referencedPrice}
                  suppliers={suppliers}
                  usdRateInfo={usdRateInfo}
                  itemUnitSymbol={item.unitSymbol}
                  units={units}
                  currentBestArs={item.referenceArs}
                  onDone={() => setPanel(null)}
                  onError={setPriceError}
                />
              </PriceMutationContext.Provider>
              {priceError && <p className="mt-1.5 text-ui-sm text-neg">{priceError}</p>}
            </div>
          )}

          {panel === 'draft' && open && canAct && (
            <DraftPriceForm
              initialCurrency={item.draftCurrency ?? 'ARS'}
              initialPrice={item.draftPrice}
              initialNote={item.draftNote}
              onSave={(currency, price, note) => { onSaveDraft(currency, price, note); setPanel(null); }}
              onClear={item.draftPrice != null ? () => { onClearDraft(); setPanel(null); } : undefined}
              onCancel={() => setPanel(null)}
            />
          )}

          {panel === 'consult' && (
            <ConsultaThread
              messages={messages}
              canPost={canAct}
              onSend={sendMessage}
              error={msgError}
              placeholder="Consulta para OT (ej. esta UPS, ¿online o interactiva?)…"
              canAttach
              onOpenAttachment={openAttachment}
            />
          )}
        </div>
      )}
    </li>
  );
}

// ── Ícono "consultar a OT" (columna Obs) — se enciende + contador si hay hilo ─
// Reemplaza al chip que colgaba bajo el ítem. Ícono chico con tooltip; al tocarlo
// abre/cierra el chat de consulta del ítem (con adjuntos). Con mensajes se enciende
// (acento) y muestra el contador. Con mensajes NUEVOS de OT (no leídos) RESPIRA con
// el halo de novedad (azul/info) y muestra el contador de nuevos; se apaga al abrir.
function ConsultIconButton({
  unread, total, active, onClick,
}: { unread: number; total: number; active: boolean; onClick: () => void }) {
  const hasUnread = unread > 0;
  const has = total > 0;
  return (
    <HoverTooltip label={hasUnread ? `${unread} mensaje${unread !== 1 ? 's' : ''} nuevo${unread !== 1 ? 's' : ''} de OT` : 'consultar a Oficina Técnica'}>
      <button
        type="button"
        onClick={onClick}
        aria-label="consultar a Oficina Técnica"
        aria-pressed={active}
        className={`relative grid h-7 w-7 place-items-center rounded-input border transition-theme ${
          hasUnread
            ? 'border-info bg-info-soft text-info motion-safe:animate-breathe-novelty'
            : active || has
              ? 'border-accent bg-accent-soft text-accent-ink'
              : 'border-line-2 bg-surface-2 text-faint hover:text-fg'
        }`}
      >
        {has ? <Mail className="h-3.5 w-3.5" strokeWidth={2} /> : <MessageSquare className="h-3.5 w-3.5" strokeWidth={2} />}
        {(hasUnread || has) && (
          <span className={`absolute -right-1 -top-1 grid h-3.5 min-w-[14px] place-items-center rounded-full px-0.5 text-[9px] font-bold leading-none tabular-nums text-bg ${hasUnread ? 'bg-info' : 'bg-accent'}`}>
            {hasUnread ? unread : total}
          </span>
        )}
      </button>
    </HoverTooltip>
  );
}

// ── Chip de modificación de OT (marca / unidad) ─────────────────────────────
function ModChip({ kind, change }: { kind: 'marca' | 'un.'; change: SlotChange }) {
  const tip = `original: ${change.before ?? '—'} → modificada a: ${change.after}`;
  return (
    <HoverTooltip label={tip}>
      <span className="inline-flex max-w-full cursor-help items-center gap-1.5 whitespace-nowrap rounded-chip border border-dashed border-line-2 bg-surface-2 px-2 py-0.5 text-fg">
        <span className="text-ui-label uppercase tracking-label text-faint">{kind}</span>
        <span className="truncate font-medium">{change.after}</span>
      </span>
    </HoverTooltip>
  );
}

// ── Celda de marca (candado / modificada / genérica / plana) ────────────────
function BrandCell({ item, brandMod }: { item: ItemVM; brandMod: SlotChange | null }) {
  if (brandMod) return <ModChip kind="marca" change={brandMod} />;
  if (item.brandLocked) {
    // Componente de compuesto: la marca fija vive en la composición (no admite
    // variante desde el pedido; se cambia editando la receta en OT).
    const tip = item.recipeIdSnapshot
      ? `Marca fija del componente en la composición${item.compositeName ? ` de ${item.compositeName}` : ''}: no admite variante desde el pedido; se cambia desde la receta.`
      : 'Marca fijada por Oficina Técnica';
    return (
      <HoverTooltip label={tip}>
        <span className="inline-flex max-w-full cursor-help items-center gap-1.5 font-medium text-fg">
          <Lock className="h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={2} aria-label="Marca fijada por OT" />
          <span className="truncate">{item.brandSnapshot ?? 'marca fijada'}</span>
        </span>
      </HoverTooltip>
    );
  }
  if (item.brandSnapshot) return <span className="truncate text-fg">{item.brandSnapshot}</span>;
  return <span className="italic text-faint">cualquier marca</span>;
}

// ── Chip de madurez (Estado) + referencia de precio en tooltip ──────────────
function MaturityChip({ maturity, referenceArs }: { maturity: ItemVM['maturity']; referenceArs: number | null }) {
  const badge = <Badge tone={maturityTone(maturity)}>{maturityLabel(maturity)}</Badge>;
  // §5: referencia sólo para oficial/proyectado/desactualizado; resto "—" (sin tooltip).
  const showRef = (maturity === 'oficial' || maturity === 'proyectado' || maturity === 'desactualizado') && referenceArs != null;
  if (!showRef) return badge;
  return (
    <HoverTooltip label={`Referencia ${MATURITY_LABEL[maturity].toLowerCase()}: ${fmtArsInt(referenceArs)}`}>
      <span className="cursor-help">{badge}</span>
    </HoverTooltip>
  );
}

// ── Columna Gestión (progreso: por cargar / pedido / oficial / borrador) ─────
function GestionCell({ item, supplierName, canAct, onEditDraft }: { item: ItemVM; supplierName: string | null; canAct: boolean; onEditDraft: () => void }) {
  if (item.status === 'resolved') {
    return (
      <span className="inline-flex items-baseline gap-1.5">
        <span className="text-ui-heading font-bold tabular-nums text-fg">
          {item.resolvedPriceArs != null ? fmtArsInt(item.resolvedPriceArs) : 'Resuelto'}
        </span>
        <span className="text-ui-label font-semibold uppercase tracking-label text-accent-ink">oficial</span>
      </span>
    );
  }
  if (item.draftPrice != null) {
    return (
      <div>
        <span className="inline-flex items-baseline gap-1.5">
          <span className="text-ui-heading font-bold tabular-nums text-warn">
            {fmtDraftAmount(item.draftPrice, item.draftCurrency)}
          </span>
          <span className="text-ui-label font-semibold uppercase tracking-label text-warn">borrador</span>
        </span>
        {canAct && (
          <button
            type="button"
            onClick={onEditDraft}
            className="mt-0.5 block text-ui-label text-info underline underline-offset-2 hover:brightness-110"
          >
            editar borrador{item.draftAt ? ` · ${fmtDateAr(item.draftAt)}` : ''}
          </button>
        )}
      </div>
    );
  }
  if (item.askedAt) {
    return (
      <div className="text-ui-sm text-fg">
        <span className="inline-flex items-center gap-1.5">
          <Check className="h-3.5 w-3.5 text-accent-ink" strokeWidth={2.5} aria-hidden />
          Pedido{supplierName ? ` a ${supplierName}` : ''}
        </span>
        <span className="mt-0.5 block pl-5 text-ui-label tabular-nums text-faint">{fmtAskedAr(item.askedAt)}</span>
      </div>
    );
  }
  return <span className="text-ui-sm text-faint">por cargar</span>;
}

// ── Form de precio BORRADOR (simplificado a moneda + precio + origen) ────────
function DraftPriceForm({
  initialCurrency, initialPrice, initialNote, onSave, onClear, onCancel,
}: {
  initialCurrency: 'ARS' | 'USD';
  initialPrice: number | null;
  initialNote: string | null;
  onSave: (currency: 'ARS' | 'USD', price: number, note: string | null) => void;
  onClear?: () => void;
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
    <div className="space-y-2 rounded-card border border-warn/40 bg-warn-soft/40 p-3">
      <p className="text-ui-sm text-muted">
        Precio <b className="text-warn">borrador</b> (informal, no oficial). No cuenta para el
        catálogo y vive sólo en este pedido.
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
            type="number" step="0.01" min="0"
            value={price}
            onChange={(e) => { setPrice(e.target.value); setErr(null); }}
            placeholder="0,00"
            className={`${IN} w-32`}
          />
        </label>
        <label className="flex min-w-[140px] flex-1 flex-col gap-0.5 text-ui-sm text-muted">
          Origen (opcional)
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="ej. Mercado Libre" className={IN} />
        </label>
      </div>
      {err && <p className="text-ui-sm text-neg">{err}</p>}
      <div className="flex items-center justify-end gap-2">
        {onClear && (
          <button type="button" onClick={onClear} className="mr-auto rounded-btn px-2.5 py-1 text-ui-sm text-neg transition-theme hover:brightness-110">
            Quitar borrador
          </button>
        )}
        <button type="button" onClick={onCancel} className="rounded-btn px-2.5 py-1 text-ui-sm text-muted transition-theme hover:text-fg">
          Cancelar
        </button>
        <button type="button" onClick={submit} className="rounded-btn border border-warn bg-warn-soft px-3 py-1 text-ui-sm font-semibold text-warn transition-theme hover:brightness-110">
          Guardar borrador
        </button>
      </div>
    </div>
  );
}

// ── Columna de NOTA de OT — ámbar + glow + tooltip cuando hay comentario ─────
function NoteIcon({ otNote }: { otNote: string | null }) {
  if (!otNote) {
    // Vacío: gris apagado (recesivo, como "por cargar") para que NO parezca que
    // todas las filas tienen nota. La nota real se distingue por el ámbar + glow.
    // A5 — text-faint/30 no atenúa (token var() cruda: Tailwind ignora el alpha
    // en silencio) → opacidad a nivel elemento + trazo fino (fix espejo Compras B).
    return <StickyNote className="mt-0.5 h-4 w-4 shrink-0 text-faint opacity-30" strokeWidth={1.5} aria-hidden />;
  }
  return (
    <HoverTooltip label={otNote} className="mt-0.5">
      <StickyNote
        className="h-4 w-4 shrink-0 cursor-help text-warn [filter:drop-shadow(0_0_4px_color-mix(in_srgb,var(--warn)_50%,transparent))]"
        strokeWidth={2}
        aria-label={`Nota de Oficina Técnica: ${otNote}`}
      />
    </HoverTooltip>
  );
}

// ── Control "Pedir a proveedor" / "Pedido" (slot de ancho fijo) ─────────────
function AskControl({
  asked, suppliers, onToggle,
}: {
  asked: boolean;
  suppliers: Supplier[];
  onToggle: (asked: boolean, supplier: AskSupplier) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [supplierId, setSupplierId] = useState<string>('');
  const [otherText, setOtherText] = useState('');

  if (asked) {
    return (
      <button
        type="button"
        onClick={() => onToggle(false, { id: null, text: null })}
        title="Deshacer pedido"
        className="inline-flex h-[30px] w-full items-center justify-start gap-1.5 rounded-btn border border-accent bg-accent-soft px-2 text-ui-sm font-semibold text-accent-ink transition-theme hover:brightness-110"
      >
        <span className="grid h-4 w-4 shrink-0 place-items-center rounded-[4px] bg-accent-ink text-bg">
          <Check className="h-3 w-3" strokeWidth={3} />
        </span>
        Pedido
      </button>
    );
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className="inline-flex h-[30px] w-full items-center justify-start gap-1.5 rounded-btn border border-line-2 bg-surface-2 px-2 text-ui-sm font-medium text-muted transition-theme hover:text-fg"
      >
        <span className="h-4 w-4 shrink-0 rounded-[4px] border-[1.5px] border-line-2" />
        Pedir a proveedor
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
    } else return;
    setEditing(false);
  }

  // En edición ocupa toda la fila de Acciones (no pisa los otros slots).
  return (
    <span className="col-span-full inline-flex flex-wrap items-center gap-1.5">
      <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className={`${SEL} w-auto`}>
        <option value="">Proveedor…</option>
        {suppliers.filter((s) => s.active).map((s) => (
          <option key={s.id} value={s.id}>{s.name}</option>
        ))}
        <option value="__other__">Otro (texto)…</option>
      </select>
      {supplierId === '__other__' && (
        <input value={otherText} onChange={(e) => setOtherText(e.target.value)} placeholder="Proveedor" className={`${IN} w-32`} />
      )}
      <button type="button" onClick={confirm} className="rounded-btn border border-cta-border bg-cta-bg px-2.5 py-1 text-ui-sm font-semibold text-white hover:brightness-110">
        OK
      </button>
      <button type="button" onClick={() => setEditing(false)} className="rounded-btn px-1.5 py-1 text-ui-sm text-muted hover:text-fg">
        <X className="h-3.5 w-3.5" strokeWidth={2} />
      </button>
    </span>
  );
}
