import { expect, test } from '@playwright/test';

const hasSupabase = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
);

const suffix = Date.now().toString(36).toUpperCase();
const adminEmail = `e2e-p2a-admin-${suffix.toLowerCase()}@noova.test`;
const ownerEmail = `e2e-p2a-owner-${suffix.toLowerCase()}@noova.test`;
const PASSWORD = 'NoovaPH-e2e-2026!';
const PH_NAME = `PH E2E P2A ${suffix}`;

test.describe('P2-A — suscripción, política de comisión, horario de agentes, vehículos y Ley 81', () => {
  test.skip(!hasSupabase, 'Requiere Supabase local (NEXT_PUBLIC_SUPABASE_URL / ANON_KEY)');

  test('admin configura comisión/horario/vehículos y el residente ejerce sus derechos de datos', async ({ browser }) => {
    test.setTimeout(240_000);
    const adminContext = await browser.newContext();
    const page = await adminContext.newPage();

    // Alta de la PH con una unidad y propietaria.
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
Torre A,A-101,90.00,100,Ana Propietaria,${ownerEmail},+507 6000-2222`;
    await page.getByTestId('csv-input').fill(csv);
    await page.getByTestId('csv-preview').click();
    await expect(page.getByTestId('csv-preview-panel')).toContainText('lista para confirmar');
    await page.getByTestId('csv-confirm').click();
    await expect(page.getByTestId('coefficient-badge')).toContainText('100 %');

    // Suscripción SaaS visible en el dashboard con prueba de 30 días.
    await page.goto(`/admin/${communityId}/dashboard`);
    const subscription = page.getByTestId('subscription-card');
    await expect(subscription).toBeVisible();
    await expect(subscription.getByTestId('subscription-plan')).toContainText('pro');
    await expect(subscription).toContainText('prueba gratuita');
    await expect(subscription.getByTestId('subscription-units')).toContainText('1');
    await expect(subscription.getByTestId('subscription-fee')).toContainText('0.00');

    // Política de comisión del PSP: la PH decide trasladarla al residente.
    await page.goto(`/admin/${communityId}/finanzas`);
    const feeCard = page.getByTestId('fee-policy-card');
    await expect(feeCard).toBeVisible();
    await feeCard.getByTestId('fee-policy-select').selectOption('resident');
    await feeCard.getByTestId('fee-policy-save').click();
    await expect(feeCard.getByTestId('fee-policy-message')).toContainText('guardada');
    await page.reload();
    await expect(page.getByTestId('fee-policy-select')).toHaveValue('resident');

    // Vehículos: alta, listado y baja.
    await page.goto(`/admin/${communityId}/vehiculos`);
    const plate = `E2E-${suffix.slice(-4)}`;
    await page.getByTestId('vehicle-plate').fill(plate);
    await page.getByTestId('vehicle-kind').selectOption('car');
    await page.getByTestId('vehicle-unit').selectOption({ label: 'A-101' });
    await page.getByTestId('vehicle-spot').fill('E-12');
    await page.getByTestId('vehicle-color').fill('Gris');
    await page.getByTestId('vehicle-submit').click();
    await expect(page.getByTestId('vehicle-message')).toContainText(plate);
    const vehicleRow = page.getByTestId('vehicle-row').first();
    await expect(vehicleRow).toContainText('A-101');
    await expect(vehicleRow).toContainText('E-12');
    await vehicleRow.getByTestId('vehicle-delete').click();
    await expect(page.getByTestId('vehicles-empty')).toBeVisible();

    // Horario de atención de los agentes (FR-049).
    await page.goto(`/admin/${communityId}/agentes`);
    const schedule = page.getByTestId('ai-schedule-form');
    await expect(schedule).toBeVisible();
    await schedule.getByTestId('ai-schedule-enabled').check();
    await schedule.getByTestId('ai-schedule-start').fill('8');
    await schedule.getByTestId('ai-schedule-end').fill('20');
    await schedule.getByTestId('ai-schedule-save').click();
    await expect(schedule.getByTestId('ai-schedule-message')).toContainText('guardado');
    await page.reload();
    await expect(page.getByTestId('ai-schedule-enabled')).toBeChecked();
    await expect(page.getByTestId('ai-schedule-start')).toHaveValue('8');

    // Invitación a la propietaria y aceptación.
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

    // Ley 81: descarga de datos propios y solicitud de supresión.
    const exportLink = ownerPage.getByTestId('data-export-link');
    await expect(exportLink).toHaveAttribute('href', '/api/me/data-export');
    const exportResponse = await ownerPage.request.get(new URL('/api/me/data-export', ownerPage.url()).toString());
    expect(exportResponse.status()).toBe(200);
    expect(exportResponse.headers()['content-disposition']).toContain('mis-datos-noova-ph.json');
    const exportJson = (await exportResponse.json()) as { person: { email: string }; unit_relations: Array<{ unit_code: string }> };
    expect(exportJson.person.email).toBe(ownerEmail);
    expect(exportJson.unit_relations.map((u) => u.unit_code)).toContain('A-101');

    await ownerPage.getByTestId('data-erasure-button').click();
    await expect(ownerPage.getByTestId('data-erasure-message')).toContainText('Solicitud registrada');
    // Segundo intento: ya existe una solicitud pendiente.
    await ownerPage.getByTestId('data-erasure-button').click();
    await expect(ownerPage.getByTestId('data-erasure-message')).toContainText('pendiente');

    await ownerContext.close();
    await adminContext.close();
  });
});
