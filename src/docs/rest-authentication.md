## Personal tokens

Sign in and check the workspace name above the form. A token can only access that workspace, and your current permissions still apply.

## Create a token

1. Give the token a name you will recognize later, such as **Weekly export**.
2. Choose **Read** to fetch dashboards, run queries or export data. Choose **Edit** only if your script needs to make changes. Edit also allows deletion and sharing.
3. Choose the shortest lifetime that covers the job under **Expires**. For a weekly export you plan to run for a month, choose **30 days**.
4. Select **Create token** in the [personal tokens form](#personal-tokens).

![The Northwind workspace form with Weekly export, Read access and a 30-day expiry](./images/create.png)

## Save the secret

Copy the entire value that starts with `yr_pat_`. Save it in your backend's secret manager, then select **Done**. You cannot reveal the secret again. If you close the page before saving it, revoke the token and create a replacement.

![A sample one-time secret and the Done button](./images/secret.png)

## Revoke a token

Find the token by name under [Personal tokens](#personal-tokens) and select **Revoke**. The token stops working for new requests immediately.

![Weekly export in the token list with its expiry date and Revoke button](./images/revoke.png)

If a token leaks, revoke it immediately. For a planned rotation, create a replacement, update your script and test it before revoking the old token.

## Delegated OAuth

Use OAuth when your app acts for other people. For example, a reporting service can let each customer connect their own workspace and schedule exports. Each customer chooses what to allow and can disconnect later without sharing a personal token. For a script you run yourself, a [personal token](#personal-tokens) is simpler.

1. **Register the app.** Give the operator your exact callback URL. Each integration needs its own client ID. Read `GET` `/v1` and check that `issuer` and `resource` match the instance you trust. Use the issuer's OpenID configuration to find the authorization, token and revocation endpoints.
2. **Ask for access.** Generate a random `state` and PKCE verifier for each attempt. Store them with the instance and callback URL in the backend session. Redirect the customer with `response_type=code`, `client_id`, `redirect_uri`, `state`, `code_challenge_method=S256` and the base64url-encoded SHA-256 challenge as `code_challenge`. Set `scope` to the space-separated `read` or `edit` scopes from `/v1`. Add `offline_access` for scheduled jobs. If supported, set `resource` to the advertised API audience.
3. **Exchange the code.** Ask for consent for one workspace and explain the [permissions](/docs/integrations/rest#quickstart). Verify `state` on return. Send a form-encoded `POST` to the token endpoint with `grant_type=authorization_code`, `code`, `redirect_uri`, `client_id` and `code_verifier`. Authenticate confidential clients on the server using the registered method.
4. **Run the export.** Encrypt tokens separately for each customer. Send the access token as `Authorization: Bearer <token>`. Before `expires_in` elapses, send a `POST` to the token endpoint with `grant_type=refresh_token`, `refresh_token` and client authentication. Refresh once at a time and replace rotated tokens together. Ask for consent again after `invalid_grant` or repeated `401` responses. For `403`, check permissions and scopes.
5. **Disconnect.** Stop the customer's scheduled exports, revoke their refresh and access tokens at the provider and delete your stored credentials. Signed tokens may remain usable until expiry.
