/**
 * Shared contract types — the only vocabulary main and renderer share.
 *
 * Rules for this file (enforced by review, not by the compiler):
 *   1. No imports from `electron`, `node:*`, or any runtime package. Types only.
 *      It is bundled into the renderer, so anything imported here ships to the
 *      renderer whether it is used or not.
 *   2. No secrets. A provider key never appears in a type that crosses IPC
 *      towards the renderer. `ProviderSummary.hasKey` is the only signal.
 *   3. No rule content. Nothing here may name a section, a length policy, a
 *      language policy, or an exam board (spec §22.3/§22.4).
 */

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------

/**
 * The three worker roles (spec §20). Order is the routing table's display order.
 *
 * `checker` was removed at v4.18 (owner decision `docs/phase3.md` §32):
 * grading rests on the grader role alone, with no second-model audit pass. A
 * settings or subject file written before that change may still carry a
 * `checker` entry; both stores drop unknown role keys on load rather than
 * failing, so a stale key is ignored rather than repaired or reported.
 */
export const ROLES = ["vision", "grader", "formatter"] as const;
export type Role = (typeof ROLES)[number];

/** Verified transcription capability; never an implicit selection. */
export const DEEPGRAM_PROFILES = ["nova-3-multilingual"] as const;
export type DeepgramProfile = typeof DEEPGRAM_PROFILES[number];
export type DeepgramStatus = {configured:boolean; storageAvailable:boolean; weakStorage:boolean; sttProfile:DeepgramProfile|null};

/**
 * Thinking levels, mirroring pi-ai's `ModelThinkingLevel` exactly.
 *
 * Declared here rather than imported: pi-ai is a main-process dependency and
 * must not reach the renderer bundle. If pi-ai's union changes, this list is
 * the one place to update, and the mismatch shows up as a type error in the
 * main-process call site that consumes it.
 */
export const THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/**
 * A provider's own values for each thinking level (spec §20).
 *
 * Shape matches pi-ai's `Model.thinkingLevelMap` (`Partial<Record<level, string
 * | null>>`) so it can be handed to the model catalog unchanged. An absent key
 * means "use the provider's default"; `null` means "this provider does not
 * support this level" and is rejected at save time.
 */
export type ThinkingLevelMap = Partial<Record<ThinkingLevel, string | null>>;

/**
 * How a role's thinking is configured (spec §20: preset or custom).
 *
 * `custom` carries a JSON *string*, not an object: it is provider-specific
 * (Anthropic budget tokens, OpenAI reasoning effort, an arbitrary blob) and is
 * validated in main before use. Keeping it a string means an invalid value can
 * be rejected with a message instead of crashing a structured clone.
 */
export type ThinkingSetting =
  | { readonly kind: "preset"; readonly level: ThinkingLevel }
  | { readonly kind: "custom"; readonly json: string };

/** Used only when neither the subject nor the global role supplies thinking. */
export const DEFAULT_THINKING = Object.freeze({ kind: "preset", level: "off" } as const);

/** A concrete model on a configured provider. */
export interface ModelRef {
  readonly providerId: string;
  readonly modelId: string;
}

/**
 * Per-role routing (spec §20).
 *
 * `model: null` means "unassigned" — there is no default model anywhere in the
 * app (spec §22.12), so an unassigned role is a visible gap, not a fallback.
 */
export interface RoleRouting {
  readonly model: ModelRef | null;
  readonly thinking: ThinkingSetting;
  readonly temperature: number | null;
  readonly maxOutputTokens: number | null;
}

// ---------------------------------------------------------------------------
// Providers (spec §20)
// ---------------------------------------------------------------------------

/** A model as reported by a provider's discovery endpoint. */
export interface DiscoveredModel {
  readonly id: string;
  readonly displayName?: string;
  readonly ownedBy: string | null;
  readonly contextLength: number | null;
  readonly maxOutputTokens?: number | null;
  readonly inputModalities: readonly string[];
  /** Static metadata from the pinned Pi catalog. */
  readonly thinkingLevels?: readonly ThinkingLevel[];
  readonly metadataSource?: "pi";
  /** Provider-reported mapping, when the endpoint exposes one. */
  readonly reportedThinkingLevelMap: ThinkingLevelMap | null;
}

