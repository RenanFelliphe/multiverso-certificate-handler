// errors.ts
// Error whose message is safe and meant to be shown to the user; the HTTP
// layer answers with its status instead of a generic 500.

export class UserError extends Error {
  constructor(
    message: string,
    public status = 400
  ) {
    super(message);
  }
}
