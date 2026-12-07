// cliArgs.ts
// Shared command-line argument parser, used by every command in the
// project (generate, separate, merge, reset). Previously each command
// reimplemented its own copy of this logic; this module is the single
// place that knows how to read `--flag value`, `--flag=value` and plain
// boolean `--flag`, plus the `npm_config_*` fallback npm sets when a
// flag is passed without `--` (e.g. `npm run generate --all`).
//
// `spec` describes the flags a command accepts:
//   { name: 'count', type: 'value' }   -> --count / --count=5 / --count 5
//   { name: 'all',   type: 'boolean' } -> --all (no value)
//
// Returns a plain object keyed by `name`, e.g. { count: '5', all: true }.
// Flags not present are left `undefined` (value type) or `false`
// (boolean type).

export interface ValueFlagSpec {
  name: string;
  type: 'value';
}

export interface BooleanFlagSpec {
  name: string;
  type: 'boolean';
}

export type FlagSpec = ValueFlagSpec | BooleanFlagSpec;

/** Value type: `string | undefined` for 'value' flags, `boolean` for 'boolean' flags. */
export type ParsedArgs = Record<string, string | boolean | undefined>;

export function parseArgs(argv: string[], spec: FlagSpec[]): ParsedArgs {
  const result: ParsedArgs = {};
  for (const flag of spec) {
    result[flag.name] = flag.type === 'boolean' ? false : undefined;
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    for (const flag of spec) {
      const dashed = `--${flag.name}`;

      if (flag.type === 'boolean' && arg === dashed) {
        result[flag.name] = true;
        break;
      }

      if (flag.type === 'value') {
        if (arg === dashed) {
          result[flag.name] = argv[i + 1];
          i += 1;
          break;
        }
        if (arg.startsWith(`${dashed}=`)) {
          // Keep everything after the first "=" in case the value itself
          // contains one (e.g. a path with "=" in it, however unlikely).
          result[flag.name] = arg.split('=').slice(1).join('=');
          break;
        }
      }
    }
  }

  // Fallback: `npm run <script> --flag=value` / `npm run <script> --flag`
  // (without a "--" separator) exposes values via process.env.npm_config_*
  // instead of process.argv.
  for (const flag of spec) {
    const envKey = `npm_config_${flag.name.replace(/-/g, '_')}`;
    if (flag.type === 'boolean') {
      if (!result[flag.name] && process.env[envKey] !== undefined) {
        result[flag.name] = true;
      }
    } else if (result[flag.name] === undefined && process.env[envKey] !== undefined) {
      result[flag.name] = process.env[envKey];
    }
  }

  return result;
}
