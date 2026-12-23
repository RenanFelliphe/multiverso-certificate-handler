"use client";

// Settings › Users (owner; plan B9, docs/navegacao.md §3): invite by
// e-mail, change the level and deactivate/reactivate. Changing the level
// and deactivating are critical actions: confirmed by typing the person's
// name (docs/arquitetura/design.md §3). The owner doesn't change their own
// account here, and the database never lets the system lose its last
// active owner.

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { SettingsTabs } from "@/components/SettingsTabs";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Alert, Button, Card, EmptyState, FormField, LoadingBlock, Modal, Pill, fieldClass } from "@/components/ui";
import { RequireAuth, useMe } from "@/lib/auth";
import { formatDateTime } from "@/lib/batches";
import { ROLE_LABELS, inviteUser, listUsers, updateUser, type Role, type UserView } from "@/lib/settings";

export default function UsersPage() {
  return (
    <RequireAuth>
      <AppShell>
        <PageHeader
          crumbs={[{ href: "/configuracoes", label: "Configurações" }]}
          title="Usuários"
          description="Quem usa o sistema. Não há cadastro aberto: cada pessoa entra por convite e escolhe a senha pelo link do e-mail. Desativar corta o acesso na hora e mantém todo o histórico."
        />
        <PageBody>
          <SettingsTabs />
          <OwnerOnly />
        </PageBody>
      </AppShell>
    </RequireAuth>
  );
}

function OwnerOnly() {
  const me = useMe();
  if (me.role !== "owner") return <Alert kind="info">Só o owner gerencia os usuários.</Alert>;
  return <UsersList />;
}

type Pending = { kind: "role"; user: UserView; role: Role } | { kind: "active"; user: UserView; active: boolean };

