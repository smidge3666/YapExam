
export const malaySchema = { schemaId: "offline", language: "ms", body: "# Example", source: "bundled" as const, digest: "raw-schema-digest" };
export function deferred() {
  let release!: () => void;
  const done = new Promise<void>(resolve => { release = resolve; });
  return { done, release };
}
