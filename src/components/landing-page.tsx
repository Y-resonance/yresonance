import { GetAccessButton, SignInAction } from '#/components/auth-actions';
import { useAuthCapabilities } from '#/platform/index.ui';
import { BrowserFrame } from '#/components/browser-frame';
import { ChartMarks } from '#/components/landing/chart-marks';
import { ReportPreview } from '#/components/landing/report-preview';
import { useState } from 'react';
import { BuildDemo } from '#/components/landing/build-demo';

import { useInView } from '#/components/landing/motion';
import { Button } from '#/components/ui/button';
import { cn } from '#/lib/utils';
import { landingFaqs } from '#/lib/seo';
import { ArrowRightIcon } from 'lucide-react';
import dashboard from '#/assets/landing/dashboard.png?format=webp&lossless';
import dashboardDark from '#/assets/landing/dashboard-dark.png?format=webp&lossless';
import dashboardBreakdown from '#/assets/landing/dashboard-breakdown.png?format=webp&lossless';
import dashboardBreakdownDark from '#/assets/landing/dashboard-breakdown-dark.png?format=webp&lossless';
import fieldMetadata from '#/assets/landing/field-metadata.png?format=webp&lossless';
import fieldMetadataDark from '#/assets/landing/field-metadata-dark.png?format=webp&lossless';

const screenshots = {
  dashboard: { light: dashboard, dark: dashboardDark },
  'dashboard-breakdown': { light: dashboardBreakdown, dark: dashboardBreakdownDark },
  'field-metadata': { light: fieldMetadata, dark: fieldMetadataDark },
};

// An illustration of what a widget compiles to. Tokens are pre-split so keywords can be tinted
// without a highlighter.
const sqlLines: Array<Array<{ text: string; keyword?: boolean }>> = [
  [{ text: 'SELECT', keyword: true }, { text: ' date,' }],
  [
    { text: '       ' },
    { text: 'SUM', keyword: true },
    { text: '(impressions) ' },
    { text: 'AS', keyword: true },
    { text: ' impressions,' },
  ],
  [
    { text: '       ' },
    { text: 'SUM', keyword: true },
    { text: '(clicks) / ' },
    { text: 'SUM', keyword: true },
    { text: '(impressions) ' },
    { text: 'AS', keyword: true },
    { text: ' ctr' },
  ],
  [{ text: 'FROM', keyword: true }, { text: ' campaign_delivery' }],
  [
    { text: 'WHERE', keyword: true },
    { text: ' date ' },
    { text: 'BETWEEN', keyword: true },
    { text: " '2026-01-01' " },
    { text: 'AND', keyword: true },
    { text: " '2026-03-31'" },
  ],
  [{ text: '  ' }, { text: 'AND', keyword: true }, { text: " market = 'DE'" }],
  [{ text: 'GROUP BY', keyword: true }, { text: ' date' }],
  [{ text: 'ORDER BY', keyword: true }, { text: ' date' }],
];

const backends = [
  { name: 'DuckDB', logo: '/analytics-backends/duckdb.svg' },
  { name: 'ClickHouse', logo: '/analytics-backends/clickhouse.svg' },
];

const facts = [
  {
    title: 'Share without seats',
    body: 'Send a link or grant a colleague access. Viewers get the stored widgets and controls and nothing else.',
  },
  {
    title: 'One filter set',
    body: 'A date range or filter applies to every widget that knows the field, across datasources.',
  },
  {
    title: 'Works on a phone',
    body: 'Clients open the same report on mobile. Nothing extra to build or maintain.',
  },
];

/**
 * Shows the screenshot that matches the active theme. The theme is a class on the document rather
 * than a media query, so CSS picks the variant the same way the header icons do and the server
 * needs no theme state. `bun run scripts/capture-landing.ts` writes the source PNGs;
 * vite-imagetools generates the lossless WebP assets from the imports above.
 *
 * Only the visible image is in the accessibility tree, and the hidden one is never fetched because
 * both load lazily.
 */
function Screenshot({
  name,
  alt,
  width,
  height,
  className,
}: {
  name: keyof typeof screenshots;
  alt: string;
  width: number;
  height: number;
  className?: string;
}) {
  const shared = { alt, width, height, loading: 'lazy', decoding: 'async' } as const;
  return (
    <>
      <img src={screenshots[name].light} className={cn('dark:hidden', className)} {...shared} />
      <img
        src={screenshots[name].dark}
        className={cn('hidden dark:block', className)}
        {...shared}
      />
    </>
  );
}

