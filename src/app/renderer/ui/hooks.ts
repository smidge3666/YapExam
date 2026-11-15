import { useCallback, useEffect, useState } from "react";
import type { AppNotification, Bootstrap, Result } from "@shared/types.js";
import type { IpcChannel, IpcRequest, IpcResponse, InvokableChannel } from "@shared/ipc.js";

export function useNotifications(): [readonly AppNotification[], (id: string) => void] {
  const [notifications, setNotifications] = useState<readonly AppNotification[]>([]);
  useEffect(() => window.harness.onNotification((notification) => {
    setNotifications((current) => [notification, ...current].slice(0, 5));
  }), []);
  const dismiss = useCallback((id: string) => setNotifications((current) => current.filter((n) => n.id !== id)), []);
  return [notifications, dismiss];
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
