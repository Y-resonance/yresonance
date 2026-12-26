import { DocsHeading } from './heading';
import { useEffect, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { Code } from './code';
import { restSlug, type Endpoint } from './endpoints';

interface Schema {
  $ref?: string;
  type?: string | string[];
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  additionalProperties?: Schema | boolean;
  allOf?: Schema[];
  anyOf?: Schema[];
  oneOf?: Schema[];
  enum?: unknown[];
  const?: unknown;
  default?: unknown;
  description?: string;
  format?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
}
interface Content {
  description?: string;
  content?: Record<string, { schema: Schema; example?: unknown }>;
}
interface Operation {
  parameters?: {
    name: string;
    in: string;
    required?: boolean;
    schema: Schema;
    description?: string;
  }[];
  requestBody?: Content;
  responses: Record<string, Content>;
}
interface Spec {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, Schema & { $defs?: Record<string, Schema> }> };
}

function resolve(spec: Spec, schema: Schema): Schema {
  if (!schema.$ref) return schema;
  const [, , , name, , key] = schema.$ref.split('/');
  const model = spec.components.schemas[name];
  return (key ? model?.$defs?.[key] : model) ?? schema;
}

function fields(spec: Spec, schema: Schema) {
  const model = resolve(spec, schema);
  const rows = Object.entries(model.properties ?? {}).map(([name, value]) => ({
    name,
    value,
    required: model.required?.includes(name),
  }));
  for (const part of model.allOf ?? []) rows.push(...fields(spec, part));
  const choices = model.oneOf ?? model.anyOf;
  choices?.forEach((value, i) => {
    const variant = resolve(spec, value);
    const label = variant.properties?.type?.const ?? variant.properties?.kind?.const;
    rows.push({ name: String(label ?? 'Option ' + (i + 1)), value, required: false });
  });
  if (typeof model.additionalProperties === 'object')
    rows.push({ name: '[key]', value: model.additionalProperties, required: false });
  return rows;
}