/** Safe static chat-model suggestion; never a credential or endpoint capability. */
export interface PiCatalogModel {
  readonly provider: string;
  readonly id: string;
  readonly name: string;
  readonly inputModalities: readonly string[];
  readonly contextLength: number;
  readonly thinkingLevels: readonly ThinkingLevel[];
  readonly source: "pi";
}

/** Model-specific thinking policy, editable from Settings. */
export type ModelThinkingPolicy =
  | { readonly mode: "reported" }
  | {
      readonly mode: "custom";
      readonly levels: Partial<Record<ThinkingLevel, { readonly enabled: boolean; readonly value: string }>>;
    };

export interface ModelConfig {
  readonly modelId: string;
  readonly thinking: ModelThinkingPolicy;
}

/** A subject-curated model selection added through the Models settings page. */
export interface CustomModel {
  readonly providerId: string;
  readonly modelId: string;
  readonly thinkingLevel: ThinkingLevel;
}

/** Universal role routing, shared by all subjects. */
export type PluginRoleRoutingTable = Record<string, RoleRouting>;
export type RoleRoutingTable = Partial<Record<Role, RoleRouting>>;

/** Summary of the last discovery attempt, for display. */
export interface DiscoverySnapshot {
  readonly at: string;
  readonly ok: boolean;
  readonly modelCount: number;
}

/**
 * A provider as the renderer sees it. Never carries the key.
 */
