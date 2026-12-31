import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ChatPanel } from '@/components/chat-panel';
import { getCommunityMembership } from '@/lib/api/community-access';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Asistente de residentes en la PWA (US5 / T053, FR-046). */
export default async function ResidentAssistantPage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;

  if (!isSupabaseConfigured() || !UUID_RE.test(community)) {
    return (
      <main className="mx-auto max-w-2xl px-5 py-10">
        <h1 className="font-serif text-3xl tracking-tight">Asistente Noova</h1>
        <p className="mt-2 text-sm text-muted">
          Modo demostración: Supabase no está configurado en este entorno.
        </p>
      </main>
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) notFound();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/mi-espacio/${community}/asistente`)}`);

  const membership = await getCommunityMembership(supabase, user.id, community);
  if (!membership) notFound();

  const { data: communityData } = await supabase
    .from('communities')
    .select('name')
    .eq('id', community)
    .maybeSingle();
  if (!communityData) notFound();

  return (
    <main className="mx-auto max-w-2xl px-5 py-10">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        {String((communityData as { name?: string }).name ?? 'Mi espacio')} · Asistente
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Asistente Noova</h1>
      <p className="mt-2 text-sm text-muted">
        Disponible 24/7: consulta tu saldo real, pide un enlace de pago, reporta un problema,
        reserva un área común o pregunta por el reglamento. Solo ves los datos de tu unidad.
      </p>
      <div className="mt-5">
        <ChatPanel communityId={community} variant="resident" />
      </div>
      <Link
        href={`/mi-espacio/${community}`}
        className="mt-5 inline-block text-sm font-semibold text-primary hover:underline"
      >
        ← Volver a mi espacio
      </Link>
    </main>
  );
}
