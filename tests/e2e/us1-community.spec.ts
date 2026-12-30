import { expect, test } from '@playwright/test';

const hasSupabase = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
);

const suffix = Date.now().toString(36);
const adminEmail = `e2e-admin-${suffix}@noova.test`;
const inviteeEmail = `e2e-owner-${suffix}@noova.test`;
const PASSWORD = 'NoovaPH-e2e-2026!';
const PH_NAME = `PH E2E ${suffix}`;

test.describe('US1 — configurar comunidad, importar CSV e invitar', () => {
  test.skip(!hasSupabase, 'Requiere Supabase local (NEXT_PUBLIC_SUPABASE_URL / ANON_KEY)');

  test('onboarding, importación CSV, invitación y permisos de la propietaria', async ({
    browser,
  }) => {
    // 1) Administradora: se registra, crea la PH e importa 4 unidades al 25 %.
    const adminContext = await browser.newContext();
    const page = await adminContext.newPage();
    await page.goto('/registro');
    await page.getByLabel('Correo').fill(adminEmail);
    await page.getByLabel('Contraseña (mínimo 8 caracteres)').fill(PASSWORD);
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(page).toHaveURL(/\/admin/);

    await page.goto('/admin/onboarding');
    await page.getByLabel('Nombre de la PH').fill(PH_NAME);
    await page.getByTestId('onboarding-submit').click();
    await expect(page).toHaveURL(/\/admin\/[0-9a-f-]+\/estructura/);
    const communityId = page.url().match(/\/admin\/([0-9a-f-]+)\/estructura/)?.[1] ?? '';
    expect(communityId).not.toBe('');

    const csv = `torre,unidad,área,coeficiente,propietario,email,teléfono
Torre A,A-101,95.50,25,Luis Pérez,${inviteeEmail},+507 6000-1234
Torre A,A-102,90,25,,,
Torre B,B-101,85,25,Ana Ríos,ana-${suffix}@noova.test,
Torre B,B-102,80,25,,,`;
    await page.getByTestId('csv-input').fill(csv);
    await page.getByTestId('csv-preview').click();
    await expect(page.getByTestId('csv-preview-panel')).toContainText('lista para confirmar');
    await page.getByTestId('csv-confirm').click();
    await expect(page.getByTestId('coefficient-badge')).toContainText('100 %');
    await expect(page.getByTestId('units-table').locator('tbody tr')).toHaveCount(4);
    await expect(page.getByTestId('units-table')).toContainText('A-101');
    await expect(page.getByTestId('units-table')).toContainText('B-102');

    // 2) Invita a la propietaria de A-101 y obtiene el enlace de un solo uso.
    await page.goto(`/admin/${communityId}/personas`);
    await expect(page.getByTestId('people-table')).toContainText('Luis Pérez');
    await page.getByTestId('invite-email').fill(inviteeEmail);
    await page.getByTestId('invite-role').selectOption('owner');
    await page.getByTestId('invite-unit').selectOption({ label: 'A-101 · Torre A' });
    await page.getByTestId('invite-submit').click();
    const inviteLink = (await page.getByTestId('invite-link').textContent())?.trim() ?? '';
    expect(inviteLink).toContain('/aceptar-invitacion/');

    // 3) La invitada abre el enlace, crea su cuenta, acepta términos y entra a su PWA.
    const inviteeContext = await browser.newContext();
    const inviteePage = await inviteeContext.newPage();
    await inviteePage.goto(inviteLink);
    await expect(inviteePage.getByRole('heading', { name: new RegExp(PH_NAME) })).toBeVisible();
    await inviteePage.getByRole('link', { name: 'Crear cuenta' }).click();
    await inviteePage.getByLabel('Correo').fill(inviteeEmail);
    await inviteePage.getByLabel('Contraseña (mínimo 8 caracteres)').fill(PASSWORD);
    await inviteePage.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(inviteePage).toHaveURL(/\/aceptar-invitacion\//);
    await expect(inviteePage.getByTestId('accept-terms')).toBeVisible();
    await inviteePage.getByTestId('accept-terms').check();
    await inviteePage.getByTestId('accept-submit').click();
    await expect(inviteePage).toHaveURL(new RegExp(`/mi-espacio/${communityId}`));
    await expect(inviteePage.getByRole('heading', { name: 'Hola residente' })).toBeVisible();

    // 4) La propietaria no puede administrar la estructura: la ve en solo lectura.
    const describeCookies = async (context: typeof inviteeContext) =>
      (await context.cookies()).map((c) => `${c.name}@${c.domain}${c.path} secure=${c.secure} sameSite=${c.sameSite} len=${c.value.length}`);
    console.log('[us1-debug] invitee cookies detail:', (await describeCookies(inviteeContext)).join(' | '));
    console.log('[us1-debug] admin cookies detail:', (await describeCookies(adminContext)).join(' | '));
    console.log(
      '[us1-debug] document.cookie:',
      await inviteePage.evaluate(() => document.cookie.slice(0, 200)),
    );
    inviteePage.on('request', (req) => {
      if (req.url().includes(`/admin/${communityId}/estructura`)) {
        console.log(
          `[us1-debug] goto request headers cookie=${(req.headers()['cookie'] ?? '(none)').slice(0, 160)}`,
        );
      }
    });
    const apiStatus = await inviteePage.evaluate(async (id) => {
      const res = await fetch(`/api/communities/${id}`);
      return res.status;
    }, communityId);
    console.log(`[us1-debug] before goto: apiStatus=${apiStatus}`);
    const response = await inviteePage.goto(`/admin/${communityId}/estructura`);
    const banner = inviteePage.getByText('solo lectura sobre la estructura');
    if ((await banner.count()) === 0) {
      const body = await inviteePage.locator('body').innerText();
      console.log(
        `[us1-debug] status=${response?.status()} url=${inviteePage.url()} body=${body.slice(0, 900)}`,
      );
    }
    await expect(banner).toBeVisible();
    await expect(inviteePage.getByTestId('csv-input')).toHaveCount(0);

    await adminContext.close();
    await inviteeContext.close();
  });
});