interface ProviderSummaryBase {
  readonly id: string;
  readonly label: string;
  /** Retained model catalogue from the last successful discovery. */
  readonly models: readonly DiscoveredModel[];
  /** Model-specific thinking settings, keyed by model ID. */
  readonly modelConfigs: readonly ModelConfig[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly lastDiscovery: DiscoverySnapshot | null;
}

export interface ApiCompatibleProviderSummary extends ProviderSummaryBase {
  readonly kind: "api-compatible";
  readonly baseUrl: string;
  readonly hasKey: boolean;
  readonly manualModelIds: readonly string[];
  readonly thinkingLevelMap?: ThinkingLevelMap;
}

export type PiNativeConnectionState = "disconnected" | "connecting" | "connected" | "reconnect-required";
export type PiNativeAuthType = "api_key" | "oauth";

/** Pi-native connections have stable app IDs independent of upstream provider IDs. */
export interface PiNativeProviderSummary extends ProviderSummaryBase {
  readonly kind: "pi-native";
  readonly upstreamId: string;
  readonly connectionState: PiNativeConnectionState;
  readonly authType: PiNativeAuthType | null;
  readonly accountEmail?: string | null;
  readonly baseUrl?: never;
  readonly hasKey?: never;
  readonly manualModelIds?: never;
  readonly thinkingLevelMap?: never;
}

/** Audited availability, not a claim of account entitlement or successful login. */
export interface PiNativeFactory {
  readonly id: string;
  readonly label: string;
  readonly oauth: boolean;
  readonly apiKey: boolean;
  readonly oauthAvailable: boolean;
  readonly oauthLabel?: string;
  readonly apiKeyLabel?: string;
  readonly apiKeyAvailable: boolean;
  readonly available: boolean;
  readonly reason: string;
  readonly roles: readonly Role[];
}

/** Safe interaction projection; browser URLs stay in main. */
export interface PiNativePrompt {
  readonly id: string;
  readonly kind: "browser" | "device" | "manual" | "select" | "text" | "secret" | "info";
  readonly allowEmpty?: boolean;
  readonly message: string;
  readonly userCode?: string;
  readonly canOpenBrowser?: boolean;
  readonly canCopyCode?: boolean;
  readonly options?: readonly { readonly id: string; readonly label: string }[];
}

export interface PiNativeStatus {
  readonly providerId: string | null;
  readonly state: PiNativeConnectionState;
  readonly authType: PiNativeAuthType | null;
  readonly accountEmail?: string | null;
  readonly prompt: PiNativePrompt | null;
}

export const ANTIGRAVITY_PROVIDER_ID = "antigravity-acp" as const;
/** Desktop-owned CLI account. No key, endpoint or manual model configuration. */
export interface AntigravityProviderSummary extends ProviderSummaryBase {
  readonly id: typeof ANTIGRAVITY_PROVIDER_ID;
  readonly kind: "antigravity-acp";
  readonly connectionState: "unverified" | "disconnected" | "connecting" | "connected" | "authentication" | "unavailable";
  readonly catalogRevision: number;
  readonly accountEmail?: string | null;
  readonly baseUrl?: never;
  readonly hasKey?: never;
  readonly manualModelIds?: never;
  readonly thinkingLevelMap?: never;
}
/** Safe login/discovery snapshot; browser OAuth URLs stay in main. */
export interface AntigravityLoginStatus {
  readonly summary: AntigravityProviderSummary;
  readonly canOpenBrowser: boolean;
  readonly error: "keyring" | "login" | "unavailable" | "timeout" | "discovery" | null;
}
export type ProviderSummary = ApiCompatibleProviderSummary | PiNativeProviderSummary | AntigravityProviderSummary;

/**
 * Create or update an API-compatible provider only.
 *
 * `apiKey: null` on update means "leave the stored key untouched" — the
 * renderer never holds the key, so it cannot resend it. On create, `null` means
 * "no key", which is valid for keyless local endpoints.
 */
export interface ProviderInput {
  /** Older provider:save clients omit this discriminator. */
  readonly kind?: "api-compatible";
  readonly id: string | null;
  readonly label: string;
  readonly baseUrl: string;
  readonly apiKey: string | null;
  /** Backward-compatible provider-level defaults; model settings override these. */
  readonly thinkingLevelMap?: ThinkingLevelMap;
  readonly modelConfigs?: readonly ModelConfig[];
  /** Model IDs typed by the user when discovery did not return them. */
  readonly manualModelIds?: readonly string[];
}

/** What to probe when testing a connection: a saved provider or an unsaved draft. */
export type ProviderProbe =
  | { readonly kind: "saved"; readonly providerId: string }
  | { readonly kind: "draft"; readonly baseUrl: string; readonly apiKey: string | null };

/** Failure classes worth distinguishing in the UI (spec §19). */
export type ProviderErrorKind =
  | "unauthorized"
  | "rate_limited"
  | "server"
  | "network"
  | "timeout"
  | "bad_response"
  | "not_a_pdf" // reserved for Phase 2+; kept explicit so the union is stable
  | "unsupported";

/** Result of a test-connection / discovery call. */
export interface ProviderTestResult {
  readonly ok: boolean;
  readonly status: number | null;
  readonly latencyMs: number;
  readonly models: readonly DiscoveredModel[];
  readonly error: { readonly kind: ProviderErrorKind; readonly message: string } | null;
}

// ---------------------------------------------------------------------------
// Subjects and sessions (spec §7)
// ---------------------------------------------------------------------------

/** Subject-level settings (spec §7). */
export interface SubjectSettings {
  /** File stem of the selected schema, or null when none is selected. */
  readonly schemaId: string | null;
  /** Subject-local model IDs added through the Models settings page. */
  readonly customModels: readonly CustomModel[];
  /**
   * Per-subject role overrides (decisions §7, contract §14).
   *
   * Effective model for a role = `overrides[role]?.model ?? global[role].model ?? null`.
   * `null` means **unassigned** — there is no default model (spec §22.12).
   *
   * The other three fields are **nullable so they can inherit field by field**: an
   * override that sets only the model keeps the global thinking level, temperature
   * and output limit (contract §14). Overriding a model must not silently drop the
   * global thinking setting.
   *
   * The store normalises `{ model: null }` to "override absent", so a subject file
   * never holds two representations of "use global" (contract §14, decision §7).
   */
  readonly pluginRoleOverrides?: Record<string, RoleOverride>;
  readonly roleOverrides: Partial<Record<Role, RoleOverride>>;
}

/**
 * One subject-level role override (contract §14).
 *
 * `model: null` is the wire form of "Use global (default)" and is normalised away
 * by the store rather than persisted.
 */
export type RoleOverride =
  | { readonly model: null }
  | {
      readonly model: ModelRef;
      readonly thinking: ThinkingSetting | null;
      readonly temperature: number | null;
      readonly maxOutputTokens: number | null;
    };

export interface Subject {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly settings: SubjectSettings;
  readonly sessionCount: number;
}

/** A PDF copied into a session folder. */
export interface PdfRef {
  readonly fileName: string;
  readonly bytes: number;
  readonly sha256: string;
}

/**
 * Which of the two session slots a PDF occupies.
 *
 * The user assigns each file explicitly (spec §7); the app never infers the
 * assignment from filenames.
 */
export const PDF_SLOTS = ["question", "scheme"] as const;
export type PdfSlot = (typeof PDF_SLOTS)[number];

/**
 * One imported PDF: the slot the user chose for it and the file they chose.
 *
 * `selectionId` is an opaque main-process token returned by the OS file dialog.
 * The renderer never receives the source path; main resolves the token only
 * during session creation and copies the file into the session folder.
 */
export interface PdfImport {
  readonly slot: PdfSlot;
  readonly selectionId: string;
}

/**
 * Whether the two PDFs look like a question/scheme pair.
 *
 * This is a *verification* of the user's explicit slot assignment, never a
 * substitute for it. Phase 1 has no vision model, so it is a filename-and-header
 * heuristic. `unknown` is honest: the files are valid PDFs but the heuristic
 * could not tell them apart. The session still opens (spec §7).
 */
export type PdfPairingStatus = "paired" | "suspicious" | "unknown";

export type PdfViewerErrorKind =
  | "missing_file"
  | "invalid_pdf"
  | "password_protected"
  | "worker_failure"
  | "page_render_failure"
  | "cancelled";

export interface PdfRendererLog {
  readonly documentKey: string;
  readonly kind: PdfViewerErrorKind;
  readonly message: string;
  readonly pageNumber?: number;
  /** Only analysis/diagram bitmap failures carry this correlation. */
  readonly bitmap?: {
    readonly runId: string;
    readonly pageKey: string;
    readonly requestId: string;
    readonly purpose: "analysis" | "grading";
    readonly reason: "initial" | "fallback_after_cap";
  };
  /** Present only for the one per-document cancellation summary. */
  readonly cancelledCount?: number;
}

export interface PdfQuestionSource {
  readonly url: string;
  readonly sessionId: string;
  readonly subjectId: string;
}

export type PaperType = "auto" | "objective" | "subjective";
export function isPaperType(value: unknown): value is PaperType {
  return value === "auto" || value === "objective" || value === "subjective";
}

/** Manual override for a session's sidebar status dot (`undefined` = auto-colored from analysis). */
export type SessionStatusDot = "grey" | "red" | "done";

export interface SessionSummary {
  readonly paperType?: PaperType;
  readonly id: string;
  readonly subjectId: string;
  readonly name: string;
  readonly createdAt: string;
  readonly questionPdf: PdfRef | null;
  readonly schemePdf: PdfRef | null;
  readonly pairing: PdfPairingStatus;
  /** Human-readable reason when `pairing` is not `paired`. */
  readonly pairingNote: string | null;
  /**
   * The persisted per-slot page selection (Gate 4; owner §15b.3).
   *
   * `null` means **all pages**, which is the default and a real selection — not "never saved".
   * The app never widens or clamps it: an empty or out-of-range selection is refused when it is
   * saved, and the analysis excludes every page outside it (§16f).
   *
   * Absent from a session created before Gate 4, so a reader must treat `undefined` as
   * `{ question: null, scheme: null }`.
   */
  readonly pageRanges?: { readonly question: string | null; readonly scheme: string | null };
  /** Whether the student has explicitly marked this paper as done. */
  readonly done?: boolean;
  /** Manual sidebar status dot override; when omitted, the dot auto-colors from analysis state. */
  readonly statusDot?: SessionStatusDot;
}

export interface CreateSessionInput {
  readonly paperType?: PaperType;
  readonly subjectId: string;
  readonly name: string;
  /** Exactly two entries, one per slot. Main rejects a missing or duplicate slot. */
  readonly pdfs: readonly PdfImport[];
}

// ---------------------------------------------------------------------------
// Schemas (spec §16) — listed, never parsed, in Phase 1
// ---------------------------------------------------------------------------

export interface SchemaRef {
  /** File stem, e.g. `general`. Validated as a file stem; stable key for `SubjectSettings.schemaId`. */
  readonly id: string;
  readonly fileName: string;
  /** Canonical answer language, or null when the selected file is invalid. */
  readonly language: string | null;
  /** SHA-256 of the exact resolved source, or null for an invalid file. */
  readonly digest: string | null;
  readonly source: "bundled" | "user";
}

/** Active Markdown prompt for one existing model role. */
export interface AgentPromptRef {
  readonly id: Role | "cardmaker" | "anki:cards";
  readonly fileName: string;
  readonly displayName: string;
  readonly source: "bundled" | "user";
}

// ---------------------------------------------------------------------------
// Workspace state (spec §20, gate 5)
// ---------------------------------------------------------------------------

/** Reserved for future model-operation gating; the file explorer is always writable. */
export type ReadOnlyReason = null;

export interface WorkspaceState {
  /** Always false for the Phase 1 file explorer. */
  readonly readOnly: false;
  readonly reason: null;
}

/**
 * Key-storage health (spec §20, §4A.6).
 *
 * `weak` is true when Electron fell back to `basic_text`, which encrypts with a
 * hardcoded password. The UI must warn rather than claim the key is protected.
 */
export interface SafeStorageInfo {
  readonly available: boolean;
  readonly backend:
    | "browser_session"
    | "gnome_libsecret"
    | "kwallet"
    | "kwallet5"
    | "kwallet6"
    | "basic_text"
    | "unknown"
    | "not_linux";
  readonly weak: boolean;
}

/** Everything the renderer needs to paint its first frame. */
export interface Bootstrap {
  readonly appVersion: string;
  /** The pinned @earendil-works/pi-durable version, read from the loaded module. */
  readonly durableVersion: string;
  readonly safeStorage: SafeStorageInfo;
  readonly workspace: WorkspaceState;
  readonly providers: readonly ProviderSummary[];
  readonly subjects: readonly Subject[];
  readonly schemas: readonly SchemaRef[];
  /** Universal role assignments; not repeated for each subject. */
  readonly roleRouting: RoleRoutingTable;
  /** Whether `.yapexam` session export/import is supported on this platform. */
  readonly sessionArchiveSupported: boolean;
}

// ---------------------------------------------------------------------------
// Notifications (spec §19)
// ---------------------------------------------------------------------------

export type NotificationSeverity = "info" | "warning" | "error";

export interface NotificationAction {
  readonly kind: "re-record" | "open-providers" | "open-schemas" | "retry";
}

export interface AppNotification {
  readonly id: string;
  readonly severity: NotificationSeverity;
  readonly title: string;
  readonly message: string;
  readonly action: NotificationAction | null;
  readonly code?: string;
  readonly context?: import("./voice.js").VoiceFaultContext;
  readonly faultKey?: string;
  readonly createdAt: string;
  /** >1 when identical notifications were collapsed (spec §19, 5s window). */
  readonly count: number;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * A failure that crossed IPC. `detail` is developer-facing and already
 * redacted; `message` is safe to show.
 */
export interface AppError {
  readonly code: string;
  readonly message: string;
  readonly detail: string | null;
  readonly retryable: boolean;
}

/** Every IPC call resolves — nothing rejects across the bridge. */
export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: AppError };
