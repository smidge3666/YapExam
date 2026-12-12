// A mobile provider has no ambient host environment or host credential files.
// Preserve explicitly scoped values while excluding the SDK's Node/Bun fallback.
export function getProviderEnvValue(name: string, env?: Record<string, string | undefined>): string | undefined {
  return env?.[name] || undefined;
}

export function defaultProviderAuthContext() {
  return {
    async env(_name: string): Promise<undefined> { return undefined; },
    async fileExists(_path: string): Promise<boolean> { return false; },
  };
}
