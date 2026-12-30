import { createBrowserClient } from '@supabase/ssr';
import { supabaseEnv } from '@/lib/supabase/env';

export function createSupabaseBrowserClient() {
  const { url, anonKey } = supabaseEnv();
  return createBrowserClient(url, anonKey);
}
