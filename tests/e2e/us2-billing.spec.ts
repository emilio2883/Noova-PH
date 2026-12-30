import { expect, test } from '@playwright/test';

const hasSupabase = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
);

const suffix = Date.now().toString(36);
const adminEmail = `e2e-us2-admin-${suffix}@noova.test`;
const ownerEmail = `e2e-us2-owner-${suffix}@noova.test`;
const PASSWORD = 'NoovaPH-e2e-2026!';
const PH_NAME = `PH E2E US2 ${suffix}`;

/** Período de dos meses atrás: su vencimiento (día 10) ya pasó, sin importar la fecha de corrida. */
function pastPeriod(): string {
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

test.describe('US2 — facturación, mora, presupuesto y estado de cuenta', () => {
  test.skip(!hasSupabase, 'Requiere Supabase local (NEXT_PUBLIC_SUPABASE_URL / ANON_KEY)');

  test('emite cuotas con fondo, aplica mora, registra cargos y muestra el estado de cuenta', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const period = pastPeriod();

    // 1) Administradora: registro, onboarding (vencimiento día 10, mora 10 %) y 4 unidades al 25 %.
    const adminContext = await browser.newContext();
    const page = await adminContext.newPage();
    await page.goto('/registro');
    await page.getByLabel('Correo').fill(adminEmail);
    await page.getByLabel('Contraseña (mínimo 8 caracteres)').fill(PASSWORD);
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(page).toHaveURL(/\/admin/);

    await page.goto('/admin/onboarding');
    await page.getByLabel('Nombre de la PH').fill(PH_NAME);
    await page.getByLabel('Día de vencimiento (1–28)').fill('10');
    await page.getByLabel('Recargo por mora (% · máx. 20 %)').fill('10');
    await page.getByLabel('Fondo para Imprevistos (% · mín. 1 %)').fill('1');
    await page.getByTestId('onboarding-submit').click();
    await expect(page).toHaveURL(/\/admin\/[0-9a-f-]+\/estructura/);
    const communityId = page.url().match(/\/admin\/([0-9a-f-]+)\/estructura/)?.[1] ?? '';
    expect(communityId).not.toBe('');

    const csv = `torre,unidad,área,coeficiente,propietario,email,teléfono
Torre A,A-101,95.50,25,Luis Pérez,${ownerEmail},+507 6000-1234
Torre A,A-102,90,25,,,
Torre B,B-101,85,25,,,
Torre B,B-102,80,25,,,`;
    await page.getByTestId('csv-input').fill(csv);
    await page.getByTestId('csv-preview').click();
    await expect(page.getByTestId('csv-preview-panel')).toContainText('lista para confirmar');
    await page.getByTestId('csv-confirm').click();
    await expect(page.getByTestId('coefficient-badge')).toContainText('100 %');

    // 2) Finanzas: presupuesto anual con Fondo para Imprevistos (1 % de 4 800 = 48.00).
    await page.goto(`/admin/${communityId}/finanzas`);
    await page.getByTestId('budget-income-input').fill('4800.00');
    await page.getByTestId('budget-expense-amount-0').fill('2400.00');
    await page.getByTestId('budget-expense-amount-1').fill('600.00');
    await expect(page.getByTestId('budget-required')).toContainText('48.00');
    await page.getByTestId('budget-submit').click();
    await expect(page.getByTestId('budget-message')).toContainText('Presupuesto');
    await expect(page.getByTestId('budget-message')).toContainText('Fondo para Imprevistos');

    // 3) Emitir facturación del período: 400.00 → 4 × 100.00 + fondo 1 % (1.00 c/u) = 404.00.
    await page.getByTestId('period-input').fill(period);
    await page.getByTestId('ordinary-total-input').fill('400.00');
    await page.getByTestId('issue-submit').click();
    await expect(page.getByTestId('issue-message')).toContainText(
      `Facturación ${period} emitida: 4 cargos`,
    );
    await expect(page.getByTestId('issue-message')).toContainText('404.00');
    await expect(page.getByTestId('periods-table')).toContainText(period);
    await expect(page.getByTestId('periods-table')).toContainText('404.00');
    await expect(page.getByTestId('charges-table').locator('tbody tr')).toHaveCount(4);
    await expect(page.getByTestId('charges-table')).toContainText(`Cuota ordinaria ${period}`);
    await expect(page.getByTestId('charges-table')).toContainText(`C-${period.replace('-', '')}-`);

    // Re-emitir el mismo período es idempotente: no duplica cargos.
    await page.getByTestId('ordinary-total-input').fill('400.00');
    await page.getByTestId('issue-submit').click();
    await expect(page.getByTestId('issue-message')).toContainText('ya estaba emitido');
    await expect(page.getByTestId('charges-table').locator('tbody tr')).toHaveCount(4);

    // 4) Cargo extraordinario repartido entre las 4 unidades (40.00 → 10.00 c/u).
    await page.getByTestId('charge-kind-select').selectOption('extraordinary');
    await page.getByTestId('charge-description-input').fill('Reparación de ascensor');
    await page.getByTestId('charge-amount-input').fill('40.00');
    await page.getByTestId('charge-submit').click();
    await expect(page.getByTestId('charge-message')).toContainText('Cargo creado: 4 cargos');

    // 5) Recargos por mora: 10 % sobre 101.00 vencidos = 10.10 por unidad → 40.40.
    await page.getByTestId('late-fees-submit').click();
    await expect(page.getByTestId('late-fees-message')).toContainText('4 cargos');
    await expect(page.getByTestId('late-fees-message')).toContainText('40.40');
    await page.getByTestId('late-fees-submit').click();
    await expect(page.getByTestId('late-fees-message')).toContainText('ya se había ejecutado');

    // 6) Invitación a la propietaria de A-101.
    await page.goto(`/admin/${communityId}/personas`);
    await page.getByTestId('invite-email').fill(ownerEmail);
    await page.getByTestId('invite-role').selectOption('owner');
    await page.getByTestId('invite-unit').selectOption({ label: 'A-101 · Torre A' });
    await page.getByTestId('invite-submit').click();
    const inviteLink = (await page.getByTestId('invite-link').textContent())?.trim() ?? '';
    expect(inviteLink).toContain('/aceptar-invitacion/');

    // 7) La propietaria acepta y ve su saldo: 101.00 cuota + 10.10 mora + 10.00 extraordinaria = 121.10.
    const ownerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    await ownerPage.goto(inviteLink);
    await ownerPage.getByRole('link', { name: 'Crear cuenta' }).click();
    await ownerPage.getByLabel('Correo').fill(ownerEmail);
    await ownerPage.getByLabel('Contraseña (mínimo 8 caracteres)').fill(PASSWORD);
    await ownerPage.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(ownerPage).toHaveURL(/\/aceptar-invitacion\//);
    await ownerPage.getByTestId('accept-terms').check();
    await ownerPage.getByTestId('accept-submit').click();
    await expect(ownerPage).toHaveURL(new RegExp(`/mi-espacio/${communityId}`));
    await expect(ownerPage.getByTestId('resident-unit-card')).toContainText('A-101');
    await expect(ownerPage.getByTestId('resident-unit-balance')).toContainText('121.10');

    // 8) Estado de cuenta en pantalla y en PDF.
    await ownerPage.getByTestId('resident-statement-link').click();
    await expect(ownerPage.getByRole('heading', { name: 'Unidad A-101' })).toBeVisible();
    await expect(ownerPage.getByTestId('statement-opening')).toContainText('0.00');
    await expect(ownerPage.getByTestId('statement-closing')).toContainText('121.10');
    await expect(ownerPage.getByTestId('statement-line')).toHaveCount(3);
    await expect(ownerPage.getByTestId('statement-table')).toContainText(`Cuota ordinaria ${period}`);
    await expect(ownerPage.getByTestId('statement-table')).toContainText('Recargo por mora');
    await expect(ownerPage.getByTestId('statement-table')).toContainText('Reparación de ascensor');

    const pdfHref = await ownerPage.getByTestId('statement-pdf-link').getAttribute('href');
    expect(pdfHref).toContain('/statement.pdf');
    const pdfUrl = new URL(pdfHref ?? '', ownerPage.url()).toString();
    const pdfResponse = await ownerPage.request.get(pdfUrl);
    expect(pdfResponse.status()).toBe(200);
    expect(pdfResponse.headers()['content-type']).toContain('application/pdf');
    const pdfBody = await pdfResponse.body();
    expect(pdfBody.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdfBody.length).toBeGreaterThan(1_000);

    // 9) La propietaria entra a finanzas en solo lectura: sin permiso de emisión.
    const ownerOrigin = new URL(ownerPage.url()).origin;
    await ownerPage.goto(`${ownerOrigin}/admin/${communityId}/finanzas`);
    await expect(ownerPage.getByTestId('finance-readonly-banner')).toBeVisible();
    await expect(ownerPage.getByTestId('issue-submit')).toBeDisabled();

    await adminContext.close();
    await ownerContext.close();
  });
});
