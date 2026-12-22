import { dashboardWidgets, type DashboardDocument } from '#/domain/schema';
import { useEffect, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { ApiClientError } from '#/api/client';
import { actionFailed, showActionError } from '#/components/action-feedback';

// The editor, builder and dashboard route can all unmount while a draft is waiting for retry.
export const unsavedText = new Map<string, { markdown: string; base: string; failed: boolean }>();
const failures = new Map<string, { dashboardId: string; toastId?: string }>();
const changes = new EventTarget();

function subscribe(listener: () => void) {
  changes.addEventListener('change', listener);
  return () => changes.removeEventListener('change', listener);
}

export function useFailedText(dashboardId: string, dashboard?: DashboardDocument) {
  const failed = useSyncExternalStore(
    subscribe,
    () => Array.from(failures.values()).some((failure) => failure.dashboardId === dashboardId),
    () => false,
  );
  useEffect(() => {
    if (!failed || !dashboard) return;
    const ids = new Set(dashboardWidgets(dashboard).map((widget) => widget.id));
    for (const [id, failure] of failures) {
      if (failure.dashboardId === dashboard.id && !ids.has(id)) discardDraft(id);
    }
  }, [dashboard, failed]);
  return failed;
}

export function reportDraftFailure(dashboardId: string, id: string, error: unknown) {
  if (failures.has(id)) return;
  // Autosave can finish after the editor closes, with no field left to show the rejection.
  const toastId =
    error instanceof ApiClientError && error.code === 'invalid_request'
      ? showActionError(
          'The server rejected the text update. Your draft is still in the editor.',
          error,
        )
      : actionFailed("Couldn't save text. Your draft is still in the editor.", error);
  failures.set(id, { dashboardId, toastId });
  changes.dispatchEvent(new Event('change'));
}

export function clearDraftFailure(id: string) {
  const toastId = failures.get(id)?.toastId;
  if (toastId) toast.dismiss(toastId);
  if (failures.delete(id)) changes.dispatchEvent(new Event('change'));
}

export function discardDraft(id: string) {
  unsavedText.delete(id);
  clearDraftFailure(id);
}
