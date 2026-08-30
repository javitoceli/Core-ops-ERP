'use client';

// ── components/ui/ConsultaThread — hilo de consulta por ítem (compartido) ────
// Componente presentacional reutilizado por Compras (drawer de Solicitudes) y por
// OT (pestaña Solicitudes de la revisión). Lista de mensajes (Compras vs OT
// diferenciados por token) + compose. El estado (lista local + optimista) lo
// maneja el padre; este componente sólo pinta y dispara onSend. Sin push.
//
// Adjuntos (mig 055): imagen/PDF por mensaje. El compose permite adjuntar archivos
// (botón + pegado Ctrl+V de una imagen del portapapeles) que se muestran "staged"
// antes de enviar. onSend recibe (body, files). Los adjuntos ya enviados se ven
// como chips: con url directa (recién subido) o vía onOpenAttachment (carga
// perezosa de la URL firmada al tocarlos).

import { useRef, useState } from 'react';
import { Send, Paperclip, FileText, ImageIcon, X } from 'lucide-react';
import { CONSULTA_MAX_BYTES, CONSULTA_MAX_LABEL } from '@/lib/consultaAttachments';

export type ThreadAttachment = {
  id: string;
  name: string;
  mimeType: string;
  /** URL firmada lista para abrir (recién subido). null → se pide con onOpenAttachment. */
  url: string | null;
};
export type ThreadMessage = {
  id: string;
  authorRole: 'compras' | 'ot';
  body: string;
  createdAt: string;
  attachments?: ThreadAttachment[];
};

const ACCEPT = 'image/png,image/jpeg,image/webp,application/pdf';
const ACCEPT_SET = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);
const MAX_BYTES = CONSULTA_MAX_BYTES;

