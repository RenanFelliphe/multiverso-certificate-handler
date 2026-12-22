"use client";

// Password recovery:
//   1. without a session: ask for the e-mail → Supabase sends a link back here;
//   2. arriving from the link (recovery session): choose the new password.
//   3. arriving from an invite (Configurações › Usuários): the new user
//      chooses their first password here too ("type=invite" in the URL).
//      Accounts with 2FA confirm the code first (Supabase requires aal2).

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AuthShell, Field, PasswordFields, TotpChallenge, passwordProblem } from "@/components/auth";
import { Alert, Button, fieldClass } from "@/components/ui";
import { markActivity } from "@/lib/auth";
import { authErrorMessage, supabase, supabaseConfigured } from "@/lib/supabase";

type Mode = "request" | "sent" | "needs_code" | "reset" | "done";

export default function RecoverPasswordPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("request");
  const [email, setEmail] = useState("");
  const [passwords, setPasswords] = useState({ password: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invited, setInvited] = useState(false);

  useEffect(() => {
    if (!supabaseConfigured) return;
    const auth = supabase().auth;
    const enterReset = async (fromInvite = false) => {
      const { data } = await auth.mfa.getAuthenticatorAssuranceLevel();
      if (fromInvite) setInvited(true);
      setMode(data && data.nextLevel === "aal2" && data.currentLevel !== "aal2" ? "needs_code" : "reset");
    };
    // The link brings "type=recovery" (or "type=invite") in the URL;
    // supabase-js also emits PASSWORD_RECOVERY once it reads a recovery link.
    const fromInvite = window.location.hash.includes("type=invite");
    if (window.location.hash.includes("type=recovery") || fromInvite) {
      // A fresh session: an old activity mark must not end it (lib/auth.tsx).
      markActivity();
      void enterReset(fromInvite);
    }
    const { data } = auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") setTimeout(() => void enterReset(), 0);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const requestLink = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error: resetError } = await supabase().auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/recuperar-senha`,
    });
    setBusy(false);
    if (resetError) setError(authErrorMessage(resetError));
    else setMode("sent");
  };

  const saveNewPassword = async (e: FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(passwords);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    const { error: updateError } = await supabase().auth.updateUser({ password: passwords.password });
    setBusy(false);
    if (updateError) return setError(authErrorMessage(updateError));
    markActivity();
    setMode("done");
  };

  if (!supabaseConfigured) {
    return (
      <AuthShell title="Recuperar senha">
        <Alert kind="warning">O login ainda não está configurado (frontend/.env.local).</Alert>
      </AuthShell>
    );
  }

  if (mode === "needs_code") {
    return (
      <AuthShell title="Confirme a verificação em duas etapas" subtitle="Antes de trocar a senha, digite o código do aplicativo autenticador.">
        <TotpChallenge onDone={() => setMode("reset")} submitLabel="Continuar" />
      </AuthShell>
    );
  }

  if (mode === "reset" || mode === "done") {
    return (
      <AuthShell
        title={invited ? "Bem-vindo(a)! Escolha sua senha" : "Escolha a nova senha"}
        subtitle={invited ? "Você foi convidado(a) para o sistema de certificados. Defina a senha para entrar." : undefined}
      >
        {mode === "done" ? (
          <div className="space-y-4">
            <Alert kind="success">{invited ? "Senha definida." : "Senha alterada."}</Alert>
            <Button onClick={() => router.replace("/")}>Ir para o sistema</Button>
          </div>
        ) : (
          <form onSubmit={saveNewPassword} className="space-y-4">
            <PasswordFields value={passwords} onChange={setPasswords} />
            {error && <Alert kind="error">{error}</Alert>}
            <Button type="submit" loading={busy}>
              {invited ? "Salvar senha" : "Salvar nova senha"}
            </Button>
          </form>
        )}
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Recuperar senha" subtitle="Enviaremos um link para você escolher uma nova senha.">
      {mode === "sent" ? (
        <Alert kind="success">
          Se o e-mail estiver cadastrado, o link chega em alguns minutos. Confira também a caixa de spam.
        </Alert>
      ) : (
        <form onSubmit={requestLink} className="space-y-4">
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
          {error && <Alert kind="error">{error}</Alert>}
          <Button type="submit" loading={busy}>
            Enviar link
          </Button>
        </form>
      )}
      <Link href="/login" className="mt-6 inline-block text-sm font-semibold text-brand-700 hover:underline">
        ← Voltar ao login
      </Link>
    </AuthShell>
  );
}
