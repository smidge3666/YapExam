/** The desktop speech transport is never used on mobile. No browser equivalent
 * can preserve Node's asynchronous diagnostic request scope. Fail closed if
 * the desktop path is accidentally invoked instead of the injected transport. */
export class AsyncLocalStorage<T> {
  getStore(): T | undefined { return undefined; }
  run<R, A extends unknown[]>(_store: T, _callback: (...args: A) => R, ..._args: A): R {
    throw new Error("Node async diagnostic scope is unavailable on mobile");
  }
}