/** The compiled query writes itself line by line the first time it scrolls into view. */
function CompiledQuery() {
  const [ref, inView] = useInView<HTMLDivElement>({ threshold: 0.5, once: true });
  return (
    <div
      ref={ref}
      className="reveal-on-scroll overflow-x-auto rounded-xl border bg-card font-mono text-xs leading-6 shadow-sm sm:text-sm sm:leading-7"
    >
      <p className="border-b px-4 py-3 text-muted-foreground">
        ctr = <span className="text-foreground">SUM(clicks) / SUM(impressions)</span>
      </p>
      <pre className="px-4 py-3">
        {sqlLines.map((tokens, line) => (
          <span
            key={line}
            className={cn(
              'block transition-[opacity,transform] duration-500 ease-out motion-reduce:transition-none',
              !inView &&
                'translate-x-2 opacity-0 motion-reduce:translate-x-0 motion-reduce:opacity-100',
            )}
            style={{ transitionDelay: `${line * 110}ms` }}
          >
            {tokens.map((token, index) => (
              <span key={index} className={token.keyword ? 'text-primary' : undefined}>
                {token.text}
              </span>
            ))}
          </span>
        ))}
      </pre>
    </div>
  );
}

const section = 'mx-auto w-full max-w-7xl px-4 sm:px-6';
const sectionTitle = 'text-3xl font-semibold tracking-tight text-balance sm:text-5xl';
const sectionBody = 'mt-4 max-w-xl text-base leading-7 text-muted-foreground';

