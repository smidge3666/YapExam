// Real Settings interactions plus isolated layout fixtures for non-Settings surfaces.
import assert from "node:assert/strict";
import { withMobileRenderer } from "./smoke/mobile-renderer.mjs";
import { waitForRenderer } from "./smoke/harness.mjs";

function appearance() {
  const el = selector => document.querySelector(selector);
  const nav = el(".settings-nav");
  const panel = el(".settings-current");
  const check = (ok, description) => { if (!ok) throw Error(innerWidth + "px: " + description); };
  const fits = element => element.scrollWidth <= element.clientWidth + 1;
  const rect = element => element.getBoundingClientRect();
  check(fits(el(".settings-window")) && fits(panel) && rect(el(".settings-window")).bottom <= innerHeight + 1, "viewport overflow");
  check(nav.scrollWidth > nav.clientWidth && getComputedStyle(nav).touchAction === "pan-x", "horizontal tab strip");
  check(nav.children.length === 8 && [...nav.children].every(tab => tab.offsetHeight >= 44 && fits(tab)), "tab sizes");
  const top = rect(nav).top;
  panel.scrollTop = panel.scrollHeight;
  check(panel.scrollTop > 0 && rect(nav).top === top, "content scrolls independently");
  panel.scrollTop = 0;
  for (const selector of [".theme-swatch-card", ".color-control"]) {
    const [first, second, third] = panel.querySelectorAll(selector);
    check(first.offsetHeight >= 44 && first.offsetTop === second.offsetTop && third.offsetTop > first.offsetTop, selector + " two columns");
  }
  for (const selector of [".preset-save", ".margin-row", ".overlay-colour-field", ".overlay-style-preview"]) {
    check(el(selector) && fits(el(selector)), selector + " overflow");
  }
  for (const selector of [".color-control", ".overlay-colour-picker", ".page-map-setting-row"]) {
    const label = el(selector);
    check(label.offsetHeight >= 44 && fits(label) && getComputedStyle(label).borderRadius === "999px", selector + " target");
    check(getComputedStyle(label, "::after").pointerEvents === "none", selector + " pointer interception");
    label.querySelector("input").focus();
    check(getComputedStyle(label).outlineWidth === "2px", selector + " focus");
  }
  check(getComputedStyle(el(".theme-swatch-card")).borderRadius === "999px", "theme swatch radius");
}

function swipe() {
  const target = document.querySelector(".settings-current");
  const fire = (type, x) => {
    const touch = new Touch({ identifier: 1, target, clientX: x, clientY: 220 });
    target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true,
      touches: type === "touchend" ? [] : [touch], changedTouches: [touch] }));
  };
  const start = target.getBoundingClientRect().left;
  fire("touchstart", 300);
  fire("touchmove", 120);
  const current = target.getBoundingClientRect();
  const adjacent = document.querySelector(".settings-adjacent").getBoundingClientRect();
  if (Math.abs(current.left - start + 180) > 1 || Math.abs(current.right - adjacent.left) > 1) throw Error("Swipe pages separated");
  fire("touchend", 120);
  const style = getComputedStyle(target);
  if (!style.transitionProperty.includes("transform") || parseFloat(style.transitionDuration) <= 0) throw Error("No slide on release");
}

