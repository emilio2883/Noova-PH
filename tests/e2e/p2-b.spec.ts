import { expect, test } from '@playwright/test';

const hasSupabase = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
);

const suffix = Date.now().toString(36).toLowerCase();
const adminEmail = `e2e-p2b-admin-${suffix}@noova.test`;
const PASSWORD = 'NoovaPH-e2e-2026!';

// PNG 1x1 transparente válido.
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

function futureDate(daysAhead: number): string {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Panama',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const date = new Date(`${today}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + daysAhead);
  return date.toISOString().slice(0, 10);
}

test.describe('P2-B — PWA instalable, convocatoria, adjuntos y experiencia', () => {
  test('manifest/sw/offline, convocatoria PDF, adjuntos y push no configurado', async ({ browser }) => {
    test.skip(!hasSupabase, 'Requiere Supabase local (NEXT_PUBLIC_SUPABASE_URL / ANON_KEY)');
    test.setTimeout(240_000);
    const adminContext = await browser.newContext();
    const page = await adminContext.newPage();

    // PWA pública: manifest, service worker y página offline.
    const manifestResponse = await page.request.get('/manifest.webmanifest');
    expect(manifestResponse.status()).toBe(200);
    const manifest = (await manifestResponse.json()) as {
      name: string;
      display: string;
      icons: Array<{ sizes: string; src: string }>;
    };
    expect(manifest.name).toContain('Noova PH');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.map((icon) => icon.sizes).sort()).toEqual(['192x192', '512x512']);
    const swResponse = await page.request.get('/sw.js');
    expect(swResponse.status()).toBe(200);
    expect(await swResponse.text()).toContain('/offline');
    await page.goto('/offline');
    await expect(page.getByRole('heading', { name: 'No hay conexión a internet' })).toBeVisible();

    // Alta de PH con una unidad.
    await page.goto('/registro');
    await page.getByLabel('Correo').fill(adminEmail);
    await page.getByLabel('Contraseña (mínimo 8 caracteres)').fill(PASSWORD);
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(page).toHaveURL(/\/admin/);
    await page.goto('/admin/onboarding');
    await page.getByLabel('Nombre de la PH').fill(`PH E2E P2B ${suffix}`);
    await page.getByLabel('Día de vencimiento (1–28)').fill('10');
    await page.getByTestId('onboarding-submit').click();
    await expect(page).toHaveURL(/\/admin\/[0-9a-f-]+\/estructura/);
    const communityId = page.url().match(/\/admin\/([0-9a-f-]+)\/estructura/)?.[1] ?? '';
    expect(communityId).not.toBe('');
    const csv = `torre,unidad,área,coeficiente,propietario,email,teléfono
Torre A,A-101,90.00,100,Ana Propietaria,${adminEmail},+507 6000-3333`;
    await page.getByTestId('csv-input').fill(csv);
    await page.getByTestId('csv-preview').click();
    await expect(page.getByTestId('csv-preview-panel')).toContainText('lista para confirmar');
    await page.getByTestId('csv-confirm').click();
    await expect(page.getByTestId('coefficient-badge')).toContainText('100 %');

    // Convocatoria a asamblea (PDF) con anticipación válida y rechazo de inválida.
    const convocation = await page.request.post(
      `/api/communities/${communityId}/assemblies/convocation`,
      {
        data: {
          assembly_date: futureDate(25),
          assembly_time: '18:00',
          notice_days: 15,
          location: 'Salón de eventos',
          agenda: ['Aprobación del presupuesto 2027', 'Informe de administración'],
        },
      },
    );
    expect(convocation.status()).toBe(200);
    expect(convocation.headers()['content-type']).toContain('application/pdf');
    expect((await convocation.body()).subarray(0, 5).toString('utf8')).toBe('%PDF-');
    const badConvocation = await page.request.post(
      `/api/communities/${communityId}/assemblies/convocation`,
      {
        data: {
          assembly_date: futureDate(25),
          assembly_time: '18:00',
          notice_days: 3,
          location: 'Salón de eventos',
          agenda: ['Aprobación del presupuesto 2027'],
        },
      },
    );
    expect(badConvocation.status()).toBe(400);
    expect(await badConvocation.text()).toContain('entre 10 y 20');

    // Adjuntos (Storage): PNG válido → ruta bajo la PH; MIME no permitido → 415.
    const upload = await page.request.post('/api/attachments', {
      multipart: {
        community_id: communityId,
        file: { name: 'comprobante.png', mimeType: 'image/png', buffer: PNG_1PX },
      },
    });
    expect(upload.status()).toBe(201);
    const uploadJson = (await upload.json()) as { path: string; mime: string };
    expect(uploadJson.path.startsWith(`${communityId}/manual/`)).toBe(true);
    expect(uploadJson.mime).toBe('image/png');
    const badUpload = await page.request.post('/api/attachments', {
      multipart: {
        community_id: communityId,
        file: { name: 'notas.txt', mimeType: 'text/plain', buffer: Buffer.from('hola') },
      },
    });
    expect(badUpload.status()).toBe(415);

    // Reservas del residente (admin también es miembro): calendario mensual navegable.
    await page.goto(`/mi-espacio/${communityId}/reservas`);
    await expect(page.getByTestId('reservation-calendar')).toBeVisible();
    expect(await page.getByTestId('calendar-cell').count()).toBeGreaterThanOrEqual(28);
    await page.getByTestId('calendar-next').click();
    await expect(page).toHaveURL(/\/reservas\?mes=\d{4}-\d{2}/);
    await expect(page.getByTestId('reservation-calendar')).toBeVisible();

    // Comunicados: sin VAPID configurado el aviso de push es claro.
    await page.goto(`/mi-espacio/${communityId}/comunicados`);
    await expect(page.getByTestId('push-unconfigured')).toContainText('no están configuradas');

    await adminContext.close();
  });
});