export function LandingPage() {
  const { signUp: mode } = useAuthCapabilities();
  const [showDemo, setShowDemo] = useState(true);
  return (
    <main className="overflow-x-clip">
      <section className={cn(section, 'relative z-10 pb-16 text-center')}>
        <div className="relative pt-20 lg:pt-16">
          <ChartMarks />
          <h1 className="mx-auto w-fit text-[clamp(min(8.9vw,2.4rem),6.5vw,5.75rem)] leading-[.99] font-semibold tracking-[-.065em]">
            Client dashboards.
            <br />
            Built with your agent.
          </h1>
          <p className="mx-auto mt-6 max-w-[32rem] text-base leading-snug text-muted-foreground text-balance sm:text-xl">
            Turn a CSV, Parquet file or ClickHouse table into a report. Fine-tune the charts and
            share a link.
          </p>
          <div className="relative z-20 mx-auto mt-8 flex w-fit flex-wrap items-center justify-center gap-3">
            <GetAccessButton className="group h-11 px-5 text-sm">
              <ArrowRightIcon
                data-icon="inline-end"
                className="transition-transform group-hover:translate-x-0.5"
              />
            </GetAccessButton>
            <SignInAction>
              <Button variant="outline" className="h-11 px-5 text-sm">
                Sign in
              </Button>
            </SignInAction>
          </div>

          {mode === 'waitlist' && (
            <p className="mx-auto mt-4 max-w-md text-sm text-muted-foreground">
              Access is by invitation. Join the waitlist and we'll email you when you're invited.
            </p>
          )}
        </div>
        <div
          className="relative z-20 mx-auto mt-10 flex w-fit justify-center gap-1"
          role="group"
          aria-label="Dashboard preview"
        >
          <Button
            size="sm"
            variant={showDemo ? 'secondary' : 'ghost'}
            aria-pressed={showDemo}
            onClick={() => setShowDemo(true)}
          >
            Agent walkthrough
          </Button>
          <Button
            size="sm"
            variant={!showDemo ? 'secondary' : 'ghost'}
            aria-pressed={!showDemo}
            onClick={() => setShowDemo(false)}
          >
            Explore report
          </Button>
        </div>
        <div data-chart-stage className="mx-auto mt-4 xl:max-w-[80vw]">
          {showDemo ? (
            <div className="perspective-[2000px]">
              <BrowserFrame
                className="hero-tilt shadow-2xl shadow-primary/15"
                url="yresonance.com/dashboards/q1-delivery"
              >
                <BuildDemo />
              </BrowserFrame>
            </div>
          ) : (
            <ReportPreview />
          )}
        </div>
      </section>

      <section id="agent-tools" className="py-20 sm:py-28">
        <div className={cn(section, 'reveal-on-scroll')}>
          <h2 className={cn(sectionTitle, 'w-fit')}>Every click is also a tool</h2>
          <p className={sectionBody}>
            The editor and your agent share one set of actions. Whatever ChatGPT or Chrome drafts,
            you can inspect and change by hand.
          </p>
        </div>
      </section>

      <section id="reports" className={cn(section, 'py-20 sm:py-28')}>
        <div className="reveal-on-scroll">
          <h2 className={cn(sectionTitle, 'w-fit')}>Every breakdown the report needs</h2>
          <p className={sectionBody}>
            Trends, grouped bars, share of spend and a pivot table with totals. One date range and
            one filter set drive all of them.
          </p>
        </div>
        <div
          data-chart-floor
          className="zoom-on-scroll mt-20 origin-top overflow-hidden rounded-xl border shadow-xl lg:mt-36"
        >
          <Screenshot
            name="dashboard"
            alt="A yresonance dashboard with a date range and two filter controls, impressions, clicks, media spend and click-through rate against the previous period, a chart pairing impressions with click-through rate, a gauge for media spend against plan and a written note."
            width={2880}
            height={1632}
            className="h-auto w-full"
          />
          {/* Continues the dashboard above, so the two captures read as one long report. */}
          <Screenshot
            name="dashboard-breakdown"
            alt="Impressions by campaign and ad format as grouped bars, spend share by platform as a pie chart, and a pivot table of impressions and media spend per campaign and platform ending in a grand total row."
            width={2880}
            height={1792}
            className="h-auto w-full"
          />
        </div>
      </section>

      <section
        className={cn(section, 'grid items-center gap-12 py-20 sm:py-28 lg:grid-cols-[2fr_3fr]')}
      >
        <div className="reveal-on-scroll">
          <h2 className={sectionTitle}>Queries stay readable</h2>
          <p className={sectionBody}>
            Widgets compile to SQL over CSV, Parquet or ClickHouse data. Inspect the formulas and
            choose how long query results stay cached.
          </p>
          <ul className="relative z-20 mx-auto mt-8 flex w-fit flex-wrap items-center gap-x-6 gap-y-3 text-sm text-muted-foreground">
            <li>Runs on</li>
            {backends.map((backend) => (
              <li key={backend.name} className="flex items-center gap-2 text-foreground">
                <img src={backend.logo} alt="" width={20} height={20} className="size-5" />
                {backend.name}
              </li>
            ))}
          </ul>
        </div>
        <CompiledQuery />
      </section>

      <section className={cn(section, 'py-20 sm:py-28')}>
        <div className="reveal-on-scroll">
          <h2 className={sectionTitle}>Field metadata stays yours</h2>
          <p className={sectionBody}>
            Register a file that already exists, then correct only the labels, roles and types that
            matter. Every dashboard built on that source follows.
          </p>
        </div>
        <BrowserFrame
          url="yresonance.com/datasources/campaign-delivery"
          className="zoom-on-scroll mt-12 shadow-xl"
        >
          <Screenshot
            name="field-metadata"
            alt="The yresonance datasource screen listing each column of a registered file with its label, source, role, type and description, ending with a calculated field."
            width={2880}
            height={1960}
            className="h-auto max-h-[36rem] w-full object-cover object-top"
          />
        </BrowserFrame>
      </section>

      <section className={cn(section, 'grid gap-10 py-20 sm:grid-cols-3 sm:py-28')}>
        {facts.map((fact) => (
          <div key={fact.title} className="reveal-on-scroll">
            <h2 className="text-xl font-semibold tracking-tight">{fact.title}</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">{fact.body}</p>
          </div>
        ))}
      </section>

      <section className={cn(section, 'py-20 sm:py-28')} aria-labelledby="faq-title">
        <h2 id="faq-title" className={sectionTitle}>
          Frequently asked questions
        </h2>
        <div className="mt-10 max-w-3xl">
          {landingFaqs.map(({ question, answer }) => (
            <details key={question} className="py-3">
              <summary className="cursor-pointer text-lg font-semibold">{question}</summary>
              <p className="mt-2 leading-7 text-muted-foreground">{answer}</p>
            </details>
          ))}
        </div>
      </section>

      <section className={cn(section, 'relative isolate py-28 text-center sm:py-40')}>
        <div className="reveal-on-scroll">
          <h2 className={cn(sectionTitle, 'mx-auto max-w-3xl')}>
            {mode === 'waitlist'
              ? 'Get early access to yresonance.'
              : 'Point yresonance at a file you already have and see the first dashboard.'}
          </h2>
          <div className="mt-9">
            <GetAccessButton className="group h-11 px-5 text-sm">
              <ArrowRightIcon
                data-icon="inline-end"
                className="transition-transform group-hover:translate-x-0.5"
              />
            </GetAccessButton>
          </div>
        </div>
      </section>
    </main>
  );
}