// Mount only the surrounding markup needed by each cross-screen style. Use
// actual layout, animation keyframes and pointer state in the production CSS.
function paperAndHome() {
  const root = document.createElement("div");
  root.style.cssText = "position:fixed;inset:0;background:white;z-index:99999;overflow:auto";
  root.innerHTML = `
    <div class="subject-hero"><button class="breadcrumb-link">Subject</button></div>
    <div class="paper-links"><button class="breadcrumb-link">Paper</button></div>
    <div class="paper-session-options"></div><div class="provider-add-options"></div>
    <div class="subject-session-options"></div><div class="model-picker-menu"></div>
    <div class="question-paper-page"><div class="page-bar-actions"><button class="secondary-button">Close</button></div></div>
    <div class="session-side-panel"><div class="analysis-slot"><div class="analysis-slot-actions">
      <button class="secondary-button">Edit</button><button class="danger-link">Remove</button>
    </div></div></div>
    <div class="choice-row"><button class="composer-icon answer-close">×</button><button class="pdf-swipe-toggle"></button></div>
    <div class="paper-panel-header"><div class="paper-side-navigation">
      <button role="tab">Analysis</button><button role="tab">Grading</button><button role="tab">MarkingSchemeWithLongLabel</button>
    </div></div>
    <div class="home-action-tiles"><button class="home-tile">New</button><button class="home-tile home-recent-tile">Recent</button></div>
    <div class="session-heatmap"><div class="session-heatmap-scroll">
      <div class="session-heatmap-grid" style="--heatmap-weeks:20"><div></div><div class="heatmap-tile"></div></div>
    </div></div>
    <button class="link-button"></button><button class="subject-settings-toggle"></button><button class="row"></button>
    <div class="session-row"><button class="session-entry"></button></div>
    <button class="pdf-draw-toggle"></button>
    <div class="pdf-viewer"><button id="press-target" class="pdf-overlay-box" style="position:fixed;left:10px;top:10px;width:80px;height:60px;z-index:99999;transition:none">Q</button></div>`;
  document.body.append(root);
  const el = selector => root.querySelector(selector);
  const style = selector => getComputedStyle(el(selector));
  const check = (ok, message) => { if (!ok) throw Error(message); };
  for (const selector of [".paper-session-options", ".provider-add-options", ".subject-session-options", ".model-picker-menu"]) {
    const frames = el(selector).getAnimations()[0].effect.getKeyframes();
    check(frames[0].opacity === "0" && frames.every(f => !f.scale && !f.transform), selector + " must fade without shrinking");
  }
  const transitions = (selector, props) => check(props.every(p => style(selector).transitionProperty.split(", ").includes(p)), selector + " press effects");
  transitions(".home-tile", ["scale", "transform", "background-color", "border-color"]);
  transitions(".pdf-draw-toggle", ["scale", "transform", "box-shadow", "filter"]);
  check(parseFloat(style(".pdf-draw-toggle").transitionDuration) > 0, "draw transition duration");
  for (const selector of [".subject-hero .breadcrumb-link", ".page-bar-actions button", ".subject-settings-toggle", ".link-button", ".row"]) {
    check(parseFloat(style(selector).minHeight) >= 44, selector + " touch target");
  }
  check(el(".paper-links button").offsetHeight >= 32, "paper breadcrumb");
  const icon = style(".composer-icon");
  check(icon.display === "none" && el(".pdf-swipe-toggle").offsetWidth >= 44 && el(".pdf-swipe-toggle").offsetHeight >= 44, "MCQ swipe toggle replaces close icon");
  const nav = el(".paper-side-navigation");
  check([...nav.children].every(b => b.scrollWidth <= b.clientWidth && b.offsetHeight >= 44), "wrapped tabs");
  nav.classList.add("with-plugins");
  nav.append(...Array.from({ length: 10 }, () => nav.firstElementChild.cloneNode(true)));
  nav.scrollLeft = 100;
  check(nav.scrollLeft > 0 && getComputedStyle(nav).scrollbarWidth === "thin", "plugin scroll");
  const tile = el(".home-tile"), recent = el(".home-recent-tile");
  check(tile.offsetTop === recent.offsetTop && tile.offsetLeft < recent.offsetLeft, "side by side tiles");
  const width = tile.offsetWidth;
  recent.remove();
  check(tile.offsetWidth > width, "single tile expands");
  const heatmap = el(".session-heatmap-grid");
  check(heatmap.scrollWidth <= heatmap.clientWidth && heatmap.clientWidth <= innerWidth, "compact heatmap");
  heatmap.dataset.annual = "true";
  heatmap.style.setProperty("--heatmap-weeks", "53");
  check(heatmap.offsetWidth >= 719 && el(".heatmap-tile").offsetWidth >= 10, "annual heatmap");
  for (const selector of [".session-entry", ".session-row"]) check(style(selector).borderRadius === "20px", selector);
  const buttons = [...root.querySelectorAll(".analysis-slot-actions button")];
  check(buttons.every(b => getComputedStyle(b).fontSize === "14px" && b.offsetHeight >= 44), "mobile Analysis");
  document.documentElement.removeAttribute("data-mobile");
  check(buttons.every(b => getComputedStyle(b).fontSize === "11px"), "desktop Analysis");
  const close = el(".page-bar-actions button"), height = close.offsetHeight;
  close.style.fontSize = "36px";
  check(height >= 28 && close.offsetHeight > height, "desktop Close grows with text");
  document.documentElement.dataset.mobile = "true";
}

async function checkPress({ evaluate, send }) {
  const mouse = (type, buttons) => send("Input.dispatchMouseEvent", { type, x: 40, y: 30, button: "left", buttons, clickCount: 1 });
  for (const mode of ["normal", "stimulus", "review-disabled", "writing"]) {
    await evaluate(`{
      const box = document.querySelector('#press-target');
      box.toggleAttribute('data-stimulus', '${mode}' === 'stimulus');
      box.toggleAttribute('data-review-disabled', '${mode}' === 'review-disabled');
      box.parentElement.dataset.writing = String('${mode}' === 'writing');
    }`);
    await mouse("mousePressed", 1);
    const opacity = await evaluate("getComputedStyle(document.querySelector('#press-target')).opacity");
    await mouse("mouseReleased", 0);
    assert.equal(opacity, mode === "normal" ? "0.82" : "1", mode);
  }
}