function Field({
  spec,
  name,
  value,
  required,
  description,
}: {
  spec: Spec;
  name: string;
  value: Schema;
  required?: boolean;
  description?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const model = resolve(spec, value);
  const item = model.items ? resolve(spec, model.items) : model;
  const rows = fields(spec, item);
  const type =
    item.format ??
    item.type ??
    (item.allOf ? 'object' : item.oneOf || item.anyOf ? 'one of' : 'any');
  const label =
    item.enum?.map((v) => JSON.stringify(v)).join(' | ') ??
    JSON.stringify(item.const) ??
    [type].flat().join(' | ');
  const info = (
    <>
      <code className="font-semibold">{name}</code>{' '}
      <span className="ml-1 text-muted-foreground">
        {label}
        {model.items ? '[]' : ''}
      </span>
      {required && (
        <span className="ml-2 text-xs font-medium text-rose-700 dark:text-rose-300">Required</span>
      )}
    </>
  );
  return (
    <div className="py-2 text-sm leading-6 [overflow-wrap:anywhere]">
      {rows.length ? (
        <button
          type="button"
          className="cursor-pointer text-left hover:underline"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <span aria-hidden>{expanded ? '▾ ' : '▸ '}</span>
          {info}
        </button>
      ) : (
        info
      )}
      {(description || model.description) && <div>{description ?? model.description}</div>}
      <div className="text-muted-foreground">
        {(
          [
            'default',
            'minimum',
            'maximum',
            'minLength',
            'maxLength',
            'minItems',
            'maxItems',
            'pattern',
          ] as const
        )
          .filter((key) => model[key] !== undefined)
          .map((key) => key + ' ' + JSON.stringify(model[key]))
          .join(' · ')}
      </div>
      {expanded && (
        <div className="mt-1 border-l pl-3">
          {rows.map((row) => (
            <Field key={row.name} spec={spec} {...row} />
          ))}
        </div>
      )}
    </div>
  );
}

function Payload({ spec, body }: { spec: Spec; body: Content }) {
  return (
    <>
      {Object.entries(body.content ?? {}).map(([mime, { schema, example }]) => {
        const rows = fields(spec, schema);
        return (
          <div key={mime}>
            <code className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{mime}</code>
            {example !== undefined && (
              <pre className="my-3 overflow-auto rounded-md text-sm">
                <Code className="language-json">{JSON.stringify(example, null, 2)}</Code>
              </pre>
            )}
            {rows.map((row) => (
              <Field key={row.name} spec={spec} {...row} />
            ))}
            {!rows.length && mime === 'application/json' && <code className="ml-2">{'{}'}</code>}
          </div>
        );
      })}
    </>
  );
}

function SectionHeading({ title, id }: { title: string; id: string }) {
  return <DocsHeading title={title} id={id} className="mt-8 mb-2 text-lg font-semibold" />;
}

export function Reference({ endpoint }: { endpoint: Endpoint }) {
  const { title, description, group, method, path, access } = endpoint;
  const { data, error } = useQuery({
    queryKey: ['openapi'],
    queryFn: async () => {
      const response = await fetch('/docs/openapi.json');
      if (!response.ok) throw new Error('Reference unavailable.');
      return response.json() as Promise<Spec>;
    },
    staleTime: Infinity,
  });
  const operation = data?.paths[path]?.[method.toLowerCase()];
  // Direct links can arrive before OpenAPI has loaded the section headings.
  useEffect(() => {
    if (operation && window.location.hash)
      document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [operation]);
  return (
    <article>
      <div className="mb-3 text-sm text-muted-foreground">
        <Link
          className="hover:underline"
          to="/docs/$"
          params={{ _splat: restSlug }}
          hash="reference"
        >
          REST API
        </Link>{' '}
        / {group}
      </div>
      <DocsHeading level={2} title={title} className="text-3xl font-semibold tracking-tight" />
      <div className="my-4 flex items-baseline gap-3 font-mono text-sm">
        <strong
          className={
            method === 'DELETE'
              ? 'text-rose-700 dark:text-rose-300'
              : method === 'GET'
                ? 'text-emerald-700 dark:text-emerald-300'
                : 'text-blue-700 dark:text-blue-300'
          }
        >
          {method}
        </strong>
        <code className="break-all">/v1{path === '/' ? '' : path}</code>
      </div>
      <p className="leading-7">{description}</p>
      <p className="mt-3 text-sm text-muted-foreground">
        {access === 'Public' ? 'No authentication required.' : access + ' access · Bearer token'}
      </p>
      {error || (data && !operation) ? (
        <p role="alert">
          Reference unavailable.{' '}
          <a className="underline" href="/docs/openapi.json">
            Open the API specification
          </a>
        </p>
      ) : !data || !operation ? (
        <p role="status">Loading reference…</p>
      ) : (
        <>
          {['path', 'query', 'header'].map((location) => {
            const params = operation.parameters?.filter((param) => param.in === location);
            return params?.length ? (
              <section key={location}>
                <SectionHeading
                  id={location}
                  title={
                    location === 'path'
                      ? 'Path parameters'
                      : location === 'query'
                        ? 'Query parameters'
                        : 'Headers'
                  }
                />
                {params.map((param) => (
                  <Field key={param.name} spec={data} value={param.schema} {...param} />
                ))}
              </section>
            ) : null;
          })}
          {operation.requestBody && (
            <>
              <SectionHeading id="request-body" title="Request body" />
              <Payload spec={data} body={operation.requestBody} />
            </>
          )}
          {Object.entries(operation.responses).map(([status, body]) => (
            <section key={status}>
              <SectionHeading
                id={status === 'default' ? 'errors' : 'response-' + status}
                title={status === 'default' ? 'Errors' : 'Response · ' + status}
              />
              {status === 'default' && <p className="mb-2 text-sm leading-6">{body.description}</p>}
              <Payload spec={data} body={body} />
            </section>
          ))}
        </>
      )}
    </article>
  );
}
