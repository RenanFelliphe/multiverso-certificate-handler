// Recognizing who a certificate page belongs to, from its text and the
// certificate paragraph template (e.g. "Certificamos que {name} concluiu o
// curso {course}..."). Shared so the browser preview names files exactly
// like the API. Phase F7 replaces this with a lookup in the database.

import type { Recognized } from './naming.js';

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A regex with named groups `name`, `course` and `hours` in place of the
 * `{name}`, `{course}`, `{hours}` placeholders. Spaces in the literal parts
 * match any whitespace: text extraction breaks lines wherever the page was
 * rendered, which isn't where the generator wrapped them.
 */
export function buildTemplateRegex(template: string): RegExp {
  let source = '';
  for (const part of template.split(/(\{name\}|\{course\}|\{hours\})/g)) {
    const placeholder = /^\{(name|course|hours)\}$/.exec(part);
    if (placeholder) {
      // Lazy: stops where the next literal part of the template matches.
      source += `(?<${placeholder[1]}>[\\s\\S]+?)`;
    } else if (part) {
      source += escapeRegex(part).replace(/\s+/g, '\\s+');
    }
  }
  return new RegExp(source);
}

/** `{ name, course }` from a page's text, or null when it doesn't follow the template. */
export function extractNameCourse(pageText: string | null | undefined, templateRegex: RegExp): Recognized | null {
  const match = templateRegex.exec(pageText || '');
  if (!match || !match.groups) return null;
  const normalize = (value: unknown) => String(value || '').replace(/\s+/g, ' ').trim();
  const name = normalize(match.groups.name);
  const course = normalize(match.groups.course);
  return name === '' || course === '' ? null : { name, course };
}

/** A recognizer bound to one template. */
export function templateRecognizer(template: string): (pageText: string) => Recognized | null {
  const regex = buildTemplateRegex(template);
  return (pageText) => extractNameCourse(pageText, regex);
}
