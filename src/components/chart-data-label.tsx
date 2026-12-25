import type { ReactNode } from 'react';
import { usePlotArea, type LabelProps } from 'recharts';

const pending = new WeakSet<SVGSVGElement>();

// Recharts mounts each series separately. Measure all labels together once their SVG
// nodes are in place, so collisions across bars and lines are handled together.
function placeLabels(svg: SVGSVGElement) {
  if (pending.has(svg)) return;
  pending.add(svg);
  queueMicrotask(() => {
    pending.delete(svg);
    if (!svg.isConnected) return;
    const labels = Array.from(svg.querySelectorAll<SVGGElement>('[data-chart-label]'), (node) => {
      const text = node.querySelector('text')!;
      return { node, text, box: text.getBBox() };
    });
    const visible: DOMRect[] = [];
    for (const { node, text, box } of labels) {
      const left = Number(node.dataset.left);
      const right = Number(node.dataset.right);
      const x = Math.max(left, Math.min(box.x, right - box.width));
      const bounds = new DOMRect(x, box.y, box.width, box.height);
      const hidden =
        bounds.right > right ||
        bounds.top < 0 ||
        bounds.bottom > svg.viewBox.baseVal.height ||
        visible.some(
          (other) =>
            bounds.left < other.right + 4 &&
            bounds.right + 4 > other.left &&
            bounds.top < other.bottom + 3 &&
            bounds.bottom + 3 > other.top,
        );
      node.setAttribute('visibility', hidden ? 'hidden' : 'visible');
      text.setAttribute('transform', `translate(${x - box.x},0)`);
      if (!hidden) visible.push(bounds);
    }
  });
}

export function ChartDataLabel({
  box,
  category,
  value,
  color,
  offset,
}: {
  box: NonNullable<LabelProps['viewBox']>;
  category: string;
  value: ReactNode;
  color?: string;
  offset: number;
}) {
  const plot = usePlotArea();
  if (!plot) return null;
  const pie = 'cx' in box;
  const angle = pie ? (-(box.startAngle + box.endAngle) * Math.PI) / 360 : 0;
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const x = pie ? box.cx + dx * (box.outerRadius + 14) : box.x + box.width / 2;
  const y = pie ? box.cy + dy * (box.outerRadius + 14) : box.y - offset;
  const textX = pie ? x + Math.sign(dx) * 4 : x;
  const stack = pie && Math.abs(dx) > 0.6;
  return (
    <g
      data-chart-label=""
      data-left={plot.x}
      data-right={plot.x + plot.width}
      pointerEvents="none"
      ref={(node) => {
        const svg = node?.ownerSVGElement;
        if (svg) {
          placeLabels(svg);
          return () => placeLabels(svg);
        }
      }}
    >
      {pie && <line x1={x - dx * 13} y1={y - dy * 13} x2={x} y2={y} stroke={color} />}
      <text
        x={textX}
        y={pie ? y + (stack ? -3 : 4) : y}
        textAnchor={pie ? (dx > 0 ? 'start' : 'end') : 'middle'}
        className="fill-foreground stroke-background text-[11px]"
        strokeWidth={3}
        paintOrder="stroke"
      >
        {category}{' '}
        <tspan x={stack ? textX : undefined} dy={stack ? 14 : undefined} fontWeight={600}>
          {value}
        </tspan>
      </text>
    </g>
  );
}
