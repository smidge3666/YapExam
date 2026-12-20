// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { SessionSummary } from "@shared/types.js";
import type { ViewerCallbacks } from "../pdf/controller.js";
import { PdfViewer } from "./PdfViewer.js";

let callbacks: ViewerCallbacks;
vi.mock("../pdf/controller.js", () => ({
  PdfViewerController: class {
    constructor(_host: HTMLElement, _key: string, handlers: ViewerCallbacks) { callbacks = handlers; }
    open() {}
    async dispose() {}
    setZoom() {}
    setPreloadPages() {}
    setBackgroundPaused() {}
    clearOverlay() {}
    setSelectedUnit() {}
    cancelReveal() {}
  },
}));

function Viewer() {
  const [focus,setFocus] = useState(true);
  return <PdfViewer focus={focus} onFocusChange={setFocus} label="Paper" documentKey="zoom/question"
    session={{id:"zoom",subjectId:"test"} as SessionSummary} url="test.pdf" />;
}

afterEach(() => {
  delete document.documentElement.dataset.mobile;
  vi.unstubAllGlobals();
});

it.each([false,true])("omits computed options and restores one rounded value on gesture exit (mobile %s)", async mobile => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  if (mobile) document.documentElement.dataset.mobile = "true";
  const host = document.createElement("div");
  const root = createRoot(document.body.appendChild(host));
  try {
    await act(async () => root.render(<Viewer />));
    const select = host.querySelector("select")!;
    const scroll = host.querySelector(".pdf-scroll")!;
    const labels = () => Array.from(select.options, o => o.text);
    const initial = labels();
    expect(initial).toContain("Fill");
    for (const zoom of [1.253,1.003,1.997,1.376]) {
      act(() => {
        select.value = "focus";
        select.dispatchEvent(new Event("change",{bubbles:true}));
      });
      act(() => callbacks.onFocusZoom!(zoom));
      expect(select.value).toBe("focus");
      expect(labels()).toEqual(initial);
      act(() => {
        if (mobile) {
          const touches = [1,2].map(identifier => ({identifier, target:scroll, clientX:identifier*50, clientY:100}));
          for (const type of ["touchstart","touchend"]) window.dispatchEvent(Object.assign(new Event(type), {
            touches:type === "touchstart" ? touches : [], changedTouches:touches,
          }));
        } else scroll.dispatchEvent(new WheelEvent("wheel",{ctrlKey:true,deltaY:zoom === 1.997 ? -120 : -1}));
      });
      expect(select.value).toBe(String(Math.round(zoom * 100)/100));
      expect(new Set(labels()).size).toBe(labels().length);
      expect(labels()).not.toContain("100%");
      expect(labels()).toHaveLength(initial.length + (zoom === 1.376 ? 1 : 0));
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
