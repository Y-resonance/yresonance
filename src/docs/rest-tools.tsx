import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '#/platform/index.ui';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectItem,
  SelectContent,
} from '#/components/ui/select';
import { EndpointLinks } from './endpoint-links';
import type { manageTokens } from '#/rest/tokens.server';

type Tokens = Extract<Awaited<ReturnType<typeof manageTokens>>, { items: unknown }>;
async function command(body: Parameters<typeof manageTokens>[0]) {
  const response = await fetch('/api/personal-tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (response.status === 404 && body.action === 'list') return null;
  if (!response.ok) throw new Error('Could not manage tokens. Check your workspace and try again.');
  return response.json() as ReturnType<typeof manageTokens>;
}

function PersonalTokens({ session }: { session: string }) {
  const [edit, setEdit] = useState(false);
  const [days, setDays] = useState<30 | 90 | 365 | null>(30);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const list = useQuery({
    queryKey: ['personal-tokens', session],
    queryFn: async () => (await command({ action: 'list' })) as Tokens | null,
    retry: false,
    gcTime: 0,
  });
  async function submit(body: Parameters<typeof manageTokens>[0]) {
    setBusy(true);
    setError('');
    try {
      const result = await command(body);
      if (result?.secret) setSecret(result.secret);
      await list.refetch();
    } catch {
      setError('Token request failed. Check your workspace and try again.');
    } finally {
      setBusy(false);
    }
  }
  const data = list.data;
  if (data === null) return null;
  if (!data) return <p>{list.error?.message ?? 'Loading tokens…'}</p>;
  return (
    <div className="mt-4 text-sm ph-no-capture">
      <strong>Workspace · {data.workspace}</strong>
      <form
        className="mt-2 flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const name = String(new FormData(event.currentTarget).get('name')).trim();
          if (name)
            void submit({ action: 'create', workspaceId: data.workspaceId, name, edit, days });
        }}
      >
        <label className="grow">
          Token name
          <Input name="name" required maxLength={100} placeholder="Reporting service" />
        </label>
        <label>
          Access
          <Select
            value={edit ? 'Edit' : 'Read'}
            onValueChange={(value) => setEdit(value === 'Edit')}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {['Read', 'Edit'].map((value) => (
                <SelectItem key={value} value={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <label>
          Expires
          <Select<0 | 30 | 90 | 365>
            value={days ?? 0}
            items={{ 30: '30 days', 90: '90 days', 365: '1 year', 0: 'Never' }}
            onValueChange={(value) => setDays(value || null)}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {([30, 90, 365, 0] as const).map((value) => (
                <SelectItem key={value} value={value}>
                  {value === 0 ? 'Never' : value === 365 ? '1 year' : value + ' days'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <Button type="submit" disabled={busy || !!secret}>
          Create token
        </Button>
      </form>
      <p>
        {edit
          ? 'Edit includes deleting, sharing and restoring dashboards and managing datasources and metrics.'
          : 'Read includes querying and exporting accessible data.'}
      </p>
      {error && <p role="alert">{error}</p>}
      {secret && (
        <div className="my-3 ph-mask">
          <strong>Copy now. This secret is shown once.</strong>
          <code className="block select-all break-all">{secret}</code>
          <Button onClick={() => setSecret('')}>Done</Button>
        </div>
      )}
      {data.items.map((token) => (
        <div key={token.id} className="mt-4 flex items-center justify-between gap-3">
          <div className="min-w-0 break-words">
            <strong>{token.name}</strong> · {token.edit ? 'Edit' : 'Read'}
            <br />
            Last used {token.lastUsedAt
              ? new Date(token.lastUsedAt).toLocaleString()
              : 'never'} ·{' '}
            {token.expiresAt ? 'Expires ' + token.expiresAt.slice(0, 10) : 'No expiry'}
          </div>
          <Button
            variant="outline"
            disabled={busy || !!secret}
            onClick={() => void submit({ action: 'revoke', id: token.id })}
          >
            Revoke
          </Button>
        </div>
      ))}
    </div>
  );
}

export function RestTools({ id }: { id: string }) {
  const auth = useAuth();
  if (id === 'reference') return <EndpointLinks />;
  if (id !== 'personal-tokens') return null;
  const session = JSON.stringify([auth.sessionId, auth.userId, auth.orgId]);
  return auth.isSignedIn && auth.orgId ? (
    <PersonalTokens key={session} session={session} />
  ) : (
    <p>
      <a href="/">Sign in and select a workspace</a> to manage tokens.
    </p>
  );
}
