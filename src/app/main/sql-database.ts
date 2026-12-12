export type SqlParam = string | number | Uint8Array | null;

export interface SqlDatabase {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqlParam[]): Promise<{ changes: number }>;
  get<T extends Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): Promise<T | undefined>;
  all<T extends Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): Promise<T[]>;
  /** Reserve the connection for the entire callback, including its awaits. */
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
