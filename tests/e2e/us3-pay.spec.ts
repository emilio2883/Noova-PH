import { expect, test } from '@playwright/test';

const hasSupabase = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
);

const suffix = Date.now().toString(36);
const adminEmail = `e2e-us3-admin-${suffix}@noova.test`;
const ownerEmail = `e2e-us3-owner-${suffix}@noova.test`;
const PASSWORD = 'NoovaPH-e2e-2026!';
const PH_NAME = `PH E2E US3 ${suffix}`;

/** Período de dos meses atrás (ya vencido, pero emitible). */
function pastPeriod(): string {
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function panamaToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Panama',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

test.describe('US3 — pagar en línea (PSP simulado), recibo y conciliación', () => {
  test.skip(!hasSupabase, 'Requiere Supabase local (NEXT_PUBLIC_SUPABASE_URL / ANON_KEY)');

  test('pagar con webhook idempotente, recibo PDF y conciliación bancaria', async ({ browser }) => {
    test.setTimeout(180_000);
    const period = pastPeriod();

    // 1) Administradora: registro, onboarding, 4 unidades al 25 % y facturación de 400.00.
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

    await page.goto(`/admin/${communityId}/finanzas`);
    await page.getByTestId('period-input').fill(period);
    await page.getByTestId('ordinary-total-input').fill('400.00');
    await page.getByTestId('issue-submit').click();
    await expect(page.getByTestId('issue-message')).toContainText(`Facturación ${period} emitida: 4 cargos`);

    // 2) Invitación a la propietaria de A-101 (debe 101.00).
    await page.goto(`/admin/${communityId}/personas`);
    await page.getByTestId('invite-email').fill(ownerEmail);
    await page.getByTestId('invite-role').selectOption('owner');
    await page.getByTestId('invite-unit').selectOption({ label: 'A-101 · Torre A' });
    await page.getByTestId('invite-submit').click();
    const inviteLink = (await page.getByTestId('invite-link').textContent())?.trim() ?? '';
    expect(inviteLink).toContain('/aceptar-invitacion/');

    // 3) La propietaria acepta, ve su saldo y abre el flujo de pago.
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
    await expect(ownerPage.getByTestId('resident-unit-balance')).toContainText('101.00');

    await ownerPage.getByTestId('resident-pay-link').click();
    await expect(ownerPage).toHaveURL(new RegExp(`/mi-espacio/${communityId}/pagar/`));
    await expect(ownerPage.getByTestId('pay-outstanding')).toContainText('101.00');
    await expect(ownerPage.getByTestId('pay-charges-table')).toContainText(`Cuota ordinaria ${period}`);
    await expect(ownerPage.getByTestId('pay-amount-input')).toHaveValue('101.00');
    await ownerPage.getByTestId('pay-submit').click();

    // 4) Checkout: comisión visible (2.5 % de 101.00 = 2.53; neto 98.47) y pago simulado.
    await expect(ownerPage).toHaveURL(/\/pagar\/[0-9a-f-]+/);
    await expect(ownerPage.getByRole('heading', { name: 'Pagar unidad A-101' })).toBeVisible();
    await expect(ownerPage.getByTestId('pay-applied')).toContainText('101.00');
    await expect(ownerPage.getByTestId('pay-fee')).toContainText('2.53');
    await expect(ownerPage.getByTestId('pay-total')).toContainText('101.00');
    await expect(ownerPage.getByTestId('pay-net')).toContainText('98.47');

    await ownerPage.getByTestId('mock-pay-submit').click();
    await expect(ownerPage.getByTestId('pay-success')).toBeVisible();
    await expect(ownerPage.getByTestId('pay-success')).toContainText('Pago exitoso');
    await expect(ownerPage.getByTestId('pay-success')).toContainText('REC-');
    await expect(ownerPage.getByTestId('pay-allocation')).toHaveCount(1);
    await expect(ownerPage.getByTestId('pay-allocation')).toContainText(`Cuota ordinaria ${period}`);

    // Reentrega del webhook: el intento ya está pagado → no duplica.
    const intentId = ownerPage.url().match(/\/pagar\/([0-9a-f-]+)/)?.[1] ?? '';
    expect(intentId).not.toBe('');
    const ownerOrigin = new URL(ownerPage.url()).origin;
    const duplicate = await ownerPage.request.post(
      `${ownerOrigin}/api/payments/intents/${intentId}/simulate`,
    );
    expect(duplicate.status()).toBe(200);
    expect(await duplicate.json()).toMatchObject({ ok: true, duplicate: true });

    // 5) Recibo PDF.
    const receiptHref = await ownerPage.getByTestId('receipt-pdf-link').getAttribute('href');
    expect(receiptHref).toMatch(/^\/api\/receipts\/[0-9a-f-]+\.pdf$/);
    const receiptResponse = await ownerPage.request.get(
      new URL(receiptHref ?? '', ownerPage.url()).toString(),
    );
    expect(receiptResponse.status()).toBe(200);
    expect(receiptResponse.headers()['content-type']).toContain('application/pdf');
    const receiptBody = await receiptResponse.body();
    expect(receiptBody.subarray(0, 5).toString()).toBe('%PDF-');

    // 6) Saldo en cero y estado de cuenta con el pago aplicado.
    await ownerPage.getByTestId('pay-back-home').click();
    await expect(ownerPage).toHaveURL(new RegExp(`/mi-espacio/${communityId}`));
    await expect(ownerPage.getByTestId('resident-unit-balance')).toContainText('0.00');
    await ownerPage.getByTestId('resident-statement-link').click();
    await expect(ownerPage.getByTestId('statement-closing')).toContainText('0.00');
    await expect(ownerPage.getByTestId('statement-line')).toHaveCount(2);
    await expect(ownerPage.getByTestId('statement-table')).toContainText('Pago');

    // 7) Conciliación bancaria: extracto con el neto depositado (98.47) → propuesta → confirmar.
    await page.goto(`/admin/${communityId}/conciliacion`);
    await page.getByTestId('reconcile-csv-input').fill(`fecha,descripcion,monto
fecha-mala,Error de formato,10.00`);
    await page.getByTestId('reconcile-import-submit').click();
    await expect(page.getByTestId('reconcile-error')).toBeVisible();

    const bankCsv = `fecha,descripcion,monto,referencia
${panamaToday()},DEPOSITO YAPPY A-101,98.47,ref-e2e-1`;
    await page.getByTestId('reconcile-csv-input').fill(bankCsv);
    await page.getByTestId('reconcile-file-input').fill('extracto-e2e.csv');
    await page.getByTestId('reconcile-import-submit').click();
    await expect(page.getByTestId('reconcile-message')).toContainText('Extracto importado: 1 movimientos');
    await expect(page.getByTestId('reconcile-message')).toContainText('1 coincidencias');
    await expect(page.getByTestId('reconcile-proposal-row')).toHaveCount(1);
    await expect(page.getByTestId('reconcile-proposals')).toContainText('Coincidencia');
    await page.getByTestId('reconcile-confirm-0').click();
    await expect(page.getByTestId('reconcile-message')).toContainText('Conciliación confirmada');
    await expect(page.getByTestId('reconcile-confirm-0')).toContainText('Conciliado');
    await expect(page.getByTestId('reconcile-existing')).toContainText('Conciliado');

    await adminContext.close();
    await ownerContext.close();
  });
});
