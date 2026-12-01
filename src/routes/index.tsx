import { createFileRoute } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { AppShell } from '#/components/app-shell';
import { SignInRedirect } from '#/components/auth-actions';
import { SignedIn, SignedOut } from '#/components/auth-gate';
import { LandingPage } from '#/components/landing-page';
import { LoadingState } from '#/components/request-state';
import { SiteFooter } from '#/components/site-footer';
import { appName } from '#/lib/app-name';
import { pageTitle } from '#/lib/page-title';
import { landingFaqs, publicPageHead } from '#/lib/seo';
import { useAuthCapabilities } from '#/platform/index.ui';

const DashboardIndex = lazy(() => import('#/components/dashboard-index'));

// Search metadata for yresonance.com. A renamed build is another product, so it only gets a title.
const landingHead = () => ({
  ...publicPageHead('/'),
  scripts: [
    {
      type: 'application/ld+json',
      children: JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: landingFaqs.map(({ question, answer }) => ({
          '@type': 'Question',
          name: question,
          acceptedAnswer: { '@type': 'Answer', text: answer },
        })),
      }),
    },
  ],
});

export const Route = createFileRoute('/')({
  component: Home,
  head: () =>
    appName === 'yresonance' ? landingHead() : { meta: [{ title: pageTitle('Dashboards') }] },
});

function Home() {
  const { landing } = useAuthCapabilities();
  return (
    <AppShell requireWorkspace>
      <SignedOut>
        {landing ? (
          <>
            <LandingPage />
            <SiteFooter />
          </>
        ) : (
          // Reached by navigating inside the app, where no page request triggers the login.
          <SignInRedirect />
        )}
      </SignedOut>
      <SignedIn>
        <Suspense fallback={<LoadingState />}>
          <DashboardIndex />
        </Suspense>
      </SignedIn>
    </AppShell>
  );
}
