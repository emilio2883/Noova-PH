import { expect, test } from '@playwright/test';

const hasSupabase = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
);

const suffix = Date.now().toString(36);
const adminEmail = `e2e-us7-admin-${suffix}@noova.test`;
const ownerEmail = `e2e-us7-owner-${suffix}@noova.test`;
const PASSWORD = 'NoovaPH-e2e-2026!';
const PH_NAME = `PH E2E US7 ${suffix}`;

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

function futureDate(daysAhead: number): string {
  const date = new Date(`${panamaToday()}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + daysAhead);
  return date.toISOString().slice(0, 10);
}

test.describe('US7–US10 — PQRS, reservas con pago, comunicados/eventos y facturación fiscal', () => {
  test.skip(!hasSupabase, 'Requiere Supabase local (NEXT_PUBLIC_SUPABASE_URL / ANON_KEY)');

  test('ticket con SLA, reserva de pago confirmada tras pagar, comunicado con acuse, RSVP e invoice PDF/XML', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const period = pastPeriod();
    const reservationDate = futureDate(6);
    const eventDate = futureDate(8);

    // 1) Preparación: PH con una unidad al 100 %, facturación y pago de la cuota.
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
Torre A,A-101,95.50,100,Ana Propietaria,${ownerEmail},+507 6000-1234`;
    await page.getByTestId('csv-input').fill(csv);
    await page.getByTestId('csv-preview').click();
    await expect(page.getByTestId('csv-preview-panel')).toContainText('lista para confirmar');
    await page.getByTestId('csv-confirm').click();
    await expect(page.getByTestId('coefficient-badge')).toContainText('100 %');

    await page.goto(`/admin/${communityId}/finanzas`);
    await page.getByTestId('period-input').fill(period);
    await page.getByTestId('ordinary-total-input').fill('100.00');
    await page.getByTestId('issue-submit').click();
    await expect(page.getByTestId('issue-message')).toContainText(`Facturación ${period} emitida: 1 cargo`);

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
    // Paga la cuota (101.00) para quedar al día y poder reservar.
    await ownerPage.getByTestId('resident-pay-link').click();
    await ownerPage.getByTestId('pay-submit').click();
    await expect(ownerPage).toHaveURL(/\/pagar\/[0-9a-f-]+/);
    await ownerPage.getByTestId('mock-pay-submit').click();
    await expect(ownerPage.getByTestId('pay-success')).toBeVisible();

    // 2) Facturación electrónica: configuración, emisión y descarga PDF/XML.
    await page.goto(`/admin/${communityId}/fiscal`);
    await page.getByTestId('fiscal-ruc-input').fill('8-123-456');
    await page.getByTestId('fiscal-legal-name-input').fill(PH_NAME);
    await page.getByTestId('fiscal-itbms-input').fill('0');
    await page.getByTestId('fiscal-enabled-checkbox').check();
    await page.getByTestId('fiscal-save-button').click();
    await expect(page.getByTestId('fiscal-message')).toContainText('guardada');
    await page.getByTestId('issue-invoice-button').first().click();
    await expect(page.getByTestId('fiscal-message')).toContainText('autorizada');
    const invoiceRow = page.locator('[data-testid="fiscal-invoice-row"][data-status="authorized"]').first();
    await expect(invoiceRow).toContainText('FE-');
    await expect(invoiceRow).toContainText('Pagada');
    await expect(invoiceRow).toContainText('8-123-456');

    const pdfHref = await invoiceRow.getByTestId('invoice-pdf-link').getAttribute('href');
    const pdfResponse = await page.request.get(new URL(pdfHref ?? '', page.url()).toString());
    expect(pdfResponse.status()).toBe(200);
    expect(pdfResponse.headers()['content-type']).toContain('application/pdf');
    expect((await pdfResponse.body()).subarray(0, 5).toString('utf8')).toBe('%PDF-');
    const xmlHref = await invoiceRow.getByTestId('invoice-xml-link').getAttribute('href');
    const xmlResponse = await page.request.get(new URL(xmlHref ?? '', page.url()).toString());
    expect(xmlResponse.status()).toBe(200);
    expect(await xmlResponse.text()).toContain('<CUFE>FE-8-123-456-');

    // 3) El admin pone tarifa de 50.00 al salón.
    await page.goto(`/admin/${communityId}/reservas`);
    await page.getByTestId('amenity-fee-input').fill('50.00');
    await page.getByTestId('amenity-save-button').click();
    await expect(page.getByTestId('amenity-message')).toContainText('guardadas');

    // 4) Reserva con tarifa: queda pendiente hasta pagar en el checkout simulado.
    await ownerPage.goto(`/mi-espacio/${communityId}/reservas`);
    await ownerPage.getByTestId('booking-date').fill(reservationDate);
    await ownerPage.getByTestId('booking-start').selectOption('18:00');
    await ownerPage.getByTestId('booking-submit').click();
    await expect(ownerPage.getByTestId('booking-message')).toContainText('pendiente de pago');
    const payLink = ownerPage.getByTestId('pay-reservation-link');
    await expect(payLink).toBeVisible();
    await payLink.click();
    await expect(ownerPage).toHaveURL(/\/pagar\/[0-9a-f-]+/);
    await ownerPage.getByTestId('mock-pay-submit').click();
    await expect(ownerPage.getByTestId('pay-success')).toBeVisible();

    await ownerPage.goto(`/mi-espacio/${communityId}/reservas`);
    const confirmedRow = ownerPage.locator('[data-testid="resident-reservation-row"][data-status="confirmed"]').first();
    await expect(confirmedRow).toContainText('Confirmada');
    await expect(confirmedRow).toContainText('50.00');
    await page.reload();
    await expect(page.locator('[data-testid="reservation-row"][data-status="confirmed"]').first()).toContainText(
      'Salón de eventos',
    );

    // Cancelación dentro del plazo: libera la reserva y deja saldo a favor.
    await confirmedRow.getByTestId('cancel-reservation-button').click();
    await expect(
      ownerPage.locator('[data-testid="resident-reservation-row"][data-status="cancelled"]').first(),
    ).toContainText('Cancelada');
    await expect(
      ownerPage.locator('[data-testid="resident-reservation-row"][data-status="cancelled"]').first(),
    ).toContainText('Devolución a favor: US$ 50.00');

    // 5) PQRS: crear ticket (prioridad alta por ascensor), gestionarlo y cerrarlo.
    await ownerPage.goto(`/mi-espacio/${communityId}/pqrs`);
    await ownerPage.getByTestId('ticket-category').selectOption('ascensor');
    await ownerPage.getByTestId('ticket-description').fill('El ascensor hace un ruido raro y se detiene');
    await ownerPage.getByTestId('ticket-submit').click();
    await expect(ownerPage.getByTestId('ticket-message')).toContainText('PQRS-');
    await expect(ownerPage.getByTestId('ticket-message')).toContainText('prioridad high');
    const residentTicket = ownerPage.getByTestId('resident-ticket-row').first();
    await expect(residentTicket).toContainText('Alta');
    await expect(residentTicket).toContainText('Abierto');

    await page.goto(`/admin/${communityId}/pqrs`);
    const adminTicket = page.locator('[data-testid="ticket-row"][data-status="open"]').first();
    await expect(adminTicket).toContainText('ascensor');
    await adminTicket.getByTestId('ticket-status-select').selectOption('in_progress');
    await adminTicket.getByTestId('ticket-note-input').fill('Técnico asignado');
    await adminTicket.getByTestId('ticket-status-submit').click();
    await expect(page.locator('[data-testid="ticket-row"][data-status="in_progress"]').first()).toBeVisible();

    const inProgressTicket = page.locator('[data-testid="ticket-row"][data-status="in_progress"]').first();
    await inProgressTicket.getByTestId('ticket-status-select').selectOption('resolved');
    await inProgressTicket.getByTestId('ticket-note-input').fill('Ascensor reparado');
    await inProgressTicket.getByTestId('ticket-status-submit').click();
    await expect(page.locator('[data-testid="ticket-row"][data-status="resolved"]').first()).toBeVisible();

    const resolvedTicket = page.locator('[data-testid="ticket-row"][data-status="resolved"]').first();
    await resolvedTicket.getByTestId('ticket-status-select').selectOption('closed');
    await resolvedTicket.getByTestId('ticket-note-input').fill('Cerrado con el residente');
    await resolvedTicket.getByTestId('ticket-status-submit').click();
    await expect(page.locator('[data-testid="ticket-row"][data-status="closed"]').first()).toBeVisible();
    await expect(page.getByTestId('pqrs-closed-count')).toContainText('1');
    await expect(page.getByTestId('pqrs-satisfaction')).toContainText('—');

    await ownerPage.reload();
    const closedTicket = ownerPage.locator('[data-testid="resident-ticket-row"][data-status="closed"]').first();
    await expect(closedTicket).toContainText('Cerrado');
    await expect(closedTicket.getByTestId('resident-ticket-history')).toContainText('En progreso');
    await expect(closedTicket.getByTestId('resident-ticket-history')).toContainText('Cerrado');

    // 6) Comunicado con acuse de lectura por torre y evento con RSVP exportable.
    await page.goto(`/admin/${communityId}/comunicados`);
    await page.getByTestId('announcement-title').fill('Corte de agua del jueves');
    await page.getByTestId('announcement-body').fill('El jueves de 9:00 a 12:00 se suspende el agua por mantenimiento.');
    await page.getByTestId('announcement-submit').click();
    await expect(page.getByTestId('announcement-message')).toContainText('Guardado');
    const announcementRow = page.getByTestId('announcement-row').first();
    await expect(announcementRow).toContainText('Corte de agua del jueves');
    await expect(announcementRow.getByTestId('announcement-read-pct')).toContainText('Leído 0/1');

    await page.getByTestId('event-title').fill('Asamblea extraordinaria');
    await page.getByTestId('event-starts-at').fill(`${eventDate}T18:00`);
    await page.getByTestId('event-location').fill('Salón de eventos');
    await page.getByTestId('event-description').fill('Aprobación del presupuesto 2027');
    await page.getByTestId('event-submit').click();
    await expect(page.getByTestId('event-message')).toContainText('Guardado');
    const eventRow = page.getByTestId('event-row').first();
    await expect(eventRow).toContainText('Asamblea extraordinaria');
    await expect(eventRow.getByTestId('event-rsvp-counts')).toContainText('Asistiré: 0');

    await ownerPage.goto(`/mi-espacio/${communityId}/comunicados`);
    const card = ownerPage.getByTestId('announcement-card').first();
    await expect(card).toContainText('Corte de agua del jueves');
    await card.getByTestId('mark-read-button').click();
    await expect(card.getByTestId('read-badge')).toContainText('Leído');
    const eventCard = ownerPage.getByTestId('event-card').first();
    await expect(eventCard).toContainText('Asamblea extraordinaria');
    await eventCard.getByTestId('rsvp-going-button').click();
    await expect(eventCard.getByTestId('rsvp-badge')).toContainText('Asistiré');

    await page.reload();
    const announcementAfter = page.getByTestId('announcement-row').first();
    await expect(announcementAfter.getByTestId('announcement-read-pct')).toContainText('Leído 1/1 unidades (100.0 %)');
    await expect(announcementAfter.getByTestId('announcement-read-by-tower')).toContainText('Torre A: 100.0 %');
    const eventAfter = page.getByTestId('event-row').first();
    await expect(eventAfter.getByTestId('event-rsvp-counts')).toContainText('Asistiré: 1');
    await expect(eventAfter.getByTestId('event-going-list')).toContainText('Ana Propietaria (A-101)');
    const exportHref = await eventAfter.getByTestId('event-export-link').getAttribute('href');
    const exportResponse = await page.request.get(new URL(exportHref ?? '', page.url()).toString());
    expect(exportResponse.status()).toBe(200);
    expect(exportResponse.headers()['content-type']).toContain('text/csv');
    const exportCsv = await exportResponse.text();
    expect(exportCsv).toContain('Ana Propietaria');
    expect(exportCsv).toContain('A-101');
    expect(exportCsv).toContain('Asistiré');

    // 7) El estado de cuenta del residente muestra la factura electrónica descargable.
    await ownerPage.goto(`/mi-espacio/${communityId}`);
    await ownerPage.getByTestId('resident-statement-link').click();
    await expect(ownerPage.getByTestId('statement-invoices')).toBeVisible();
    const residentInvoice = ownerPage.getByTestId('resident-invoice-row').first();
    await expect(residentInvoice).toContainText('FE-');
    await expect(residentInvoice).toContainText('Pagada');
    const residentPdfHref = await residentInvoice.getByTestId('invoice-pdf-link').getAttribute('href');
    const residentPdf = await ownerPage.request.get(new URL(residentPdfHref ?? '', ownerPage.url()).toString());
    expect(residentPdf.status()).toBe(200);
    expect(residentPdf.headers()['content-type']).toContain('application/pdf');

    await ownerContext.close();
    await adminContext.close();
  });
});
