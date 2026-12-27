import {
  RELEASES_API_URL,
  RELEASES_PAGE_URL,
  detectPlatform,
  formatBytes,
  buildUrl,
  normalizeRelease,
  selectRelease,
} from "./releases.js";

const THEME_STORAGE_KEY = "yapexam-download-theme";

const state = {
  latest: null,
  builds: {},
  channelByPlatform: {
    windows: "release",
    linux: "release",
    android: "release",
  },
};

function initTheme() {
  const root = document.documentElement;
  let stored = null;
  try {
    stored = localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    stored = null;
  }
  const prefersLight = window.matchMedia?.("(prefers-color-scheme: light)").matches;
  const initial = stored === "light" || stored === "dark" ? stored : (prefersLight ? "light" : "dark");
  root.dataset.theme = initial;

  const toggle = document.getElementById("theme-toggle");
  toggle?.addEventListener("click", () => {
    const next = root.dataset.theme === "light" ? "dark" : "light";
    root.dataset.theme = next;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors in restricted browsing modes.
    }
  });
}

function initDialogs() {
  for (const trigger of document.querySelectorAll("[data-open-platform]")) {
    trigger.addEventListener("click", () => {
      const platform = trigger.getAttribute("data-open-platform");
      const dialog = platform ? document.getElementById(`dialog-${platform}`) : null;
      if (dialog instanceof HTMLDialogElement && !dialog.open) {
        dialog.showModal();
      }
    });
  }

  for (const dialog of document.querySelectorAll("dialog.platform-dialog")) {
    if (!(dialog instanceof HTMLDialogElement)) continue;
    dialog.querySelector("[data-close-dialog]")?.addEventListener("click", () => {
      dialog.close();
    });
    dialog.addEventListener("click", event => {
      if (event.target === dialog) {
        dialog.close();
      }
    });
  }
}

function initChannelSwitches() {
  for (const group of document.querySelectorAll("[data-channel-group]")) {
    const platform = group.getAttribute("data-channel-group");
    if (!platform || !(platform in state.channelByPlatform)) continue;
    for (const btn of group.querySelectorAll("[data-channel]")) {
      btn.addEventListener("click", () => {
        const channel = btn.getAttribute("data-channel");
        if (channel !== "release" && channel !== "nightly") return;
        state.channelByPlatform[platform] = channel;
        syncChannelButtons(platform);
        renderPlatformOptions(platform);
      });
    }
  }
}

function syncChannelButtons(platform) {
  const group = document.querySelector(`[data-channel-group="${platform}"]`);
  if (!group) return;
  const active = state.channelByPlatform[platform];
  for (const btn of group.querySelectorAll("[data-channel]")) {
    const channel = btn.getAttribute("data-channel");
    const isActive = channel === active;
    btn.classList.toggle("is-active", isActive);
    btn.setAttribute("aria-selected", String(isActive));
    if (channel === "release") {
      btn.textContent = state.latest?.tagName ?? "Release";
    }
  }
}

function createDownloadButton({ label, detail, url, variant = "primary", arrow = "↓" }) {
  const link = document.createElement("a");
  link.className = "download-btn";
  if (variant === "secondary") link.classList.add("is-secondary");
  if (variant === "pending") link.classList.add("is-pending");
  link.href = url;

  const main = document.createElement("span");
  main.className = "download-btn-main";

  const labelEl = document.createElement("span");
  labelEl.className = "download-label";
  labelEl.textContent = label;

  main.append(labelEl);

  if (detail) {
    const sizeEl = document.createElement("span");
    sizeEl.className = "download-size";
    sizeEl.textContent = detail;
    main.append(sizeEl);
  }

  const arrowEl = document.createElement("span");
  arrowEl.className = "download-arrow";
  arrowEl.setAttribute("aria-hidden", "true");
  arrowEl.textContent = arrow;

  link.append(main, arrowEl);
  return link;
}

