// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { PdfScrollRail } from "./PdfScrollRail.js";

let cleanup: () => void;
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  cleanup = () => { act(() => root.unmount()); host.remove(); };

  const scroll = document.createElement("div");
  scroll.id = "paper";
  const stack = scroll.appendChild(document.createElement("div"));
  stack.className = "pdf-page-stack";
  const size = { content: 2000, viewport: 500, track: 400, gutter: 10 };
  Object.defineProperties(scroll, {
    offsetWidth: { get: () => 610 + size.gutter },
    clientWidth: { value: 600 },
    clientLeft: { value: 10 },
    scrollHeight: { get: () => size.content },
    clientHeight: { get: () => size.viewport },
  });
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.hidden ? 0 : size.track;
  });
  const observe = vi.fn(), disconnect = vi.fn();
  let resize: () => void;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize = callback; }
    observe = observe;
    disconnect = disconnect;
  });
  const onInteract = vi.fn(), bubbled = vi.fn();
  const scrollRef = { current: scroll };
  const render = (active: boolean) => act(() => root.render(
    <div onPointerDown={bubbled} onPointerMove={bubbled} onPointerUp={bubbled}>
      <PdfScrollRail active={active} scrollRef={scrollRef} label="Scroll paper" onInteract={onInteract} />
    </div>
  ));
  const visible = () => host.querySelector<HTMLDivElement>('[role="scrollbar"]:not([hidden]):not([aria-hidden="true"])');
  render(true);
  const rail = host.querySelector<HTMLDivElement>('[role="scrollbar"]')!;
  const thumb = rail.querySelector<HTMLElement>(".pdf-scroll-thumb")!;
  vi.spyOn(rail, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 50, 28, 400));
  rail.setPointerCapture = vi.fn();
  rail.releasePointerCapture = vi.fn();
  const pointer = (type: string, clientY: number, pointerType = "mouse", pointerId = 1, button = 0) => {
    const event = new PointerEvent(type, { pointerId, pointerType, clientY, button, bubbles: true, cancelable: true });
    act(() => { rail.dispatchEvent(event); });
    return event;
  };
  return { scroll, stack, rail, thumb, render, pointer, size, visible, resize: () => act(resize),
    observe, disconnect, onInteract, bubbled };
}

it("tracks overflow, stack and viewport changes and disconnects when inactive", () => {
  const { scroll, stack, rail, thumb, size, render, visible, resize, observe, disconnect } = setup();
  expect(observe).toHaveBeenCalledWith(scroll);
  expect(observe).toHaveBeenCalledWith(stack, { box: "border-box" });
  expect(observe).toHaveBeenCalledWith(rail);
  expect(scroll.style.getPropertyValue("--pdf-right-gutter")).toBe("10px");
  expect(rail.getAttribute("aria-label")).toBe("Scroll paper");
  expect(rail.getAttribute("aria-controls")).toBe(scroll.id);
  expect(rail.getAttribute("aria-orientation")).toBe("vertical");
  expect(rail.hasAttribute("data-gesture-exclude")).toBe(true);
  expect(visible()).toBe(rail);
  expect(thumb.style.height).toBe("100px");
  expect(scroll.hasAttribute("data-overlay-scrollbar")).toBe(false);
  size.gutter = 0;
  resize();
  expect(scroll.hasAttribute("data-overlay-scrollbar")).toBe(true);
  for (const content of [501, 500]) {
    size.content = content;
    resize();
    expect(visible()).toBeNull();
    expect(rail.clientHeight).toBe(400);
    expect(scroll.hasAttribute("data-overlay-scrollbar")).toBe(false);
    expect(scroll.style.getPropertyValue("--pdf-right-gutter")).toBe("");
  }
  size.content = 20000;
  resize();
  expect(visible()).toBe(rail);
  expect(thumb.style.height).toBe("44px");
  expect(scroll.hasAttribute("data-overlay-scrollbar")).toBe(true);
  render(false);
  expect(rail.isConnected).toBe(false);
  expect(scroll.hasAttribute("data-overlay-scrollbar")).toBe(false);
  expect(scroll.style.getPropertyValue("--pdf-right-gutter")).toBe("");
  expect(disconnect).toHaveBeenCalledOnce();
});

it("leaves proportional travel on a 40px track even when the document almost fits", () => {
  const { size, resize, thumb, pointer, scroll } = setup();
  size.track = 40;
  resize();
  expect(thumb.style.height).toBe("20px");
  pointer("pointerdown", 60);
  for (const [delta, expected] of [[0, 0], [5, 375], [10, 750], [15, 1125], [20, 1500]] as const) {
    pointer("pointermove", 60 + delta);
    expect(scroll.scrollTop).toBe(expected);
  }
  pointer("pointerup", 80);
  scroll.scrollTop = 0;
  size.content = 520;
  resize();
  expect(thumb.style.height).toBe("24px");
  pointer("pointerdown", 60);
  pointer("pointermove", 68);
  expect(scroll.scrollTop).toBe(10);
});

