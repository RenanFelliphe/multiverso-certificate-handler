// Supabase in the browser: ONLY for login (Auth). Data and files go
// through the API (lib/api.ts), which holds the secret keys.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export const supabaseConfigured = url !== "" && anonKey !== "";

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (!supabaseConfigured) {
    throw new Error(
      "Login não configurado: defina NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_ANON_KEY em frontend/.env.local."
    );
  }
  client ??= createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  return client;
}

/** Current access token (refreshed by supabase-js when close to expiring), or null. */
export async function accessToken(): Promise<string | null> {
  if (!supabaseConfigured) return null;
  const { data } = await supabase().auth.getSession();
  return data.session?.access_token ?? null;
}

/** Supabase Auth messages, in Portuguese. */
export function authErrorMessage(error: { message?: string; code?: string } | null | undefined): string {
  const code = error?.code ?? "";
  const message = error?.message ?? "";
  const known: Record<string, string> = {
    invalid_credentials: "E-mail ou senha incorretos.",
    email_not_confirmed: "E-mail ainda não confirmado. Use o link enviado por e-mail.",
    user_banned: "Usuário bloqueado. Fale com o owner.",
    over_request_rate_limit: "Muitas tentativas. Aguarde alguns minutos e tente de novo.",
    over_email_send_rate_limit: "Muitos e-mails enviados. Aguarde alguns minutos.",
    weak_password: "Senha fraca ou encontrada em vazamentos conhecidos. Escolha outra.",
    same_password: "A nova senha precisa ser diferente da atual.",
    mfa_verification_failed: "Código incorreto. Confira o aplicativo autenticador e tente de novo.",
    mfa_challenge_expired: "O código expirou. Digite o código atual do aplicativo.",
    insufficient_aal: "Confirme a verificação em duas etapas antes desta ação.",
    session_not_found: "Sessão encerrada. Faça login novamente.",
    reauthentication_needed: "Por segurança, faça login novamente antes de trocar a senha.",
  };
  if (known[code]) return known[code];
  if (/invalid login credentials/i.test(message)) return known.invalid_credentials;
  if (/rate limit/i.test(message)) return known.over_request_rate_limit;
  if (/failed to fetch|network/i.test(message)) return "Não foi possível falar com o servidor de login.";
  return message || "Erro inesperado no login.";
}
