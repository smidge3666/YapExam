import type { Provider } from "@earendil-works/pi-ai";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";

// No native redirect listener in a browser. Keep the SDK's API-key auth and model catalogs.
export function builtinProviders(): Provider[] {
  return [openaiProvider(), anthropicProvider()].map(provider => ({
    ...provider, auth: { apiKey: provider.auth.apiKey },
  }));
}
