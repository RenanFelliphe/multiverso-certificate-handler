// Run from a package folder after compiling: tells Node which module
// format each output folder uses (the package itself has no "type").
import fs from 'node:fs';
fs.writeFileSync('dist/esm/package.json', JSON.stringify({ type: 'module' }) + '\n');
fs.writeFileSync('dist/cjs/package.json', JSON.stringify({ type: 'commonjs' }) + '\n');
