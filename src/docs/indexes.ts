import { endpoints } from './endpoints.ts';
import { articles, sections } from './articles.ts';

// Keep the navigation small and the search text out of the initial page payload.
export function buildIndexes(read: (file: string) => string) {
  const guides = articles.map((article) => ({
    ...article,
    sections: sections(read(article.file)),
  }));
  const navigation = guides.map(({ slug, title, description, sections }) => ({
    slug,
    title,
    description,
    sections: sections.map(({ heading, id }) => ({ heading, id })),
  }));
  const search = guides.flatMap(({ slug, title, description, sections }) => [
    { slug, name: title, hash: '', context: '', text: (title + ' ' + description).toLowerCase() },
    ...sections.map(({ heading, id, body }) => ({
      slug,
      name: heading,
      hash: id,
      context: title,
      text: (heading + ' ' + body)
        .replaceAll('**', '')
        .replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1')
        .replace(/\s+/g, ' ')
        .toLowerCase(),
    })),
  ]);
  search.push(
    ...endpoints.map(({ slug, title, group, method, path, id, description }) => ({
      slug,
      name: title,
      hash: '',
      context: 'REST API · ' + group,
      text: [title, method, '/v1' + path, id, description].join(' ').toLowerCase(),
    })),
  );
  return { navigation, search };
}
