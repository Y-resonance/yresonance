import { createFileRoute, Link, notFound } from '@tanstack/react-router';
import Markdown from 'react-markdown';
import { articles } from '#/docs/articles';
import { pageTitle } from '#/lib/page-title';

export const Route = createFileRoute('/docs/$')({
  loader: ({ params }) => {
    const article = articles.find((item) => item.slug === params._splat);
    if (!article) throw notFound();
    return article;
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
  const { title, description, sections, slug } = Route.useLoaderData();
  return (
    <article className="leading-7 [&_a]:underline-offset-4 [&_img]:rounded-md [&_li]:mt-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:mt-4 [&_p_a]:underline [&_ul]:list-disc [&_ul]:pl-6">
      <h2 className="text-3xl font-semibold tracking-tight">{title}</h2>
      <p className="text-lg text-muted-foreground">{description}</p>
      {sections.map(({ heading, id, body }) => (
        <section key={id} className="mt-9">
          <h3 id={id} className="mb-4 scroll-mt-5 text-xl font-semibold tracking-tight">
            <Link to="/docs/$" params={{ _splat: slug }} hash={id} className="hover:underline">
              {heading}
            </Link>
          </h3>
          <Markdown>{body}</Markdown>
        </section>
      ))}
    </article>
  );
}
