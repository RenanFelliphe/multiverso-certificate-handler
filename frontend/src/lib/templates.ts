// Template API (backend/src/templates/routes.ts): templates, drafts,
// versions, publishing, course links, images/backgrounds and fonts.

import type { FontVariant, TemplateDocument } from "@certificados/template-engine";
import { json, jsonBody, request } from "./api";

export interface CourseRef {
  id: string;
  name: string;
}

export interface TemplateSummary {
  id: string;
  name: string;
  description: string | null;
  archived: boolean;
  currentVersion: { id: string; number: number; publishedAt: string } | null;
  unpublishedChanges: boolean;
  draftRevision: number;
  draftUpdatedAt: string;
  courses: CourseRef[];
  editions: number;
  createdAt: string;
}

export interface TemplateDetail extends TemplateSummary {
  draft: TemplateDocument;
  draftUpdatedBy: string | null;
  versions: number;
}

export interface VersionView {
  id: string;
  number: number;
  pageSize: string;
  pageCount: number;
  notes: string | null;
  createdAt: string;
  createdBy: string | null;
  current: boolean;
}

export interface PublishCheck {
  errors: string[];
  warnings: string[];
  courses: CourseRef[];
}

export function listTemplates(archived = false): Promise<TemplateSummary[]> {
  return json<{ items: TemplateSummary[] }>(`/api/templates${archived ? "?archived=1" : ""}`).then((r) => r.items);
}

export function getTemplate(id: string): Promise<TemplateDetail> {
  return json(`/api/templates/${id}`);
}

export function createTemplate(input: { name: string; description?: string | null; document?: TemplateDocument; courseId?: string }): Promise<TemplateDetail> {
  return json("/api/templates", jsonBody("POST", input));
}

export function renameTemplate(id: string, patch: { name?: string; description?: string | null }): Promise<TemplateDetail> {
  return json(`/api/templates/${id}`, jsonBody("PATCH", patch));
}

/** Saves the draft; 409 `draft_conflict` when someone saved after `revision` (unless `force`). */
export function saveDraft(id: string, document: TemplateDocument, revision: number, force = false): Promise<TemplateDetail> {
  return json(`/api/templates/${id}`, jsonBody("PATCH", { document, revision, force }));
}

export function checkTemplate(id: string): Promise<PublishCheck> {
  return json(`/api/templates/${id}/check`, { method: "POST" });
}

export function publishTemplate(id: string, input: { notes?: string; revision: number }): Promise<{ version: VersionView; warnings: string[] }> {
  return json(`/api/templates/${id}/publish`, jsonBody("POST", input));
}

export function listVersions(id: string): Promise<VersionView[]> {
  return json<{ items: VersionView[] }>(`/api/templates/${id}/versions`).then((r) => r.items);
}

export function restoreVersion(id: string, versionId: string): Promise<TemplateDetail> {
  return json(`/api/templates/${id}/restore/${versionId}`, { method: "POST" });
}

export function duplicateTemplate(id: string, input: { name?: string; versionId?: string | null; courseId?: string | null }): Promise<TemplateDetail> {
  return json(`/api/templates/${id}/duplicate`, jsonBody("POST", input));
}

export function setArchived(id: string, archived: boolean): Promise<TemplateDetail> {
  return json(`/api/templates/${id}/${archived ? "archive" : "unarchive"}`, { method: "POST" });
}

/** Deletes for good, published or not: the draft and every version. */
export async function deleteTemplate(id: string): Promise<void> {
  await request(`/api/templates/${id}`, { method: "DELETE" });
}

export function setCourseTemplate(courseId: string, templateId: string | null): Promise<{ templateId: string | null }> {
  return json(`/api/courses/${courseId}/template`, jsonBody("PUT", { templateId }));
}

/**
 * PDF preview of a document (the draft being edited), with a real
 * certificate or example data. Returns an object URL (revoke it) and the
 * problems the certificate would have.
 */
export async function previewDocument(input: {
  document: TemplateDocument;
  certificateId?: string;
}): Promise<{ url: string; problems: string[] }> {
  const res = await request("/api/templates/preview", jsonBody("POST", input));
  let problems: string[] = [];
  try {
    problems = JSON.parse(decodeURIComponent(res.headers.get("X-Certificate-Problems") ?? "[]"));
  } catch {
    problems = [];
  }
  return { url: URL.createObjectURL(await res.blob()), problems };
}

// ---------------------------------------------------------------------
// Images and backgrounds
// ---------------------------------------------------------------------

export interface AssetView {
  id: string;
  kind: "image" | "pdf_background";
  mime: string;
  originalName: string | null;
  width: number;
  height: number;
  sizeBytes: number;
  uploadedAt: string;
  lowResolution: boolean;
}

