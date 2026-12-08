/** Compare immutable numeric snapshots, including newly added counters. */
export function sameCounters<T extends object>(previous: T, next: T): boolean {
  const keys = Object.keys(next) as (keyof T)[];
  return keys.length === Object.keys(previous).length && keys.every(key => previous[key] === next[key]);
}
