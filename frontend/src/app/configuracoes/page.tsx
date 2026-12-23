"use client";

// Configurações › Conta (opened from the profile menu): name, password and
// two-step verification, which every user — owner included — turns on or
// off here. The other tabs (owner) are the system settings.

import { useState, type FormEvent, type ReactNode } from "react";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { Field, PasswordFields, TotpEnroll, passwordProblem } from "@/components/auth";
import { SettingsTabs } from "@/components/SettingsTabs";
import { Alert, Button, Card, fieldClass } from "@/components/ui";
import { updateMyName } from "@/lib/api";
import { RequireAuth, useAuth, useMe } from "@/lib/auth";
import { authErrorMessage, supabase } from "@/lib/supabase";

export default function AccountPage() {
  return (
    <RequireAuth>
      <AppShell>
        <PageHeader title="Configurações" description="Sua conta e, para o owner, as configurações do sistema." />
        <PageBody>
          <SettingsTabs />
          <div className="max-w-3xl space-y-6">
            <NameSection />
            <PasswordSection />
            <TwoFactorSection />
          </div>
        </PageBody>
      </AppShell>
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
  const [confirmingOff, setConfirmingOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = me.mfa.enrolled;

  const finishEnroll = async () => {
    setEnrolling(false);
    await refresh();
  };

  const toggle = () => {
    setError(null);
    if (on) setConfirmingOff(true);
    else setEnrolling((v) => !v);
  };

  const disable = async () => {
    setConfirmingOff(false);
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
      <div className="flex items-center gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Verificação em duas etapas"
          disabled={busy}
          onClick={toggle}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:opacity-50 ${
            on ? "bg-leaf-500" : enrolling ? "bg-brand-300" : "bg-ink-300"
          }`}
        >
          <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on || enrolling ? "translate-x-5" : "translate-x-0.5"}`} />
        </button>
        <span className="text-sm font-semibold text-ink-800">{busy ? "Desligando…" : on ? "Ligada" : enrolling ? "Ligando…" : "Desligada"}</span>
      </div>
      {on && confirmingOff && (
        <div className="mt-4 space-y-3">
          <Alert kind="warning">
            Desligar a verificação em duas etapas? O login passa a pedir só a senha
            {me.role === "owner" ? ", inclusive para as ações de owner (excluir, mesclar, mudar níveis…)" : ""}.
          </Alert>
          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => void disable()}>
              Desligar
            </Button>
            <Button variant="ghost" onClick={() => setConfirmingOff(false)}>
              Cancelar
            </Button>
          </div>
        </div>
      )}
      {!on && enrolling && (
        <div className="mt-4 max-w-sm">
          <p className="mb-3 text-sm text-ink-600">Para ligar, escaneie o QR code no aplicativo autenticador e digite o primeiro código.</p>
          <TotpEnroll onDone={() => void finishEnroll()} />
        </div>
      )}
      {!on && !enrolling && (
        <p className="mt-3 text-sm text-ink-500">Recomendada, principalmente para o nível owner: protege a conta mesmo se a senha vazar.</p>
      )}
      {error && (
        <div className="mt-3">
          <Alert kind="error">{error}</Alert>
        </div>
      )}
    </Section>
  );
}
