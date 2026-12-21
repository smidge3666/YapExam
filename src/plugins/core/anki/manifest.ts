import type { PluginManifest } from "@shared/plugin-sdk.js";

export const manifest: PluginManifest = {
  id: "core-anki", name: "Anki", version: "1.0.0", apiVersion: 1, minAppVersion: "0.1.0",
  description: "Flag questions from papers or Practice. Draft flashcards locally or with a model, then export an Anki deck.",
  capabilities: ["ui", "storage", "paper.content", "agents"],
  agentRoles: [{
    id: "cards", name: "Card writer", prompt: "role.md", requiresVision: true,
    description: "Turn a saved question, its marking scheme, answer and figures into short recall cards.",
  }],
};
