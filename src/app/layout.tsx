import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Noova PH — El sistema operativo para comunidades residenciales',
  description:
    'Plataforma para administrar propiedad horizontal en Panamá: cuotas, pagos, libro mayor y agentes de IA con aprobación humana.',
};

export const viewport: Viewport = {
  themeColor: '#071C2C',
  colorScheme: 'dark',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body className="min-h-dvh bg-background text-foreground">{children}</body>
    </html>
  );
}
