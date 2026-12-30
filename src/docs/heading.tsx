import { Link, useHydrated } from '@tanstack/react-router';
import { CheckIcon, LinkIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { actionFailed } from '#/components/action-feedback';
import { Button } from '#/components/ui/button';
import { cn } from '#/lib/utils';

export function DocsHeading({
  title,
  id,
  slug,
  level = 3,
  className,
}: {
  title: string;
  id?: string;
  slug?: string;
  level?: 2 | 3;
  className?: string;
}) {
  const Heading = level === 2 ? 'h2' : 'h3';
  const hydrated = useHydrated();
  const [copied, setCopied] = useState(false);
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copyLink() {
    const url = new URL(slug ? '/docs/' + slug : window.location.pathname, window.location.origin);
    url.hash = id ?? '';
    try {
      await navigator.clipboard.writeText(url.href);
      window.clearTimeout(timer.current);
      setCopied(true);
      timer.current = window.setTimeout(() => setCopied(false), 1500);
    } catch (error) {
      setCopied(false);
      actionFailed("Couldn't copy the link.", error);
    }
  }

  return (
    <div
      id={id}
      className={cn(
        'group/heading flex w-fit max-w-full scroll-mt-5 items-center gap-1',
        className,
      )}
    >
      <Heading>
        {slug ? (
          <Link to="/docs/$" params={{ _splat: slug }} hash={id} className="hover:underline">
            {title}
          </Link>
        ) : (
          title
        )}
      </Heading>
      <Button
        type="button"
        disabled={!hydrated}
        variant="ghost"
        size="icon-sm"
        aria-label={'Copy link to ' + title}
        className={cn(
          'text-muted-foreground disabled:invisible motion-reduce:transition-none',
          !copied &&
            'opacity-0 group-hover/heading:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100',
        )}
        onClick={copyLink}
      >
        {copied ? (
          <CheckIcon
            className="text-success motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:duration-200"
            aria-hidden
          />
        ) : (
          <LinkIcon aria-hidden />
        )}
      </Button>
      <span role="status" className="sr-only">
        {copied ? 'Link copied' : ''}
      </span>
    </div>
  );
}
