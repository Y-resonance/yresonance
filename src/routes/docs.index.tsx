import { createFileRoute, Link } from '@tanstack/react-router';
import { articles } from 'virtual:docs-navigation';

export const Route = createFileRoute('/docs/')({ component: Overview });

function Overview() {
  return (
    <>
      <h2 className="text-3xl font-semibold tracking-tight">Dashboards</h2>
      {articles.map(({ slug, title, description }) => (
        <section key={slug} className="mt-8">
          <h3 className="text-xl font-semibold">
            <Link className="hover:underline" to="/docs/$" params={{ _splat: slug }}>
              {title}
            </Link>
          </h3>
          <p className="mt-1 text-muted-foreground">{description}</p>
        </section>
      ))}
    </>
  );
}
