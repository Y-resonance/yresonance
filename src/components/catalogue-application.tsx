import { useState } from 'react';
import { useApi, useApiQuery } from '#/api/query';
import type { ApiRequest } from '#/api/contracts';
import {
  definitionsSchema,
  withMetricKeys,
  type Definitions,
  type CatalogueSettings,
  type CataloguePreview,
} from '#/domain/metric-catalogue';
import { CatalogueEditor } from './catalogue-editor';
import { Button } from './ui/button';
import { SelectField } from './ui/select-field';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from './ui/dialog';

function choices(settings?: CatalogueSettings) {
  return [
    { value: '', label: 'None' },
    ...(settings?.catalogues ?? []).map((c) => ({ value: c.id, label: c.name })),
  ];
}
function Changes({ changes }: { changes: string[] }) {
  return (
    <ul className="max-h-48 space-y-1 overflow-auto break-words text-sm">
      {changes.map((change, i) => (
        <li
          className={change.startsWith('Skipped') ? 'text-amber-700 dark:text-amber-400' : ''}
          key={i}
        >
          {change}
        </li>
      ))}
    </ul>
  );
}
type Registration = Extract<ApiRequest, { action: 'registerDatasource' }>;
type Preview = CataloguePreview & { columns: string[] };
export function useCatalogueRegistration(busy: boolean) {
  const api = useApi();
  const query = useApiQuery<CatalogueSettings>({ action: 'listMetricCatalogues' });
  const [selected, setSelected] = useState<string>();
  const id = selected ?? query.data?.defaultId ?? '';
  const catalogue = query.data?.catalogues.find((c) => c.id === id);
  const [retry, setRetry] = useState<{
    id: string;
    source: string | File;
    definitions: Definitions;
  }>();
  const [review, setReview] = useState<{
    preview: Preview;
    inspect: (definitions: Definitions) => Promise<Preview>;
    finish: (definitions?: Definitions) => void;
  }>();
  async function register(request: Registration, file?: File) {
    let definitions;
    if (catalogue) {
      const inspect = (definitions: Definitions) =>
        api<Preview>({ ...request, definitions, previewOnly: true });
      // Reuploading the same file renews its storage key. A replacement gets a new File.
      const source =
        file ?? JSON.stringify([request.provider, request.connection, request.location]);
      const preview = await inspect(
        retry?.id === id && retry.source === source ? retry.definitions : catalogue,
      );
      definitions = await new Promise<Definitions | undefined>((finish) =>
        setReview({ preview, finish, inspect }),
      );
      setReview(undefined);
      if (!definitions) {
        setRetry(undefined);
        return;
      }
      setRetry({ id, source, definitions });
    }
    const registered = await api<{ id: string; name: string }>({ ...request, definitions });
    setRetry(undefined);
    return registered;
  }
  return {
    register,
    selected: Boolean(catalogue),
    loading: query.isPending,
    controls: (
      <div className="grid gap-2 text-sm">
        <span className="font-medium">Metric catalogue</span>
        <SelectField
          aria-label="Metric catalogue"
          items={choices(query.data)}
          value={id}
          onValueChange={(value) => {
            setSelected(value);
            setRetry(undefined);
          }}
          disabled={busy || !query.data || !!review}
        />
        {query.error && (
          <div role="alert">
            Couldn’t load catalogues.{' '}
            {query.data ? 'Showing saved choices.' : 'Continue without one or retry.'}{' '}
            <Button
              type="button"
              variant="link"
              disabled={busy || query.isFetching}
              onClick={() => void query.refetch()}
            >
              Retry
            </Button>
          </div>
        )}
        {review && <RegistrationPreview {...review} />}
      </div>
    ),
  };
}

