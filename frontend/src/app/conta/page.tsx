"use client";

// My account: name, password and two-step verification (owner can't turn
// it off — it's mandatory for that level).

import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { Field, PasswordFields, TotpEnroll, passwordProblem } from "@/components/auth";
import { Logo } from "@/components/brand";
import { Alert, Button, Card, fieldClass } from "@/components/ui";
import { updateMyName } from "@/lib/api";
import { RequireAuth, useAuth, useMe } from "@/lib/auth";
import { authErrorMessage, supabase } from "@/lib/supabase";

export default function AccountPage() {
  return (
    <RequireAuth>
      <div className="min-h-screen flex-1 bg-ink-50/40">
        <header className="border-b border-ink-200 bg-white">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-6 py-4">
            <Logo className="w-24" />
            <Link href="/" className="text-sm font-semibold text-brand-700 hover:underline">
              ← Voltar ao sistema
            </Link>
          </div>
        </header>
        <main className="mx-auto max-w-3xl space-y-6 px-6 py-8">
          <h1 className="font-serif text-3xl text-ink-900">Minha conta</h1>
          <NameSection />
          <PasswordSection />
          <TwoFactorSection />
        </main>
      </div>
    </RequireAuth>
  );
}

function Section({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <h2 className="text-lg font-bold text-ink-900">{title}</h2>
      {description && <p className="mt-0.5 mb-4 text-sm text-ink-500">{description}</p>}
      <div className={description ? "" : "mt-4"}>{children}</div>
    </Card>
  );
}

function NameSection() {
  const me = useMe();
  const { refresh } = useAuth();
  const [name, setName] = useState(me.name);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await updateMyName(name);
      await refresh();
      setMessage({ kind: "success", text: "Nome salvo." });
    } catch (err) {
      setMessage({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Dados" description={`${me.email ?? ""} · nível ${me.role === "owner" ? "Owner" : "Admin"}`}>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1">
          <Field label="Nome">
            <input className={`${fieldClass} w-full`} value={name} onChange={(e) => setName(e.target.value)} required />
          </Field>
        </div>
        <Button type="submit" loading={busy} disabled={name.trim() === me.name}>
          Salvar
        </Button>
      </form>
      {message && (
        <div className="mt-3">
          <Alert kind={message.kind}>{message.text}</Alert>
        </div>
      )}
    </Section>
  );
}

function PasswordSection() {
  const [passwords, setPasswords] = useState({ password: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(passwords);
    if (problem) return setMessage({ kind: "error", text: problem });
    setBusy(true);
    setMessage(null);
    const { error } = await supabase().auth.updateUser({ password: passwords.password });
    setBusy(false);
    if (error) return setMessage({ kind: "error", text: authErrorMessage(error) });
    setPasswords({ password: "", confirm: "" });
    setMessage({ kind: "success", text: "Senha alterada." });
  };

  return (
    <Section title="Senha">
      <form onSubmit={submit} className="max-w-sm space-y-4">
        <PasswordFields value={passwords} onChange={setPasswords} />
        {message && <Alert kind={message.kind}>{message.text}</Alert>}
        <Button type="submit" loading={busy}>
          Trocar senha
        </Button>
      </form>
    </Section>
  );
}

function TwoFactorSection() {
  const me = useMe();
  const { refresh } = useAuth();
  const [enrolling, setEnrolling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const finishEnroll = async () => {
    setEnrolling(false);
    await refresh();
  };

  const disable = async () => {
    if (!window.confirm("Desativar a verificação em duas etapas? O login passará a pedir só a senha.")) return;
    setBusy(true);
    setError(null);
    try {
      const auth = supabase().auth;
      const { data, error: listError } = await auth.mfa.listFactors();
      if (listError) throw listError;
      for (const factor of data.totp) {
        const { error: unenrollError } = await auth.mfa.unenroll({ factorId: factor.id });
        if (unenrollError) throw unenrollError;
      }
      // The current token still says aal2: get a new one.
      await auth.refreshSession();
      await refresh();
    } catch (err) {
      setError(authErrorMessage(err as { message?: string; code?: string }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      title="Verificação em duas etapas"
      description="Além da senha, cada login pede um código do aplicativo autenticador do seu celular."
    >
      {me.mfa.enrolled ? (
        <div className="space-y-3">
          <Alert kind="success">Ativada.</Alert>
          {me.role === "owner" ? (
            <p className="text-sm text-ink-500">Obrigatória para o nível owner — não pode ser desativada.</p>
          ) : (
            <Button variant="secondary" onClick={disable} loading={busy}>
              Desativar
            </Button>
          )}
        </div>
      ) : enrolling ? (
        <div className="max-w-sm">
          <TotpEnroll onDone={() => void finishEnroll()} />
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-ink-600">Desativada (opcional para o nível admin).</p>
          <Button onClick={() => setEnrolling(true)}>Ativar</Button>
        </div>
      )}
      {error && (
        <div className="mt-3">
          <Alert kind="error">{error}</Alert>
        </div>
      )}
    </Section>
  );
}
