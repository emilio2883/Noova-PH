import type { Metadata } from 'next';
import { MfaPanel } from './mfa-panel';

export const metadata: Metadata = { title: 'Verificación en dos pasos · Noova PH' };

export default function MfaPage() {
  return <MfaPanel />;
}
