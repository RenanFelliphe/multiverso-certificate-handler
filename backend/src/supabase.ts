// supabase.ts
// Supabase client with the service_role key — used only for Auth
// (validating tokens, later inviting users) and Storage. Never reaches the
// browser; data goes through db.ts.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export function createServiceClient(url: string, serviceRoleKey: string): SupabaseClient {
  return createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
