import { expect, it, vi } from "vitest";
import { createAndroidAntigravity } from "./antigravity.js";
import { deferred, fixture } from "./test-support/capacitor-drivers.js";
import { createCapacitorMobileDrivers } from "./capacitor-drivers.js";
import { mockAgy } from "./test-support/agy.js";

const input = {
  instructions: "Synthetic rubric", model: "B", maxOutputBytes: 1024, signal: new AbortController().signal,
  content: [{ type: "text" as const, text: "Synthetic answer" }, { type: "image" as const, data: "AAAA", mimeType: "image/png" }],
};

it("only installs the Android provider with a packaged CLI and discovers after native login without prompting", async () => {
  const { methods, bridge, replies } = mockAgy();
  const regular = await createCapacitorMobileDrivers(fixture().bridge);
  expect(regular.native.agy).toBeUndefined();
  const drivers = await createCapacitorMobileDrivers(fixture({
    ...bridge, getAppVersion: async () => ({ version: "fixture", agy: true }),
  }).bridge);
  const provider = createAndroidAntigravity(drivers.native.agy!);
  expect(bridge.agyStart).not.toHaveBeenCalled();
  const browser = vi.fn(), saved = vi.fn(async () => {});
  await provider.startLogin(browser, saved);
  await vi.waitFor(() => expect(provider.summary().connectionState).toBe("connected"));
  expect(browser).not.toHaveBeenCalled();
  expect(saved).toHaveBeenCalledOnce();
  expect(methods).toEqual(["initialize", "session/new"]);
  const admit = vi.fn(async () => { expect(methods.at(-1)).toBe("session/set_config_option"); });
  expect(await provider.dispatch(input, admit)).toBe("Test answer");
  expect(admit).toHaveBeenCalledOnce();
  expect(bridge.agyRequest.mock.calls.at(-1)?.[0].request.params).toEqual({ sessionId: "test", prompt: input.content });
  expect(bridge.agyStart.mock.calls.map(([op]) => op.instructions)).toEqual(["", input.instructions]);
  expect(bridge.agyClose.mock.calls.map(([op]) => op.completed)).toEqual([true, true]);
  expect(replies.size).toBe(0);
});

it("cancels a pending browser sign-in, suppresses late completion and reports only safe failures", async () => {
  const { bridge } = mockAgy();
  const login = deferred<{ outcome: "connected" }>();
  bridge.agyLogin.mockReturnValueOnce(login.promise);
  bridge.agyClose.mockImplementationOnce(async () => login.resolve({ outcome: "connected" }));
  const provider = createAndroidAntigravity(bridge);
  await provider.startLogin(vi.fn());
  await provider.cancelLogin();
  expect(bridge.agyClose).toHaveBeenCalledWith(bridge.agyLogin.mock.calls[0]![0]);
  expect(provider.summary().connectionState).toBe("disconnected");
  bridge.agyLogin.mockRejectedValueOnce(new Error("private"));
  await provider.startLogin(vi.fn());
  await vi.waitFor(() => expect(provider.loginStatus().error).toBe("unavailable"));
  expect(JSON.stringify(provider.loginStatus())).not.toContain("private");
  expect(bridge.agyStart).not.toHaveBeenCalled();
});

it("preserves failed admission and never replays a dropped mobile prompt", async () => {
  const { methods, bridge, replies } = mockAgy(true);
  const provider = createAndroidAntigravity(bridge);
  await provider.discover(input.signal);
  await expect(provider.dispatch(input, async () => { throw Error("admission"); })).rejects.toThrow("admission");
  expect(methods).not.toContain("session/prompt");
  await expect(provider.dispatch(input)).rejects.toMatchObject({ kind: "response" });
  expect(methods.filter(method => method === "session/prompt")).toHaveLength(1);
  expect(bridge.agyClose.mock.calls.map(([op]) => op.completed)).toEqual([true, false, false]);
  expect(replies.size).toBe(0);
});

it("closes a cancelled ACP turn without persisting its CLI files", async () => {
  const { bridge } = mockAgy();
  const provider = createAndroidAntigravity(bridge);
  await provider.discover(input.signal);
  const controller = new AbortController();
  await expect(provider.dispatch({ ...input, signal: controller.signal }, async () => {
    controller.abort();
  })).rejects.toMatchObject({ kind: "interrupted" });
  expect(bridge.agyClose).toHaveBeenLastCalledWith({ id: bridge.agyStart.mock.calls[1]![0].id, completed: false });
});
