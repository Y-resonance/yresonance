import { useCatalogueRegistration } from './catalogue-application';
import { SuggestionInput } from './ui/suggestion-input';
import { actionFailed } from '#/components/action-feedback';
import { useMutation } from '@tanstack/react-query';
import { uploadFile, UploadCancelledError } from '#/api/upload';
import { DatasourceCacheFields } from './datasource-cache-fields';
import { dataSourceLocationSchema } from '#/domain/schema';
import type { DatasourceCachePolicy } from '#/domain/schema';
import type { DatasourceProviderDefinition } from '#/data/providers/catalog';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiClientError } from '#/api/client';
import { useApi, useR2Objects } from '#/api/query';
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldSet,
  FieldLegend,
} from '#/components/ui/field';
import { Input } from '#/components/ui/input';
import { SelectField } from '#/components/ui/select-field';
import { Progress, ProgressLabel, ProgressValue } from '#/components/ui/progress';
import { Switch } from '#/components/ui/switch';
import {
  datasourceNameFromFileName,
  datasourceUploadFormat,
  MAX_DATASOURCE_FILE_BYTES,
  type DatasourceUploadEvent,
  type DatasourceUploadFormat,
} from '#/domain/datasource-upload';

interface RegisteredDatasource {
  id: string;
  name: string;
}

