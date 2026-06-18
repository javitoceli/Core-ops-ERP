'use client';

// ── components/ui/ConsultaThread — hilo de consulta por ítem (compartido) ────
// Componente presentacional reutilizado por Compras (drawer de Solicitudes) y por
// OT (pestaña Solicitudes de la revisión). Lista de mensajes (Compras vs OT
// diferenciados por token) + compose. El estado (lista local + optimista) lo
// maneja el padre; este componente sólo pinta y dispara onSend. Sin push.

import { useState } from 'react';
import { Send } from 'lucide-react';

export type ThreadMessage = {
  id: string;
  authorRole: 'compras' | 'ot';
  body: string;
  createdAt: string;
};

function fmtWhen(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('es-AR', {
    day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

export function ConsultaThread({
  messages, canPost, onSend, error, placeholder,
}: {
  messages: ThreadMessage[];
  canPost: boolean;
  onSend: (body: string) => void;
  error: string | null;
  /** Texto del textarea (varía según el lado: Compras pregunta, OT responde). */
  placeholder?: string;
}) {
  const [draft, setDraft] = useState('');

  function send() {
    const text = draft.trim();
    if (!text) return;
    onSend(text);
    setDraft('');
  }

  return (
    <div className="mt-2 rounded-card border border-line bg-inset p-2.5">
      {messages.length === 0 ? (
        <p className="px-1 py-2 text-center text-ui-sm text-faint">
          Sin consultas todavía sobre este ítem.
        </p>
      ) : (
        <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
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
                  <p className="mt-0.5 whitespace-pre-wrap">{m.body}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {error && <p className="mt-1.5 text-ui-sm text-neg">{error}</p>}

      {canPost && (
        <div className="mt-2 flex items-end gap-1.5">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }}
            rows={2}
            placeholder={placeholder ?? 'Escribí un mensaje…'}
            className="min-h-0 flex-1 resize-none rounded-input border border-line-2 bg-surface px-2 py-1.5 text-ui-sm text-fg placeholder:text-faint transition-theme focus:border-accent focus:outline-none"
          />
          <button
            type="button"
            onClick={send}
            disabled={!draft.trim()}
            title="Enviar (Ctrl/Cmd + Enter)"
            className="inline-flex shrink-0 items-center gap-1 rounded-btn border border-cta-border bg-cta-bg px-2.5 py-1.5 text-ui-sm font-semibold text-white transition-theme hover:brightness-110 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" strokeWidth={2} />
            Enviar
          </button>
        </div>
      )}
    </div>
  );
}
