import { describe, expect, it } from 'vitest';
import { assertLocalSupabaseUrl } from './supabase';

describe('local Supabase target guard', () => {
  it('accepts a loopback URL in development', () => {
    expect(() => assertLocalSupabaseUrl('http://127.0.0.1:54321', 'development')).not.toThrow();
  });

  it('rejects a hosted URL in development', () => {
    expect(() => assertLocalSupabaseUrl('https://project.supabase.co', 'development'))
      .toThrow(/loopback VITE_SUPABASE_URL/);
  });

  it('allows hosted Supabase in production builds', () => {
    expect(() => assertLocalSupabaseUrl('https://project.supabase.co', 'production')).not.toThrow();
  });
});
