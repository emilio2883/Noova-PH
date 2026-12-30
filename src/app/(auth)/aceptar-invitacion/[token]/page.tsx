import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default async function AcceptInvitationPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const masked = token.length > 8 ? `${token.slice(0, 4)}…${token.slice(-4)}` : '••••';

  return (
    <div>
      <h1 className="font-serif text-3xl tracking-tight">Te invitaron a tu comunidad</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Abre el enlace desde el correo o WhatsApp que recibiste para aceptar la invitación con tu
        cuenta. Referencia de la invitación: <span className="font-mono text-foreground">{masked}</span>
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link href="/login">
          <Button>Ya tengo cuenta</Button>
        </Link>
        <Link href="/registro">
          <Button variant="outline">Crear cuenta</Button>
        </Link>
      </div>
      <p className="mt-5 text-xs text-muted">
        El canje del token de invitación se procesa en el servidor y vence automáticamente.
      </p>
    </div>
  );
}
