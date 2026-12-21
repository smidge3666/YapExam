import { ankiSource } from "@shared/anki.js";
import type { PracticeDetail } from "@shared/practice.js";
import type { AnswerAddress } from "@shared/voice.js";
import type { PluginContext } from "@shared/plugin-sdk.js";
import { unwrap } from "./host.js";

export async function flagForAnki(ctx: PluginContext, input: AnswerAddress | PracticeDetail) {
  let message: string;
  let tone: "success" | "error";
  try {
    const source = "images" in input
      ? ankiSource(input, input.latest?.answer ?? "")
      : await unwrap(window.harness["plugins:ankiCapture"](input));
    const { flag } = await import("../../../plugins/core/anki/library.js");
    const added = await flag(source);
    message = added ? "Question saved to Anki." : "Already in Anki. Your edits are unchanged.";
    tone = "success";
  } catch (error) {
    message = error instanceof Error && error.name === "Error" ? error.message : "Could not save this question to Anki.";
    tone = "error";
  }
  try { ctx.ui.showToast(message, tone); } catch { /* Disabled during capture. */ }
}
