import { toast, Toaster } from 'sonner';
import { ApiClientError } from '#/api/client';

export function ActionFeedback() {
  return (
    <Toaster
      position="bottom-right"
      closeButton
      duration={3000}
      toastOptions={{
        classNames: {
          toast: '!bg-popover !text-popover-foreground !border-border !rounded-lg !font-sans',
          description: '!text-muted-foreground',
          closeButton: '!bg-popover !text-popover-foreground !border-border',
          error: '[&_[data-icon]]:text-destructive',
          success: '[&_[data-icon]]:text-success',
        },
      }}
    />
  );
}

export function confirmAction(title: string) {
  toast.success(title);
}

export async function copyText(
  value: string,
  title: string,
  failureTitle = "Couldn't copy to the clipboard.",
) {
  try {
    await navigator.clipboard.writeText(value);
    confirmAction(title);
    return true;
  } catch (error) {
    actionFailed(failureTitle, error, () => void copyText(value, title, failureTitle));
    return false;
  }
}

export function actionFailed(title: string, error: unknown, retry?: () => void) {
  // These errors already have feedback beside the field or formula.
  if (
    error instanceof ApiClientError &&
    [
      'invalid_request',
      'invalid_query',
      'user_not_found',
      'datasource_name_taken',
      'calculated_field_name_invalid',
      'metric_not_applicable',
    ].includes(error.code)
  )
    return;
  return showActionError(title, error, retry);
}

// Never forward a server message or request payload to Sonner.
export function showActionError(title: string, error: unknown, retry?: () => void) {
  if (error instanceof DOMException && error.name === 'AbortError') return;
  const reference = error instanceof ApiClientError ? error.reference : undefined;
  const detail =
    error instanceof ApiClientError
      ? `HTTP ${error.status}`
      : error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Permission denied.'
        : 'The request could not be completed.';
  const id = crypto.randomUUID();
  function show(expanded: boolean) {
    toast.error(title, {
      id,
      duration: expanded ? Infinity : 6000,
      action: retry ? { label: 'Retry', onClick: retry } : undefined,
      description: (
        <details onToggle={(event) => show(event.currentTarget.open)}>
          <summary className="cursor-pointer">Details</summary>
          <div>{detail}</div>
          {reference && (
            <button
              type="button"
              className="underline"
              onClick={() => void copyText(reference, 'Error reference copied.')}
            >
              Copy reference {reference}
            </button>
          )}
        </details>
      ),
    });
  }
  show(false);
  return id;
}
