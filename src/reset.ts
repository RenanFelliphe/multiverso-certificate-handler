// reset.ts
// Output-folder cleanup command — a shortcut so you don't have to open
// the file manager, select everything inside output/ and delete it by
// hand every time you want to reprocess from scratch.
//
// Usage:
//   npm run reset          -> deletes the CONTENTS of output/ (files and
//                              subfolders), but keeps the output/ folder
//                              itself.
//   npm run reset -- --hard   -> deletes the entire output/ folder,
//                              including itself (the next
//                              `generate`/`separate` recreates it
//                              automatically).
//
// This covers both the certificates from `generate`
// (output/{Course}/...) and the ones from `separate`
// (output/separate/, output/separate-signed/, or any --output pointed
// inside output/) — the command doesn't distinguish where files came
// from, it just clears everything inside the folder configured at
// `config.paths.outputDir`.

import fs from 'fs';
import path from 'path';
import config from './config';
import { parseArgs, FlagSpec } from './cliArgs';

const CLI_SPEC: FlagSpec[] = [{ name: 'hard', type: 'boolean' }];

function readRawArgs(): { hard: string | boolean | undefined } {
  const args = parseArgs(process.argv.slice(2), CLI_SPEC);
  return { hard: args.hard };
}

/**
 * Removes everything inside `dir` (files and subfolders), keeping the
 * folder itself. Returns the list of removed items (names, at the root
 * level of `dir`). If `dir` doesn't exist, does nothing — it's already
 * "clean" by definition.
 */
function clearContents(dir: string): string[] {
  if (!fs.existsSync(dir)) {
    return [];
  }

  const items = fs.readdirSync(dir);
  for (const item of items) {
    fs.rmSync(path.join(dir, item), { recursive: true, force: true });
  }
  return items;
}

interface ResetResult {
  mode: 'hard' | 'contents';
  removedItems: string[];
  folderRemoved: boolean;
}

/**
 * Runs the reset: default mode clears the contents of output/ while
 * keeping the folder; `--hard` removes the output/ folder entirely.
 */
function run(): ResetResult {
  const { hard } = readRawArgs();
  const outputDir = config.paths.outputDir;

  if (!fs.existsSync(outputDir)) {
    console.log(`ℹ The folder ${outputDir} doesn't exist — nothing to clear.`);
    return { mode: hard ? 'hard' : 'contents', removedItems: [], folderRemoved: false };
  }

  const stats = fs.statSync(outputDir);
  if (!stats.isDirectory()) {
    throw new Error(`${outputDir} exists, but isn't a folder — aborting, nothing was deleted.`);
  }

  if (hard) {
    fs.rmSync(outputDir, { recursive: true, force: true });
    console.log(`✅ Folder removed entirely (--hard): ${outputDir}`);
    console.log('The folder will be recreated automatically on the next generate/separate run.');
    return { mode: 'hard', removedItems: [], folderRemoved: true };
  }

  const items = clearContents(outputDir);
  console.log(`✅ Contents removed from: ${outputDir}`);
  console.log(`Items removed (${items.length}):`);
  if (items.length === 0) {
    console.log('  (the folder was already empty)');
  } else {
    items.forEach((item) => console.log(`  - ${item}`));
  }

  return { mode: 'contents', removedItems: items, folderRemoved: false };
}

if (require.main === module) {
  try {
    run();
  } catch (err) {
    console.error('Fatal error:', (err as Error).message);
    process.exit(1);
  }
}

export { run, readRawArgs, clearContents };
