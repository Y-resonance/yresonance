import { useCatalogueRegistration } from './catalogue-application';
import { actionFailed } from '#/components/action-feedback';
import { useCallback, useState, type FormEvent } from 'react';

import type { DatasourceProviderDefinition } from '#/data/providers/catalog';
import { dataSourceLocationSchema, type DatasourceCachePolicy } from '#/domain/schema';
import { BigQueryExplorer, type BigQuerySelection } from './bigquery-explorer';
import { DatasourceCacheFields } from './datasource-cache-fields';
import { DatasourceConnectionFields } from './datasource-connection-fields';
import { Alert, AlertDescription, AlertTitle } from './ui/alert';
import { Button } from './ui/button';
import { Field, FieldGroup, FieldLabel } from './ui/field';
import { Input } from './ui/input';

const emptySelection: BigQuerySelection = { project: '', dataset: '', table: '', location: '' };

// BigQuery setup: authorize a Google account, then name the datasource and pick a table or view
// in the browser. Setup stays inactive until an account is connected.
export function BigQueryRegisterForm({
  provider,
  onRegistered,
}: {
  provider: DatasourceProviderDefinition;
  onRegistered: (dataSource: { id: string; name: string }) => void;
}) {
  const [authorizationId, setAuthorizationId] = useState('');
  const [selection, setSelection] = useState(emptySelection);
  const [name, setName] = useState('');
  const [nameEdited, setNameEdited] = useState(false);
  const [cachePolicy, setCachePolicy] = useState<DatasourceCachePolicy>({ mode: 'default' });
  const [submitting, setSubmitting] = useState(false);
  const catalogue = useCatalogueRegistration(submitting);
  const [error, setError] = useState<string>();

  const changeAuthorization = useCallback((id: string) => {
    setAuthorizationId((current) => {
      if (current !== id) setSelection(emptySelection);
      return id;
    });
  }, []);
  function chooseTable(next: BigQuerySelection) {
    setSelection(next);
    if (!nameEdited) setName(next.table);
  }

  const accountReady = Boolean(authorizationId);
  const tableChosen = Boolean(
    selection.project && selection.dataset && selection.table && selection.location,
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    setSubmitting(true);
    try {
      const registered = await catalogue.register({
        action: 'registerDatasource',
        cachePolicy,
        name,
        provider: provider.id,
        connection: { authorizationId },
        location: dataSourceLocationSchema.parse({
          ...provider.sourceDefaults,
          ...selection,
        }),
      });
      if (registered) onRegistered(registered);
    } catch (caught) {
      actionFailed("Couldn't connect datasource.", caught);
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <FieldGroup>
        <DatasourceConnectionFields
          provider={provider.id}
          value={authorizationId || undefined}
          onChange={changeAuthorization}
          heading={{ text: 'Google account', variant: 'label' }}
        />
        <Field className="max-w-md">
          <FieldLabel htmlFor="source-name">Name</FieldLabel>
          <Input
            id="source-name"
            value={name}
            required
            disabled={!accountReady || submitting}
            onChange={(event) => {
              setNameEdited(true);
              setName(event.target.value);
            }}
          />
        </Field>
        <BigQueryExplorer
          key={authorizationId}
          connectionId={authorizationId}
          value={selection}
          onChange={chooseTable}
          disabled={submitting}
        />
        {catalogue.controls}
        <DatasourceCacheFields
          policy={cachePolicy}
          onChange={setCachePolicy}
          disabled={!accountReady || submitting}
          defaultTtlSeconds={provider.defaultCacheTtlSeconds}
        />
        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Could not connect</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <Button
          type="submit"
          className="w-fit"
          disabled={catalogue.loading || submitting || !accountReady || !tableChosen || !name}
        >
          {submitting
            ? 'Connecting...'
            : catalogue.selected
              ? 'Preview catalogue'
              : 'Connect datasource'}
        </Button>
      </FieldGroup>
    </form>
  );
}
