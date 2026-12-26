export const articles = [
  {
    slug: 'dashboards/first-dashboard',
    file: 'first-dashboard',
    title: 'Your first dashboard',
    description: 'Build a weekly impressions report and share it with a client.',
  },
  {
    slug: 'dashboards/scorecards',
    file: 'scorecards',
    title: 'Scorecards',
    description: 'Choose how to summarize a metric in a single number.',
  },
  {
    slug: 'integrations/mcp',
    file: 'mcp',
    title: 'Connect AI clients with MCP',
    description:
      'Use Claude, ChatGPT, Codex or Cursor with one workspace, even when your browser is closed.',
  },
  {
    slug: 'integrations/rest',
    file: 'rest',
    title: 'REST API',
    description: 'Build dashboards and query reports from your application.',
  },
  {
    slug: 'integrations/rest/authentication',
    file: 'rest-authentication',
    title: 'REST authentication',
    description: 'Create a personal token or connect an application with OAuth.',
  },
  {
    slug: 'integrations/rest/deployment',
    file: 'rest-deployment',
    title: 'REST deployment',
    description: 'Configure API access, OAuth clients and live membership checks.',
  },
];

// Plain level-two headings define the same sections for links, search and rendering.
export function sections(markdown: string) {
  return markdown
    .trim()
    .split(/^## /m)
    .slice(1)
    .map((section) => {
      const [heading, ...lines] = section.split('\n');
      return {
        heading,
        id: heading
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/-$/, ''),
        body: lines.join('\n').trim(),
      };
    });
}
