# Security Policy

## Supported Versions

Security fixes are applied to `main` and released on the latest `0.x` release line.

| Version | Supported |
| --- | --- |
| Latest `0.2.x` release / `main` | Yes |
| Older releases | No |

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues, discussions, or pull requests.

Instead, use GitHub's **Private Vulnerability Reporting**:

- Open the [Security Advisories](https://github.com/smidge3666/YapExam/security/advisories/new) page and click **Report a vulnerability**.

### What to include

To help reproduce and fix the issue quickly, please include:

- Affected version and platform (Windows, Linux `.deb`/`.AppImage`, Android standard vs. AGY build, or web preview)
- Clear steps to reproduce or a minimal proof of concept
- Expected vs. actual security impact

Please **do not** include live API keys, OAuth tokens, personal user data, or copyrighted exam papers in your report.

## Scope and Trust Model

High-priority security areas in YapExam include:

- **Electron process isolation**: sandboxing, context isolation, web security, and preload/IPC boundaries
- **Secret isolation**: keeping API keys, OAuth tokens, and credentials in the main/native process and out of renderer state, diagnostic exports, logs, manifests, and error messages
- **Local filesystem and backup boundaries**: path traversal, arbitrary file reads/writes, or unsafe archive/ZIP handling
- **Android WebView and native bridges**: intent handling, OAuth callback flows, and Capacitor bridge permissions
- **Plugin trust gates**: bypassing the explicit user opt-in warning, Safe Mode pause, or capability/role declarations

Out of scope:

- **Malicious third-party plugins**: Third-party plugins run trusted code once explicitly installed and enabled by the user (see [docs/product.md](docs/product.md)). A vulnerability inside a user-installed third-party plugin is outside scope unless it bypasses YapExam's own opt-in, Safe Mode, or import validation controls.
- **Model output quality and upstream providers**: AI grading inaccuracies, hallucinations, or third-party AI provider outages and data-handling policies are not YapExam security vulnerabilities.

## Response Process

YapExam is currently maintained on a best-effort basis. After you submit a private advisory:

1. Receipt will be acknowledged as soon as practical (typically within a few days).
2. We will investigate, confirm severity, and work on a fix in a private temporary fork if needed.
3. Once a fix is ready, we will coordinate disclosure and credit (if desired) alongside the release.
