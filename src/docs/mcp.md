## Connect your client

Open **Account → Connect via MCP** and copy the endpoint. If the menu item is missing, ask your administrator whether remote MCP is enabled.

- **Claude**. In Settings → Connectors, add a custom connector. Paste the URL, choose OAuth and select the registration method supported by your administrator.
- **ChatGPT**. Enable developer mode in Apps settings, create an app with the endpoint and choose OAuth. Your plan and workspace policy determine whether you can install apps or run write actions.
- **Codex**. Run `codex mcp add yresonance --url https://your-host/mcp` with your endpoint. For a registered client, append `--oauth-client-id YOUR_CLIENT_ID`. Use `codex mcp login yresonance --scopes yresonance:read` for read-only access. Use `--scopes yresonance:read,yresonance:write` for edits and include `user:org:read` for Clerk. Ask your admin about custom scope names.
- **Cursor**. In MCP settings, add a server under `mcpServers` with the copied URL as its `url`. Enable it and sign in.

Complete sign-in in your browser. Select one workspace. If you grant several Clerk organizations, the default organization applies. Changing workspaces in the app leaves the connection unchanged. Reconnect to switch.

## Choose access

**Read-only** can inspect dashboards, query widgets and preview results. **Read/write** adds changes within your existing permissions, including deletion, sharing and datasource management. Your client controls confirmation. Check the consent screen before approving. If your client lacks a scope selector, ask for a read-only OAuth client. Hiding tools in your client alone does not restrict a token.

## Try a prompt

- List my dashboards and summarize the widgets on the first page of Weekly Sales.
- Query the revenue scorecard and explain its formula.
- Duplicate Weekly Sales as December Review, then add a page called Notes.

## Troubleshooting

If registration fails, ask your administrator to register your client's exact redirect URI. Hosted clients need a publicly reachable HTTPS endpoint. A sign-in loop can indicate a missing audience, expired token or revoked membership. Reconnect after permission changes. If Clerk rejects a scope with `invalid_scope`, check the OAuth application’s allowed scopes. Advertising a scope only makes it discoverable. If tools are missing, check granted scopes and refresh the tool list. Connect BigQuery in the app first. Exports, undo and redo stay in the browser. If a widget is locked, wait for the editor to finish before restoring a version.
