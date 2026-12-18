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

  <p><em>A desktop AI harness for working through real exam papers—without juggling PDFs, notebooks, and chat tabs.</em></p>

  <p><strong>In development</strong></p>
</div>

---

Practising past papers with AI usually means bouncing between a question PDF, a marking scheme, a scratchpad, and a chat window. **YapExam** is a desktop harness built specifically around that loop.

Drop in a question paper and its official marking scheme. YapExam maps detected questions onto the original PDF, lets you answer however you think best—typing, speaking, or writing by hand—and feeds your work to your chosen models using the real marking scheme as evidence.

<!-- Uncomment once a screenshot or demo GIF is available.
<p align="center">
  <img src="docs/assets/preview.png" alt="YapExam workspace preview" width="850" />
</p>
-->

## Features

- **Direct-on-PDF Paper Analysis** — Import a question paper alongside its marking scheme. YapExam identifies individual questions, links them to their marking criteria, and places interactive answer boxes directly over the original PDF.

- **Answer Your Way**
  - **Type** using the built-in answer composer.
  - **Speak** your answers with integrated speech recognition.
  - **Write or draw** directly onto the question paper with a mouse or stylus.

- **Mark-Scheme-Grounded Grading** — Get marks and explanations tied to the original marking scheme. When questions, diagrams, or handwritten working require it, YapExam uses visual grading. Missing or conflicting required evidence blocks grading rather than guessing.

- **Practice Collection** — Save difficult questions from any session to your personal Practice collection. Revisit them later, reveal marking schemes on demand, and re-attempt questions independently of the original paper.

- **Bring Your Own Models (BYOK)** — Connect supported AI providers using your own API keys or supported account connections. Assign different models to paper analysis, answer formatting, and grading. No single-provider lock-in.

- **Configurable Setup** — Adjust themes, question overlays, PDF appearance, writing tools, model assignments, agent instructions, and examination schemas to fit how you study.

## Local-First Storage

Your papers, sessions, and saved Practice questions are stored **locally on your machine**. AI-assisted features send the necessary inputs to your configured providers when requested; their own data-handling policies apply.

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
  Download `YapExam-*-android-debug.apk` on your Android device and allow installing from your browser or file manager. Because this is currently a debug APK, switching to a release-signed APK in the future will require a one-time reinstall.

## Getting Started

1. **Create a subject** to organise your papers.
2. **Connect a supported AI provider** and assign your preferred models.
3. **Import a question paper** and its marking scheme.
4. **Analyse the paper** to map questions and overlays.
5. **Start answering questions.**

## Development

Built with **Electron**, **React**, **TypeScript**, **PDF.js**, and **Pi**.

### Prerequisites

- **Node.js `22.19+`**

### Run Locally

```bash
# Install dependencies
npm ci

# Start in development mode
npm run dev
```

### Build Locally

```bash
npm run build
npm start
```

To package Linux binaries (`.deb` and `.AppImage`) into `dist/`:

```bash
npm run dist:linux
```

To publish a new GitHub Release automatically, bump the version in `package.json` and `android/app/build.gradle`, push a `v*` tag (e.g. `git tag v0.1.1 && git push origin v0.1.1`), or trigger the **Release Binaries** workflow manually in GitHub Actions.

### Tests & Typechecking

```bash
npm test
npm run typecheck
```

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

> **Note:** AI-generated marks are intended to support learning and should not be treated as official examination results.
