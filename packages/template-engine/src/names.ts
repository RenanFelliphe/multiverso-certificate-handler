// names.ts (moved from backend/src/nameNormalizer.ts, which re-exports it:
// the engine needs the same "Nome Próprio" rule for the `name` format)
// Student-name handling, in two flavors:
//
//   - nameKey(name): the student's IDENTITY. Two CSV rows with the same
//     key are the same student (stored in students.name_key, unique).
//     "  CLÁUDIA  cristina da Silva 2 " -> "claudia cristina da silva"
//
//   - formatPersonName(name): the name as PRINTED on the certificate.
//     Keeps accents, fixes capitalization.
//     "  CLÁUDIA  cristina DA silva " -> "Cláudia Cristina da Silva"
//
// Both share the same cleanup (cleanName): unify look-alike apostrophes
// and hyphens, drop digits/punctuation/symbols/emoji, collapse spaces.
// Hyphens and apostrophes are kept, since they are part of real names
// (Ana-Maria, D'Ávila).

/** Apostrophe look-alikes → ' */
const APOSTROPHES = /[‘’‛ʼʻ`´′]/g;
/** Hyphen/dash look-alikes → - */
const HYPHENS = /[‐‑‒–—―−﹣－]/g;

/** Letters that don't decompose into "base letter + accent" in Unicode. */
const SPECIAL_LETTERS: Record<string, string> = {
  ß: 'ss', æ: 'ae', Æ: 'ae', œ: 'oe', Œ: 'oe', ø: 'o', Ø: 'o',
  đ: 'd', Đ: 'd', ł: 'l', Ł: 'l', ð: 'd', Ð: 'd', þ: 'th', Þ: 'th', ı: 'i',
};

/** Lowercase connectors kept in lowercase when not the first word. */
const PARTICLES = new Set(['da', 'das', 'de', 'do', 'dos', 'e', 'di', 'du', 'del', 'della', 'van', 'von', 'der', 'den']);

/** Roman numerals used as name suffixes (Pedro Alves II). */
const ROMAN_NUMERAL = /^(i{2,3}|iv|vi{0,3}|ix|x)$/;

/**
 * Shared cleanup: keeps only letters (any alphabet, with their accents),
 * spaces, hyphens and apostrophes; tidies up their placement.
 */
export function cleanName(raw: string): string {
  return String(raw ?? '')
    .normalize('NFC')
    .replace(APOSTROPHES, "'")
    .replace(HYPHENS, '-')
    // anything that isn't a letter, accent mark, space, ' or - becomes a space
    // (digits, punctuation, symbols, emoji, control chars...)
    .replace(/[^\p{L}\p{M}\s'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    // "Silva - Souza" -> "Silva-Souza"; "d ' Ávila" -> "d'Ávila"
    .replace(/\s*-\s*/g, '-')
    .replace(/\s*'\s*/g, "'")
    // repeated separators: "Ana--Maria", "D''Ávila"
    .replace(/-{2,}/g, '-')
    .replace(/'{2,}/g, "'")
    // separators left dangling at word edges: "-Ana", "Maria'", "'"
    .split(' ')
    .map((word) => word.replace(/^['-]+|['-]+$/g, ''))
    .filter((word) => word !== '')
    .join(' ');
}

/** Removes accents and maps special letters: "Ção Øster" -> "Cao Oster". */
function stripAccents(text: string): string {
  return text
    .replace(/[ßæÆœŒøØđĐłŁðÐþÞı]/g, (ch) => SPECIAL_LETTERS[ch] ?? ch)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .normalize('NFC');
}

/**
 * Identity key for a student. Lowercase, no accents, only letters,
 * spaces, hyphens and apostrophes. Returns '' when nothing usable is left
 * (the caller should reject the row).
 */
export function nameKey(raw: string): string {
  return stripAccents(cleanName(raw)).toLocaleLowerCase('pt-BR');
}

function capitalize(part: string): string {
  if (part === '') return part;
  return part.charAt(0).toLocaleUpperCase('pt-BR') + part.slice(1);
}

/** Capitalizes each piece of a word split by hyphens/apostrophes: "d'ávila" -> "D'Ávila". */
function capitalizeCompound(word: string): string {
  return word
    .split(/([-'])/)
    .map((piece) => (piece === '-' || piece === "'" ? piece : capitalize(piece)))
    .join('');
}

/**
 * Standard display form of a name, as printed on the certificate:
 * first letter of each name in uppercase, connectors (da, de, do, dos,
 * das, e...) in lowercase — except as the first word — and Roman numeral
 * suffixes in uppercase. Accents are preserved.
 */
export function formatPersonName(raw: string): string {
  const words = cleanName(raw).toLocaleLowerCase('pt-BR').split(' ').filter(Boolean);
  return words
    .map((word, i) => {
      if (i > 0 && PARTICLES.has(word)) return word;
      if (i > 0 && ROMAN_NUMERAL.test(word)) return word.toLocaleUpperCase('pt-BR');
      return capitalizeCompound(word);
    })
    .join(' ');
}

/**
 * Identity key for a course name. Courses legitimately contain digits
 * ("Excel 2", "Módulo 3"), so only case, accents, punctuation and spacing
 * are normalized here.
 */
export function courseKey(raw: string): string {
  return stripAccents(String(raw ?? '').normalize('NFC'))
    .toLocaleLowerCase('pt-BR')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
