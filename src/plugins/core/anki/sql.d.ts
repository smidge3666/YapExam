declare module "sql.js/dist/sql-wasm-browser.js" {
  export default function init(options: { wasmBinary: Uint8Array }): Promise<{
    Database: new (data?: Uint8Array) => {
      run(sql: string, params?: (string | number | Uint8Array | null)[]): void;
      prepare(sql: string, params: (string | number | Uint8Array | null)[]): {
        step(): boolean;
        getAsObject(): Record<string, unknown>;
        free(): boolean;
      };
      getRowsModified(): number;
      export(): Uint8Array;
      close(): void;
    };
  }>;
}