function createCommandBlock(command) {
  const wrap = document.createElement("div");
  wrap.className = "command-block";

  const code = document.createElement("code");
  code.className = "command-text";
  code.textContent = command;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "copy-btn";
  btn.textContent = "Copy";
  btn.setAttribute("aria-label", "Copy command");

  btn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(command);
      btn.textContent = "Copied";
      window.setTimeout(() => {
        btn.textContent = "Copy";
      }, 1400);
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  });

  wrap.append(code, btn);
  return wrap;
}

function renderDetectedPlatform(platform) {
  for (const tile of document.querySelectorAll(".platform-tile[data-open-platform]")) {
    const matches = Boolean(platform) && tile.getAttribute("data-open-platform") === platform;
    tile.classList.toggle("is-detected", matches);
  }
}

const nightlyOptions = {
  windows: [["Windows installer", "desktop", "yapexam-windows-setup"]],
  linux: [
    ["Debian / Ubuntu", "desktop", "yapexam-linux-deb"],
    ["AppImage", "desktop", "yapexam-linux-appimage"],
  ],
  android: [
    ["Android APK", "android", "yapexam-android-debug-apk"],
    ["Android Google APK · ARM64", "agy", "yapexam-android-agy-apk"],
  ],
};

function renderNightly(platform) {
  const box = document.getElementById(`downloads-${platform}`);
  const note = document.createElement("p");
  note.className = "option-note";
  note.textContent = "Sign in to GitHub, open the build and download the named ZIP under Artifacts.";
  box.replaceChildren(...nightlyOptions[platform].map(([label, workflow, detail], index) =>
    createDownloadButton({
      label,
      detail,
      url: buildUrl(workflow, state.builds[workflow]),
      variant: index ? "secondary" : "primary",
      arrow: "↗",
    }),
  ), note);
}

function renderPlatformOptions(platform) {
  if (state.channelByPlatform[platform] === "nightly") return renderNightly(platform);
  const release = state.latest;
  const fallbackUrl = release?.htmlUrl ?? RELEASES_PAGE_URL;
  const pendingDetail = "GitHub Releases";

  if (platform === "windows") {
    const winBox = document.getElementById("downloads-windows");
    if (!winBox) return;
    winBox.replaceChildren();
    const winAsset = release?.assets.windows.setup ?? null;
    if (winAsset) {
      winBox.append(
        createDownloadButton({
          label: "Windows Installer (.exe)",
          detail: formatBytes(winAsset.size),
          url: winAsset.url,
          variant: "primary",
        }),
      );
    } else {
      winBox.append(
        createDownloadButton({
          label: "Windows Installer (.exe)",
          detail: pendingDetail,
          url: fallbackUrl,
          variant: "pending",
          arrow: "↗",
        }),
      );
    }
    return;
  }

  if (platform === "linux") {
    const linuxBox = document.getElementById("downloads-linux");
    if (!linuxBox) return;
    linuxBox.replaceChildren();
    const deb = release?.assets.linux.deb ?? null;
    const appImage = release?.assets.linux.appImage ?? null;

    const debGroup = document.createElement("div");
    debGroup.className = "option-group";
    if (deb) {
      debGroup.append(
        createDownloadButton({
          label: "Debian / Ubuntu (.deb)",
          detail: formatBytes(deb.size),
          url: deb.url,
          variant: "primary",
        }),
        createCommandBlock(`sudo apt install ./${deb.name}`),
      );
    } else {
      debGroup.append(
        createDownloadButton({
          label: "Debian / Ubuntu (.deb)",
          detail: pendingDetail,
          url: fallbackUrl,
          variant: "pending",
          arrow: "↗",
        }),
      );
    }
    linuxBox.append(debGroup);

    const appImageGroup = document.createElement("div");
    appImageGroup.className = "option-group";
    if (appImage) {
      appImageGroup.append(
        createDownloadButton({
          label: "AppImage (.AppImage)",
          detail: formatBytes(appImage.size),
          url: appImage.url,
          variant: "secondary",
        }),
        createCommandBlock(`chmod +x ${appImage.name} && ./${appImage.name}`),
      );
    } else {
      appImageGroup.append(
        createDownloadButton({
          label: "AppImage (.AppImage)",
          detail: pendingDetail,
          url: fallbackUrl,
          variant: "pending",
          arrow: "↗",
        }),
      );
    }
    linuxBox.append(appImageGroup);
    return;
  }

  if (platform === "android") {
    const androidBox = document.getElementById("downloads-android");
    if (!androidBox) return;
    androidBox.replaceChildren();
    const standardApk = release?.assets.android.standard ?? null;
    const agyApk = release?.assets.android.agy ?? null;

    if (standardApk) {
      androidBox.append(
        createDownloadButton({
          label: "Android APK (.apk)",
          detail: formatBytes(standardApk.size),
          url: standardApk.url,
          variant: "primary",
        }),
      );
    } else {
      androidBox.append(
        createDownloadButton({
          label: "Android APK (.apk)",
          detail: pendingDetail,
          url: fallbackUrl,
          variant: "pending",
          arrow: "↗",
        }),
      );
    }

    const googleGroup = document.createElement("div");
    googleGroup.className = "option-group";
    if (agyApk) {
      googleGroup.append(
        createDownloadButton({
          label: "Android Google APK (.apk)",
          detail: formatBytes(agyApk.size),
          url: agyApk.url,
          variant: "secondary",
        }),
      );
    } else {
      googleGroup.append(
        createDownloadButton({
          label: "Android Google APK (.apk)",
          detail: pendingDetail,
          url: fallbackUrl,
          variant: "pending",
          arrow: "↗",
        }),
      );
    }
    const googleNote = document.createElement("p");
    googleNote.className = "option-note";
    googleNote.textContent = "Larger file — use this if you want to sign in with Google.";
    googleGroup.append(googleNote);
    androidBox.append(googleGroup);
  }
}

