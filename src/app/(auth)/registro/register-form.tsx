'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { isSupabaseConfigured } from '@/lib/supabase/env';

export function RegisterForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    if (!isSupabaseConfigured()) {
      setError('Supabase no está configurado en este entorno. Revisa .env.local.');
      return;
    }
    if (password.length < 8) {
      setError('La contraseña debe tener al menos 8 caracteres.');
      return;
    }
    setLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error: signUpError } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
      });
      if (signUpError) {
        setError(signUpError.message);
        return;
      }
      if (data.session) {
        const next = new URLSearchParams(window.location.search).get('next') ?? '/admin';
        router.push(next.startsWith('/') ? next : '/admin');
        router.refresh();
      } else {
        setMessage('Revisa tu correo para confirmar la cuenta y luego inicia sesión.');
      }
    } catch {
      setError('No se pudo crear la cuenta. Intenta nuevamente.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <h1 className="font-serif text-3xl tracking-tight">Crea tu cuenta</h1>
      <p className="mt-2 text-sm text-muted">
        Después podrás unirte a tu comunidad con una invitación.
      </p>
      <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
        <div>
          <Label htmlFor="email">Correo</Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="password">Contraseña (mínimo 8 caracteres)</Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        {error ? (
          <p role="alert" className="rounded-md border border-coral/40 bg-coral/10 px-3 py-2 text-xs text-coral">
            {error}
          </p>
        ) : null}
        {message ? (
          <p role="status" className="rounded-md border border-mint/40 bg-mint/10 px-3 py-2 text-xs text-mint">
            {message}
          </p>
        ) : null}
        <Button type="submit" className="w-full" disabled={loading}>
          {loading ? 'Creando…' : 'Crear cuenta'}
        </Button>
      </form>
      <p className="mt-5 text-xs text-muted">
        ¿Ya tienes cuenta?{' '}
        <Link href="/login" className="text-primary underline underline-offset-2">
          Inicia sesión
        </Link>
      </p>
    </div>
  );
}
