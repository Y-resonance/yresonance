import { CloudAlertIcon, CloudCheckIcon, LoaderCircleIcon } from 'lucide-react';
import type { DashboardSaveStatus } from '#/components/dashboard-builder';
import { Tooltip, TooltipContent, TooltipTrigger } from '#/components/ui/tooltip';

/** Icon-only autosave state for page headers: muted while saving, green when saved, red on error. */
export function SaveStatusIndicator({ status }: { status: DashboardSaveStatus }) {
  const label =
    status === 'saving'
      ? 'Saving changes'
      : status === 'error'
        ? 'Changes could not be saved'
        : 'Changes saved';

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className="grid size-8 place-items-center text-muted-foreground"
            role="status"
            aria-label={label}
          />
        }
      >
        {status === 'saving' ? (
          <LoaderCircleIcon
            className="size-4 animate-spin motion-reduce:animate-none"
            aria-hidden
          />
        ) : status === 'error' ? (
          <CloudAlertIcon className="size-4 text-destructive" aria-hidden />
        ) : (
          <CloudCheckIcon className="size-4 text-success" aria-hidden />
        )}
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}
