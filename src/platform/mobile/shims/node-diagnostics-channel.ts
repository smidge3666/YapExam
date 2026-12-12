/** Node/Undici diagnostics are unavailable in a WebView. Mobile speech uses
 * the injected native transport and never subscribes to these channels. */
export function channel(_name: string | symbol) {
  return {
    subscribe(_listener: (event: unknown) => void): void {},
    unsubscribe(_listener: (event: unknown) => void): boolean { return false; },
  };
}
