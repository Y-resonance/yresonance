export function isDocsPath(pathname: string) {
  return pathname === '/docs' || pathname.startsWith('/docs/');
}