export function listAssets(): Promise<AssetView[]> {
  return json<{ items: AssetView[] }>("/api/template-assets").then((r) => r.items);
}

export function getAsset(id: string): Promise<AssetView> {
  return json(`/api/template-assets/${id}`);
}

export async function uploadAsset(file: File): Promise<AssetView> {
  const body = new FormData();
  body.append("file", file);
  return json("/api/template-assets", { method: "POST", body });
}

export async function assetBytes(id: string): Promise<Blob> {
  return (await request(`/api/template-assets/${id}/file`)).blob();
}

/** Small WEBP copy of an image (longest side 320 px), for lists such as the logo library. */
export async function assetThumbnailBytes(id: string): Promise<Blob> {
  return (await request(`/api/template-assets/${id}/thumbnail`)).blob();
}

// ---------------------------------------------------------------------
// Logo library: groups (a company or brand) with named logos (its
// variations). A logo points to an uploaded image; templates use the image
// itself, so changing or removing a logo never changes them.
// ---------------------------------------------------------------------

export interface LogoView {
  id: string;
  groupId: string;
  name: string;
  asset: AssetView;
  createdAt: string;
  updatedAt: string;
}

export interface LogoGroupView {
  id: string;
  name: string;
  createdAt: string;
  logos: LogoView[];
}

export function listLogoGroups(): Promise<LogoGroupView[]> {
  return json<{ items: LogoGroupView[] }>("/api/logo-groups").then((r) => r.items);
}

export function createLogoGroup(name: string): Promise<LogoGroupView> {
  return json("/api/logo-groups", jsonBody("POST", { name }));
}

export function renameLogoGroup(id: string, name: string): Promise<LogoGroupView> {
  return json(`/api/logo-groups/${id}`, jsonBody("PATCH", { name }));
}

/** Every logo of the group, in the new order. */
export function reorderLogos(groupId: string, logoIds: string[]): Promise<LogoGroupView> {
  return json(`/api/logo-groups/${groupId}/order`, jsonBody("PUT", { logoIds }));
}

export async function deleteLogoGroup(id: string): Promise<void> {
  await request(`/api/logo-groups/${id}`, { method: "DELETE" });
}

export function createLogo(input: { groupId: string; name: string; assetId: string }): Promise<LogoView> {
  return json("/api/logos", jsonBody("POST", input));
}

export function updateLogo(id: string, patch: { name?: string; groupId?: string; assetId?: string }): Promise<LogoView> {
  return json(`/api/logos/${id}`, jsonBody("PATCH", patch));
}

export async function deleteLogo(id: string): Promise<void> {
  await request(`/api/logos/${id}`, { method: "DELETE" });
}

// ---------------------------------------------------------------------
// Fonts
// ---------------------------------------------------------------------

export interface FontView {
  id: string;
  family: string;
  source: "builtin" | "uploaded";
  active: boolean;
  variants: Record<FontVariant, boolean>;
  usedBy: number;
}

export function listFonts(includeInactive = true): Promise<FontView[]> {
  return json<{ items: FontView[] }>(`/api/fonts${includeInactive ? "?all=1" : ""}`).then((r) => r.items);
}

export async function uploadFont(family: string, files: Partial<Record<FontVariant, File>>): Promise<FontView> {
  const body = new FormData();
  body.append("family", family);
  for (const [variant, file] of Object.entries(files)) if (file) body.append(variant, file);
  return json("/api/fonts", { method: "POST", body });
}

export async function fontBytes(id: string, variant: FontVariant): Promise<ArrayBuffer> {
  return (await request(`/api/fonts/${id}/files/${variant}`)).arrayBuffer();
}

/** A family of the Google Fonts catalog (backend/src/templates/googleFonts.ts). */
export interface GoogleFontView {
  family: string;
  category: string;
  variants: Record<FontVariant, boolean>;
  /** Already in the system (same name). */
  registered: boolean;
}

export const GOOGLE_CATEGORIES: Record<string, string> = {
  "sans-serif": "Sem serifa",
  serif: "Com serifa",
  display: "Decorativa",
  handwriting: "Manuscrita",
  monospace: "Monoespaçada",
};

/** Search in Google Fonts; `enabled: false` when the API has no key. */
export function searchGoogleFonts(q: string, category: string, offset = 0): Promise<{ enabled: boolean; total: number; items: GoogleFontView[] }> {
  const params = new URLSearchParams({ q, offset: String(offset) });
  if (category) params.set("category", category);
  return json(`/api/fonts/google?${params}`);
}

export async function googleFontPreview(family: string): Promise<ArrayBuffer> {
  return (await request(`/api/fonts/google/preview?family=${encodeURIComponent(family)}`)).arrayBuffer();
}

export function importGoogleFont(family: string): Promise<FontView> {
  return json("/api/fonts/google", jsonBody("POST", { family }));
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}
