export type OrbHaptics = {
  tick(): Promise<void>;
  warning(): Promise<void>;
  success?(): Promise<void>;
  error?(): Promise<void>;
  boundary?(): Promise<void>;
};

let nativeHaptics: OrbHaptics | undefined;

/** Installed only by the native mobile entrypoint. Haptics never gate voice. */
export function configureOrbHaptics(haptics: OrbHaptics | undefined): void {
  nativeHaptics = haptics;
}

export function orbHaptic(kind: keyof OrbHaptics): void {
  try { void nativeHaptics?.[kind]?.().catch(() => {}); }
  catch { /* optional device feedback */ }
}
