declare module 'virtual:docs-navigation' {
  export const articles: ReturnType<typeof import('./indexes').buildIndexes>['navigation'];
}
declare module 'virtual:docs-search' {
  export const entries: ReturnType<typeof import('./indexes').buildIndexes>['search'];
}
