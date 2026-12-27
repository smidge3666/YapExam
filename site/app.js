import {
  RELEASES_API_URL,
  RELEASES_PAGE_URL,
  detectPlatform,
  formatBytes,
  normalizeRelease,
  selectRelease,
} from "./releases.js";

const THEME_STORAGE_KEY = "yapexam-download-theme";
const CACHE_STORAGE_KEY = "yapexam-latest-release-cache-v1";
const CACHE_TTL_MS = 5 * 60 * 1000;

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
    // Clicking the backdrop outside the dialog window closes it.
    dialog.addEventListener("click", event => {
      if (event.target === dialog) {
        dialog.close();
      }
    });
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

function renderRelease(release) {
  const dot = document.getElementById("release-dot");
  const versionEl = document.getElementById("release-version");
  const versionPill = document.getElementById("version-pill");
  const releasesLink = document.getElementById("releases-link");

  const releasesUrl = release?.htmlUrl ?? RELEASES_PAGE_URL;
  if (versionPill) versionPill.href = releasesUrl;
  if (releasesLink) releasesLink.href = RELEASES_PAGE_URL;

  if (release) {
    if (dot) {
      dot.classList.toggle("is-prerelease", release.prerelease);
      dot.classList.toggle("is-ready", !release.prerelease);
    }
    if (versionEl) versionEl.textContent = release.tagName;
  } else {
    if (dot) dot.classList.remove("is-ready", "is-prerelease");
    if (versionEl) versionEl.textContent = "GitHub Releases";
  }

  // Windows window
  const winBox = document.getElementById("downloads-windows");
  if (winBox) {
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
          detail: "Coming in next release",
          url: releasesUrl,
          variant: "pending",
          arrow: "↗",
        }),
      );
    }
  }

  // Linux window
  const linuxBox = document.getElementById("downloads-linux");
  if (linuxBox) {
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
          detail: "GitHub Releases",
          url: releasesUrl,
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
          detail: "GitHub Releases",
          url: releasesUrl,
          variant: "pending",
          arrow: "↗",
        }),
      );
    }
    linuxBox.append(appImageGroup);
  }

  // Android window
  const androidBox = document.getElementById("downloads-android");
  if (androidBox) {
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
          detail: "GitHub Releases",
          url: releasesUrl,
          variant: "pending",
          arrow: "↗",
        }),
      );
    }

    if (agyApk) {
      androidBox.append(
        createDownloadButton({
          label: "Android ARM64 + AGY (.apk)",
          detail: formatBytes(agyApk.size),
          url: agyApk.url,
          variant: "secondary",
        }),
      );
    }
  }
}

function readCachedRelease() {
  try {
    const raw = sessionStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.savedAt !== "number" || Date.now() - parsed.savedAt > CACHE_TTL_MS) {
      return null;
    }
    return normalizeRelease(parsed.release);
  } catch {
    return null;
  }
}

function writeCachedRelease(rawRelease) {
  try {
    sessionStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify({ savedAt: Date.now(), release: rawRelease }));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

async function loadStaticSnapshot() {
  try {
    const res = await fetch("./latest-release.json", { cache: "no-cache" });
    if (!res.ok) return null;
    const json = await res.json();
    return normalizeRelease(json);
  } catch {
    return null;
  }
}

async function fetchLiveRelease() {
  const res = await fetch(RELEASES_API_URL, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  const releases = await res.json();
  const selected = selectRelease(releases);
  if (selected) {
    const rawMatch = Array.isArray(releases)
      ? releases.find(item => item && item.tag_name === selected.tagName)
      : null;
    if (rawMatch) writeCachedRelease(rawMatch);
  }
  return selected;
}

async function bootstrap() {
  initTheme();
  initDialogs();

  const platform = detectPlatform(navigator);
  renderDetectedPlatform(platform);

  const cached = readCachedRelease();
  if (cached) {
    renderRelease(cached);
    return;
  }

  const snapshot = await loadStaticSnapshot();
  if (snapshot) {
    renderRelease(snapshot);
  }

  try {
    const live = await fetchLiveRelease();
    if (live) {
      renderRelease(live);
    } else if (!snapshot) {
      renderRelease(null);
    }
  } catch {
    if (!snapshot) {
      renderRelease(null);
    }
  }
}

void bootstrap();