await withMobileRenderer(async ({ send, evaluate }) => {
  const wait = expression => waitForRenderer(evaluate, expression, expression);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const run = fn => evaluate(`(${fn})()`);
  await click("button[title=Settings]");
  await wait("document.querySelector('.color-control')");
  for (const [width, height] of [[320, 568], [640, 360], [360, 640]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
    await run(appearance);
  }
  await click("[data-settings-tab=general]");
  await wait("document.querySelector('.sound-toggle')");
  assert.equal(await evaluate(`[...document.querySelectorAll('.sound-settings :is(label, input[type=range], button.secondary-button)')].every(el => el.offsetHeight >= 44)
    && getComputedStyle(document.querySelector('#sound-effects-volume')).touchAction === 'none'
    && getComputedStyle(document.querySelector('.sound-settings')).borderRadius === '20px'
    && document.querySelector('.sound-toggle').offsetWidth >= 44
    && document.querySelector('#sound-effects-enabled').offsetWidth === 22
    && document.querySelector('#sound-effects-enabled').offsetHeight === 22`), true);
  await run(swipe);
  await wait("document.querySelector('.settings-current[aria-label=appearance]') && !document.querySelector('.settings-adjacent')");
  await click("[data-settings-tab=models]");
  await wait("document.querySelector('.individual-models summary')");
  await click(".individual-models summary");
  assert.equal(await evaluate(`[...document.querySelectorAll('.routing-grid:not(.header)')].every(row =>
    row.scrollWidth <= row.clientWidth && row.children[0].offsetTop < row.children[1].offsetTop)
    && document.querySelector('.routing-grid:not(.header)') !== null`), true);
  await wait(`document.querySelector('.individual-models button[aria-label="Anki model"]:enabled')`);
  for (const [width, height] of [[960, 600], [1024, 768], [360, 640]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
    assert.equal(await evaluate(`['summary', 'button[aria-label="Anki model"]', 'button[aria-label="Anki thinking level"]']
      .every(selector => document.querySelector('.individual-models ' + selector)?.offsetHeight >= 44)`), true, width + "px Anki controls");
  }
  await click("[data-settings-tab=schemas]");
  await wait("document.querySelector('.schema-list-item:not(:disabled)')");
  await click(".schema-workspace .panel-head button");
  await wait("document.querySelector('.schema-id-input')");
  await send("Input.insertText", { text: "unsaved" });
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.schema-id-input')).paddingLeft === '14px' &&
    document.querySelector('.settings-current').scrollWidth <= document.querySelector('.settings-current').clientWidth`), true);
  for (const leave of [() => click(".settings-close-button"), () => click("[data-settings-tab=plugins]"), () => run(swipe)]) {
    await leave();
    await wait("document.querySelector('.schema-discard-dialog') && !document.querySelector('.settings-adjacent')");
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('.schema-discard-dialog .modal-actions')).position === 'sticky'
      && [...document.querySelectorAll('.schema-discard-dialog button')].every(b => b.offsetHeight >= 44 && b.getBoundingClientRect().bottom <= innerHeight)`), true);
    await click(".schema-discard-dialog [data-mobile-back]");
    await wait("document.querySelector('.schema-id-input')?.value === 'unsaved' && !document.querySelector('.schema-discard-dialog')");
  }
  await run(swipe);
  await wait("document.querySelector('.schema-discard-dialog')");
  await click(".schema-discard-dialog .primary-button");
  await wait("document.querySelector('.settings-current[aria-label=plugins]')");
  assert.ok((await evaluate('window.harness["subject:create"]({name:"Biology",settings:{schemaId:null, customModels:[], roleOverrides:{}}})')).ok);
  await wait('document.querySelector(\'input[aria-label="Enable Anki"]\')');
  await click('input[aria-label="Enable Anki"]');
  const anki = "[...document.querySelectorAll('.sidebar-main-nav button')].find(b => b.lastChild.textContent === 'Anki')";
  await wait(anki);
  await click(".settings-close-button");
  await wait("!document.querySelector('.settings-window')");
  await evaluate("(" + anki + ").click()");
  await wait("document.querySelector('.anki-actions .subject-override')");
  await click(".anki-actions .subject-override");
  await wait("document.querySelector('.plugin-override .routing-grid .model-picker-trigger:enabled')");
  for (const [width, height] of [[320, 568], [640, 360], [960, 600], [360, 640]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
    assert.ok(await run(() => {
      const modal = document.querySelector(".anki-page dialog[open]");
      return modal.scrollWidth <= modal.clientWidth && modal.offsetWidth <= innerWidth &&
        [...document.querySelectorAll(".anki-page :is(.subject-override, .close-button, .model-picker-trigger)")].every(el => el.offsetHeight >= 44);
    }), width + "px subject override");
  }
  await click(".plugin-override .routing-grid .model-picker-trigger");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
  await wait("document.querySelector('.anki-page dialog[open]') && !document.querySelector('.plugin-override [aria-expanded=true]')");
  await click(".anki-page dialog .close-button");
  await wait("!document.querySelector('.anki-page dialog')");
  console.log("PASS Anki override layout and picker dismissal");
  await run(paperAndHome);
  await checkPress({ evaluate, send });
  console.log("PASS paper and Home controls");
  console.log("PASS Settings layout, sound targets, tab swipe and unsaved schema departure");
});
