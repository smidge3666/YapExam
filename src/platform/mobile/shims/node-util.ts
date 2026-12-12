/** Deep equality for the persisted JSON records and arrays used by analysis.
 * Unsupported object kinds fail closed rather than silently ignoring state. */
export function isDeepStrictEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
  const prototype = Object.getPrototypeOf(left);
  if (prototype !== Object.getPrototypeOf(right)) return false;
  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) return false;
  } else if (prototype !== Object.prototype && prototype !== null) {
    return false;
  }
  const keys = (object: object) => Reflect.ownKeys(object).filter(key => Object.prototype.propertyIsEnumerable.call(object, key));
  const leftKeys = keys(left), rightKeys = keys(right);
  return leftKeys.length === rightKeys.length && leftKeys.every(key =>
    Object.prototype.propertyIsEnumerable.call(right, key) &&
    isDeepStrictEqual(Reflect.get(left, key), Reflect.get(right, key)));
}
