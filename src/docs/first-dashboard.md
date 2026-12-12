## Connect your data

Sign in with an account that can edit dashboards. If your workspace already has a datasource, skip to the next step.

1. Open **Datasources** and select **New datasource**.
2. Choose a provider that accepts uploads, such as **DuckDB**, and select a CSV or Parquet file. For this example, use a report with a date column and a numeric column such as impressions.
3. Select **Upload and connect**. Check that the datasource shows the fields you expect.

## Create a dashboard

Open **Dashboards**, select **New dashboard**, and name it **Weekly report**. Select **Create** to open the editor.

## Add a scorecard

1. Select **Add widget** and choose **Scorecard**.
2. Select your datasource and use **Impressions** as the metric. Choose the sum to count impressions across rows.
3. Select **Add widget** again and choose **Date control**.
4. In the date control settings, set **Default range** to a week covered by your file. This is the period viewers will see when they open the report.
5. Compare the scorecard with the total for that week in your source data.

If the total looks wrong, check the date range and any active filters before changing the metric.

## Share a read-only report

Select **Share** and choose **Create unlisted link**. Anyone with the link can view the published pages. Open it in a private browser window to check what a client will see before sending it.

To stop access through that link, open **Share** again and select **Revoke unlisted link**.