export function DatasourceRegisterForm({
  onRegistered,
  provider,
}: {
  onRegistered: (dataSource: RegisteredDatasource) => void;
  provider: DatasourceProviderDefinition;
}) {
  const callApi = useApi();
  const [connection, setConnection] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      provider.connectionFields.map((field) => [field.name, field.defaultValue ?? '']),
    ),
  );
  const [sourceFields, setSourceFields] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (provider.sourceFields ?? []).map((field) => [field.name, field.defaultValue ?? '']),
    ),
  );
  const [cachePolicy, setCachePolicy] = useState<DatasourceCachePolicy>({ mode: 'default' });
  const [useExistingData, setUseExistingData] = useState(!provider.supportsUploads);
  const objectsQuery = useR2Objects(useExistingData && provider.supportsWorkspaceFiles);
  const objects = objectsQuery.data?.pages.flatMap((page) => page.objects) ?? [];
  const objectsCursor = objectsQuery.hasNextPage;
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [kind, setKind] = useState<'object' | 'prefix'>('object');
  const [format, setFormat] = useState<DatasourceUploadFormat>('csv');
  const [file, setFile] = useState<File>();
  const [fileError, setFileError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState<
    'idle' | 'preparing' | 'uploading' | 'registering' | 'inspecting' | 'removing'
  >('idle');
  const busy = phase !== 'idle';
  const catalogue = useCatalogueRegistration(busy);
  const [uploadedKey, setUploadedKey] = useState<string>();
  const [cleanupToken, setCleanupToken] = useState<string>();
  const [registrationFailure, setRegistrationFailure] = useState<'inspection' | 'other'>();
  const fileInput = useRef<HTMLInputElement | null>(null);
  const uploadRequest = useRef<XMLHttpRequest | undefined>(undefined);
  const uploadStartedAt = useRef(0);
  useEffect(() => {
    if (!key && objects[0]) setKey(objects[0].key);
  }, [key, objects]);

  const uploadMutation = useMutation({
    mutationFn: ({ file, uploadUrl }: { file: File; uploadUrl: string }) =>
      uploadFile(file, uploadUrl, setProgress, (request) => {
        uploadRequest.current = request;
      }),
    retry: false,
    gcTime: 0,
  });
  useEffect(() => () => uploadRequest.current?.abort(), []);
  const inferredExistingFormat = kind === 'object' ? datasourceUploadFormat(key) : undefined;
  async function loadMoreObjects() {
    await objectsQuery.fetchNextPage();
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    setFormError(undefined);
    setMessage(undefined);
    setRegistrationFailure(undefined);
    if (useExistingData) {
      setPhase('registering');
      try {
        const registered = await catalogue.register({
          action: 'registerDatasource',
          cachePolicy,
          name,
          provider: provider.id,
          connection: provider.connectionFields.length ? connection : undefined,
          location:
            provider.source === 'table'
              ? dataSourceLocationSchema.parse({ ...provider.sourceDefaults, ...sourceFields })
              : { kind, key, format: inferredExistingFormat ?? format },
        });
        if (registered) onRegistered(registered);
      } catch (caught) {
        actionFailed("Couldn't connect datasource.", caught);
        setFormError(caught instanceof Error ? caught.message : String(caught));
      } finally {
        setPhase('idle');
      }
      return;
    }
    if (!file) {
      setFileError('Choose a CSV or Parquet file.');
      return;
    }
    const uploadFormat = datasourceUploadFormat(file.name);
    const validationError = validateFile(file, uploadFormat);
    if (!uploadFormat || validationError) {
      setFileError(validationError ?? 'Choose a CSV or Parquet file.');
      return;
    }

    uploadStartedAt.current = Date.now();
    setProgress(0);
    let prepared: { key: string; cleanupToken: string };
    if (uploadedKey && cleanupToken) {
      prepared = { key: uploadedKey, cleanupToken };
      setPhase('inspecting');
    } else {
      trackUpload(callApi, 'started', file, uploadFormat, 0);
      setPhase('preparing');
      try {
        const upload = await callApi<{ key: string; uploadUrl: string; cleanupToken: string }>({
          action: 'prepareDatasourceUpload',
          fileName: file.name,
          fileSize: file.size,
          format: uploadFormat,
        });
        prepared = upload;
        setPhase('uploading');
        await uploadMutation.mutateAsync({ file, uploadUrl: upload.uploadUrl });
        setUploadedKey(prepared.key);
        setCleanupToken(prepared.cleanupToken);
        setPhase('inspecting');
        trackUpload(callApi, 'completed', file, uploadFormat, Date.now() - uploadStartedAt.current);
      } catch (caught) {
        setPhase('idle');
        setProgress(0);
        uploadRequest.current = undefined;
        const cancelled = caught instanceof UploadCancelledError;
        if (!cancelled) actionFailed("Couldn't upload file.", caught);
        trackUpload(
          callApi,
          cancelled ? 'cancelled' : 'failed',
          file,
          uploadFormat,
          Date.now() - uploadStartedAt.current,
        );
        setFormError(
          cancelled
            ? 'Upload cancelled. Start again when you are ready.'
            : caught instanceof Error
              ? caught.message
              : String(caught),
        );
        return;
      }
    }
    try {
      const registered = await catalogue.register(
        {
          action: 'registerDatasource',
          cachePolicy,
          name,
          provider: provider.id,
          location: { kind: 'object', key: prepared.key, format: uploadFormat },
          cleanupToken: prepared.cleanupToken,
        },
        file,
      );
      if (!registered) {
        setPhase('idle');
        return;
      }
      trackUpload(
        callApi,
        'datasource_registered',
        file,
        uploadFormat,
        Date.now() - uploadStartedAt.current,
      );
      setFile(undefined);
      if (fileInput.current) fileInput.current.value = '';
      setUploadedKey(undefined);
      setCleanupToken(undefined);
      setRegistrationFailure(undefined);
      setProgress(0);
      setPhase('idle');
      onRegistered(registered);
    } catch (caught) {
      setPhase('idle');
      if (resetExpiredUpload(caught)) return;
      actionFailed("Couldn't register datasource.", caught);
      const inspectionFailed =
        caught instanceof ApiClientError && caught.code === 'datasource_inspection_failed';
      setRegistrationFailure(inspectionFailed ? 'inspection' : 'other');
      if (inspectionFailed)
        trackUpload(
          callApi,
          'inspection_failed',
          file,
          uploadFormat,
          Date.now() - uploadStartedAt.current,
        );
      setFormError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  function selectFile(selectedFile?: File) {
    setMessage(undefined);
    setFormError(undefined);
    setRegistrationFailure(undefined);
    setFileError(undefined);
    if (!selectedFile) {
      setFile(undefined);
      if (fileInput.current) fileInput.current.value = '';
      return;
    }
    const selectedFormat = datasourceUploadFormat(selectedFile.name);
    const validationError = validateFile(selectedFile, selectedFormat);
    if (!selectedFormat || validationError) {
      setFile(undefined);
      if (fileInput.current) fileInput.current.value = '';
      setFileError(validationError ?? 'Choose a CSV or Parquet file.');
      return;
    }
    setFile(selectedFile);
    setName(datasourceNameFromFileName(selectedFile.name));
  }

  function resetExpiredUpload(error: unknown) {
    if (!(error instanceof ApiClientError) || error.code !== 'invalid_cleanup_token') return false;
    setUploadedKey(undefined);
    setCleanupToken(undefined);
    setRegistrationFailure(undefined);
    setProgress(0);
    setFormError(
      'This upload is no longer available. Submit again to upload the selected file or choose another file.',
    );
    return true;
  }

  async function removeFile() {
    if (!uploadedKey || !cleanupToken || !file) return;
    const uploadFormat = datasourceUploadFormat(file.name);
    if (!uploadFormat) return;
    setPhase('removing');
    try {
      await callApi({ action: 'removeDatasourceUpload', key: uploadedKey, cleanupToken });
      trackUpload(
        callApi,
        'file_removed',
        file,
        uploadFormat,
        Date.now() - uploadStartedAt.current,
      );
      setFile(undefined);
      if (fileInput.current) fileInput.current.value = '';
      setUploadedKey(undefined);
      setCleanupToken(undefined);
      setRegistrationFailure(undefined);
      setProgress(0);
      setFormError(undefined);
      setMessage('File removed.');
    } catch (caught) {
      if (resetExpiredUpload(caught)) return;
      actionFailed("Couldn't remove upload.", caught);
      setFormError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setPhase('idle');
    }
  }

  return (
    <form className="max-w-xl" onSubmit={submit}>
      <FieldGroup>
        {provider.connectionFields.length ? (
          <FieldSet>
            <FieldLegend>Connection</FieldLegend>
            <p className="text-sm text-muted-foreground">
              Use read-only credentials. Your connection is encrypted and stays on the server.
            </p>
            <FieldGroup className="grid grid-cols-1 sm:grid-cols-2">
              {provider.connectionFields.map((field) => (
                <Field key={field.name}>
                  <FieldLabel htmlFor={`connection-${field.name}`}>
                    {field.label}
                    {field.optional ? ' (optional)' : ''}
                  </FieldLabel>
                  <Input
                    id={`connection-${field.name}`}
                    type={field.type ?? 'text'}
                    value={connection[field.name] ?? ''}
                    placeholder={field.placeholder}
                    required={!field.optional}
                    disabled={busy}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) =>
                      setConnection((current) => ({ ...current, [field.name]: event.target.value }))
                    }
                  />
                </Field>
              ))}
            </FieldGroup>
          </FieldSet>
        ) : null}
        {provider.supportsWorkspaceFiles ? (
          <Field orientation="horizontal">
            <FieldLabel htmlFor="use-existing-data">Use existing workspace data</FieldLabel>
            <Switch
              id="use-existing-data"
              checked={useExistingData}
              onCheckedChange={setUseExistingData}
              disabled={busy || Boolean(uploadedKey)}
            />
          </Field>
        ) : null}
        {!useExistingData ? (
          <Field data-invalid={Boolean(fileError)}>
            <FieldLabel htmlFor="source-file">File</FieldLabel>
            <Input
              id="source-file"
              ref={fileInput}
              type="file"
              accept=".csv,.parquet,text/csv,application/vnd.apache.parquet"
              aria-invalid={Boolean(fileError)}
              disabled={busy || Boolean(uploadedKey)}
              onChange={(event) => selectFile(event.target.files?.[0])}
            />
            <FieldDescription>CSV or Parquet, maximum 100 MB</FieldDescription>
            <FieldError>{fileError}</FieldError>
          </Field>
        ) : null}
        <Field>
          <FieldLabel htmlFor="source-name">Name</FieldLabel>
          <Input
            id="source-name"
            value={name}
            required
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        {useExistingData && provider.source === 'table' ? (
          <>
            {provider.sourceFields?.map((field) => (
              <Field key={field.name}>
                <FieldLabel htmlFor={`source-${field.name}`}>{field.label}</FieldLabel>
                <Input
                  id={`source-${field.name}`}
                  type={field.type ?? 'text'}
                  value={sourceFields[field.name] ?? ''}
                  required={!field.optional}
                  disabled={busy}
                  onChange={(event) =>
                    setSourceFields((current) => ({
                      ...current,
                      [field.name]: event.target.value,
                    }))
                  }
                />
              </Field>
            ))}
          </>
        ) : useExistingData ? (
          <>
            <Field>
              <FieldLabel htmlFor="source-key">
                {provider.supportsWorkspaceFiles ? 'R2 key or prefix' : 'Object key or prefix'}
              </FieldLabel>
              <SuggestionInput
                id="source-key"
                value={key}
                required
                onChange={setKey}
                items={objects.map((object) => object.key)}
              />
              {objectsCursor ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void loadMoreObjects()}
                >
                  Load more objects
                </Button>
              ) : null}
            </Field>
            <Field>
              <FieldLabel htmlFor="source-kind">Location</FieldLabel>
              <SelectField
                id="source-kind"
                value={kind}
                onValueChange={(selected) => setKind(selected)}
                items={[
                  { value: 'object', label: 'Single object' },
                  { value: 'prefix', label: 'Partition prefix' },
                ]}
              />
            </Field>
            {!inferredExistingFormat ? (
              <Field>
                <FieldLabel htmlFor="source-format">Format</FieldLabel>
                <SelectField
                  id="source-format"
                  value={format}
                  onValueChange={(selected) => setFormat(selected)}
                  items={[
                    { value: 'csv', label: 'CSV' },
                    { value: 'parquet', label: 'Parquet' },
                  ]}
                />
              </Field>
            ) : null}
          </>
        ) : null}
        {catalogue.controls}
        <DatasourceCacheFields
          policy={cachePolicy}
          onChange={setCachePolicy}
          disabled={busy}
          defaultTtlSeconds={provider.defaultCacheTtlSeconds}
        />
        {phase === 'uploading' ? (
          <Progress value={progress} aria-label="Upload progress">
            <ProgressLabel>Uploading</ProgressLabel>
            <ProgressValue>{(_, value) => `${Math.round(value ?? 0)}%`}</ProgressValue>
          </Progress>
        ) : null}
        {phase === 'preparing' ? (
          <p className="text-sm text-muted-foreground">Preparing upload...</p>
        ) : null}
        {phase === 'registering' ? (
          <p className="text-sm text-muted-foreground">Registering datasource...</p>
        ) : null}
        {phase === 'inspecting' ? (
          <p className="text-sm text-muted-foreground">
            {`Preparing data with ${provider.name}...`}
          </p>
        ) : null}
        <div className="flex gap-2">
          <Button type="submit" disabled={busy || catalogue.loading}>
            {busy
              ? 'Connecting...'
              : catalogue.selected
                ? 'Preview catalogue'
                : useExistingData
                  ? 'Connect datasource'
                  : 'Upload and connect'}
          </Button>
          {phase === 'uploading' ? (
            <Button type="button" variant="outline" onClick={() => uploadRequest.current?.abort()}>
              Cancel upload
            </Button>
          ) : null}
        </div>
        {formError || objectsQuery.error ? (
          <Alert variant="destructive">
            <AlertTitle>
              {uploadedKey
                ? registrationFailure === 'inspection'
                  ? 'File uploaded, inspection failed'
                  : 'File uploaded, registration failed'
                : 'Could not continue'}
            </AlertTitle>
            <AlertDescription>{formError ?? objectsQuery.error?.message}</AlertDescription>
          </Alert>
        ) : null}
        {uploadedKey ? (
          <Button type="button" variant="outline" disabled={busy} onClick={removeFile}>
            Remove file
          </Button>
        ) : null}
        {message ? <p className="text-sm text-muted-foreground">{message}</p> : null}
      </FieldGroup>
    </form>
  );
}

function validateFile(file: File, format: DatasourceUploadFormat | undefined) {
  if (!format) return 'Choose a CSV or Parquet file.';
  if (file.size > MAX_DATASOURCE_FILE_BYTES) return 'The file is larger than 100 MB.';
  if (file.size === 0) return 'The file is empty.';
  return undefined;
}

function trackUpload(
  callApi: import('#/api/query').ApiExecutor,
  event: DatasourceUploadEvent['event'],
  file: File,
  format: DatasourceUploadFormat,
  durationMs: number,
) {
  void callApi({
    action: 'trackDatasourceUpload',
    event,
    fileSize: file.size,
    format,
    durationMs,
  }).catch(() => undefined);
}
