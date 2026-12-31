import { expect, test } from '@playwright/test';

const hasSupabase = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
);

const suffix = Date.now().toString(36);
const adminEmail = `e2e-us4-admin-${suffix}@noova.test`;
const ownerEmail = `e2e-us4-owner-${suffix}@noova.test`;
const PASSWORD = 'NoovaPH-e2e-2026!';
const PH_NAME = `PH E2E US4 ${suffix}`;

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

test.describe('US4 — panel de salud financiera, drill-down, junta y auditoría', () => {
  test.skip(!hasSupabase, 'Requiere Supabase local (NEXT_PUBLIC_SUPABASE_URL / ANON_KEY)');

  test('KPIs cuadran con el libro mayor, drill-down exporta CSV y la junta ve auditoría', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const period = pastPeriod();
    const today = panamaToday();

    // 1) Preparación: PH con 4 unidades al 25 %, facturación de 400.00 y pago online de A-101.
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

    await page.goto(`/admin/${communityId}/personas`);
    await page.getByTestId('invite-email').fill(ownerEmail);
    await page.getByTestId('invite-role').selectOption('owner');
    await page.getByTestId('invite-unit').selectOption({ label: 'A-101 · Torre A' });
    await page.getByTestId('invite-submit').click();
    const inviteLink = (await page.getByTestId('invite-link').textContent())?.trim() ?? '';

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
    await ownerPage.getByTestId('resident-pay-link').click();
    await ownerPage.getByTestId('pay-submit').click();
    await expect(ownerPage).toHaveURL(/\/pagar\/[0-9a-f-]+/);
    await ownerPage.getByTestId('mock-pay-submit').click();
    await expect(ownerPage.getByTestId('pay-success')).toBeVisible();
    await ownerContext.close();

    // 2) Dashboard: KPIs derivados del libro mayor con fecha de corte visible.
    await page.goto(`/admin/${communityId}/dashboard`);
    await expect(page.getByTestId('kpi-as-of-label')).toContainText(today);
    await expect(page.getByTestId('kpi-card-collection')).toContainText('101.00');
    await expect(page.getByTestId('kpi-card-delinquency')).toContainText('100.00 %');
    await expect(page.getByTestId('kpi-card-units')).toContainText('1 / 4');
    await expect(page.getByTestId('kpi-card-expenses')).toContainText('2.53');
    await expect(page.getByTestId('kpi-card-cash')).toContainText('98.47');
    await expect(page.getByTestId('kpi-card-reserve')).toContainText('4.00');
    await expect(page.getByTestId('tower-delinquency')).toContainText('Torre A');
    await expect(page.getByTestId('tower-delinquency')).toContainText('Torre B');
    await expect(page.getByTestId('income-expense')).toContainText('404.00');

    // 3) Drill-down de recaudación + exportación CSV.
    await page.getByTestId('kpi-card-collection').click();
    await expect(page).toHaveURL(/kpi=collection/);
    const drilldown = page.getByTestId('kpi-drilldown');
    await expect(drilldown).toBeVisible();
    await expect(drilldown).toContainText('Recaudación del mes');
    await expect(drilldown).toContainText('Pago');
    await expect(drilldown).toContainText('A-101');
    await expect(drilldown).toContainText('101.00');

    const exportHref = await page.getByTestId('kpi-export').getAttribute('href');
    expect(exportHref).toContain('/kpis/collection/export');
    const csvResponse = await page.request.get(new URL(exportHref ?? '', page.url()).toString());
    expect(csvResponse.status()).toBe(200);
    expect(csvResponse.headers()['content-type']).toContain('text/csv');
    const csvText = await csvResponse.text();
    expect(csvText).toContain('Fecha,Referencia,Descripción,Unidad,Monto');
    expect(csvText).toContain('A-101');
    expect(csvText).toContain('101.00');

    // 4) Drill-down de cartera vencida: 3 unidades morosas (A-102, B-101, B-102).
    await page.getByTestId('kpi-card-delinquency').click();
    await expect(page).toHaveURL(/kpi=overdue/);
    const overdueDrill = page.getByTestId('kpi-drilldown');
    await expect(overdueDrill).toContainText(`Cuota ordinaria ${period}`);
    await expect(overdueDrill.locator('tbody tr')).toHaveCount(3);

    // 5) Cambiar la fecha de corte a un pasado sin movimientos deja los KPIs en cero.
    await page.getByTestId('kpi-as-of-input').fill('2020-01-01');
    await page.getByTestId('kpi-month-input').fill('2020-01');
    await page.getByTestId('kpi-apply').click();
    await expect(page).toHaveURL(/as_of=2020-01-01/);
    await expect(page.getByTestId('kpi-card-collection')).toContainText('0.00');
    await expect(page.getByTestId('kpi-card-cash')).toContainText('0.00');

    // 6) Vista de junta directiva (solo lectura) y registro de auditoría.
    await page.goto(`/admin/${communityId}/junta`);
    await expect(page.getByTestId('board-readonly-badge')).toBeVisible();
    await expect(page.getByTestId('board-kpi-collection')).toContainText('101.00');
    await expect(page.getByTestId('board-audit-table')).toContainText('payment.succeeded');

    await page.getByTestId('board-audit-link').click();
    await expect(page).toHaveURL(new RegExp(`/admin/${communityId}/auditoria`));
    await expect(page.getByTestId('audit-table')).toContainText('payment.succeeded');
    await expect(page.getByTestId('audit-table')).toContainText('Pago aplicado');
    await expect(page.getByTestId('audit-row').first()).toBeVisible();

    await page.getByTestId('audit-action-filter').fill('zzz.no.existe');
    await page.getByTestId('audit-filter-submit').click();
    await expect(page.getByTestId('audit-table')).toContainText('Sin registros');
    await page.getByTestId('audit-action-filter').fill('payment.succeeded');
    await page.getByTestId('audit-filter-submit').click();
    await expect(page.getByTestId('audit-action-filter')).toHaveValue('payment.succeeded');
    await expect(page.getByTestId('audit-table')).toContainText('payment.succeeded');
    await expect(page.getByTestId('audit-row').first()).toBeVisible();

    await adminContext.close();
  });
});
