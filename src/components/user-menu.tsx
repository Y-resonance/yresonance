import { useContext, useState } from 'react';
import { McpUrl } from '#/platform/ui';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '#/components/ui/dialog';
import { Button } from '#/components/ui/button';
import { PlugIcon, LogOutIcon, SettingsIcon } from 'lucide-react';
import { browserAnalytics } from '#/analytics/browser';
import { Avatar, AvatarFallback, AvatarImage } from '#/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu';
import { useAuth, useAuthActions } from '#/platform/index.ui';

/** Account menu of the signed-in user. The same for every auth provider. */
export function UserMenu() {
  const endpoint = useContext(McpUrl);
  const [open, setOpen] = useState(false);
  const [copy, setCopy] = useState('Copy');
  const { user, orgId } = useAuth();
  const { signOut, manageAccount } = useAuthActions();
  const name = user?.name || user?.email;
  const initials =
    name
      ?.split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '?';

  function run(action: 'manage_account' | 'sign_out', operation: () => void) {
    browserAnalytics()?.capture('account_menu_action', { action });
    operation();
  }

  return (
    <>
      {' '}
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="Account"
          className="rounded-full outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Avatar>
            <AvatarImage src={user?.imageUrl ?? undefined} alt="" />
            <AvatarFallback>{initials}</AvatarFallback>
          </Avatar>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <div className="px-1.5 py-1">
            {user?.name ? <p className="truncate text-sm font-medium">{user.name}</p> : null}
            {user?.email ? (
              <p className="truncate text-xs text-muted-foreground">{user.email}</p>
            ) : null}
          </div>
          {manageAccount ? (
            <DropdownMenuItem onClick={() => run('manage_account', manageAccount)}>
              <SettingsIcon />
              Manage account
            </DropdownMenuItem>
          ) : null}
          {endpoint && (
            <DropdownMenuItem
              onClick={() => {
                setCopy('Copy');
                setOpen(true);
              }}
            >
              <PlugIcon />
              Connect via MCP
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => run('sign_out', signOut)}>
            <LogOutIcon />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {endpoint && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="max-h-[90vh] overflow-auto">
            <DialogTitle>Connect via MCP</DialogTitle>
            <DialogDescription>
              Current workspace: {orgId}. Choose the same workspace when signing in to your AI
              client.
            </DialogDescription>
            <div className="flex items-center gap-2">
              <input
                aria-label="MCP endpoint"
                className="min-w-0 flex-1 select-all font-mono text-sm"
                value={endpoint}
                readOnly
                onFocus={(event) => event.target.select()}
              />
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(endpoint);
                    setCopy('Copied');
                  } catch {
                    setCopy('Copy manually');
                  }
                }}
              >
                {copy}
              </Button>
            </div>
            <div className="space-y-2 text-sm">
              <p>
                <strong>Claude</strong> Add a custom connector in Settings → Connectors.
              </p>
              <p>
                <strong>ChatGPT</strong> Enable developer mode in Apps, then create an OAuth app.
              </p>
              <p>
                <strong>Codex</strong> Follow the{' '}
                <a className="underline" href="/docs/integrations/mcp">
                  CLI setup instructions
                </a>{' '}
                to register the server and sign in with the right scopes.
              </p>
              <p>
                <strong>Cursor</strong> Add a remote server in MCP settings using the endpoint as
                its URL.
              </p>
            </div>
            <p className="text-sm">
              Read-only lets the client inspect and query. Read/write also allows edits, sharing and
              deletion within your permissions. Check the scopes before approving.
            </p>
            <a className="text-sm underline" href="/docs/integrations/mcp">
              Setup and troubleshooting
            </a>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
