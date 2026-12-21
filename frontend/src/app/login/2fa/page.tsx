"use client";

// Second step of the login: type the authenticator code, or — for an
// owner without 2FA — enroll the app first (mandatory for owners).

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { AuthShell, TotpChallenge, TotpEnroll } from "@/components/auth";
import { Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";

export default function TwoFactorPage() {
  const { state, refresh, signOut } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (state.status === "ready") router.replace("/");
    else if (state.status === "signed_out" || state.status === "unconfigured") router.replace("/login");
  }, [state, router]);

  const leave = (
    <button
      type="button"
      onClick={() => void signOut()}
      className="mt-6 text-sm font-semibold text-ink-500 hover:text-ink-700 hover:underline"
    >
      Sair e entrar com outra conta
    </button>
  );

  if (state.status === "mfa_enroll") {
    return (
      <AuthShell
        title="Ative a verificação em duas etapas"
        subtitle="Para o nível owner ela é obrigatória: além da senha, cada login pede um código do aplicativo autenticador do seu celular."
      >
        <TotpEnroll onDone={() => void refresh()} />
        {leave}
      </AuthShell>
    );
  }

  if (state.status === "mfa_challenge") {
    return (
      <AuthShell title="Verificação em duas etapas" subtitle="Digite o código que aparece no seu aplicativo autenticador.">
        <TotpChallenge onDone={() => void refresh()} />
        {leave}
      </AuthShell>
    );
  }

  return (
    <div className="flex min-h-screen flex-1 items-center justify-center text-brand-500">
      <Spinner />
    </div>
  );
}
