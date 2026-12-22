// errors.ts
// Error whose message is safe and meant to be shown to the user; the HTTP
// layer answers with its status (and `code`, when the front needs to react
// to it — e.g. "mfa_required") instead of a generic 500. `details` go in
// the JSON answer next to `error` (e.g. the list of problems that block a
// signing batch).

export class UserError extends Error {
  constructor(
    message: string,
    public status = 400,
    public code?: string,
    public details?: Record<string, unknown>
  ) {
    super(message);
  }
}
