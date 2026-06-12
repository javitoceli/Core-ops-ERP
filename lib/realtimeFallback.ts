// ============================================================================
// Fallback de polling BARATO para canales Realtime caídos (MASTER_PLAN §11).
//
// Reemplaza el patrón prohibido `setInterval(() => router.refresh(), 30s)`,
// que re-ejecutaba la página entera (auth + catálogo completo + RPCs) en cada
// tick aunque nada hubiera cambiado. Este poller:
//   · consulta una FIRMA mínima (columnas chicas, scoped a los ids relevantes
//     de la pantalla) y solo dispara `onChange()` cuando la firma difiere de
//     la última conocida;
//   · aplica backoff exponencial (base 30s → ×2 → cap 5 min) mientras no se
//     detectan cambios; un cambio detectado resetea el backoff al ritmo base;
//   · se pausa con la pestaña oculta (document.hidden) sin gastar red;
//   · corre SOLO mientras el canal está caído: el caller lo arranca en
//     CHANNEL_ERROR/TIMED_OUT/CLOSED y lo frena en SUBSCRIBED;
//   · `dispose()` lo apaga definitivamente — los callbacks tardíos del canal
//     (p. ej. el CLOSED que dispara removeChannel durante el cleanup del
//     efecto) no pueden revivirlo. Antes ese CLOSED tardío re-arrancaba el
//     interval DESPUÉS del cleanup y quedaban pollers huérfanos refrescando
//     páginas desmontadas (fuga real de egress al navegar entre pantallas).
//
// La primera medición (baseline) NO dispara onChange: se asume que la UI ya
// refleja el estado al momento de caerse el canal; los cambios posteriores sí
// refrescan. Es una red de seguridad de consistencia eventual, no un canal de
// baja latencia.
// ============================================================================

export type FallbackPoller = {
  /** Arranca el polling (no-op si ya corre o si fue disposed). */
  start(): void;
  /** Frena el polling (puede re-arrancarse con start()). */
  stop(): void;
  /** Apaga definitivamente: stop() + ignora cualquier start() posterior. */
  dispose(): void;
};

export function createFallbackPoller(opts: {
  /** Firma del estado relevante. `null` = error (red/RLS): no comparar. */
  fetchSignature: () => Promise<string | null>;
  /** Disparado cuando la firma cambió respecto de la última conocida. */
  onChange: () => void;
  /** Delay inicial entre ticks. Default 30s. */
  baseMs?: number;
  /** Cap del backoff. Default 5 min. */
  maxMs?: number;
}): FallbackPoller {
  const baseMs = opts.baseMs ?? 30_000;
  const maxMs = opts.maxMs ?? 300_000;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let disposed = false;
  let inFlight = false;
  let delay = baseMs;
  let lastSignature: string | null = null;

  const schedule = () => {
    if (!running || disposed || timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      void tick();
    }, delay);
  };

  const tick = async () => {
    if (!running || disposed) return;
    // Pestaña oculta: no gastar red; re-chequear más tarde sin crecer backoff.
    if (typeof document !== 'undefined' && document.hidden) {
      schedule();
      return;
    }
    if (inFlight) {
      schedule();
      return;
    }
    inFlight = true;
    let sig: string | null = null;
    try {
      sig = await opts.fetchSignature();
    } catch {
      sig = null;
    } finally {
      inFlight = false;
    }
    if (!running || disposed) return;
    if (sig === null) {
      // Error de red: no martillar, crecer el backoff.
      delay = Math.min(delay * 2, maxMs);
    } else if (lastSignature === null) {
      // Baseline: registrar sin refrescar ni crecer.
      lastSignature = sig;
    } else if (sig !== lastSignature) {
      lastSignature = sig;
      delay = baseMs; // hubo actividad: volver al ritmo base
      opts.onChange();
    } else {
      delay = Math.min(delay * 2, maxMs);
    }
    schedule();
  };

  return {
    start() {
      if (running || disposed) return;
      running = true;
      delay = baseMs;
      lastSignature = null;
      // Baseline inmediato; el primer chequeo comparativo llega a los baseMs.
      void tick();
    },
    stop() {
      running = false;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
    dispose() {
      disposed = true;
      this.stop();
    },
  };
}

/**
 * Firma estable de conjuntos de filas: serializa cada fila y ordena dentro de
 * cada conjunto (PostgREST no garantiza orden estable entre requests).
 *
 * Responsabilidad del caller: mantener cada query de firma muy por debajo del
 * cap de 1000 filas de PostgREST (CLAUDE.md §13) y con `.order('id')` — si el
 * cap truncara un set sin orden determinista, la firma flapearía (refresh
 * espurio) o perdería cambios.
 */
export function stableSignature(parts: unknown[][]): string {
  return parts
    .map((rows) => rows.map((r) => JSON.stringify(r)).sort().join('|'))
    .join('||');
}

/**
 * Extrae un campo string de una fila de payload Realtime (`payload.new` /
 * `payload.old`). Devuelve `undefined` si la fila no es un objeto, el campo
 * falta o no es string. Toma `unknown` a propósito: el call site pasa
 * `payload.new`/`payload.old` directo, sin cast.
 */
export function pickStr(row: unknown, key: string): string | undefined {
  if (!row || typeof row !== 'object') return undefined;
  const v = (row as Record<string, unknown>)[key];
  return typeof v === 'string' ? v : undefined;
}

export type Debouncer = {
  /** (Re)programa la ejecución; cada llamada reinicia la ventana. */
  trigger(): void;
  /** Cancela una ejecución pendiente (usar en el cleanup del efecto). */
  cancel(): void;
};

/**
 * Debouncer de coalescencia para ráfagas de eventos Realtime (patrón "R8"):
 * varios `postgres_changes` seguidos colapsan en una sola ejecución de `fn`
 * tras `delayMs` de quietud. El filtrado por ids relevantes lo hace el caller;
 * esto sólo evita N refresh redundantes en ráfaga.
 */
export function createDebouncer(fn: () => void, delayMs: number): Debouncer {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    trigger() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; fn(); }, delayMs);
    },
    cancel() {
      if (timer) { clearTimeout(timer); timer = null; }
    },
  };
}
