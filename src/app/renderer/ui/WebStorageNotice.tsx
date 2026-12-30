import { useEffect, useRef, useState } from "react";

type Status = "off" | "requesting" | "enabled" | "denied" | "unsupported" | "error";

export function WebStorageNotice() {
  const [status, setStatus] = useState<Status | null>(null);
  const revision = useRef(0);
  const pending = useRef(false);

  useEffect(() => {
    async function check() {
      // The permission prompt itself can return focus before persist() settles.
      if (pending.current) return;
      const current = ++revision.current;
      try {
        const storage = navigator.storage;
        if (!storage?.persisted) return setStatus("unsupported");
        const enabled = await storage.persisted();
        if (current !== revision.current) return;
        setStatus(previous => {
          if (enabled) return previous === null ? null : "enabled";
          if (!storage.persist) return "unsupported";
          return previous === "denied" ? previous : "off";
        });
      } catch {
        if (current === revision.current) setStatus("error");
      }
    }
    void check();
    window.addEventListener("focus", check);
    return () => {
      ++revision.current;
      window.removeEventListener("focus", check);
    };
  }, []);

  async function enable() {
    if (pending.current) return;
    pending.current = true;
    ++revision.current;
    setStatus("requesting");
    try {
      if (!navigator.storage?.persist) return setStatus("unsupported");
      setStatus(await navigator.storage.persist() ? "enabled" : "denied");
    } catch {
      setStatus("error");
    } finally {
      pending.current = false;
    }
  }

  if (!status) return null;
  const title = {
    off: "Protect your saved work",
    requesting: "Requesting persistent storage…",
    enabled: "Persistent storage enabled",
    denied: "Your browser didn’t grant persistent storage",
    unsupported: "Persistent storage is unavailable here",
    error: "Couldn’t confirm persistent storage",
  }[status];
  return <aside className="web-storage-notice">
    <div role="status">
      <strong>{title}</strong>
      <p>{status === "enabled"
        ? "Clearing site data will still erase your work. Keep your original PDFs."
        : <>When space runs low, your browser may remove sessions, PDFs, drafts and settings.
          {status === "denied" || status === "error" ? " Check this site’s storage permissions and try again." :
            status === "unsupported" ? " Keep your original PDFs and avoid private browsing." : " Enable persistent storage to reduce this risk."}</>}</p>
    </div>
    {status !== "enabled" && status !== "unsupported" &&
      <button type="button" className="primary-button" onClick={() => void enable()} disabled={status === "requesting"}>
        {status === "denied" || status === "error" ? "Try again" : "Enable persistent storage"}
      </button>}
  </aside>;
}