function UsersList() {
  const [users, setUsers] = useState<UserView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "warning"; text: string } | null>(null);
  const [inviting, setInviting] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);

  const load = useCallback(() => {
    listUsers().then(setUsers, (err: Error) => setError(err.message));
  }, []);
  useEffect(load, [load]);

  const report = (text: string, warning?: string) => {
    setNotice(warning ? { kind: "warning", text: `${text} Atenção: ${warning}` } : { kind: "success", text });
    load();
  };

  const confirm = async () => {
    if (!pending) return;
    const { user } = pending;
    if (pending.kind === "role") {
      const res = await updateUser(user.id, { role: pending.role });
      report(`${user.name || user.email} agora é ${ROLE_LABELS[pending.role]}.`, res.warning);
    } else {
      const res = await updateUser(user.id, { active: pending.active });
      report(`${user.name || user.email} ${pending.active ? "reativado(a)" : "desativado(a)"}.`, res.warning);
    }
    setPending(null);
  };

  const active = users?.filter((u) => u.active) ?? [];
  const inactive = users?.filter((u) => !u.active) ?? [];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-500">
          <strong>Admin</strong> faz a rotina (importar, lotes, certificados). <strong>Owner</strong> também faz as ações críticas e
          precisa da verificação em duas etapas.
        </p>
        <Button onClick={() => setInviting(true)}>Convidar usuário</Button>
      </div>
      {error && <Alert kind="error">{error}</Alert>}
      {notice && <Alert kind={notice.kind}>{notice.text}</Alert>}

      {!users ? (
        <LoadingBlock />
      ) : (
        <>
          <Card>
            <h2 className="mb-2 text-lg font-bold text-ink-900">Ativos ({active.length})</h2>
            {active.length === 0 ? (
              <EmptyState title="Nenhum usuário ativo." />
            ) : (
              <UserTable users={active} onAsk={setPending} />
            )}
          </Card>
          {inactive.length > 0 && (
            <Card>
              <h2 className="mb-2 text-lg font-bold text-ink-900">Desativados ({inactive.length})</h2>
              <UserTable users={inactive} onAsk={setPending} />
            </Card>
          )}
        </>
      )}

      {inviting && (
        <InviteDialog
          onClose={() => setInviting(false)}
          onDone={(res) => {
            setInviting(false);
            report(`Convite enviado para ${res.user.email}. A pessoa escolhe a senha pelo link do e-mail.`, res.warning);
          }}
        />
      )}

      {pending && (
        <ConfirmDialog
          title={
            pending.kind === "role"
              ? `Mudar ${pending.user.name || pending.user.email} para ${ROLE_LABELS[pending.role]}`
              : pending.active
                ? `Reativar ${pending.user.name || pending.user.email}`
                : `Desativar ${pending.user.name || pending.user.email}`
          }
          confirmLabel={pending.kind === "role" ? "Mudar nível" : pending.active ? "Reativar" : "Desativar"}
          typeToConfirm={pending.kind === "active" && pending.active ? undefined : pending.user.name || pending.user.email || ""}
          onConfirm={confirm}
          onClose={() => setPending(null)}
        >
          {pending.kind === "role" ? (
            pending.role === "owner" ? (
              <p>
                Owner pode alterar carga padrão, cancelar certificados assinados e lotes, mesclar e excluir alunos, cursos e edições, e
                gerenciar usuários. No próximo acesso a pessoa precisará ativar a <strong>verificação em duas etapas</strong>.
              </p>
            ) : (
              <p>A pessoa perde as ações de owner na próxima requisição e continua com as de admin.</p>
            )
          ) : pending.active ? (
            <p>A pessoa volta a entrar com a senha que já tinha (ou pela recuperação de senha).</p>
          ) : (
            <p>
              O acesso é cortado na hora, inclusive de uma sessão aberta, e o login fica bloqueado. Nada do que a pessoa fez é apagado;
              ela pode ser reativada depois.
            </p>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

function UserTable({ users, onAsk }: { users: UserView[]; onAsk: (p: Pending) => void }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-left text-sm">
        <thead className="border-b border-ink-200 text-xs text-ink-500 uppercase">
          <tr>
            <th className="py-2 pr-3 font-semibold">Pessoa</th>
            <th className="py-2 pr-3 font-semibold">Nível</th>
            <th className="py-2 pr-3 font-semibold">Situação</th>
            <th className="py-2 pr-3 font-semibold">Último acesso</th>
            <th className="py-2 font-semibold" />
          </tr>
        </thead>
        <tbody className="divide-y divide-ink-100">
          {users.map((u) => (
            <tr key={u.id} className="align-top">
              <td className="py-3 pr-3">
                <span className="font-semibold text-ink-900">{u.name || "—"}</span>
                {u.isMe && <span className="ml-1.5 text-xs text-ink-400">(você)</span>}
                <span className="block text-xs text-ink-500">{u.email ?? "sem e-mail"}</span>
              </td>
              <td className="py-3 pr-3">
                <Pill tone={u.role === "owner" ? "neutral" : "muted"}>{ROLE_LABELS[u.role]}</Pill>
              </td>
              <td className="py-3 pr-3">
                <span className="flex flex-wrap gap-1">
                  {!u.active ? (
                    <Pill tone="muted">Desativado</Pill>
                  ) : u.invitePending ? (
                    <Pill tone="warn">Convite pendente</Pill>
                  ) : (
                    <Pill tone="good">Ativo</Pill>
                  )}
                  {u.mfaEnrolled ? (
                    <Pill tone="good">2FA</Pill>
                  ) : u.role === "owner" && u.active ? (
                    <Pill tone="warn">sem 2FA</Pill>
                  ) : null}
                </span>
              </td>
              <td className="py-3 pr-3 text-xs text-ink-500">
                {u.lastSignInAt ? formatDateTime(u.lastSignInAt) : u.invitedAt ? `convidado em ${formatDateTime(u.invitedAt)}` : "nunca entrou"}
                {u.lastActionAt && (
                  <span className="block">
                    <a href={`/configuracoes/registro?actor=${u.id}`} className="text-brand-700 hover:underline">
                      última ação {formatDateTime(u.lastActionAt)}
                    </a>
                  </span>
                )}
              </td>
              <td className="py-3 text-right whitespace-nowrap">
                {u.isMe ? (
                  <span className="text-xs text-ink-400">Outro owner altera a sua conta</span>
                ) : (
                  <span className="inline-flex gap-2">
                    {u.active && (
                      <Button variant="secondary" onClick={() => onAsk({ kind: "role", user: u, role: u.role === "owner" ? "admin" : "owner" })}>
                        {u.role === "owner" ? "Tornar admin" : "Tornar owner"}
                      </Button>
                    )}
                    <Button variant="secondary" onClick={() => onAsk({ kind: "active", user: u, active: !u.active })}>
                      {u.active ? "Desativar" : "Reativar"}
                    </Button>
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function InviteDialog({ onClose, onDone }: { onClose: () => void; onDone: (res: Awaited<ReturnType<typeof inviteUser>>) => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("admin");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await inviteUser({ name, email, role }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal title="Convidar usuário" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <FormField label="Nome">
          <input className={`${fieldClass} w-full`} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required autoFocus />
        </FormField>
        <FormField label="E-mail" hint="O Supabase envia o link do convite para este e-mail.">
          <input
            type="email"
            className={`${fieldClass} w-full`}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            maxLength={254}
            required
          />
        </FormField>
        <FormField label="Nível">
          <select className={`${fieldClass} w-full`} value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="admin">Admin — rotina de emissão e consulta</option>
            <option value="owner">Owner — também as ações críticas (2FA recomendada)</option>
          </select>
        </FormField>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="flex gap-3">
          <Button type="submit" loading={busy} disabled={name.trim().length < 2 || !email.trim()}>
            Enviar convite
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Voltar
          </Button>
        </div>
      </form>
    </Modal>
  );
}
