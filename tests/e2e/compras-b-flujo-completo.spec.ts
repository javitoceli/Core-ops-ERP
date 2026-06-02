// ============================================================================
// E2E — Compras B de punta a punta (cierra el hueco de precondición).
//
// La suite de Compras B (compras-b.spec.ts) y Gerencia (gerencia.spec.ts)
// SKIPEABAN porque la base de prueba no tenía el dato que habilita Compras B:
// una revisión `aceptada_cliente` en un proyecto ACTIVO. Este spec arma esa
// precondición de forma LEGÍTIMA —conduciendo una revisión por el flujo REAL de
// Oficina Técnica vía UI (las mismas server actions que dispararía un usuario)—
// y recién entonces ejercita Compras B.
//
// Flujo (cada etapa = un test, en serie):
//   1. OT lleva la revisión borrador → aceptada_cliente con las acciones reales
//      del panel "Resumen" (Enviar a Gerencia → Aprobar p/ enviar → Marcar
//      enviada → Aceptada por cliente). Genera el snapshot comercial vía la
//      acción real approveRevisionForClient (NO se setea a mano — §11).
//   2. La obra aceptada aparece en Gerencia (área Oficina Técnica Privada).
//   3. Compras B abre el caso (la acción real ensurePurchaseCase se dispara al
//      clickear la obra) y la grilla de precios (PricingStage) rinde.
//
// Andamiaje estructural (proyecto/revisión/nivel/tipología/sección/ítem) por
// service role —igual que el resto de los fixtures—; las transiciones de estado
// las hace el flujo real. Todo el grafo se marca '[E2E CB]' y se limpia en
// afterAll (y la red de seguridad de clean-e2e-data.mjs lo barre por marcador).
//
// CORRER: npm run test:e2e -- compras-b-flujo-completo.spec.ts
// ============================================================================

import { test, expect, type Page } from '@playwright/test';
import { loginAs } from './helpers/auth';
import { clickUntilVisible, clickUntilTrue } from './helpers/ui';
import {
  hasServiceRole, getServiceClient, getTestUserOrgId,
  createComprasBFlowFixture, getRevisionStatus,
} from './helpers/db';

const TEST_EMAIL = process.env.TEST_USER_EMAIL ?? '';
const TEST_PASSWORD = process.env.TEST_USER_PASSWORD ?? '';
const HAS_CREDS = !!(TEST_EMAIL && TEST_PASSWORD);

type Fixture = Awaited<ReturnType<typeof createComprasBFlowFixture>>;

function areaLabel(operatingArea: string): string {
  return operatingArea === 'oficina_tecnica_publica'
    ? 'Oficina Técnica Pública'
    : 'Oficina Técnica Privada';
}

// Abre el panel "Resumen" (que contiene RevisionFlowControls) si no está abierto.
// El botón "Resumen" es open-only (setShowSummary(true)) → re-clickear es seguro.
async function ensureResumenOpen(page: Page) {
  const flowHeader = page.getByText(/Flujo de revisión/i);
  if (await flowHeader.isVisible().catch(() => false)) return;
  await clickUntilVisible(page.getByRole('button', { name: /^Resumen$/ }), flowHeader);
}

// Conduce la revisión borrador → aceptada_cliente con las acciones reales de OT.
// Cada paso usa clickUntilTrue (idempotente, chequea el estado en DB antes de
// clickear): las transiciones están gateadas por estado server-side, así que un
// re-click es seguro. router.refresh tras cada acción re-renderiza el panel con
// el nuevo estado (showSummary se conserva → el panel sigue abierto).
async function driveRevisionToAccepted(page: Page, revisionId: string, revisionUrl: string) {
  const reached = (targets: string[]) => async () => {
    const s = await getRevisionStatus(revisionId);
    return !!s && targets.includes(s);
  };

  await page.goto(revisionUrl, { waitUntil: 'domcontentloaded' });

  // 1) borrador → en_revision_gerencia
  await ensureResumenOpen(page);
  await clickUntilTrue(
    page.getByRole('button', { name: /Enviar a Gerencia/i }),
    reached(['en_revision_gerencia', 'aprobada_para_enviar', 'enviada_cliente', 'aceptada_cliente']),
  );

  // 2) en_revision_gerencia → aprobada_para_enviar (acción "Gerencia": genera el
  //    snapshot comercial vía approveRevisionForClient).
  await ensureResumenOpen(page);
  // Expandir la sección "Acciones Gerencia (admin / testing)".
  await clickUntilVisible(
    page.getByRole('button', { name: /Acciones Gerencia/i }),
    page.getByRole('button', { name: /Aprobar p\/ enviar al cliente/i }),
  );
  // Abrir el form de aprobación (los % de beneficio vienen con default 25/15).
  await clickUntilVisible(
    page.getByRole('button', { name: /Aprobar p\/ enviar al cliente/i }),
    page.getByRole('button', { name: /Confirmar aprobación/i }),
  );
  await clickUntilTrue(
    page.getByRole('button', { name: /Confirmar aprobación/i }),
    reached(['aprobada_para_enviar', 'enviada_cliente', 'aceptada_cliente']),
  );

  // 3) aprobada_para_enviar → enviada_cliente
  await ensureResumenOpen(page);
  await clickUntilTrue(
    page.getByRole('button', { name: /Marcar enviada al cliente/i }),
    reached(['enviada_cliente', 'aceptada_cliente']),
  );

  // 4) enviada_cliente → aceptada_cliente (habilita Compras B)
  await ensureResumenOpen(page);
  await clickUntilTrue(
    page.getByRole('button', { name: /Aceptada por cliente/i }),
    reached(['aceptada_cliente']),
  );
}

