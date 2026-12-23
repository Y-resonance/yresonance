import { useState } from 'react';
import { browserAnalytics } from '#/analytics/browser';

// Synthetic daily observations for the public report. No datasource or query engine required.
const metrics = [
  {
    name: 'Impressions',
    color: 'var(--chart-1)',
    values: [
      32, 36, 33, 40, 44, 41, 38, 47, 51, 48, 54, 49, 46, 53, 56, 62, 54, 57, 51, 48, 56, 61, 66,
      63, 71, 68, 77, 74, 85, 91,
    ].map((value) => value * 1000),
  },
  {
    name: 'Clicks',
    color: 'var(--chart-2)',
    values: [
      322, 370, 415, 395, 337, 380, 472, 527, 499, 559, 573, 497, 528, 585, 571, 515, 584, 648, 687,
      665, 696, 715, 693, 632, 704, 744, 795, 810, 763, 821,
    ],
  },
  {
    name: 'Media spend',
    color: 'var(--chart-3)',
    values: [
      108, 112, 147, 129, 114, 120, 112, 143, 148, 179, 161, 182, 155, 134, 144, 167, 159, 186, 172,
      184, 179, 205, 192, 226, 235, 219, 207, 242, 230, 256,
    ],
  },
].map(({ name, color, values: daily }) => {
  const format = new Intl.NumberFormat(
    'en-US',
    name === 'Media spend' ? { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 } : {},
  );
  const peak = Math.ceil(Math.max(...daily) / 100) * 100;
  return {
    name,
    color,
    ticks: [peak, peak / 2, 0].map((value) => format.format(value)),
    total: format.format(daily.reduce((a, b) => a + b)),
    points: daily
      .map((value, i) =>
        [(100 * i) / (daily.length - 1), 100 - (100 * value) / peak]
          .map((n) => n.toFixed(2))
          .join(','),
      )
      .join(' '),
    daily: daily.map((value) => format.format(value)),
  };
});

export function ReportPreview() {
  const [selected, setSelected] = useState(metrics[0]);
  const [day, setDay] = useState(29);
  const readout = `Jun ${day + 1} · ${selected.daily[day]}`;
  return (
    <section
      aria-label="Interactive sample report"
      className="mx-auto mt-4 max-w-5xl rounded-2xl bg-card p-4 text-left shadow-[0_24px_70px_-30px_#256abf66] ring-1 ring-foreground/10 sm:p-8"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-semibold tracking-tight sm:text-2xl">Campaign delivery</h2>
        <p className="text-xs text-muted-foreground sm:text-sm">Jun 1 – 30, 2026</p>
      </div>
      <div className="mt-5 grid grid-cols-3 gap-1 sm:gap-4">
        {metrics.map((metric) => (
          <button
            key={metric.name}
            type="button"
            aria-pressed={metric === selected}
            onClick={() => {
              if (metric === selected) return;
              setSelected(metric);
              browserAnalytics()?.capture('landing_metric_selected', { metric: metric.name });
            }}
            style={{ color: metric.color }}
            className="cursor-pointer rounded-lg border-b-2 border-transparent px-1 py-3 text-left hover:bg-muted aria-pressed:border-current aria-pressed:bg-muted sm:px-4"
          >
            <span className="block text-[11px] text-foreground sm:text-sm">{metric.name}</span>
            <span className="flex items-center justify-between text-sm font-semibold tracking-tight text-foreground tabular-nums sm:text-2xl lg:text-3xl">
              {metric.total}
              <svg
                aria-hidden
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="hidden h-9 w-20 lg:block"
              >
                <polyline
                  fill="none"
                  stroke={metric.color}
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                  points={metric.points}
                />
              </svg>
            </span>
          </button>
        ))}
      </div>
      <figure className="mt-5" style={{ color: selected.color }}>
        <figcaption className="flex justify-between text-xs text-foreground tabular-nums sm:text-sm">
          <span>{selected.name} by day</span>
          <span>{readout}</span>
        </figcaption>
        <div className="relative mt-5 ml-14 focus-within:outline-2 focus-within:outline-offset-4">
          <div
            aria-hidden
            className="absolute -inset-y-2 right-full mr-2 flex flex-col justify-between text-right text-xs text-muted-foreground"
          >
            {selected.ticks.map((tick) => (
              <span key={tick}>{tick}</span>
            ))}
          </div>
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="block h-40 w-full sm:h-60"
            aria-hidden
          >
            <defs>
              <linearGradient id="report-fill" x2="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".32" />
                <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
              </linearGradient>
            </defs>
            {[0, 25, 50, 75, 100].map((y) => (
              <path
                key={y}
                d={'M0 ' + y + 'h100'}
                stroke="var(--border)"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <polygon points={'0,100 ' + selected.points + ' 100,100'} fill="url(#report-fill)" />
            <polyline
              points={selected.points}
              stroke="currentColor"
              strokeLinejoin="round"
              strokeWidth="3"
              vectorEffect="non-scaling-stroke"
              fill="none"
            />
          </svg>
          <div
            aria-hidden
            className="absolute inset-y-0 border-l border-dashed border-current"
            style={{ left: (day / 29) * 100 + '%' }}
          />
          {/* A native thumb reserves half its width at each end, shifting taps away from the plotted days. */}
          <input
            aria-label={selected.name + ' by day in June'}
            aria-valuetext={readout}
            type="range"
            min={0}
            max={29}
            value={day}
            onPointerMove={(event) => {
              if (event.pointerType !== 'mouse' || event.buttons) return;
              const { left, width } = event.currentTarget.getBoundingClientRect();
              setDay(Math.round((29 * (event.clientX - left)) / width));
            }}
            onChange={(event) => setDay(event.currentTarget.valueAsNumber)}
            className="absolute inset-0 h-full w-full cursor-crosshair appearance-none opacity-0 [&::-moz-range-thumb]:w-0 [&::-moz-range-thumb]:border-0 [&::-webkit-slider-thumb]:w-0 [&::-webkit-slider-thumb]:appearance-none"
          />
        </div>
        <div className="mt-2 ml-14 flex justify-between text-xs text-muted-foreground">
          {[1, 8, 15, 22, 30].map((day) => (
            <span key={day}>Jun {day}</span>
          ))}
        </div>
      </figure>
    </section>
  );
}
