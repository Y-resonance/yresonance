import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import json from 'highlight.js/lib/languages/json';
import 'highlight.js/styles/github-dark.css';
import type { ComponentProps } from 'react';

const methods = ['GET', 'POST', 'PUT', 'DELETE'];

hljs.registerLanguage('bash', (api) => {
  const language = bash(api);
  for (const method of methods) {
    language.contains.unshift({
      scope: 'http-' + method,
      match: new RegExp('\\b' + method + '\\b'),
    });
  }
  return language;
});
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('json', json);

export function Code({ className, children }: ComponentProps<'code'>) {
  const language = className?.match(/language-([\w-]+)/)?.[1];
  if (!className && typeof children === 'string')
    return (
      <code
        data-method={methods.includes(children) ? children : undefined}
        className="rounded bg-foreground/8 px-1 py-0.5 dark:bg-muted font-mono text-[0.9em] font-medium break-words"
      >
        {children}
      </code>
    );
  if (!language || !hljs.getLanguage(language) || typeof children !== 'string')
    return <code className={className}>{children}</code>;
  const { value } = hljs.highlight(children, { language });
  return <code className={'hljs ' + className} dangerouslySetInnerHTML={{ __html: value }} />;
}
