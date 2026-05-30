// ─────────────────────────────────────────────────────────────────────────────
// globalTeardown de Playwright — auto-limpieza de datos de test.
//
// Regla (CLAUDE.md §16): la suite E2E NO debe dejar datos residuales en la base.
// Cada test limpia lo que crea (fixtures con cleanup/finally), pero si un test
// crashea antes de su teardown deja huérfanos. Esta red de seguridad corre SIEMPRE
// al cerrar la suite y barre TODO lo marcado como test (mismos marcadores que los
// fixtures), de forma idempotente y no destructiva para datos reales.
//
// La lógica de barrido vive en scripts/clean-e2e-data.mjs (fuente única, también
// usable por CLI: `npm run clean:e2e`). Acá sólo la invocamos con el service client.
//
// Si no hay SUPABASE_SERVICE_ROLE_KEY (entorno sin credenciales), es no-op.
// ─────────────────────────────────────────────────────────────────────────────

import type { FullConfig } from '@playwright/test';
import { hasServiceRole, getServiceClient } from './helpers/db';

// El barrido vive en un .mjs (JS) reutilizable por CLI; acá tipamos su resultado.
type SweepReport = {
  deleted?: Record<string, number | string | undefined>;
  errors?: Array<{ step: string; message: string }>;
};

export default async function globalTeardown(_config: FullConfig): Promise<void> {
  if (!hasServiceRole()) {
    console.log('[e2e teardown] Sin SUPABASE_SERVICE_ROLE_KEY — se omite la limpieza de datos de test.');
    return;
  }
  try {
    const mod = await import('../../scripts/clean-e2e-data.mjs');
    const report = (await mod.sweepTestData(getServiceClient(), { dryRun: false })) as unknown as SweepReport;
    const d = report.deleted ?? {};
    console.log(
      '[e2e teardown] Datos de test barridos — ' +
      `catalog_items=${d.catalog_items ?? 0}, budget_items=${d.budget_items ?? 0}, ` +
      `requests=${d.price_review_requests ?? 0}, supplier_prices=${d.supplier_prices ?? 0}, ` +
      `quote_options=${d.purchase_quote_options ?? 0}, recipe_extras=${d.recipe_extras ?? 0}.`,
    );
    if (report.errors?.length) {
      console.warn('[e2e teardown] La limpieza reportó errores (revisar):', report.errors);
    }
  } catch (e) {
    // Nunca romper la corrida por el teardown: sólo avisar.
    console.warn('[e2e teardown] Falló la limpieza de datos de test:', e instanceof Error ? e.message : e);
  }
}
