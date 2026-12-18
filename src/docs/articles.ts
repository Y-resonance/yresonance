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
