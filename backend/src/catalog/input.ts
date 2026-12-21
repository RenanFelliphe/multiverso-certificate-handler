// catalog/input.ts
// Reads and validates JSON request bodies of the catalog routes (courses,
// editions, lists, students). Every problem becomes a UserError with a
// message for the person filling the form.
//
// PATCH semantics: only the fields present in the body change. `has()`
// tells them apart; a field sent as null or "" clears an optional value.

import { UserError } from '../errors';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** Route parameter that must be an id; anything else answers 404 like a missing item. */
export function idParam(value: unknown, notFound: string): string {
  if (!isUuid(value)) throw new UserError(notFound, 404, 'not_found');
  return value;
}

/** Trims and collapses inner whitespace. */
export function tidy(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/** A real calendar date in YYYY-MM-DD, or null. */
export function isoDate(value: string): string | null {
  const match = ISO_DATE.exec(value);
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return value;
}

export class Input {
  private readonly body: Record<string, unknown>;

  constructor(body: unknown) {
    this.body = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  }

  has(field: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.body, field) && this.body[field] !== undefined;
  }

  private empty(field: string): boolean {
    const value = this.body[field];
    return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
  }

  private missing(label: string): never {
    throw new UserError(`informe ${label}`, 422, 'invalid_field');
  }

  /** Single-line text, tidied. null when empty (error if required). */
  text(field: string, label: string, { required = false, max = 200 } = {}): string | null {
    if (this.empty(field)) return required ? this.missing(label) : null;
    const value = this.body[field];
    if (typeof value !== 'string') throw new UserError(`${label}: envie um texto`, 422, 'invalid_field');
    const text = tidy(value);
    if (text.length > max) throw new UserError(`${label}: no máximo ${max} caracteres`, 422, 'invalid_field');
    return text;
  }

  /** Multi-line text (line breaks kept, edges trimmed). */
  longText(field: string, label: string, { max = 4000 } = {}): string | null {
    if (this.empty(field)) return null;
    const value = this.body[field];
    if (typeof value !== 'string') throw new UserError(`${label}: envie um texto`, 422, 'invalid_field');
    const text = value.replace(/\r\n/g, '\n').trim();
    if (text.length > max) throw new UserError(`${label}: no máximo ${max} caracteres`, 422, 'invalid_field');
    return text;
  }

  /** Number (also accepted as "8,5"). */
  number(
    field: string,
    label: string,
    { required = false, min, max, integer = false, exclusiveMin = false }: {
      required?: boolean;
      min?: number;
      max?: number;
      integer?: boolean;
      exclusiveMin?: boolean;
    } = {}
  ): number | null {
    if (this.empty(field)) return required ? this.missing(label) : null;
    const raw = this.body[field];
    const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim().replace(',', '.')) : NaN;
    if (!Number.isFinite(value)) throw new UserError(`${label}: informe um número`, 422, 'invalid_field');
    if (integer && !Number.isInteger(value)) throw new UserError(`${label}: informe um número inteiro`, 422, 'invalid_field');
    if (min !== undefined && (exclusiveMin ? value <= min : value < min)) {
      throw new UserError(`${label}: precisa ser ${exclusiveMin ? 'maior que' : 'no mínimo'} ${min}`, 422, 'invalid_field');
    }
    if (max !== undefined && value > max) throw new UserError(`${label}: no máximo ${max}`, 422, 'invalid_field');
    return value;
  }

  /** Date in YYYY-MM-DD. */
  date(field: string, label: string, { required = false } = {}): string | null {
    if (this.empty(field)) return required ? this.missing(label) : null;
    const value = this.body[field];
    const date = typeof value === 'string' ? isoDate(value.trim()) : null;
    if (!date) throw new UserError(`${label}: data inválida (use AAAA-MM-DD)`, 422, 'invalid_field');
    return date;
  }

  /** One of `values`. */
  oneOf<T extends string>(field: string, label: string, values: readonly T[], { required = false } = {}): T | null {
    if (this.empty(field)) return required ? this.missing(label) : null;
    const value = this.body[field];
    if (typeof value !== 'string' || !values.includes(value as T)) {
      throw new UserError(`${label}: valor inválido`, 422, 'invalid_field');
    }
    return value as T;
  }

  /** An id (uuid). */
  id(field: string, label: string, { required = false } = {}): string | null {
    if (this.empty(field)) return required ? this.missing(label) : null;
    const value = this.body[field];
    if (!isUuid(value)) throw new UserError(`${label}: identificador inválido`, 422, 'invalid_field');
    return value;
  }

  bool(field: string, label: string): boolean {
    const value = this.body[field];
    if (typeof value !== 'boolean') throw new UserError(`${label}: envie verdadeiro ou falso`, 422, 'invalid_field');
    return value;
  }

  /** Free tags: tidied, without repeats (case-insensitive), at most 20 of 40 characters. */
  tags(field: string): string[] {
    if (this.empty(field)) return [];
    const value = this.body[field];
    if (!Array.isArray(value) || value.some((tag) => typeof tag !== 'string')) {
      throw new UserError('tags: envie uma lista de textos', 422, 'invalid_field');
    }
    const seen = new Set<string>();
    const tags: string[] = [];
    for (const raw of value as string[]) {
      const tag = tidy(raw);
      if (!tag) continue;
      if (tag.length > 40) throw new UserError(`tag "${tag.slice(0, 20)}…": no máximo 40 caracteres`, 422, 'invalid_field');
      const key = tag.toLocaleLowerCase('pt-BR');
      if (seen.has(key)) continue;
      seen.add(key);
      tags.push(tag);
    }
    if (tags.length > 20) throw new UserError('no máximo 20 tags', 422, 'invalid_field');
    return tags;
  }

  /** http(s) address. */
  url(field: string, label: string): string | null {
    const text = this.text(field, label, { max: 500 });
    if (text === null) return null;
    let parsed: URL;
    try {
      parsed = new URL(text);
    } catch {
      throw new UserError(`${label}: endereço inválido (comece com https://)`, 422, 'invalid_field');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new UserError(`${label}: use um endereço http(s)`, 422, 'invalid_field');
    }
    return text;
  }

  /** Raw value, for fields with their own parser. */
  raw(field: string): unknown {
    return this.body[field];
  }
}

/** Page and page size from the query string (?page=1&pageSize=50). */
export function pagination(query: Record<string, unknown>, { defaultSize = 50, maxSize = 200 } = {}) {
  const page = Math.max(1, Math.floor(Number(query.page)) || 1);
  const pageSize = Math.min(maxSize, Math.max(1, Math.floor(Number(query.pageSize)) || defaultSize));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

/** A single string from the query string ('' when absent). */
export function queryText(query: Record<string, unknown>, field: string): string {
  const value = query[field];
  return typeof value === 'string' ? value.trim() : '';
}