// Navega Compras B, entra al área de la obra y la abre (click idempotente hasta
// que rinde la etapa de precios). Al clickear la obra, la acción real
// ensurePurchaseCase crea/recupera el caso (la revisión está aceptada_cliente).
async function openComprasBCase(page: Page, fx: NonNullable<Fixture>) {
  await page.goto('/dashboard/compras-b', { waitUntil: 'domcontentloaded' });
  const area = page.getByRole('button', { name: new RegExp(areaLabel(fx.operatingArea), 'i') });
  await area.first().waitFor({ state: 'visible', timeout: 60_000 });
  await area.first().click();

  const row = page.getByRole('button').filter({ hasText: fx.projectName }).first();
  await expect(row, `No aparece la obra "${fx.projectName}" en Compras B.`).toBeVisible({
    timeout: 20_000,
  });
  const pricingTab = page.getByText('1. Cargar precios', { exact: false });
  await expect(async () => {
    if (!(await pricingTab.isVisible())) await row.click();
    await expect(pricingTab).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 40_000 });
}

test.describe.serial('Compras B — flujo completo (precondición vía acciones reales)', () => {
  test.skip(!HAS_CREDS, 'Faltan TEST_USER_EMAIL / TEST_USER_PASSWORD.');
  test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY.');
  test.setTimeout(180_000);
  test.use({ actionTimeout: 25_000 });

  let fx: Fixture = null;

  test.beforeAll(async () => {
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    fx = await createComprasBFlowFixture(orgId);
  });

  test.afterAll(async () => {
    if (fx) await fx.cleanup();
  });

  test.beforeEach(async ({ page }) => {
    test.skip(!fx, 'No se pudo armar el fixture (la org no tiene categoría/subcategoría activa).');
    await loginAs(page, TEST_EMAIL, TEST_PASSWORD);
  });

  test('1) OT lleva la revisión a aceptada_cliente con el flujo real', async ({ page }) => {
    await driveRevisionToAccepted(page, fx!.revisionId, fx!.revisionUrl);
    expect(
      await getRevisionStatus(fx!.revisionId),
      'la revisión debería quedar aceptada_cliente tras el flujo de OT',
    ).toBe('aceptada_cliente');
  });

  test('2) la obra aceptada aparece en Gerencia (Oficina Técnica Privada)', async ({ page }) => {
    await page.goto('/dashboard/gerencia', { waitUntil: 'domcontentloaded' });
    const area = page.getByRole('button', { name: new RegExp(areaLabel(fx!.operatingArea), 'i') });
    await area.first().waitFor({ state: 'visible', timeout: 60_000 });
    await area.first().click();
    await expect(
      page.getByText(fx!.projectName, { exact: false }).first(),
      `La obra "${fx!.projectName}" debería verse en Gerencia.`,
    ).toBeVisible({ timeout: 20_000 });
  });

  test('3) Compras B abre el caso (acción real) y la grilla de precios rinde', async ({ page }) => {
    await openComprasBCase(page, fx!);

    // La etapa de precios rinde su card de total cotizado.
    await expect(page.getByText(/Total cotizado material/i)).toBeVisible({ timeout: 20_000 });

    // El caso lo creó la acción real ensurePurchaseCase al abrir la obra (no el
    // fixture). Verificamos que exista en DB para la revisión.
    const sb = getServiceClient();
    await expect
      .poll(
        async () => {
          const { data } = await sb
            .from('purchase_cases')
            .select('id')
            .eq('revision_id', fx!.revisionId)
            .maybeSingle();
          return data?.id ?? null;
        },
        { timeout: 15_000, message: 'ensurePurchaseCase debería haber creado el caso al abrir la obra.' },
      )
      .not.toBeNull();
  });
});
