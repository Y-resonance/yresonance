import { createFileRoute } from '@tanstack/react-router';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import { RootProvider } from 'fumadocs-ui/provider/tanstack';
import Markdown from 'react-markdown';
import { ThemeToggle } from '#/components/theme-toggle';
import docsCss from '#/docs/docs.css?url';
import { guide } from '#/docs/guide';
import { appName } from '#/lib/app-name';
import { pageTitle } from '#/lib/page-title';

export const Route = createFileRoute('/docs')({
  head: () => ({
    meta: [{ title: pageTitle(guide.title) }, { name: 'description', content: guide.description }],
    links: [{ rel: 'stylesheet', href: docsCss }],
  }),
  component: Documentation,
});

function Documentation() {
  return (
    <RootProvider theme={{ enabled: false }} search={{ links: [[guide.title, guide.url]] }}>
      <DocsLayout
        nav={{ title: appName, url: '/' }}
        tree={{
          name: 'Documentation',
          children: [{ type: 'page', name: guide.title, url: guide.url }],
        }}
        slots={{ themeSwitch: ThemeToggle }}
      >
        <DocsPage full footer={{ enabled: false }}>
          <DocsTitle>{guide.title}</DocsTitle>
          <DocsDescription>{guide.description}</DocsDescription>
          <DocsBody>
            <Markdown>{guide.content}</Markdown>
          </DocsBody>
        </DocsPage>
      </DocsLayout>
    </RootProvider>
  );
}
