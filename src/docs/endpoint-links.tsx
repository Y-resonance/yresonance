import './methods.css';
import { Link } from '@tanstack/react-router';
import { groups } from './endpoints';

export function EndpointLinks({
  sidebar = false,
  current,
  onNavigate,
}: {
  sidebar?: boolean;
  current?: string;
  onNavigate?: () => void;
}) {
  return (
    <div className={sidebar ? 'ml-1 text-sm' : 'mt-4'}>
      {groups.map(({ group, items }) => (
        <details key={group} open={items.some((item) => current === '/docs/' + item.slug)}>
          <summary
            className={
              sidebar ? 'cursor-pointer py-1.5 font-medium' : 'cursor-pointer py-2 font-semibold'
            }
          >
            {group}
          </summary>
          {items.map(({ slug, title, method }) => (
            <Link
              key={slug}
              to="/docs/$"
              params={{ _splat: slug }}
              onClick={onNavigate}
              className="flex items-baseline gap-2 py-1.5 pl-4 text-sm text-muted-foreground hover:text-foreground aria-[current=page]:font-semibold aria-[current=page]:text-foreground"
            >
              {!sidebar && (
                <span data-method={method} className="w-14 font-mono text-xs font-semibold">
                  {method}
                </span>
              )}
              {title}
            </Link>
          ))}
        </details>
      ))}
    </div>
  );
}
