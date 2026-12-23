"use client";

// Managed lists (owner): origins, programs and subject areas
// (docs/cursos-alunos-dashboards/design.md §3.1). Items aren't deleted:
// a deactivated item leaves the options but stays on its courses.

import { useEffect, useState, type FormEvent } from "react";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { SettingsTabs } from "@/components/SettingsTabs";
import { Alert, Button, Card, LoadingBlock, Pill, fieldClass } from "@/components/ui";
import { RequireAuth, useMe } from "@/lib/auth";
import { LIST_KINDS, createListItem, getLists, updateListItem, type ListItem, type ListKind, type Lists } from "@/lib/catalog";

export default function ListsPage() {
  return (
    <RequireAuth>
      <AppShell>
        <PageHeader
          crumbs={[{ href: "/configuracoes", label: "Configurações" }]}
          title="Listas"
          description="Valores que agrupam os cursos nos dashboards. Nomes iguais sem diferenciar acento e maiúscula não se repetem; itens em uso não são apagados, só desativados."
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
  if (me.role !== "owner") return <Alert kind="info">Só o owner gerencia as listas.</Alert>;
  return <ListsEditor />;
}

function ListsEditor() {
  const [lists, setLists] = useState<Lists | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getLists().then(setLists, (err: Error) => setError(err.message));
  }, []);

  if (error) return <Alert kind="error">{error}</Alert>;
  if (!lists) return <LoadingBlock />;

  const replace = (kind: ListKind, item: ListItem) =>
    setLists((l) => {
      if (!l) return l;
      const exists = l[kind].some((i) => i.id === item.id);
      return { ...l, [kind]: exists ? l[kind].map((i) => (i.id === item.id ? item : i)) : [...l[kind], item] };
    });

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      {(Object.keys(LIST_KINDS) as ListKind[]).map((kind) => (
        <ListCard key={kind} kind={kind} items={lists[kind]} onChange={(item) => replace(kind, item)} />
      ))}
    </div>
  );
}

function ListCard({ kind, items, onChange }: { kind: ListKind; items: ListItem[]; onChange: (item: ListItem) => void }) {
  const meta = LIST_KINDS[kind];
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onChange(await createListItem(kind, name));
      setName("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const sorted = [...items].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, "pt-BR"));

  return (
    <Card>
      <h2 className="text-lg font-bold text-ink-900">{meta.title}</h2>
      <p className="mb-4 text-xs text-ink-500">{meta.hint}</p>
      <form onSubmit={add} className="mb-3 flex gap-2">
        <input
          className={`${fieldClass} min-w-0 flex-1`}
          placeholder={`${kind === "programs" ? "Novo" : "Nova"} ${meta.singular}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={120}
        />
        <Button type="submit" variant="secondary" loading={busy} disabled={!name.trim()}>
          Adicionar
        </Button>
      </form>
      {error && (
        <div className="mb-3">
          <Alert kind="error">{error}</Alert>
        </div>
      )}
      {sorted.length === 0 ? (
        <p className="py-4 text-center text-sm text-ink-400">Nenhum item.</p>
      ) : (
        <ul className="divide-y divide-ink-100">
          {sorted.map((item) => (
            <ItemRow key={item.id} kind={kind} item={item} onChange={onChange} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function ItemRow({ kind, item, onChange }: { kind: ListKind; item: ListItem; onChange: (item: ListItem) => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(item.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (patch: { name?: string; active?: boolean }) => {
    setBusy(true);
    setError(null);
    try {
      onChange(await updateListItem(kind, item.id, patch));
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="py-2.5">
      {editing ? (
        <form
          className="flex gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            void save({ name });
          }}
        >
          <input
            autoFocus
            className={`${fieldClass} min-w-0 flex-1 py-1.5`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && (setEditing(false), setName(item.name))}
            maxLength={120}
          />
          <Button type="submit" variant="ghost" loading={busy} disabled={!name.trim()}>
            Salvar
          </Button>
        </form>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className={`truncate text-sm font-semibold ${item.active ? "text-ink-800" : "text-ink-400"}`}>
              {item.name} {!item.active && <Pill tone="muted">desativado</Pill>}
            </p>
            <p className="text-xs text-ink-400">
              {item.courses} curso{item.courses === 1 ? "" : "s"}
            </p>
          </div>
          <div className="flex shrink-0 gap-1 text-xs font-semibold">
            <button type="button" className="rounded-lg px-2 py-1 text-brand-700 hover:bg-brand-50" onClick={() => setEditing(true)}>
              Renomear
            </button>
            <button
              type="button"
              disabled={busy}
              className="rounded-lg px-2 py-1 text-ink-500 hover:bg-ink-100 disabled:opacity-50"
              onClick={() => void save({ active: !item.active })}
            >
              {item.active ? "Desativar" : "Reativar"}
            </button>
          </div>
        </div>
      )}
      {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
    </li>
  );
}
