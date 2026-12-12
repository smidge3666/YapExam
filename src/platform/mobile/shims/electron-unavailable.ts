// These desktop-only fallbacks must never be called by the mobile host.
function unavailable(): never {
  throw new Error("This desktop-only operation is unavailable on mobile.");
}
export const describeSafeStorage = unavailable;
export const encryptKey = unavailable;
export const decryptKey = unavailable;
export const openNodeSqlDatabase = unavailable;
export const openNodeSqliteStorage = unavailable;
export const DatabaseSync = unavailable;
export const stream = unavailable;
export const streamSimple = unavailable;
