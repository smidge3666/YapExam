/**
 * How host dependencies reach a page Task (contract §3, §16i).
 *
 * Why this exists at all: a Durable Task handler is code installed in a registry with no
 * constructor, so it must find its dependencies at run time. Two obvious routes are both
 * wrong:
 *
 * - **`HarnessOptions.settings`** is *not* a pass-through. The installed package runs it
 *   through `resolveSettings()`, which projects a fixed set of fields; anything else is
 *   silently dropped. Attaching `{ analysis }` there produced a real failure in this
 *   gate (`analysis dependencies are not attached to the Harness settings`), which is
 *   why it is written down here rather than rediscovered.
 * - **A module-level singleton** would make two open sessions share one host, so a run
 *   in one session could pick up another session's model caller or credential resolver.
 *
 * So dependencies are registered **per conversation** by the host that is about to run
 * pages in that conversation, and read back by the task through `runtime.conversationId`.
 * Registration is required before `resume()`; an unregistered conversation faults the
 * page visibly instead of running with half a host.
 */

import type { PageTaskDeps } from "./page-task.js";

/** Registered hosts, keyed by the conversation the pages belong to. */
const hosts = new Map<string, PageTaskDeps>();

/**
 * Register (or replace) the host for one conversation.
 *
 * Called by whoever starts a run — the same place that created the Durable Harness, so
 * the deps and the storage belong to the same session by construction.
 */
export function registerPageTaskDeps(conversationId: string, deps: PageTaskDeps): void {
  hosts.set(conversationId, deps);
}

/** Remove a host. Called when a session's Harness closes, so a stale host cannot linger. */
export function unregisterPageTaskDeps(conversationId: string): void {
  hosts.delete(conversationId);
}

/**
 * Read the host for a conversation.
 *
 * Throws rather than returning a partial host: a Task that cannot reach its model
 * caller must settle as `harness_fault`, not silently skip a page.
 */
export function pageTaskDeps(conversationId: string): PageTaskDeps {
  const deps = hosts.get(conversationId);
  if (!deps) {
    throw new Error(`no analysis host registered for conversation ${conversationId}`);
  }
  return deps;
}

/** The run's synchronous departure latch also reaches registry-local host resolvers. */
export function pageTaskDepartureSignal(conversationId: string): AbortSignal | undefined {
  return hosts.get(conversationId)?.departureSignal;
}

/** How many hosts are registered. Used by the leak/cycle checks. */
export function registeredHostCount(): number {
  return hosts.size;
}

/** Test-only: drop every registration. */
export function __clearPageTaskDepsForTest(): void {
  hosts.clear();
}
