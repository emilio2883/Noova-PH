'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { isSupabaseConfigured } from '@/lib/supabase/env';

type EnrolledFactor = { id: string; friendlyName: string | null };

export function MfaPanel() {
  const router = useRouter();
  const configured = isSupabaseConfigured();
  const [factors, setFactors] = useState<EnrolledFactor[] | null>(configured ? null : []);
  const [needsChallenge, setNeedsChallenge] = useState(false);
  const [enrolling, setEnrolling] = useState<{
    factorId: string;
    qrCode: string;
    secret: string;
  } | null>(null);
  const [code, setCode] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function destination(): string {
    const next = new URLSearchParams(window.location.search).get('next') ?? '/admin';
    return next.startsWith('/') ? next : '/admin';
  }

  useEffect(() => {
    if (!configured) return;
    const supabase = createSupabaseBrowserClient();
    let cancelled = false;
    void (async () => {
      const [{ data: list }, { data: aal }] = await Promise.all([
        supabase.auth.mfa.listFactors(),
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
      ]);
      if (cancelled) return;
      const verified = (list?.totp ?? [])
        .filter((factor) => factor.status === 'verified')
        .map((factor) => ({ id: factor.id, friendlyName: factor.friendly_name ?? null }));
      setFactors(verified);
      setNeedsChallenge(verified.length > 0 && aal?.currentLevel !== 'aal2');
    })();
    return () => {
      cancelled = true;
    };
  }, [configured]);

  async function verifyChallenge() {
    const factor = factors?.[0];
    if (!factor) return;
    setError(null);
    setLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({
        factorId: factor.id,
        code: code.trim(),
      });
      if (verifyError) {
        setError(verifyError.message);
        return;
      }
      router.push(destination());
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  async function startEnrollment() {
    setError(null);
    setStatus(null);
    if (!isSupabaseConfigured()) {
      setError('Supabase no está configurado en este entorno.');
      return;
    }
    setLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error: enrollError } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: 'Noova PH · Administrador',
      });
      if (enrollError || !data) {
        setError(enrollError?.message ?? 'No se pudo iniciar la inscripción de MFA.');
        return;
      }
      setEnrolling({ factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
    } finally {
      setLoading(false);
    }
  }

  async function confirmEnrollment() {
    if (!enrolling) return;
    setError(null);
    setLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({
        factorId: enrolling.factorId,
        code: code.trim(),
      });
      if (verifyError) {
        setError(verifyError.message);
        return;
      }
      setFactors((current) => [
        ...(current ?? []),
        { id: enrolling.factorId, friendlyName: 'TOTP' },
      ]);
      setEnrolling(null);
      setNeedsChallenge(false);
      setCode('');
      setStatus('MFA activado. La próxima vez se te pedirá el código de tu app autenticadora.');
    } finally {
      setLoading(false);
    }
  }

  if (factors === null) {
    return (
      <div>
        <h1 className="font-serif text-3xl tracking-tight">Verificación en dos pasos</h1>
        <p className="mt-4 text-sm text-muted">Cargando…</p>
      </div>
    );
  }

  if (needsChallenge) {
    return (
      <div>
        <h1 className="font-serif text-3xl tracking-tight">Verifica tu identidad</h1>
        <p className="mt-2 text-sm text-muted">
          Ingresa el código de 6 dígitos de tu app autenticadora para continuar.
        </p>
        <div className="mt-6 space-y-4">
          <div>
            <Label htmlFor="mfa-code">Código de 6 dígitos</Label>
            <Input
              id="mfa-code"
              data-testid="mfa-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
            />
          </div>
          {error ? (
            <p role="alert" className="rounded-md border border-coral/40 bg-coral/10 px-3 py-2 text-xs text-coral">
              {error}
            </p>
          ) : null}
          <Button
            className="w-full"
            onClick={verifyChallenge}
            disabled={loading || code.length !== 6}
            data-testid="mfa-verify"
          >
            {loading ? 'Verificando…' : 'Verificar'}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <h1 className="font-serif text-3xl tracking-tight">Verificación en dos pasos</h1>
      <p className="mt-2 text-sm text-muted">
        Obligatoria para administradores, staff y junta directiva (constitución Art. IX).
      </p>

      {factors.length > 0 ? (
        <p className="mt-6 rounded-md border border-mint/40 bg-mint/10 px-3 py-2 text-xs text-mint">
          MFA activo en {factors.length} factor(es) TOTP.
        </p>
      ) : null}

      {enrolling ? (
        <div className="mt-6 space-y-4">
          <div className="rounded-md border border-line bg-background/50 p-4">
            <p className="text-xs text-muted">
              Escanea el código con tu app autenticadora o ingresa la clave manual.
            </p>
            {/* El SVG lo genera Supabase; se muestra tal cual. */}
            <div
              className="mx-auto mt-4 w-44 rounded bg-white p-2"
              dangerouslySetInnerHTML={{ __html: enrolling.qrCode }}
            />
            <p className="mt-3 break-all font-mono text-[11px] text-muted">{enrolling.secret}</p>
          </div>
          <div>
            <Label htmlFor="mfa-code">Código de 6 dígitos</Label>
            <Input
              id="mfa-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
            />
          </div>
          <Button className="w-full" onClick={confirmEnrollment} disabled={loading || code.length !== 6}>
            {loading ? 'Verificando…' : 'Activar MFA'}
          </Button>
        </div>
      ) : (
        <Button className="mt-6 w-full" onClick={startEnrollment} disabled={loading}>
          {loading ? 'Preparando…' : 'Activar TOTP'}
        </Button>
      )}

      {status ? (
        <p role="status" className="mt-4 rounded-md border border-mint/40 bg-mint/10 px-3 py-2 text-xs text-mint">
          {status}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-4 rounded-md border border-coral/40 bg-coral/10 px-3 py-2 text-xs text-coral">
          {error}
        </p>
      ) : null}
    </div>
  );
}
