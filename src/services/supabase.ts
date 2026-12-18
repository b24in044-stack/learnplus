import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim() || '';
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() || '';

export function assertLocalSupabaseUrl(url: string, mode: string) {
  if (mode !== 'development' || !url) return;
  try {
    const parsedUrl = new URL(url);
    if (
      ['http:', 'https:'].includes(parsedUrl.protocol)
      && ['localhost', '127.0.0.1', '[::1]'].includes(parsedUrl.hostname.toLowerCase())
    ) return;
  } catch {
    throw new Error('VITE_SUPABASE_URL must be a valid loopback URL during local development.');
  }
  throw new Error('Local frontend development requires a loopback VITE_SUPABASE_URL.');
}

assertLocalSupabaseUrl(supabaseUrl, import.meta.env.MODE);

export const supabaseConfigurationStatus = {
  urlPresent: Boolean(supabaseUrl),
  publishableKeyPresent: Boolean(publishableKey),
};

export function isSupabaseConfigured() {
  return Boolean(supabaseUrl && publishableKey);
}

let client: SupabaseClient | undefined;

export function getSupabaseClient(): SupabaseClient {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.');
  }
  if (client) return client;
  client = createClient(supabaseUrl, publishableKey, {
    auth: {
      autoRefreshToken: true,
      detectSessionInUrl: true,
      persistSession: import.meta.env.VITE_PUBLIC_DEMO_LOGIN !== 'true',
      flowType: 'pkce',
    },
  });
  return client;
}