function RegistrationPreview({
  preview: initial,
  inspect,
  finish,
}: {
  preview: Preview;
  inspect: (definitions: Definitions) => Promise<Preview>;
  finish: (value?: Definitions) => void;
}) {
  const [preview, setPreview] = useState(initial);
  const [value, setValue] = useState(initial.definitions);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Changes to formulas or field types can invalidate an otherwise compatible metric.
  const checked = preview.definitions;
  const recheck =
    value.fields.length !== checked.fields.length ||
    value.metrics.length !== checked.metrics.length ||
    value.metrics.some(
      (metric, i) =>
        metric.expression !== checked.metrics[i]?.expression ||
        metric.formulaDialect !== checked.metrics[i]?.formulaDialect ||
        metric.semanticType !== checked.metrics[i]?.semanticType,
    ) ||
    value.fields.some((field, i) => field.semanticType !== checked.fields[i]?.semanticType);
  async function check(next: Definitions) {
    setBusy(true);
    setError('');
    try {
      const result = await inspect(next);
      // The response omits skipped metrics. Keep the checked draft available for corrections.
      setPreview({ ...result, definitions: value });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const parsed = definitionsSchema.safeParse(withMetricKeys(value));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) finish();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-auto sm:max-w-5xl">
        <DialogTitle>Preview metric catalogue</DialogTitle>
        <DialogDescription>
          Changes apply only to this datasource. Incompatible entries are skipped.
        </DialogDescription>
        <details>
          <summary>{preview.columns.length} source columns</summary>
          <p className="break-words">{preview.columns.join(', ')}</p>
        </details>
        <Changes changes={preview.changes} />
        <fieldset disabled={busy} className="min-w-0">
          <CatalogueEditor local value={value} onChange={setValue} />
        </fieldset>
        {error && <p role="alert">{error}</p>}
        {!parsed.success && <p role="alert">{parsed.error.issues[0]?.message}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => finish()}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={busy || !parsed.success}
            onClick={() => {
              if (parsed.success) {
                if (recheck) void check(parsed.data);
                else finish(parsed.data);
              }
            }}
          >
            {recheck ? 'Check changes' : 'Create datasource'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ApplyCatalogue({
  dataSourceId,
  onSaved,
}: {
  dataSourceId: string;
  onSaved: () => Promise<void>;
}) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const query = useApiQuery<CatalogueSettings>(
    { action: 'listMetricCatalogues' },
    { enabled: open },
  );
  const [id, setId] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [preview, setPreview] = useState<{ result: CataloguePreview; definitions: Definitions }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const catalogue = query.data?.catalogues.find((c) => c.id === id);
  async function apply() {
    if (!catalogue) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<CataloguePreview>({
        action: 'applyMetricCatalogue',
        dataSourceId,
        definitions: preview?.definitions ?? catalogue,
        overwrite,
        previewOnly: !preview,
      });
      if (preview) {
        await onSaved();
        setOpen(false);
      } else setPreview({ result, definitions: catalogue });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setId('');
          setOverwrite(false);
          setPreview(undefined);
          setError('');
          setOpen(true);
        }}
      >
        Apply metric catalogue
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-auto sm:max-w-xl">
          <DialogTitle>Apply metric catalogue</DialogTitle>
          <DialogDescription>
            Preview changes before updating this datasource and its dashboards.
          </DialogDescription>
          <SelectField
            aria-label="Metric catalogue"
            disabled={busy}
            items={choices(query.data)}
            value={id}
            onValueChange={(v) => {
              setId(v);
              setPreview(undefined);
            }}
          />
          <SelectField
            aria-label="Apply mode"
            disabled={busy}
            value={overwrite ? 'overwrite' : 'fill'}
            items={[
              { value: 'fill', label: 'Fill missing values' },
              { value: 'overwrite', label: 'Overwrite existing values' },
            ]}
            onValueChange={(v) => {
              setOverwrite(v === 'overwrite');
              setPreview(undefined);
            }}
          />
          {preview && <Changes changes={preview.result.changes} />}
          {(error || query.error) && <p role="alert">{error || query.error?.message}</p>}
          <Button disabled={busy || !catalogue} onClick={() => void apply()}>
            {preview ? 'Apply changes' : 'Preview changes'}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
