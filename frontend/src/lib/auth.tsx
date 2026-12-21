"use client";

// Login state of the app (docs/arquitetura/design.md §3).
//
//   signed_out    → /login
//   mfa_challenge → /login/2fa (user with 2FA: type the code, session → aal2)
//   mfa_enroll    → /login/2fa (owner without 2FA: mandatory enrollment)
//   ready         → the app
//
// The API checks everything again on each request; this only decides
// which screen to show. Also here: sign-out after 2 h without activity
// (shared by every tab through localStorage).

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import { ApiError, getMe, setAuthFailureHandler, type Me } from "./api";
import { supabase, supabaseConfigured } from "./supabase";

export const INACTIVITY_LIMIT_MS = 2 * 60 * 60 * 1000;
const ACTIVITY_KEY = "auth:lastActivity";
const REASON_KEY = "auth:reason";

export type AuthState =
  | { status: "loading" }
  | { status: "unconfigured" }
  | { status: "signed_out" }
  | { status: "mfa_challenge"; session: Session }
  | { status: "mfa_enroll"; session: Session; me: Me }
  | { status: "ready"; session: Session; me: Me }
  | { status: "error"; message: string };

interface AuthContextValue {
  state: AuthState;
  /** Signs out; `reason` is shown on the login screen. */
  signOut(reason?: string): Promise<void>;
  /** Reads the session and /api/me again (after 2FA, name change…). */
  refresh(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth fora do AuthProvider");
  return value;
}

/** The logged-in user (only inside <RequireAuth>). */
export function useMe(): Me {
  const { state } = useAuth();
  if (state.status !== "ready") throw new Error("useMe sem usuário logado");
  return state.me;
}

/** Why the last session ended (read once by the login screen). */
export function takeSignOutReason(): string | null {
  const reason = sessionStorage.getItem(REASON_KEY);
  sessionStorage.removeItem(REASON_KEY);
  return reason;
}

export function markActivity(): void {
  localStorage.setItem(ACTIVITY_KEY, String(Date.now()));
}

function inactiveTooLong(): boolean {
  const last = Number(localStorage.getItem(ACTIVITY_KEY));
  return Number.isFinite(last) && last > 0 && Date.now() - last > INACTIVITY_LIMIT_MS;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(supabaseConfigured ? { status: "loading" } : { status: "unconfigured" });
  const evaluating = useRef(0);

  const signOut = useCallback(async (reason?: string) => {
    if (reason) sessionStorage.setItem(REASON_KEY, reason);
    localStorage.removeItem(ACTIVITY_KEY);
    await supabase().auth.signOut().catch(() => {});
    setState({ status: "signed_out" });
  }, []);

  const evaluate = useCallback(async () => {
    const run = ++evaluating.current;
    const current = (next: AuthState) => {
      if (run === evaluating.current) setState(next);
    };
    const client = supabase();
    const { data } = await client.auth.getSession();
    const session = data.session;
    if (!session) return current({ status: "signed_out" });
    if (inactiveTooLong()) return signOut("Sessão encerrada após 2 horas sem atividade.");

    const { data: aal } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal && aal.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
      return current({ status: "mfa_challenge", session });
    }
    try {
      const me = await getMe();
      if (me.mfa.pending === "mfa_enroll_required") return current({ status: "mfa_enroll", session, me });
      if (me.mfa.pending === "mfa_required") return current({ status: "mfa_challenge", session });
      current({ status: "ready", session, me });
    } catch (err) {
      // Login problems (401/403) were already handled by the failure handler.
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) return;
      current({ status: "error", message: (err as Error).message });
    }
  }, [signOut]);

  // Session changes (login, 2FA verified, sign-out in another tab…).
  useEffect(() => {
    if (!supabaseConfigured) return;
    // INITIAL_SESSION fires right after subscribing: that's the first evaluation.
    const { data } = supabase().auth.onAuthStateChange((event) => {
      if (event === "TOKEN_REFRESHED") return;
      // Calling Supabase inside this callback can deadlock: defer.
      setTimeout(() => void evaluate(), 0);
    });
    return () => data.subscription.unsubscribe();
  }, [evaluate]);

  // The API refused the session: sign out, or go to the 2FA step.
  useEffect(() => {
    setAuthFailureHandler((error) => {
      if (error.code === "mfa_required" || error.code === "mfa_enroll_required") void evaluate();
      else void signOut(error.message);
    });
    return () => setAuthFailureHandler(null);
  }, [evaluate, signOut]);

  // Inactivity: any interaction counts; checked every minute.
  const signedIn = state.status === "ready" || state.status === "mfa_challenge" || state.status === "mfa_enroll";
  useEffect(() => {
    if (!signedIn) return;
    let last = 0;
    const onActivity = () => {
      const now = Date.now();
      if (now - last > 30_000) {
        last = now;
        markActivity();
      }
    };
    onActivity();
    const events = ["pointerdown", "keydown", "scroll", "pointermove"] as const;
    events.forEach((e) => window.addEventListener(e, onActivity, { passive: true }));
    const timer = setInterval(() => {
      if (inactiveTooLong()) void signOut("Sessão encerrada após 2 horas sem atividade.");
    }, 60_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, onActivity));
      clearInterval(timer);
    };
  }, [signedIn, signOut]);

  return <AuthContext.Provider value={{ state, signOut, refresh: evaluate }}>{children}</AuthContext.Provider>;
}

/** Where each state belongs; null = stay. */
export function routeFor(state: AuthState): string | null {
  switch (state.status) {
    case "signed_out":
    case "unconfigured":
      return "/login";
    case "mfa_challenge":
    case "mfa_enroll":
      return "/login/2fa";
    default:
      return null;
  }
}

/** Shows `children` only to a fully logged-in user; sends the others to the right screen. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const router = useRouter();
  const target = routeFor(state);

  useEffect(() => {
    if (target) router.replace(target);
  }, [target, router]);

  if (state.status === "ready") return <>{children}</>;
  if (state.status === "error") {
    return (
      <div className="flex min-h-screen flex-1 items-center justify-center p-6">
        <div role="alert" className="max-w-md rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {state.message}{" "}
          <button type="button" className="font-semibold underline" onClick={() => window.location.reload()}>
            Tentar de novo
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex min-h-screen flex-1 items-center justify-center" role="status" aria-label="Carregando">
      <span className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-brand-500 border-r-transparent" />
    </div>
  );
}
