import Link from 'next/link';
import { OnboardingForm } from './onboarding-form';

export const metadata = { title: 'Crear comunidad · Noova PH' };

export default function OnboardingPage() {
  return (
    <div className="mx-auto max-w-2xl">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        Asistente de alta
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Crea tu propiedad horizontal</h1>
      <p className="mt-2 text-sm text-muted">
        Define la configuración legal y financiera. Después cargarás torres, unidades y
        propietarios.
      </p>
      <OnboardingForm />
      <p className="mt-6 text-xs text-muted">
        <Link href="/admin" className="text-primary hover:underline">
          ← Volver a mis comunidades
        </Link>
      </p>
    </div>
  );
}
