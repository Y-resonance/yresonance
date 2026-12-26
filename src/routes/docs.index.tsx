import { DocsHeading } from '#/docs/heading';
import { createFileRoute } from '@tanstack/react-router';
import { articles } from 'virtual:docs-navigation';

export const Route = createFileRoute('/docs/')({ component: Overview });

function Overview() {
  return (
    <>
      <DocsHeading level={2} title="Dashboards" className="text-3xl font-semibold tracking-tight" />
      {articles.map(({ slug, title, description }) => (
        <section key={slug} className="mt-8">
          <DocsHeading title={title} slug={slug} className="text-xl font-semibold" />
          <p className="mt-1 text-muted-foreground">{description}</p>
        </section>
      ))}
    </>
  );
}
