// The editor, builder and dashboard route can all unmount while a draft is waiting for retry.
type Draft = { markdown: string; base: string; failed: boolean };
export const unsavedText = new Map<string, Draft>();

export function finishTextSave(widgetId: string, entry: Draft, saved: boolean) {
  const current = unsavedText.get(widgetId);
  if (!current) return;
  // A later draft builds on this save, but only its own result can clear it.
  if (saved) current.base = entry.markdown;
  if (current !== entry) return;
  if (saved) unsavedText.delete(widgetId);
  else entry.failed = true;
}
