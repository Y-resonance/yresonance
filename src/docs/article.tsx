import { lazyRouteComponent, notFound } from '@tanstack/react-router';
import { DocsHeading } from './heading';
import { Code } from './code';
import { endpoints } from './endpoints';
import Markdown from 'react-markdown';
import { articles, sections as parseSections } from './articles';

const images = import.meta.glob<string>('./images/*.png', {
  eager: true,
  import: 'default',
  query: '?format=webp&lossless',
});

function Article({
  title,
  description,
  slug,
  sections,
  Tools,
}: Omit<(typeof articles)[number], 'file'> & {
  sections: ReturnType<typeof parseSections>;
  Tools?: React.ComponentType<{ id: string }>;
}) {
  return (
    <article className="leading-7 [&_a]:underline-offset-4 [&_img]:rounded-md [&_li]:mt-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:mt-4 [&_p_a]:underline [&_ul]:list-disc [&_ul]:pl-6">
      <DocsHeading level={2} title={title} className="text-3xl font-semibold tracking-tight" />
      <p className="text-lg text-muted-foreground">{description}</p>
      {sections.map(({ heading, id, body }) => (
        <section key={id} className="mt-9">
          <DocsHeading
            title={heading}
            id={id}
            slug={slug}
            className="mb-4 text-xl font-semibold tracking-tight"
          />
          <Markdown
            components={{
              code: Code,
              img: ({ src, alt }) => {
                if (typeof src !== 'string' || !images[src]) return <img src={src} alt={alt} />;
                return (
                  <a
                    href={images[src]}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block cursor-zoom-in"
                  >
                    <img
                      className="w-full bg-[#f6f8fa] p-3"
                      src={images[src]}
                      alt={alt}
                      loading="lazy"
                    />
                  </a>
                );
              },
              pre: ({ children }) => (
                <pre className="my-4 overflow-auto rounded-md text-sm">{children}</pre>
              ),
            }}
          >
            {body}
          </Markdown>
          {Tools && <Tools id={id} />}
        </section>
      ))}
    </article>
  );
}

// Preload just the requested article. Only its metadata goes into router hydration data.
const files = import.meta.glob<string>('./*.md', { query: '?raw', import: 'default' });
const guides = articles.map(({ file, ...meta }) => ({
  ...meta,
  Content: lazyRouteComponent(async () => {
    const markdown = await files[`./${file}.md`]();
    const sections = parseSections(markdown);
    const Tools =
      file === 'rest' || file === 'rest-authentication'
        ? (await import('./rest-tools')).RestTools
        : undefined;
    return { default: () => <Article {...meta} sections={sections} Tools={Tools} /> };
  }),
}));

const reference = endpoints.map((endpoint) => ({
  ...endpoint,
  Content: lazyRouteComponent(async () => {
    const { Reference } = await import('./reference');
    return { default: () => <Reference endpoint={endpoint} /> };
  }),
}));

export function guideFor(slug: string | undefined) {
  const guide =
    guides.find((item) => item.slug === slug) ?? reference.find((item) => item.slug === slug);
  if (!guide) throw notFound();
  return guide;
}