function renderAll(latest) {
  state.latest = latest;
  const dot = document.getElementById("release-dot");
  const versionEl = document.getElementById("release-version");
  const versionPill = document.getElementById("version-pill");
  const releasesLink = document.getElementById("releases-link");

  if (versionPill) versionPill.href = latest?.htmlUrl ?? RELEASES_PAGE_URL;
  if (releasesLink) releasesLink.href = RELEASES_PAGE_URL;

  if (latest) {
    if (dot) {
      dot.classList.toggle("is-prerelease", latest.prerelease);
      dot.classList.toggle("is-ready", !latest.prerelease);
    }
    if (versionEl) versionEl.textContent = latest.tagName;
  } else {
    if (dot) dot.classList.remove("is-ready", "is-prerelease");
    if (versionEl) versionEl.textContent = "GitHub Releases";
  }

  for (const platform of ["windows", "linux", "android"]) {
    syncChannelButtons(platform);
    renderPlatformOptions(platform);
  }
}

async function bootstrap() {
  initTheme();
  initDialogs();
  initChannelSwitches();
  renderDetectedPlatform(detectPlatform(navigator));
  renderAll(null);

  try {
    const res = await fetch("./latest-release.json", { cache: "no-cache" });
    if (res.ok) {
      const snapshot = await res.json();
      state.builds = snapshot.builds ?? {};
      renderAll(normalizeRelease(snapshot.latest));
    }
  } catch {
    // Direct GitHub links remain available when the snapshot is unavailable.
  }

  try {
    const res = await fetch(RELEASES_API_URL, { headers: { Accept: "application/vnd.github+json" } });
    if (res.ok) {
      const latest = selectRelease(await res.json());
      if (latest) renderAll(latest);
    }
  } catch {
    // Keep the bundled release when the public API is unavailable.
  }
}

void bootstrap();
