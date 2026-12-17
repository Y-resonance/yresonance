import firstDashboard from './first-dashboard.md?raw';
import scorecards from './scorecards.md?raw';

// Guides use plain level-two headings as section boundaries. The same IDs drive
// the rendered headings, navigation and search results.
function article(slug: string, title: string, description: string, markdown: string) {
  const sections = markdown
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
  return { slug, title, description, sections };
}

export const articles = [
  article(
    'dashboards/first-dashboard',
    'Your first dashboard',
    'Build a weekly impressions report and share it with a client.',
    firstDashboard,
  ),
  article(
    'dashboards/scorecards',
    'Scorecards',
    'Choose how to summarize a metric in a single number.',
    scorecards,
  ),
];

// Match phrases across bold control names and link labels in the guides.
function searchableText(body: string) {
  return body
    .replaceAll('**', '')
    .replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function searchDocs(query: string) {
  return articles.flatMap(({ slug, title, description, sections }) => {
    const results = [];
    if (
      !query ||
      title.toLowerCase().includes(query) ||
      description.toLowerCase().includes(query)
    ) {
      results.push({ kind: 'docs' as const, id: slug, name: title, slug, hash: '', context: '' });
    }
    if (query) {
      for (const { heading, id, body } of sections) {
        if (heading.toLowerCase().includes(query) || searchableText(body).includes(query)) {
          results.push({
            kind: 'docs' as const,
            id: slug + '#' + id,
            name: heading,
            slug,
            hash: id,
            context: title,
          });
        }
      }
    }
    return results;
  });
}
