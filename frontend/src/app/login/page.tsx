"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AuthShell, Field } from "@/components/auth";
import { Alert, Button, fieldClass } from "@/components/ui";
import { markActivity, routeFor, takeSignOutReason, useAuth } from "@/lib/auth";
import { authErrorMessage, supabase } from "@/lib/supabase";

export default function LoginPage() {
  const { state } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    // Read once, outside render: sessionStorage only exists in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNotice(takeSignOutReason());
  }, []);

  // Already logged in (or halfway, at the 2FA step): leave this screen.
  useEffect(() => {
    if (state.status === "ready") router.replace("/");
    else if (state.status === "mfa_challenge" || state.status === "mfa_enroll") router.replace(routeFor(state)!);
  }, [state, router]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    markActivity();
    const { error: signInError } = await supabase().auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    // On success the AuthProvider sees the new session and redirects.
    if (signInError) setError(authErrorMessage(signInError));
  };

  if (state.status === "unconfigured") {
    return (
      <AuthShell title="Entrar">
        <Alert kind="warning">
          O login ainda não está configurado. Crie <code>frontend/.env.local</code> a partir de{" "}
          <code>frontend/.env.example</code> com o endereço e a chave anon do Supabase.
        </Alert>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Entrar" subtitle="Acesso apenas para usuários convidados.">
      <form onSubmit={submit} className="space-y-4">
        {notice && <Alert kind="info">{notice}</Alert>}
        <Field label="E-mail">
          <input
            type="email"
            autoComplete="email"
            required
            autoFocus
            className={`${fieldClass} w-full`}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="Senha">
          <input
            type="password"
            autoComplete="current-password"
            required
            className={`${fieldClass} w-full`}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button type="submit" loading={busy || state.status === "loading"}>
            Entrar
          </Button>
          <Link href="/recuperar-senha" className="text-sm font-semibold text-brand-700 hover:underline">
            Esqueci a senha
          </Link>
        </div>
      </form>
    </AuthShell>
  );
}
