import { createFileRoute } from '@tanstack/react-router';
import { createSearchAPI } from 'fumadocs-core/search/server';
import { guide } from '#/docs/guide';

const search = createSearchAPI('simple', { indexes: [guide] });

export const Route = createFileRoute('/api/search')({
  server: { handlers: { GET: ({ request }) => search.GET(request) } },
});