function fmtWhen(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('es-AR', {
    day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}
function fmtSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toLocaleString('es-AR', { maximumFractionDigits: 1 })} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
const isImg = (mime: string) => mime.startsWith('image/');

export function ConsultaThread({
  messages, canPost, onSend, error, placeholder,
  canAttach = false, onOpenAttachment,
}: {
  messages: ThreadMessage[];
  canPost: boolean;
  onSend: (body: string, files: File[]) => void;
  error: string | null;
  /** Texto del textarea (varía según el lado: Compras pregunta, OT responde). */
  placeholder?: string;
  /** Habilita adjuntar imagen/PDF (Compras). Default off (p. ej. lado OT). */
  canAttach?: boolean;
  /** Abre un adjunto ya guardado (sin url cargada): el padre pide la URL firmada. */
  onOpenAttachment?: (att: ThreadAttachment) => void;
}) {
  const [draft, setDraft] = useState('');
  const [staged, setStaged] = useState<File[]>([]);
  const [attErr, setAttErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function addFiles(files: FileList | File[]) {
    const next: File[] = [];
    for (const f of Array.from(files)) {
      if (!ACCEPT_SET.has(f.type)) { setAttErr('Sólo imágenes (PNG/JPG/WebP) o PDF.'); continue; }
      if (f.size > MAX_BYTES) { setAttErr(`"${f.name}" supera el máximo de ${CONSULTA_MAX_LABEL}.`); continue; }
      next.push(f);
    }
    if (next.length) { setStaged((prev) => [...prev, ...next]); setAttErr(null); }
  }

  function onPaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    if (!canAttach) return;
    const imgs = Array.from(e.clipboardData.items)
      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter((f): f is File => !!f);
    if (imgs.length) {
      e.preventDefault();
      // Las imágenes pegadas suelen venir sin nombre → uno legible con timestamp local.
      const named = imgs.map((f) => f.name && f.name !== 'image.png'
        ? f : new File([f], `pegado-${fmtWhen(new Date().toISOString()).replace(/[/:\s]/g, '-')}.png`, { type: f.type }));
      addFiles(named);
    }
  }

  function send() {
    const text = draft.trim();
    if (!text && staged.length === 0) return;
    onSend(text, staged);
    setDraft('');
    setStaged([]);
    setAttErr(null);
  }

  return (
    <div className="mt-2 rounded-card border border-line bg-inset p-2.5">
      {messages.length === 0 ? (
        <p className="px-1 py-2 text-center text-ui-sm text-faint">
          Sin consultas todavía sobre este ítem.
        </p>
      ) : (
        <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
          {messages.map((m) => {
            const mine = m.authorRole === 'compras';
            return (
              <li key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[80%] rounded-card px-2.5 py-1.5 text-ui-sm ${
                    mine ? 'bg-accent-soft text-fg' : 'bg-info-soft text-fg'
                  }`}
                >
                  <p className="text-ui-label font-medium text-muted">
                    {mine ? 'Compras' : 'Oficina Técnica'} · {fmtWhen(m.createdAt)}
                  </p>
                  {m.body && <p className="mt-0.5 whitespace-pre-wrap">{m.body}</p>}
                  {m.attachments?.map((a) => (
                    <AttachmentView key={a.id} att={a} onOpen={onOpenAttachment} />
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {error && <p className="mt-1.5 text-ui-sm text-neg">{error}</p>}

      {canPost && (
        <>
          <div className="mt-2 flex items-end gap-1.5">
            {canAttach && (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept={ACCEPT}
                  multiple
                  className="hidden"
                  onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }}
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  title="Adjuntar imagen o PDF"
                  aria-label="Adjuntar imagen o PDF"
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-input border border-line-2 bg-surface-2 text-muted transition-theme hover:border-accent hover:text-fg"
                >
                  <Paperclip className="h-4 w-4" strokeWidth={2} />
                </button>
              </>
            )}
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onPaste={onPaste}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }}
              rows={2}
              placeholder={placeholder ?? 'Escribí un mensaje…'}
              className="min-h-0 flex-1 resize-none rounded-input border border-line-2 bg-surface px-2 py-1.5 text-ui-sm text-fg placeholder:text-faint transition-theme focus:border-accent focus:outline-none"
            />
            <button
              type="button"
              onClick={send}
              disabled={!draft.trim() && staged.length === 0}
              title="Enviar (Ctrl/Cmd + Enter)"
              className="inline-flex shrink-0 items-center gap-1 rounded-btn border border-cta-border bg-cta-bg px-2.5 py-1.5 text-ui-sm font-semibold text-white transition-theme hover:brightness-110 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" strokeWidth={2} />
              Enviar
            </button>
          </div>

          {/* Adjuntos staged (antes de enviar) */}
          {staged.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {staged.map((f, i) => (
                <span
                  key={`${f.name}-${i}`}
                  className="inline-flex items-center gap-1.5 rounded-input border border-accent bg-accent-soft px-2 py-1 text-ui-label text-fg"
                >
                  {isImg(f.type)
                    ? <ImageIcon className="h-3.5 w-3.5 shrink-0 text-accent-ink" strokeWidth={2} />
                    : <FileText className="h-3.5 w-3.5 shrink-0 text-accent-ink" strokeWidth={2} />}
                  <span className="max-w-[160px] truncate font-medium">{f.name}</span>
                  <span className="tabular-nums text-faint">{fmtSize(f.size)}</span>
                  <button
                    type="button"
                    onClick={() => setStaged((prev) => prev.filter((_, j) => j !== i))}
                    title="Quitar adjunto"
                    className="text-faint transition-theme hover:text-neg"
                  >
                    <X className="h-3 w-3" strokeWidth={2} />
                  </button>
                </span>
              ))}
              <span className="text-ui-label italic text-faint">se adjuntará al enviar — imagen o PDF (máx. {CONSULTA_MAX_LABEL})</span>
            </div>
          )}
          {attErr && <p className="mt-1.5 text-ui-sm text-neg">{attErr}</p>}
        </>
      )}
    </div>
  );
}

// ── Adjunto en un mensaje: thumbnail si es imagen con URL; si no, chip ───────
// (link directo cuando hay URL firmada; carga perezosa al tocar si no la hay).
function AttachmentView({ att, onOpen }: { att: ThreadAttachment; onOpen?: (att: ThreadAttachment) => void }) {
  const img = isImg(att.mimeType);
  // Imagen con URL → previsualización (thumbnail) clickeable que abre el original.
  if (img && att.url) {
    return (
      <a href={att.url} target="_blank" rel="noopener noreferrer" className="mt-1 block w-fit" title={att.name}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={att.url}
          alt={att.name}
          className="max-h-44 max-w-[220px] rounded-input border border-line-2 object-cover transition-theme hover:border-accent"
        />
        <span className="mt-0.5 block max-w-[220px] truncate text-ui-label text-faint">{att.name}</span>
      </a>
    );
  }
  // PDF, o imagen sin URL (fallback): chip con ícono + nombre.
  const Icon = img ? ImageIcon : FileText;
  const inner = (
    <>
      <Icon className="h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={2} />
      <span className="max-w-[200px] truncate font-medium">{att.name}</span>
    </>
  );
  const cls = 'mt-1 inline-flex items-center gap-1.5 rounded-input border border-line-2 bg-inset px-2 py-1 text-ui-label text-fg transition-theme hover:border-accent';
  if (att.url) {
    return <a href={att.url} target="_blank" rel="noopener noreferrer" className={cls}>{inner}</a>;
  }
  return <button type="button" onClick={() => onOpen?.(att)} className={cls}>{inner}</button>;
}
