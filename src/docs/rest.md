## Quickstart

Start with [Authentication](/docs/integrations/rest/authentication) to create a personal token or set up OAuth. If you run the instance, see [REST deployment](/docs/integrations/rest/deployment).

Set `BASE` to your instance's HTTPS origin, for example `https://reports.example.org`. Load `TOKEN` from your secret manager.

```sh
# Check which sign-in methods and permissions this instance supports.
curl -fsS "$BASE/v1"

# List the dashboards your token can access.
curl -fsS -H "Authorization: Bearer $TOKEN" "$BASE/v1/dashboards"
```

`GET` `/v1` is public. It tells you whether personal tokens and OAuth are enabled. For OAuth, it lists the token issuer, the API audience (`resource`) and the scopes to request for read or edit access. A `404` here means REST is disabled.

- **Read** lets you list dashboards and data sources, run queries and export reports.
- **Edit** also lets you create, change, share, restore and delete dashboards and manage data sources and metrics.

Your workspace role, grants and provider permissions still apply.

## Reference

Choose an endpoint to see its parameters, permissions and examples, or download the [OpenAPI 3.1 contract](/docs/openapi.json). Send a JSON object to each named operation, including `{}` when there are no arguments. Successful responses wrap the result in `data` except for binary downloads and upload acknowledgements.

## Build a report

```sh
# Run in Bash with curl 7.82+ and jq. Use an edit token and a DuckDB file provider.
# Set a unique RUN_ID for each new report. Retry only the failed step.
set -euo pipefail
: "${BASE:?Set BASE}" "${TOKEN:?Set TOKEN}" "${RUN_ID:?Set RUN_ID}"
auth="Authorization: Bearer $TOKEN"
ops="$BASE/v1/operations"
dashboards="$BASE/v1/dashboards"

# Prepare a two-row CSV and reserve an upload URL for its exact byte count.
csv=$'day,revenue\n2026-01-01,32\n2026-01-02,19\n'
upload=$(curl -fsS -H "$auth" "$ops/prepareDatasourceUpload" \
  --json "{\"fileName\":\"sales.csv\",\"format\":\"csv\",\"fileSize\":${#csv}}" |
  jq -e '.data')

# Send the bytes to the same instance. curl supplies Content-Length.
path=$(jq -er '.uploadUrl' <<<"$upload")
case "$path" in
  /v1/uploads/*) ;;
  "$BASE"/*) path=${path#"$BASE"} ;;
  *) echo "Unexpected upload URL" >&2; exit 1 ;;
esac
curl -fsS -H "$auth" -X PUT --data-binary "$csv" "$BASE$path" -o /dev/null

# Register the file and look up its field IDs.
source=$(jq --arg name "Sales $RUN_ID" '{
  name: $name, location: {kind: "object", key, format: "csv"}, cleanupToken
}' <<<"$upload" | curl -fsS -H "$auth" "$ops/registerDatasource" --json @- |
  jq -er '.data.id')
fields=$(jq -n --arg id "$source" '{dataSourceId: $id}' |
  curl -fsS -H "$auth" "$ops/describeDatasource" --json @- | jq -e '.data.fields')

# Build a scorecard that sums both rows. The expected total is 51.
report=$(jq --arg source "$source" '
  def field($name): .[] | select(.columnName == $name) | .id;
  {
    version: 1, name: "Weekly sales",
    defaultDateRange: {
      startDate: {fixed: "2026-01-01"}, endDate: {fixed: "2026-01-02"}
    },
    pages: [{id: "main", name: "Overview", widgets: [{
      id: "sales", layout: {x: 0, y: 0, width: 4, height: 3},
      definition: {
        type: "scorecard", title: "Revenue", dataSourceId: $source,
        dateRangeFieldId: field("day"),
        metric: {
          source: {kind: "field", fieldId: field("revenue"), aggregation: "sum"},
          dataType: "currency"
        }
      }
    }]}]
  }' <<<"$fields")

# Validate first, then let the server assign a dashboard ID.
curl -fsS -H "$auth" "$dashboards/validate" --json "$report" -o /dev/null
saved=$(curl -fsS -H "$auth" \
  "$dashboards" --json "$report" | jq -e '.data')
url="$dashboards/$(jq -er '.id' <<<"$saved")"

# Read the current widget and change only its title.
edited=$(curl -fsS -H "$auth" "$url" | jq '
  .data | .definition.pages[0].widgets[0] as $widget |
  {dashboardId: .id, widgetId: $widget.id, baseRevision: $widget.revision,
   definition: ($widget.definition + {title: "Total revenue"})}
' | curl -fsS -H "$auth" "$ops/updateWidget" --json @- | jq -e '.data')

# Rename the full report only if nobody has edited it since the last step.
# Keep the JSON quotes around the revision. Print the finished dashboard URL.
revision=$(jq -c '.revision' <<<"$edited")
jq '.definition | .name = "Sales"' <<<"$edited" |
  curl -fsS -H "$auth" -X PUT "$url" -H "If-Match: $revision" \
    --json @- | jq -er '.data.url'
```

## Choose a dashboard ID

Use `POST /v1/dashboards` for a new dashboard with a generated ID. For a recurring report, choose a stable ID in your workspace and send the same definition to `PUT /v1/dashboards/campaign-123-weekly`.

```sh
curl -fsS -H "Authorization: Bearer $TOKEN" -X PUT \
  "$BASE/v1/dashboards/campaign-123-weekly" \
  --json '{"version":1,"name":"Weekly campaign"}'
```

Choose 1–128 ASCII letters, digits, hyphens or underscores. Start with a letter or digit. The prefix `dash_` is reserved for generated IDs. Use your chosen ID in API paths and as `dashboardId` in builder operations. Open `data.url` in the browser.

The first PUT returns `201`. If the ID already exists, PUT without a revision returns `428` and leaves the dashboard unchanged. After a timeout, GET the same URL to check whether creation succeeded.

## Advanced retries and concurrency

To replace an existing dashboard, GET it, apply your changes to the current definition and send the quoted `ETag` in `If-Match` with PUT. If someone edited it in the meantime, the server returns `409`. Reload and reconcile your changes. The header is optional for DELETE, duplication and targeted edits.

If your client retries requests automatically, you can send an optional `Idempotency-Key` when creating, duplicating or replacing a dashboard. For example, if a POST succeeds but the connection drops, retrying with the same key returns the original result. Without a key, a second POST creates another dashboard.

- Generate a new key of 1–200 characters for each action, for example a UUID.
- Retry with the same credentials, method, URL, body, revision and key. Changing the request while reusing the key returns `409`.
- On `423`, wait for the other editor. Back off on `429` or `503`. Check the current state before retrying writes without a key.

## Request limits

- JSON bodies can be up to 1 MiB. A validation error returns `400` with `error.code`, `error.message` and, when available, `error.issues`.
- For dashboard lists, pass `nextCursor` as the next request's `cursor`. Set `limit` to 1–100 items per page (default 50). Object and provider lists have their own cursors. Query pages start at zero.
- Send `Content-Length` for uploads. CSV and Parquet files can be up to 100 MB. Images can be up to 20 MB or the lower limit set by the operator.

## Data providers

Use `listDatasourceProviders` to see which providers are available. For Google, connect your account in the app first. Then use `listDatasourceConnections` and `browseDatasource` with your own connection.
