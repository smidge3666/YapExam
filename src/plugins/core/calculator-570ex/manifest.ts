import type { PluginManifest } from "@shared/plugin-sdk.js";

export const manifest = {
  id: "core-calculator-570ex",
  name: "Scientific Calculator (570EX Layout)",
  version: "1.0.0",
  apiVersion: 1,
  minAppVersion: "0.1.0",
  description: "Calculate fractions, roots and trigonometry beside the paper. Insert a result into a written draft.",
  capabilities: ["ui", "storage", "paper.read", "paper.draft", "commands"],
} as const satisfies PluginManifest;
