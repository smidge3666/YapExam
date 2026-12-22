import { ANTIGRAVITY_PROVIDER_ID, type AntigravityProviderSummary, type DiscoveredModel } from "@shared/types.js";
import { AcpFault, runAcp, type AcpLaunch } from "./acp.js";
import { executableDigest, findAntigravityExecutable, launchAntigravity } from "./process.js";
import { NativeTransportFault } from "../pi-native-transport.js";
import type { DispatchAcp } from "../voice/formatter-caller.js";
import { qaBudgetEnabled } from "../qa-budget.js";
import reviewedBuilds from "./reviewed-builds.json";

/** Build-controlled release evidence; never read this from a user profile,
 * settings, environment override, model name heuristic, or renderer input. */
export type ReviewedBuild = { platform: string; arch: string; sha256: string; version: string;
  textModels: readonly string[]; imageModels: readonly string[] };
type CheckedCli = { proof: ReviewedBuild; launch(instructions: string): AcpLaunch };
const shipped: readonly ReviewedBuild[] = reviewedBuilds;

export function createDesktopAntigravity() {
  const candidates = shipped.filter(row => row.platform === process.platform && row.arch === process.arch);
  return new AntigravityProvider(process.platform !== "linux" ? "unavailable" : candidates.length ? "disconnected" : "unverified", async () => {
    const exe = await findAntigravityExecutable();
    if (!exe) throw new AcpFault("unavailable");
    const digest = await executableDigest(exe);
    const proof = candidates.find(row => row.sha256 === digest);
    if (!proof) throw new AcpFault("unsupported");
    return { proof, launch: instructions => () => launchAntigravity(exe, instructions, undefined, digest) };
  });
}

type State = AntigravityProviderSummary["connectionState"];
/** Only the current explicit catalog is usable; never discover or sign in on
 * startup. Persisted role selections are inert until the catalog is refreshed. */
export class AntigravityProvider {
  private state: State;
  private revision = 0;
  private models: DiscoveredModel[] = [];
  private last: AntigravityProviderSummary["lastDiscovery"] = null;
  private checked?: CheckedCli;
  private readonly created = new Date().toISOString();
  private discovering = false;
  private scope = new AbortController();
  constructor(private readonly initial: State, private readonly verify: () => Promise<CheckedCli>) { this.state = initial; }
  summary(): AntigravityProviderSummary {
    return { kind: "antigravity-acp", id: ANTIGRAVITY_PROVIDER_ID, label: "Google Antigravity", connectionState: this.state,
      catalogRevision: this.revision, models: this.models, modelConfigs: [], createdAt: this.created,
      updatedAt: this.last?.at ?? this.created, lastDiscovery: this.last };
  }
  private clear(state: State) { this.state = state; this.checked = undefined; this.models = []; this.revision++; }
  /** Remove the local connection, not the CLI login. Outstanding operations may not restore it. */
  reset() {
    this.scope.abort();
    this.scope = new AbortController();
    this.discovering = false;
    this.last = null;
    this.clear(this.initial);
  }
  async discover(signal: AbortSignal) {
    if (qaBudgetEnabled() || this.discovering || this.initial === "unverified" || this.initial === "unavailable") return this.summary();
    const scope = this.scope;
    signal = AbortSignal.any([signal, scope.signal]);
    this.discovering = true;
    this.clear("disconnected");
    try {
      const checked = await this.verify();
      const { catalog } = await runAcp(checked.launch(""), signal, undefined, checked.proof.version);
      signal.throwIfAborted();
      this.models = catalog.models.filter(model => checked.proof.textModels.includes(model.id)).map(model => ({
        id: model.id, displayName: model.name, ownedBy: null, contextLength: null, reportedThinkingLevelMap: null,
        thinkingLevels: ["off"], inputModalities: catalog.acceptsImages && checked.proof.imageModels.includes(model.id) ? ["text","image"] : ["text"],
      }));
      this.checked = checked;
      this.state = "connected";
    } catch (error) {
      if (scope !== this.scope) return this.summary();
      this.clear(error instanceof AcpFault && error.kind === "authentication" ? "authentication" :
        error instanceof AcpFault && error.kind === "unsupported" ? "unverified" : "unavailable");
    } finally {
      if (scope === this.scope) {
        this.last = { at: new Date().toISOString(), ok: this.state === "connected", modelCount: this.models.length };
        this.discovering = false;
      }
    }
    return this.summary();
  }

  readonly dispatch: DispatchAcp = async (input, beforeSend) => {
    const checked = this.checked, rev = this.revision;
    if (!checked || this.state !== "connected" || qaBudgetEnabled()) throw new NativeTransportFault("route");
    const model = this.models.find(row => row.id === input.model);
    if (!model) throw new NativeTransportFault("model");
    if (input.content.some(part => part.type === "image") && !model.inputModalities.includes("image")) throw new NativeTransportFault("unsupported");
    try {
      const { text } = await runAcp(checked.launch(input.instructions), AbortSignal.any([input.signal, this.scope.signal]), {
        model: input.model, content: [...input.content], maxOutputBytes: input.maxOutputBytes, beforeSend: async () => {
          if (this.revision !== rev || this.checked !== checked || qaBudgetEnabled()) throw new NativeTransportFault("route");
          await beforeSend?.();
          if (this.revision !== rev || this.checked !== checked || qaBudgetEnabled()) throw new NativeTransportFault("route");
        },
      }, checked.proof.version);
      return text!;
    } catch (error) {
      if (!(error instanceof AcpFault)) throw error; // retain caller's durable admission failure
      if (this.revision === rev && ["authentication","unavailable","model","unsupported"].includes(error.kind))
        this.clear(error.kind === "authentication" ? "authentication" : error.kind === "unsupported" ? "unverified" : "disconnected");
      throw new NativeTransportFault(error.kind === "authentication" ? "permission" : error.kind === "unavailable" ? "route" : error.kind);
    }
  };
}
