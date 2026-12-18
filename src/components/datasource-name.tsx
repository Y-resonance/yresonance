import { actionFailed } from '#/components/action-feedback';
import { PencilIcon } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { useApi } from '#/api/query';
import { Button } from './ui/button';

// Datasource page title that turns into an input for renaming. Enter or blur saves,
// Escape cancels. Viewers get the plain title.
export function DatasourceName({
  dataSourceId,
  name,
  editable,
  onSaved,
}: {
  dataSourceId: string;
  name: string;
  editable: boolean;
  onSaved: () => Promise<void>;
}) {
  const callApi = useApi();
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // Removing the input can fire a blur, which must not save the draft a second time.
  const closed = useRef(false);

  function close() {
    closed.current = true;
    setDraft(undefined);
    setError(undefined);
  }

  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (busy || draft === undefined || closed.current) return;
    const next = draft.trim();
    if (!next || next === name) return close();
    setBusy(true);
    setError(undefined);
    try {
      await callApi({ action: 'updateDatasource', dataSourceId, name: next });
      await onSaved();
      close();
    } catch (caught) {
      actionFailed("Couldn't rename datasource.", caught);
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  if (draft === undefined)
    return (
      <div className="flex items-center gap-1">
        <h1 className="text-3xl font-semibold tracking-tight">{name}</h1>
        {editable ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Rename datasource"
            className="text-muted-foreground"
            onClick={() => {
              closed.current = false;
              setDraft(name);
            }}
          >
            <PencilIcon />
          </Button>
        ) : null}
      </div>
    );

  // An invisible copy of the draft sizes the input, so it occupies the same box as the title.
  return (
    <form onSubmit={save} className="flex flex-col gap-1">
      <div className="-mx-1.5 inline-grid w-fit max-w-[calc(100%+0.75rem)] grid-cols-[minmax(0,max-content)] text-3xl font-semibold tracking-tight">
        <span
          aria-hidden
          className="invisible col-start-1 row-start-1 overflow-hidden px-1.5 whitespace-pre"
        >
          {draft || ' '}
        </span>
        <input
          autoFocus
          size={1}
          aria-label="Datasource name"
          value={draft}
          disabled={busy}
          aria-invalid={Boolean(error)}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => void save()}
          onKeyDown={(event) => {
            if (event.key === 'Escape') close();
          }}
          className="col-start-1 row-start-1 w-full min-w-0 rounded-md bg-transparent px-1.5 ring-2 ring-ring/50 outline-none disabled:opacity-50 aria-invalid:ring-destructive/40"
        />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  );
}
