// @certificados/template-engine
// Layout engine for certificate templates (docs/templates/design.md).
// Pure TypeScript, no DOM and no pdf-lib: it runs in the API (to draw the
// PDF) and in the browser (template editor). Implemented in phase T2;
// for now this package only fixes the workspace and build structure
// (ESM for Next.js, CJS for the backend).

/** Version of the template document schema this engine understands. */
export const TEMPLATE_SCHEMA_VERSION = 1;