it.each([0, 20, 31])("cancels capture at %ipx and recovers on resize without remounting", track => {
  const { size, resize, rail, thumb, pointer, onInteract, scroll, visible } = setup();
  size.gutter = 0;
  resize();
  pointer("pointerdown", 60);
  expect(rail.dataset.dragging).toBe("true");
  size.track = track;
  resize();
  expect(visible()).toBeNull();
  expect(rail.hidden).toBe(false);
  expect(rail.dataset.collapsed).toBe("true");
  expect(rail.dataset.dragging).toBeUndefined();
  expect(rail.releasePointerCapture).toHaveBeenCalledWith(1);
  expect(scroll.style.getPropertyValue("--pdf-right-gutter")).toBe("");
  expect(scroll.hasAttribute("data-overlay-scrollbar")).toBe(false);
  pointer("pointerdown", 180);
  expect(onInteract).toHaveBeenCalledOnce();
  size.track = 32;
  resize();
  expect(visible()).toBe(rail);
  expect(rail.dataset.collapsed).toBeUndefined();
  expect(thumb.style.height).toBe("16px");
  expect(scroll.hasAttribute("data-overlay-scrollbar")).toBe(true);
  pointer("pointermove", 75);
  expect(scroll.scrollTop).toBe(0);
  pointer("pointerdown", 56);
  pointer("pointermove", 64);
  expect(scroll.scrollTop).toBe(750);
});

it("coalesces external scrolling and cancels pending updates on teardown", () => {
  const { scroll, rail, thumb, render } = setup();
  let update: FrameRequestCallback;
  const raf = vi.fn((callback: FrameRequestCallback) => { update = callback; return 7; });
  const cancel = vi.fn();
  vi.stubGlobal("requestAnimationFrame", raf);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  const send = () => scroll.dispatchEvent(new Event("scroll"));
  send();
  scroll.scrollTop = 750;
  send();
  expect(raf).toHaveBeenCalledOnce();
  act(() => update(0));
  expect(rail.getAttribute("aria-valuenow")).toBe("50");
  expect(thumb.style.transform).toBe("translateY(150px)");
  send();
  render(false);
  expect(cancel).toHaveBeenCalledWith(7);
  send();
  expect(raf).toHaveBeenCalledTimes(2);
});

it.each(["mouse", "touch", "pen"])("grabs the thumb without jumping and isolates %s input", type => {
  const { scroll, rail, pointer, onInteract, bubbled, resize } = setup();
  scroll.scrollTop = 300;
  resize();
  // Track starts at 50, thumb at 110. Grab 15px inside the thumb.
  expect(pointer("pointerdown", 125, type).defaultPrevented).toBe(true);
  expect(scroll.scrollTop).toBe(300);
  expect(onInteract).toHaveBeenCalledOnce();
  expect(rail.setPointerCapture).toHaveBeenCalledWith(1);
  expect(rail.dataset.dragging).toBe("true");
  expect(pointer("pointermove", 215, type).defaultPrevented).toBe(true);
  expect(scroll.scrollTop).toBe(750);
  pointer("pointerup", 215, type);
  expect(rail.releasePointerCapture).toHaveBeenCalledWith(1);
  expect(rail.dataset.dragging).toBeUndefined();
  expect(bubbled).not.toHaveBeenCalled();
});

it.each(["pointercancel", "lostpointercapture"])("centres track jumps, clamps drags and stops on %s", end => {
  const { scroll, rail, pointer, onInteract } = setup();
  pointer("pointerdown", 250, "mouse", 1, 2);
  expect(onInteract).not.toHaveBeenCalled();
  pointer("pointerdown", 250);
  expect(scroll.scrollTop).toBe(750);
  pointer("pointerdown", 100, "touch", 2);
  pointer("pointermove", 180, "touch", 2);
  pointer("pointerup", 180, "touch", 2);
  expect(onInteract).toHaveBeenCalledOnce();
  expect(scroll.scrollTop).toBe(750);
  pointer("pointermove", 500);
  expect(scroll.scrollTop).toBe(1500);
  pointer("pointermove", 0);
  expect(scroll.scrollTop).toBe(0);
  pointer(end, 0);
  expect(rail.dataset.dragging).toBeUndefined();
  pointer("pointermove", 200);
  expect(scroll.scrollTop).toBe(0);
});

it("tolerates a synthetic pointer without capture support", () => {
  const { scroll, rail, pointer } = setup();
  rail.setPointerCapture = rail.releasePointerCapture = () => { throw new Error("No active pointer"); };
  pointer("pointerdown", 250, "pen");
  expect(scroll.scrollTop).toBe(750);
  pointer("pointerup", 250, "pen");
  expect(rail.dataset.dragging).toBeUndefined();
});
