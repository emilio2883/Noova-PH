import { expect, test } from '@playwright/test';

const hasSupabase = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
);

test('la landing muestra la propuesta y los accesos principales', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'sistema operativo para comunidades residenciales',
  );
  await expect(page.getByRole('link', { name: 'Entrar' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ver panel admin' })).toBeVisible();
});

test('el login renderiza el formulario', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Inicia sesión' })).toBeVisible();
  await expect(page.getByLabel('Correo')).toBeVisible();
  await expect(page.getByLabel('Contraseña')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Entrar' })).toBeVisible();
});

test('rutas privadas: demo sin Supabase o login con Supabase', async ({ page }) => {
  await page.goto('/admin/demo/dashboard');
  if (hasSupabase) {
    // Con Supabase configurado, el proxy exige sesión y redirige al login.
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('heading', { name: 'Inicia sesión' })).toBeVisible();
    await page.goto('/mi-espacio/demo');
    await expect(page).toHaveURL(/\/login/);
  } else {
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await page.goto('/mi-espacio/demo');
    await expect(page.getByRole('heading', { name: 'Hola residente' })).toBeVisible();
  }
});
