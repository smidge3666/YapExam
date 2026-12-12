import { useEffect, useId, useRef, useState } from "react";
import { DEEPGRAM_PROFILES, type DeepgramProfile, type DeepgramStatus } from "@shared/types.js";
import { APP_STRINGS, currentAppLanguage } from "../i18n.js";
import { isMobile } from "../mobile-lifecycle.js";

export function DeepgramProfileControl({ profile, mobile, onChange }: {
  profile: DeepgramProfile | null;
  mobile: boolean;
  onChange: (profile: DeepgramProfile) => void;
}) {
  const strings = APP_STRINGS[currentAppLanguage()];
  const groupName = useId();
  if (mobile) {
    return (
      <fieldset className="deepgram-profile-options" role="radiogroup" aria-labelledby={groupName}>
        <legend id={groupName}>{strings["providers.deepgram.profile"]}</legend>
        {DEEPGRAM_PROFILES.map((p) => (
          <label className="deepgram-profile-option" key={p}>
            <input type="radio" name={groupName} value={p} checked={profile === p}
              onChange={() => onChange(p)} />
            <span>{p}</span>
          </label>
        ))}
      </fieldset>
    );
  }
  return (
    <label className="field">
      {strings["providers.deepgram.profile"]}{" "}
      <select value={profile ?? ""} onChange={(e) => {
        const sttProfile = DEEPGRAM_PROFILES.find((p) => p === e.target.value);
        if (sttProfile) onChange(sttProfile);
      }}>
        <option disabled value="">{strings["providers.deepgram.select"]}</option>
        {DEEPGRAM_PROFILES.map((p) => (
          <option key={p} value={p}>{p}</option>
        ))}
      </select>
    </label>
  );
}

export function DeepgramSettings() {
  const [status, setStatus] = useState<DeepgramStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [tested, setTested] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const strings = APP_STRINGS[currentAppLanguage()];
  const api = window.harness;
  useEffect(() => {
    let current = true;
    void api["deepgram:status"](undefined).then((r) => {
      if (current && r.ok) setStatus(r.value);
    });
    return () => {
      current = false;
    };
  }, [api]);
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setTested(false);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  }
  function save() {
    if (!input.current || !input.current.value) return;
    const credential = input.current.value;
    input.current.value = ""; // Before IPC, including failures. Never prefill or keep it in React state.
    void run(async () => {
      const r = await api["deepgram:setCredential"]({ credential });
      if (r.ok) setStatus((s) => s && { ...s, ...r.value });
    });
  }
  return (
    <fieldset className="panel deepgram-settings" disabled={!status || busy}>
      <legend>{strings["providers.deepgram.label"]}</legend>
      {status && (
        <p role="status">
          {strings[status.configured ? "providers.deepgram.configured" : "providers.deepgram.missing"]}
        </p>
      )}
      {status && (!status.storageAvailable || status.weakStorage) && (
        <p className="banner" role="alert">
          {strings[status.storageAvailable ? "providers.deepgram.weak" : "providers.deepgram.unavailable"]}
        </p>
      )}
      <form className="deepgram-form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className="field">
          {strings["providers.deepgram.password"]}{" "}
          <input
            ref={input}
            type="password"
            maxLength={4096}
            required
            autoComplete="new-password"
            spellCheck={false}
          />
        </label>
        <button className="secondary-button" type="submit" disabled={!status?.storageAvailable}>
          {strings[status?.configured ? "providers.deepgram.replace" : "providers.deepgram.set"]}
        </button>
      </form>
      <DeepgramProfileControl profile={status?.sttProfile ?? null} mobile={isMobile()}
        onChange={(sttProfile) => {
          void run(async () => {
            const r = await api["deepgram:setProfile"]({ sttProfile });
            if (r.ok) setStatus((s) => s && { ...s, ...r.value });
          });
        }}
      />
      <button
        className="secondary-button"
        type="button"
        disabled={!status?.configured}
        onClick={() =>
          void run(async () => {
            const r = await api["deepgram:test"](undefined);
            setTested(r.ok);
          })
        }
      >
        {strings["providers.deepgram.test"]}
      </button>
      <button
        className="secondary-button"
        type="button"
        disabled={!status?.configured}
        onClick={() =>
          void run(async () => {
            const r = await api["deepgram:deleteCredential"](undefined);
            if (r.ok) setStatus((s) => s && { ...s, ...r.value });
          })
        }
      >
        {strings["providers.deepgram.delete"]}
      </button>
      {tested && <span role="status">{strings["providers.deepgram.tested"]}</span>}
    </fieldset>
  );
}
