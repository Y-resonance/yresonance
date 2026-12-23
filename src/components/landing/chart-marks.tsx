import { useEffect, useRef } from 'react';
import { usePrefersReducedMotion } from './motion';

/** Oversized versions of the report's chart symbols. */
export function ChartMarks() {
  const layer = useRef<HTMLDivElement>(null);
  const reduced = usePrefersReducedMotion();
  useEffect(() => {
    const node = layer.current;
    if (!node || reduced) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    async function load() {
      if (cancelled || !node || window.matchMedia('(prefers-reduced-motion: reduce)').matches)
        return;
      const { startChartPhysics } = await import('./chart-physics');
      if (!cancelled) stop = startChartPhysics(node);
    }
    const start = () =>
      void load().catch((error) => console.warn('Chart animation unavailable', error));
    if ('requestIdleCallback' in window) window.requestIdleCallback(start, { timeout: 1200 });
    else setTimeout(start, 250);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [reduced]);
  return (
    <div
      ref={layer}
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-0 z-10 mx-auto h-full max-w-[86rem]"
    >
      <svg
        viewBox="0 0 120 108"
        className="absolute top-[15%] left-[1%] w-[10%] -rotate-12 drop-shadow-lg max-lg:top-4 max-lg:w-12 max-lg:mx-[3%]"
      >
        <defs>
          <linearGradient id="bars" x2=".3" y2="1">
            <stop stopColor="#82caff" />
            <stop offset=".45" stopColor="#3986ff" />
            <stop offset="1" stopColor="#1646cf" />
          </linearGradient>
        </defs>
        {[38, 66, 94].map((h, i) => (
          <g key={h} transform={`translate(${i * 37 + 3} ${100 - h})`}>
            <rect x="4" y="4" width="30" height={h} rx="8" fill="#163fa6" />
            <rect width="30" height={h} rx="8" fill="url(#bars)" />
          </g>
        ))}
      </svg>
      <svg
        data-travels
        data-round
        viewBox="0 0 112 112"
        className="absolute top-[15%] right-[1%] w-[10%] rotate-12 drop-shadow-lg max-lg:top-4 max-lg:w-12 max-lg:mx-[3%]"
      >
        <defs>
          <linearGradient id="ring" x2=".4" y2="1">
            <stop stopColor="#ffbf68" />
            <stop offset="1" stopColor="#ff602e" />
          </linearGradient>
        </defs>
        <g fill="none" strokeWidth="27">
          {[6, 0].map((y) => (
            <g key={y} transform={`translate(0 ${y})`}>
              <path d="M92 55A38 38 0 1 1 51 14" stroke={y ? '#cb421c' : 'url(#ring)'} />
              <path d="M61 14A38 38 0 0 1 92 46" stroke={y ? '#2149bd' : '#478cff'} />
            </g>
          ))}
        </g>
      </svg>
      <svg
        data-travels
        viewBox="0 0 134 84"
        className="absolute bottom-[3%] left-[14%] w-[9%] rotate-6 drop-shadow-lg max-lg:top-6 max-lg:left-[29%] max-lg:w-12"
      >
        {[6, 0].map((y) => (
          <path
            key={y}
            transform={`translate(0 ${y})`}
            d="M10 65 48 30 74 50 122 10"
            stroke={y ? '#077761' : '#24c99a'}
            strokeWidth="17"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        ))}
      </svg>
      <svg
        viewBox="0 0 100 80"
        className="absolute right-[17%] bottom-0 w-[7%] -rotate-12 drop-shadow-lg max-lg:top-5 max-lg:right-[30%] max-lg:w-11"
      >
        {[6, 0].map((y) => (
          <path
            key={y}
            transform={`translate(0 ${y})`}
            d="M5 68V42L29 21 51 39 94 4V68Z"
            fill={y ? '#46329e' : '#9280ff'}
            stroke={y ? '#46329e' : '#9280ff'}
            strokeWidth="7"
            strokeLinejoin="round"
          />
        ))}
      </svg>
    </div>
  );
}
