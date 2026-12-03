// Timing and limits for simultaneous editing. Sized for two or three editors at a time.

/** How often an open builder renews its presence and reads the others. */
export const HEARTBEAT_MS = 2_500;
/** A session missing this long has left: its avatar goes and its locks expire. */
export const PRESENCE_TTL_MS = 10_000;
/** A selected widget is released after this long without pointer or keyboard input. */
export const IDLE_RELEASE_MS = 2 * 60_000;
/** How long an agent's edit keeps the widget it changed marked for others. */
export const EDIT_CLAIM_MS = 6_000;
/** Saves by one person within this window update their latest version. */
export const VERSION_MERGE_MS = 10 * 60_000;
export const VERSION_LIMIT = 100;
/** Settings-only saves to one widget within this window merge into one undo step. */
export const UNDO_BURST_MS = 15_000;
export const UNDO_LIMIT = 100;
/** Undo steps of a session nobody used for this long are removed. */
export const UNDO_RETENTION_MS = 24 * 60 * 60_000;

/** Readable on light and dark canvases; one per editor present. */
export const editorColors = [
  '#e11d48',
  '#2563eb',
  '#16a34a',
  '#d97706',
  '#9333ea',
  '#0891b2',
  '#c026d3',
  '#65a30d',
];

/**
 * The colour a joining editor gets: the one their other tab already shows, else the first nobody
 * present uses, else one derived from their id.
 */
export function pickEditorColor(present: { userId: string; color: string }[], userId: string) {
  const own = present.find((editor) => editor.userId === userId);
  if (own) return own.color;
  const taken = new Set(present.map((editor) => editor.color));
  const free = editorColors.find((color) => !taken.has(color));
  if (free) return free;
  const hash = [...userId].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7);
  return editorColors[hash % editorColors.length];
}
