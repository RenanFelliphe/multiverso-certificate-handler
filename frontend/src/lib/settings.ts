// Settings API (M12, owner — backend/src/settings/routes.ts): users
// (invite, level, deactivate/reactivate) and the audit log.

import { json, jsonBody, request } from "./api";
import { query } from "./certificates";

export type Role = "owner" | "admin";

export const ROLE_LABELS: Record<Role, string> = { owner: "Owner", admin: "Admin" };

export interface UserView {
  id: string;
  name: string;
  email: string | null;
  role: Role;
  active: boolean;
  invitePending: boolean;
  mfaEnrolled: boolean;
  createdAt: string;
  invitedAt: string | null;
  lastSignInAt: string | null;
  lastActionAt: string | null;
  isMe: boolean;
}

export interface UserChange {
  user: UserView;
  warning?: string;
}

export async function listUsers(): Promise<UserView[]> {
  return (await json<{ items: UserView[] }>("/api/users")).items;
}

export function inviteUser(input: { name: string; email: string; role: Role }): Promise<UserChange> {
  return json("/api/users", jsonBody("POST", input));
}

export function updateUser(id: string, patch: { role?: Role; active?: boolean }): Promise<UserChange> {
  return json(`/api/users/${id}`, jsonBody("PATCH", patch));
}

// ---------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------

export interface AuditEntry {
  id: number;
  createdAt: string;
  actor: { id: string; name: string } | null;
  action: string;
  label: string;
  entity: string;
  entityLabel: string;
  entityId: string | null;
  entityName: string | null;
  courseId: string | null;
  entityDeleted: boolean;
  details: Record<string, unknown>;
}

export interface AuditPage {
  items: AuditEntry[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AuditFacets {
  actors: { id: string; name: string; active: boolean }[];
  actions: { action: string; label: string; entity: string }[];
  entities: { entity: string; label: string }[];
}

export type AuditFilters = Partial<Record<"actor" | "action" | "entity" | "entityId" | "from" | "to" | "q" | "page", string>>;

export function listAuditLog(filters: AuditFilters): Promise<AuditPage> {
  return json(`/api/audit-log${query(filters)}`);
}

export function auditFacets(): Promise<AuditFacets> {
  return json("/api/audit-log/facets");
}

export async function downloadAuditLog(format: "csv" | "xlsx", filters: AuditFilters): Promise<void> {
  const rest = { ...filters };
  delete rest.page;
  const res = await request(`/api/audit-log/export${query({ ...rest, format })}`);
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const fileName = /filename="([^"]+)"/.exec(disposition)?.[1] ?? `registro-de-acoes.${format}`;
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Page of the item an entry is about, when it has one. */
export function entityHref(entry: Pick<AuditEntry, "entity" | "entityId" | "courseId" | "entityDeleted">): string | null {
  if (!entry.entityId || entry.entityDeleted) return null;
  switch (entry.entity) {
    case "student":
      return `/alunos/${entry.entityId}`;
    case "course":
      return `/cursos/${entry.entityId}`;
    case "edition":
      return entry.courseId ? `/cursos/${entry.courseId}#edicao-${entry.entityId}` : null;
    case "certificate":
      return `/certificados/${entry.entityId}`;
    case "signing_batch":
      return `/lotes/${entry.entityId}`;
    case "template":
      return `/templates/${entry.entityId}`;
    default:
      return null;
  }
}
