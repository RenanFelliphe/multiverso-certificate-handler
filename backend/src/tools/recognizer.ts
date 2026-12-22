// tools/recognizer.ts
// Who a page belongs to, looked up in the database (plan F7,
// docs/ferramentas-pdf/design.md §5.5 and §8).
//
// The page text is normalized like the stored keys — `nameKey` for people
// (students.name_key and the aliases left by merges), `courseKey` for
// courses — and every run of consecutive words is looked up. The longest
// match wins ("Ana Lima Souza" beats "Ana Lima"); two different people (or
// courses) with the same longest match is a tie, and a tie or no match is
// never guessed: the caller falls back to the old reading by the template
// paragraph and, failing that, to the page number with a warning.
//
// A student's name needs at least two words (a lone "Ana" anywhere on the
// page would match too much); a course may be a single word.

import type { Recognized } from '@certificados/page-planner';
import type { Db } from '../db';
import { courseKey, nameKey } from '../nameNormalizer';

const MAX_WORDS = 12;

interface Index {
  /** key → display names (more than one = different people/courses with that key). */
  byKey: Map<string, Set<string>>;
  maxWords: number;
}

function buildIndex(entries: { key: string; name: string }[]): Index {
  const byKey = new Map<string, Set<string>>();
  let maxWords = 1;
  for (const { key, name } of entries) {
    if (!key) continue;
    const words = key.split(' ').length;
    if (words > MAX_WORDS) continue;
    maxWords = Math.max(maxWords, words);
    let names = byKey.get(key);
    if (!names) byKey.set(key, (names = new Set()));
    names.add(name);
  }
  return { byKey, maxWords };
}

type Match = { kind: 'found'; name: string } | { kind: 'tie'; names: string[] } | null;

/** The longest key found in the text; a tie between different names at that length is reported. */
function longestMatch(index: Index, words: string[], minWords: number): Match {
  for (let size = Math.min(index.maxWords, words.length); size >= minWords; size--) {
    const found = new Set<string>();
    for (let start = 0; start + size <= words.length; start++) {
      const names = index.byKey.get(words.slice(start, start + size).join(' '));
      if (names) for (const n of names) found.add(n);
    }
    if (found.size === 1) return { kind: 'found', name: [...found][0] };
    if (found.size > 1) return { kind: 'tie', names: [...found].sort() };
  }
  return null;
}

export interface PageRecognition {
  recognized: Recognized | null;
  /** Why it wasn't recognized by the database (tie), for the warnings. */
  note: string | null;
}

export type DbRecognizer = (pageText: string) => PageRecognition;

/** Loads the names once (per request) and returns the page recognizer. */
export async function dbRecognizer(db: Db): Promise<DbRecognizer> {
  const people = await db.query<{ key: string; name: string }>(
    `select s.name_key as key, s.name from public.students s where s.deleted_at is null
     union all
     select a.name_key as key, s.name from public.student_aliases a
       join public.students s on s.id = a.student_id where s.deleted_at is null`
  );
  const courses = await db.query<{ key: string; name: string }>(
    'select c.name_key as key, c.name from public.courses c where c.deleted_at is null'
  );
  const students = buildIndex(people.filter((p) => p.key.includes(' ')));
  const courseIndex = buildIndex(courses);

  return (pageText) => {
    const personWords = nameKey(pageText).split(' ').filter(Boolean);
    const courseWords = courseKey(pageText).split(' ').filter(Boolean);
    const student = longestMatch(students, personWords, 2);
    const course = longestMatch(courseIndex, courseWords, 1);
    if (student?.kind === 'found' && course?.kind === 'found') {
      return { recognized: { name: student.name, course: course.name }, note: null };
    }
    const ties = [
      student?.kind === 'tie' ? `alunos ${student.names.join(' / ')}` : null,
      course?.kind === 'tie' ? `cursos ${course.names.join(' / ')}` : null,
    ].filter(Boolean);
    return { recognized: null, note: ties.length ? `empate entre ${ties.join(' e ')}` : null };
  };
}

/**
 * Database first; then the template paragraph (PDFs of people not in the
 * database, e.g. the standalone generator); null when neither recognizes.
 */
export function combinedRecognizer(
  byDb: DbRecognizer | null,
  byTemplate: (pageText: string) => Recognized | null
): (pageText: string) => Recognized | null {
  return (text) => byDb?.(text).recognized ?? byTemplate(text);
}
