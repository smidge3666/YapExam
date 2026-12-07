import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { AppNotification, Bootstrap, Result } from "@shared/types.js";
import type { IpcChannel, IpcRequest, IpcResponse, InvokableChannel } from "@shared/ipc.js";

import { suppressNotificationsPreference } from "../storage.js";

type ToastEntry = { toast: AppNotification; firstAt: number; key: string; visible: boolean };
const DEDUP_MS = 5_000;
export function addNotification(current: readonly ToastEntry[], toast: AppNotification, now: number): ToastEntry[] {
  const key = toast.faultKey ?? JSON.stringify([toast.code, toast.severity, toast.title, toast.message]);
  const prior = current.find(entry => entry.key === key && now - entry.firstAt < DEDUP_MS);
  const entry = prior ? { ...prior, toast: { ...toast, id: prior.toast.id, count: prior.toast.count + toast.count } } :
    { toast, firstAt: now, key, visible: true };
  let visible = 0;
  // Keep a dismissed/evicted context until the fixed window expires so it cannot pop back immediately.
  return [entry, ...current.filter(item => item !== prior)].flatMap(item => {
    if (item.visible && visible++ < 5) return [item];
    return now - item.firstAt < DEDUP_MS ? [{ ...item, visible: false }] : [];
  });
}
export function useNotifications(): [readonly AppNotification[], (id: string) => void] {
  const preference = suppressNotificationsPreference;
  const [queue, setQueue] = useState<{ revision: number; entries: readonly ToastEntry[] }>(() => ({
    revision: preference.getRevision(), entries: [],
  }));
  const muted = useSyncExternalStore(preference.subscribe, preference.getSnapshot);
  useEffect(() => {
    // Drop the entire presentation queue, including invisible dedup entries.
    // The revision also prevents a queued React update from crossing a mute boundary.
    const unsubscribeMute = preference.subscribe(() => setQueue({ revision: preference.getRevision(), entries: [] }));
    const unsubscribeNotifications = window.harness.onNotification(notification => {
      if (preference.getSnapshot()) return;
      const revision = preference.getRevision();
      const now = performance.now();
      setQueue(current => {
        if (revision !== preference.getRevision()) return current;
        return { revision, entries: addNotification(current.revision === revision ? current.entries : [], notification, now) };
      });
    });
    return () => { unsubscribeNotifications(); unsubscribeMute(); };
  }, [preference]);
  const dismiss = useCallback((id: string) => setQueue(current => ({
    ...current, entries: current.entries.map(entry => entry.toast.id === id ? { ...entry, visible: false } : entry),
  })), []);
  return [muted || queue.revision !== preference.getRevision() ? [] : queue.entries.filter(entry => entry.visible).map(({ toast }) => toast), dismiss];
}

export function useIpc<C extends InvokableChannel>(channel: C) {
  return useCallback((request: IpcRequest<C>): Promise<Result<IpcResponse<C>>> => {
    const invoke = window.harness[channel] as (value: IpcRequest<C>) => Promise<Result<IpcResponse<C>>>;
    return invoke(request);
  }, [channel]);
}

export function useBootstrap(): { data: Bootstrap | null; error: string | null; loading: boolean } {
  const [data, setData] = useState<Bootstrap | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void window.harness["app:bootstrap"](undefined).then((result) => {
      if (!alive) return;
      if (result.ok) setData(result.value);
      else setError(result.error.message);
    }).catch((cause: unknown) => alive && setError(cause instanceof Error ? cause.message : "Unable to start"));
    return () => { alive = false; };
  }, []);
  return { data, error, loading: !data && !error };
}
