import { createFileRoute } from '@tanstack/react-router';
import { guideFor } from '#/docs/article';
import { pageTitle } from '#/lib/page-title';

export const Route = createFileRoute('/docs/$')({
  loader: async ({ params }) => {
    const articles = await import('#/docs/article');
    const guide = articles.guideFor(params._splat);
    await guide.Content.preload?.();
    return { title: guide.title, description: guide.description };
  },
  head: ({ loaderData }) => ({
    meta: loaderData
      ? [
          { title: pageTitle(loaderData.title) },
          { name: 'description', content: loaderData.description },
        ]
      : [],
  }),
  component: Article,
});

function Article() {
  const { _splat } = Route.useParams();
  const guide = guideFor(_splat);
  return <guide.Content />;
}
