declare module "sql.js/dist/sql-wasm-browser.js" {
  export default function init(options: { wasmBinary: Uint8Array }): Promise<{
    Database: new () => {
      run(sql: string, params?: (string | number)[]): void;
      export(): Uint8Array;
      close(): void;
    };
  }>;
}
