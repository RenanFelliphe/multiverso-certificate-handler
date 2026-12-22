// Kept apart from lib/sidebar.ts (client hooks) so the root layout, a
// server component, can import it.

export const SIDEBAR_STORAGE_KEY = "sidebar";

/** Runs before the first paint (root layout), so a collapsed sidebar doesn't flash open. */
export const SIDEBAR_INIT_SCRIPT = `try{if(localStorage.getItem("${SIDEBAR_STORAGE_KEY}")==="collapsed")document.documentElement.dataset.sidebar="collapsed"}catch(e){}`;
