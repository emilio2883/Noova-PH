import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { AcceptInvitationForm } from './accept-invitation-form';

export const dynamic = 'force-dynamic';

type InvitationPreview = {
  community_name: string;
  role: string;
  email_hint: string | null;
  phone_hint: string | null;
  expires_at: string;
  valid: boolean;
};

const ROLE_LABELS: Record<string, string> = {
  owner: 'Propietario',
  tenant: 'Inquilino',
  board_member: 'Junta directiva',
  staff: 'Staff',
  admin: 'Administrador',
  security: 'Seguridad',
};

export default async function AcceptInvitationPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  if (!isSupabaseConfigured()) {
    return (
      <div>
        <h1 className="font-serif text-3xl tracking-tight">Invitación</h1>
        <p className="mt-2 text-sm text-muted">
          Supabase no está configurado en este entorno; no se puede validar la invitación.
        </p>
      </div>
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return (
      <div>
        <h1 className="font-serif text-3xl tracking-tight">Invitación</h1>
        <p className="mt-2 text-sm text-muted">No se pudo inicializar la conexión.</p>
      </div>
    );
  }

  const { data, error } = await supabase.rpc('get_invitation_by_token', { p_token: token });
  const invitation = (data ?? null) as InvitationPreview | null;

  if (error || !invitation) {
    return (
      <div>
        <h1 className="font-serif text-3xl tracking-tight">Invitación no encontrada</h1>
        <p className="mt-2 text-sm text-muted">
          El enlace no es válido o ya no existe. Pide a tu administradora que genere uno nuevo.
        </p>
        <Link href="/" className="mt-5 inline-block text-sm text-primary hover:underline">
          Ir al inicio
        </Link>
      </div>
    );
  }

  if (!invitation.valid) {
    return (
      <div>
        <h1 className="font-serif text-3xl tracking-tight">Invitación expirada</h1>
        <p className="mt-2 text-sm text-muted">
          Este enlace ya fue utilizado o expiró. Solicita una nueva invitación a la administración
          de {invitation.community_name}.
        </p>
      </div>
    );
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const next = `/aceptar-invitacion/${token}`;
  const hint = invitation.email_hint ?? invitation.phone_hint;

  return (
    <div>
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">Invitación</p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">
        Te invitaron a {invitation.community_name}
      </h1>
      <p className="mt-2 text-sm text-muted">
        Rol: <span className="text-foreground">{ROLE_LABELS[invitation.role] ?? invitation.role}</span>
        {hint ? ` · ${hint}` : ''}
      </p>

      {user ? (
        <AcceptInvitationForm
          token={token}
          defaultName={
            typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : ''
          }
        />
      ) : (
        <div className="mt-6 space-y-4">
          <p className="text-sm leading-relaxed text-muted">
            Para aceptar, entra con la cuenta invitada o crea una nueva usando el mismo correo.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link href={`/login?next=${encodeURIComponent(next)}`}>
              <Button>Entrar</Button>
            </Link>
            <Link href={`/registro?next=${encodeURIComponent(next)}`}>
              <Button variant="outline">Crear cuenta</Button>
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
