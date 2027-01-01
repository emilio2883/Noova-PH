import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/**
 * T064 / SC-010 — Accesibilidad WCAG 2.2 AA con axe-core en las pantallas
 * críticas: login, registro, onboarding, panel admin, mi espacio, estado de
 * cuenta, pago (página de pago + checkout) y PQRS (residente y admin).
 * También valida navegación por teclado básica (skip link del panel).
 */

const hasSupabase = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
);

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const suffix = Date.now().toString(36);
const adminEmail = `e2e-a11y-admin-${suffix}@noova.test`;
const ownerEmail = `e2e-a11y-owner-${suffix}@noova.test`;
const PASSWORD = 'NoovaPH-e2e-2026!';

function currentPeriod(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

async function expectNoViolations(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const summary = results.violations.map((violation) => {
    const nodes = violation.nodes
      .slice(0, 3)
      .map((node) => `${node.target.join(' ')} :: ${(node.failureSummary ?? '').split('\n')[1] ?? ''}`)
      .join(' | ');
    return `${violation.id} [${violation.impact ?? 'n/a'}] ${violation.help} (${violation.nodes.length} nodos) → ${nodes}`;
  });
  expect(summary, `Violaciones axe en «${label}»`).toEqual([]);
}

test.describe('T064 — Accesibilidad WCAG 2.2 AA (axe-core)', () => {
  test.skip(!hasSupabase, 'Requiere Supabase local (NEXT_PUBLIC_SUPABASE_URL / ANON_KEY)');

  test('login, registro, onboarding, panel, mi espacio, estado de cuenta, pago y PQRS sin violaciones WCAG 2.2 AA', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const period = currentPeriod();
    const adminContext = await browser.newContext();
    const page = await adminContext.newPage();

    // Público: login y registro.
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Inicia sesión' })).toBeVisible();
    await expectNoViolations(page, 'login');
    await page.goto('/registro');
    await expect(page.getByRole('heading', { name: 'Crea tu cuenta' })).toBeVisible();
    await expectNoViolations(page, 'registro');

    // Registro del admin + onboarding.
    await page.getByLabel('Correo').fill(adminEmail);
    await page.getByLabel('Contraseña (mínimo 8 caracteres)').fill(PASSWORD);
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(page).toHaveURL(/\/admin/);

    await page.goto('/admin/onboarding');
    await expect(page.getByTestId('onboarding-submit')).toBeVisible();
    await expectNoViolations(page, 'onboarding');
    await page.getByLabel('Nombre de la PH').fill(`PH A11y ${suffix}`);
    await page.getByLabel('Día de vencimiento (1–28)').fill('10');
    await page.getByTestId('onboarding-submit').click();
    await expect(page).toHaveURL(/\/admin\/[0-9a-f-]+\/estructura/);
    const communityId = page.url().match(/\/admin\/([0-9a-f-]+)\/estructura/)?.[1] ?? '';
    expect(communityId).not.toBe('');

    // Estructura: unidad vía CSV.
    const csv = `torre,unidad,área,coeficiente,propietario,email,teléfono
Torre A,A-101,90.00,100,Ana Propietaria,${ownerEmail},+507 6000-1111`;
    await page.getByTestId('csv-input').fill(csv);
    await page.getByTestId('csv-preview').click();
    await expect(page.getByTestId('csv-preview-panel')).toContainText('lista para confirmar');
    await page.getByTestId('csv-confirm').click();
    await expect(page.getByTestId('coefficient-badge')).toContainText('100 %');

    // Panel admin: dashboard (con datos del libro mayor) y PQRS.
    await page.goto(`/admin/${communityId}/dashboard`);
    await expect(page.locator('h1').first()).toBeVisible();
    await expectNoViolations(page, 'dashboard admin');

    // Skip link del panel: primer Tab lo enfoca y apunta a #contenido.
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Saltar al contenido' });
    await expect(skip).toBeFocused();
    expect(await skip.getAttribute('href')).toBe('#contenido');

    // Facturación del mes en curso para que la propietaria tenga saldo.
    await page.goto(`/admin/${communityId}/finanzas`);
    await page.getByTestId('period-input').fill(period);
    await page.getByTestId('ordinary-total-input').fill('100.00');
    await page.getByTestId('issue-submit').click();
    await expect(page.getByTestId('issue-message')).toContainText(`Facturación ${period} emitida`);

    // Invitación a la propietaria.
    await page.goto(`/admin/${communityId}/personas`);
    await page.getByTestId('invite-email').fill(ownerEmail);
    await page.getByTestId('invite-role').selectOption('owner');
    await page.getByTestId('invite-unit').selectOption({ label: 'A-101 · Torre A' });
    await page.getByTestId('invite-submit').click();
    const inviteLink = (await page.getByTestId('invite-link').textContent())?.trim() ?? '';

    // Propietaria: acepta, revisa mi espacio, estado de cuenta, pago y PQRS.
    const ownerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    await ownerPage.goto(inviteLink);
    await ownerPage.getByRole('link', { name: 'Crear cuenta' }).click();
    await ownerPage.getByLabel('Correo').fill(ownerEmail);
    await ownerPage.getByLabel('Contraseña (mínimo 8 caracteres)').fill(PASSWORD);
    await ownerPage.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(ownerPage).toHaveURL(/\/aceptar-invitacion\//);
    await expectNoViolations(ownerPage, 'aceptar invitación');
    await ownerPage.getByTestId('accept-terms').check();
    await ownerPage.getByTestId('accept-submit').click();
    await expect(ownerPage).toHaveURL(new RegExp(`/mi-espacio/${communityId}`));
    await expect(ownerPage.getByTestId('resident-unit-card')).toBeVisible();
    await expectNoViolations(ownerPage, 'mi espacio');

    // Estado de cuenta.
    await ownerPage.getByTestId('resident-statement-link').click();
    await expect(ownerPage.getByTestId('statement-table')).toBeVisible();
    await expectNoViolations(ownerPage, 'estado de cuenta');

    // Página de pago (selección de método) y checkout del intento.
    await ownerPage.goto(`/mi-espacio/${communityId}`);
    await ownerPage.getByTestId('resident-pay-link').click();
    await expect(ownerPage.getByTestId('pay-submit')).toBeVisible();
    await expectNoViolations(ownerPage, 'pagar');
    await ownerPage.getByTestId('pay-submit').click();
    await expect(ownerPage).toHaveURL(/\/pagar\/[0-9a-f-]+/);
    await expect(ownerPage.getByTestId('mock-pay-submit')).toBeVisible();
    await expectNoViolations(ownerPage, 'checkout de pago');
    await ownerPage.getByTestId('mock-pay-submit').click();
    await expect(ownerPage.getByTestId('pay-success')).toBeVisible();
    await expectNoViolations(ownerPage, 'pago exitoso');

    // PQRS del residente: vacío y con ticket.
    await ownerPage.goto(`/mi-espacio/${communityId}/pqrs`);
    await expect(ownerPage.getByTestId('new-ticket-form')).toBeVisible();
    await expectNoViolations(ownerPage, 'PQRS residente');
    await ownerPage.getByTestId('ticket-category').selectOption('ascensor');
    await ownerPage.getByTestId('ticket-description').fill('El ascensor hace un ruido raro y se detiene');
    await ownerPage.getByTestId('ticket-submit').click();
    await expect(ownerPage.getByTestId('resident-ticket-row').first()).toBeVisible();
    await expectNoViolations(ownerPage, 'PQRS residente con ticket');

    // PQRS del administrador (bandeja con el ticket).
    await page.goto(`/admin/${communityId}/pqrs`);
    await expect(page.locator('[data-testid="ticket-row"]').first()).toBeVisible();
    await expectNoViolations(page, 'PQRS administrador');

    await ownerContext.close();
    await adminContext.close();
  });
});
