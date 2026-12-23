"use client";

// Pieces shared by the login screens and Configurações › Conta.

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { authErrorMessage, supabase } from "@/lib/supabase";
import { Logo, MountainArt } from "./brand";
import { Alert, Button, fieldClass } from "./ui";

export const MIN_PASSWORD_LENGTH = 10;

/** Centered card with the brand, for /login, /login/2fa and /recuperar-senha. */
export function AuthShell({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-1 items-center justify-center overflow-hidden bg-gradient-to-br from-white via-leaf-50 to-brand-50 px-4 py-10">
      <MountainArt className="pointer-events-none absolute right-0 bottom-0 h-48 w-[40rem] max-w-full opacity-30" />
      <div className="relative w-full max-w-md rounded-2xl border border-ink-200/80 bg-white p-7 shadow-[0_8px_24px_-12px_rgba(29,107,102,0.25)] sm:p-8">
        <Logo className="mb-6 w-32" preload />
        <p className="text-[11px] font-semibold tracking-[0.18em] text-brand-600 uppercase">Central de Certificados</p>
        <h1 className="mt-1 font-serif text-2xl text-ink-900">{title}</h1>
        {subtitle && <p className="mt-2 text-sm text-ink-500">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold text-ink-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-400">{hint}</span>}
    </label>
  );
}

/** Six-digit code from the authenticator app. */
function CodeInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <input
      className={`${fieldClass} w-full text-center font-mono text-lg tracking-[0.5em]`}
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      autoFocus
      required
      placeholder="000000"
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
    />
  );
}

/** Second step of the login: code of the already-enrolled factor → session aal2. */
export function TotpChallenge({ onDone, submitLabel = "Confirmar" }: { onDone: () => void; submitLabel?: string }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const auth = supabase().auth;
      const { data, error: listError } = await auth.mfa.listFactors();
      if (listError) throw listError;
      const factor = data.totp[0];
      if (!factor) throw new Error("Nenhum aplicativo autenticador cadastrado nesta conta.");
      const { error: verifyError } = await auth.mfa.challengeAndVerify({ factorId: factor.id, code });
      if (verifyError) throw verifyError;
      onDone();
    } catch (err) {
      setError(authErrorMessage(err as { message?: string; code?: string }));
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Código do aplicativo autenticador">
        <CodeInput value={code} onChange={setCode} />
      </Field>
      {error && <Alert kind="error">{error}</Alert>}
      <Button type="submit" loading={busy} disabled={code.length !== 6}>
        {submitLabel}
      </Button>
    </form>
  );
}

/** Enrollment of a TOTP factor: QR code + first code (which also upgrades the session to aal2). */
export function TotpEnroll({ onDone }: { onDone: () => void }) {
  const [enrollment, setEnrollment] = useState<{ factorId: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // Enroll once (React may run effects twice in development).
    if (started.current) return;
    started.current = true;
    (async () => {
      const auth = supabase().auth;
      // Leftovers of an enrollment that was never confirmed.
      const { data: factors } = await auth.mfa.listFactors();
      for (const factor of factors?.all ?? []) {
        if (factor.factor_type === "totp" && factor.status === "unverified") {
          await auth.mfa.unenroll({ factorId: factor.id });
        }
      }
      const { data, error: enrollError } = await auth.mfa.enroll({
        factorType: "totp",
        friendlyName: `Autenticador ${new Date().toLocaleString("pt-BR")}`,
      });
      if (enrollError) throw enrollError;
      setEnrollment({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
    })().catch((err) => setError(authErrorMessage(err)));
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!enrollment) return;
    setBusy(true);
    setError(null);
    try {
      const { error: verifyError } = await supabase().auth.mfa.challengeAndVerify({
        factorId: enrollment.factorId,
        code,
      });
      if (verifyError) throw verifyError;
      onDone();
    } catch (err) {
      setError(authErrorMessage(err as { message?: string; code?: string }));
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-600">
        <li>Abra um aplicativo autenticador (Google Authenticator, Microsoft Authenticator, 1Password…).</li>
        <li>Leia o QR Code abaixo (ou digite a chave).</li>
        <li>Digite o código de 6 dígitos que o aplicativo mostrar.</li>
      </ol>
      {enrollment ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-ink-200 bg-ink-50/60 p-4">
          {/* eslint-disable-next-line @next/next/no-img-element -- data URL (SVG) from Supabase */}
          <img src={enrollment.qr} alt="QR Code para o aplicativo autenticador" className="h-44 w-44 bg-white p-2" />
          <p className="text-center text-xs text-ink-500">
            Chave: <code className="font-mono break-all text-ink-700 select-all">{enrollment.secret}</code>
          </p>
        </div>
      ) : (
        !error && <p className="text-sm text-ink-500">Preparando o QR Code…</p>
      )}
      <Field label="Código do aplicativo">
        <CodeInput value={code} onChange={setCode} />
      </Field>
      {error && <Alert kind="error">{error}</Alert>}
      <Button type="submit" loading={busy} disabled={!enrollment || code.length !== 6}>
        Ativar verificação em duas etapas
      </Button>
    </form>
  );
}

/** New password + confirmation (check them with `passwordProblem`). */
export function PasswordFields({
  value,
  onChange,
}: {
  value: { password: string; confirm: string };
  onChange: (value: { password: string; confirm: string }) => void;
}) {
  return (
    <div className="space-y-4">
      <Field label="Nova senha" hint={`Mínimo de ${MIN_PASSWORD_LENGTH} caracteres. Evite senhas usadas em outros sites.`}>
        <input
          type="password"
          autoComplete="new-password"
          required
          minLength={MIN_PASSWORD_LENGTH}
          className={`${fieldClass} w-full`}
          value={value.password}
          onChange={(e) => onChange({ ...value, password: e.target.value })}
        />
      </Field>
      <Field label="Repita a nova senha">
        <input
          type="password"
          autoComplete="new-password"
          required
          className={`${fieldClass} w-full`}
          value={value.confirm}
          onChange={(e) => onChange({ ...value, confirm: e.target.value })}
        />
      </Field>
    </div>
  );
}

/** Problem with the new password, or null. */
export function passwordProblem({ password, confirm }: { password: string; confirm: string }): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `A senha precisa ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`;
  if (password !== confirm) return "As duas senhas não são iguais.";
  return null;
}
