<div align="center">
  <img src="src/app/renderer/public/icon.png" alt="YapExam app icon" width="72" />

  <h1>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wordmark-dark.png" />
      <source media="(prefers-color-scheme: light)" srcset="docs/assets/wordmark-light.png" />
      <img src="docs/assets/wordmark-light.png" alt="YapExam" width="330" />
    </picture>
  </h1>

  <p><strong>Practise past papers. Answer naturally. Learn from your mistakes.</strong></p>

  <p><em>A local-first desktop AI harness for working through real exam papers—without juggling PDFs, notebooks, and chat tabs.</em></p>

  <p><strong>In development</strong></p>
</div>

---

Drop in a question paper and its official marking scheme. **YapExam** scans and maps interactive question boxes directly onto the original PDF, lets you answer by typing, speaking, or writing by hand, and grades your work against the real marking scheme using your own models.

### Scan & Map Questions onto the PDF

<p align="center">
  <img src="docs/assets/demo-scan.gif" alt="Scanning an exam paper and mapping question boxes onto the PDF in YapExam" width="880" />
</p>

### Speak, Write & Grade Against the Marking Scheme

<p align="center">
  <img src="docs/assets/demo-answering.gif" alt="Voice dictation, direct-on-PDF handwriting, mark-scheme grading, and side-by-side rubric in YapExam" width="880" />
</p>

### Multiple Choice with Instant Local Scoring

<p align="center">
  <img src="docs/assets/demo-mcq.gif" alt="Answering multiple-choice questions with keyboard shortcuts and instant local scoring in YapExam" width="880" />
</p>

## Features

- **Direct-on-PDF Paper Analysis** — Scans question papers and marking schemes in parallel, links questions to their marking criteria, and places interactive overlays directly on the original PDF.
- **Answer Your Way** — **Type** in the floating composer, **speak** with live streaming dictation and auto-formatting, **write and draw** directly onto the paper (or a side-by-side Answer sheet), or step through **multiple-choice (A–E)** papers with keyboard shortcuts and optional instant local scoring.
- **Mark-Scheme-Grounded Grading** — Point-by-point marks, highlighted answer phrases, and side-by-side marking schemes. Uses visual grading for diagrams and handwritten workings, and blocks grading instead of guessing when required evidence is missing.
- **Practice Collection** — Save missed or tricky questions as self-contained snapshots (with figures and rubrics) to revisit, reveal schemes, or re-attempt independently later.
- **Bring Your Own Models (BYOK)** — Connect your preferred AI providers with your own API keys or supported account connections, and route Vision, Formatting, and Grading models independently.
- **Local-First & Configurable** — Papers, drawings, answers, and Practice cards stay locally on your device. Customise themes, PDF filters, shortcuts, agent prompts, exam schemas, and optional core plugins (570EX scientific calculator & Anki export).

## Download

Pre-release binaries are published on the [GitHub Releases](https://github.com/smidge3666/YapExam/releases) page:

- **Linux (`.deb`, Debian/Ubuntu x64)**
  ```bash
  sudo apt install ./YapExam-*-linux-amd64.deb
  ```
- **Linux (`.AppImage`, x64)**
  ```bash
  chmod +x YapExam-*-linux-x86_64.AppImage
  ./YapExam-*-linux-x86_64.AppImage
  ```
- **Android (`.apk`, debug build)**
  Download `YapExam-*-android-debug.apk` and install from your browser or file manager. Switching to a future release-signed APK will require a one-time reinstall.

## Getting Started

1. **Create a subject** and connect a supported AI provider in **Settings**.
2. **Import a question paper** and its marking scheme.
3. **Start analysis** to map questions onto the PDF, then answer by typing, speaking, or writing.

## Development

Built with **Electron**, **React**, **TypeScript**, **PDF.js**, and **Pi**. Requires **Node.js `22.19+`**.

```bash
npm ci               # Install dependencies
npm run dev          # Start in development mode
npm run build        # Build production bundle
npm start            # Preview production build
npm test             # Run unit tests
npm run typecheck    # Typecheck main, renderer, and mobile targets
npm run dist:linux   # Package Linux .deb and .AppImage into dist/
```

To publish a new GitHub Release, bump the version in `package.json` and `android/app/build.gradle`, push a `v*` tag (e.g. `git tag v0.1.1 && git push origin v0.1.1`), or trigger the **Release Binaries** workflow manually in GitHub Actions.

## Documentation

| Guide | Covers |
| --- | --- |
| [Product Specification](docs/product.md) | Core workflows and product scope |
| [Architecture](docs/architecture.md) | App structure, Electron processes, and local storage |
| [Paper Analysis](docs/analysis.md) | Question extraction, PDF overlays, and marking-scheme linking |
| [Grading & Schemas](docs/grading.md) | Text/visual grading pipelines and examination schemas |
| [Models & Providers](docs/providers.md) | Supported providers and per-task model routing |
| [Development & Testing](docs/testing.md) | Development setup, scripts, and automated tests |
| [Known Issues](docs/known-issues.md) | Current limitations and release blockers |

## Project Status

YapExam is **in development**. Pre-release builds for Linux (`.deb`, `.AppImage`) and Android (debug `.apk`) are available on [GitHub Releases](https://github.com/smidge3666/YapExam/releases). Broader examination coverage, live grading validation, release-signed Android builds, and Windows/macOS installers remain in progress.

> **Note:** AI-assisted features send only the inputs needed for the requested action to your configured providers (whose data-handling policies apply). AI-generated marks are intended to support learning and should not be treated as official examination results.
