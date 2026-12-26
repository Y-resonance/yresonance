## Personal tokens

Use a personal token for a script you run yourself. For an app that connects other people's workspaces, use [delegated OAuth](#delegated-oauth).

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

## Test access

Set `BASE` to your instance's HTTPS origin and load `TOKEN` from your secret manager. Run this command from the environment where your script runs.

```sh
curl -fsS -H "Authorization: Bearer $TOKEN" "$BASE/v1/dashboards?limit=1"
```

A successful response contains `data.items`. An empty list means the request worked, but there are no visible dashboards. Continue with the [REST quickstart](/docs/integrations/rest#quickstart).

## Revoke a token

Find the token by name under [Personal tokens](#personal-tokens) and select **Revoke**. The token stops working for new requests immediately.

![Weekly export in the token list with its expiry date and Revoke button](./images/revoke.png)

If a token leaks, revoke it immediately. For a planned rotation, create a replacement, update your script and test it before revoking the old token.

## Delegated OAuth

Ask the operator to register your application and exact callback URI. Keep a separate client per integration. No dynamic registration. Read GET /v1 and verify the returned issuer and resource against your trusted instance configuration. Discover authorization, token and revocation endpoints via the issuer's OpenID configuration.

1. Generate a random state and PKCE verifier per attempt. Store them with the instance and redirect URI in the backend session. Redirect to the authorization endpoint with response_type=code, client_id, redirect_uri, state, code_challenge_method=S256 and the base64url SHA-256 challenge. Request the space-separated read or edit scopes from discovery plus offline_access. Include resource equal to the advertised /v1 audience when supported.
2. Require consent for one workspace. Explain that edit includes deletion, sharing, restore and datasource and metric changes. Validate state, then exchange the code once at the token endpoint using form fields grant_type=authorization_code, code, redirect_uri, client_id and code_verifier. Authenticate confidential clients with the provider's registered method. Never ship a client secret to a browser.
3. Keep access and refresh tokens encrypted per customer. Use the access token as Bearer. Before expires_in elapses, POST grant_type=refresh_token and refresh_token with client authentication. Serialize refresh and atomically replace rotated tokens. On invalid_grant or persistent 401 require fresh consent. A 403 requires permissions or scopes.
4. To disconnect, stop jobs, revoke refresh and access tokens at the provider, then erase local credentials. Users can also revoke consent at the provider. Signed JWTs may remain usable until expiry. OIDC introspection and Clerk membership checks cache up to 30 seconds. Removing a client from deployment configuration blocks that client after rollout.
