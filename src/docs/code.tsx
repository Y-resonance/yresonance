import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import json from 'highlight.js/lib/languages/json';
import 'highlight.js/styles/github-dark.css';
import type { ComponentProps } from 'react';

hljs.registerLanguage('bash', bash);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('json', json);

export function Code({ className, children }: ComponentProps<'code'>) {
  const language = className?.match(/language-([\w-]+)/)?.[1];
  if (!language || !hljs.getLanguage(language) || typeof children !== 'string')
    return <code className={className}>{children}</code>;
  const { value } = hljs.highlight(children, { language });
  return <code className={'hljs ' + className} dangerouslySetInnerHTML={{ __html: value }} />;
}
