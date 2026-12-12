import { afterEach, describe, expect, it, vi } from "vitest";
import { pdfAssetOptions } from "./pdf-viewer-config.js";

afterEach(() => vi.unstubAllGlobals());

describe("PDF.js asset transport", () => {
  it("retains the Desktop worker asset transport", () => {
    expect(pdfAssetOptions("app://renderer/index.html")).toEqual({
      cMapUrl: "app://renderer/pdf-assets/cmaps/",
      standardFontDataUrl: "app://renderer/pdf-assets/standard_fonts/",
      wasmUrl: "app://renderer/pdf-assets/wasm/",
      useWorkerFetch: true,
    });
  });
  it("loads mobile assets from the document thread without disabling the PDF worker", () => {
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    expect(pdfAssetOptions("https://localhost/")).toEqual({
      cMapUrl: "https://localhost/pdf-assets/cmaps/",
      standardFontDataUrl: "https://localhost/pdf-assets/standard_fonts/",
      wasmUrl: "https://localhost/pdf-assets/wasm/",
      useWorkerFetch: false,
    });
  });
});
