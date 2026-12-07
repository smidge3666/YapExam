# Offline CoS diagnostic seam

This isolated test utility is explicitly opted into by a caller. CoS exposes chat-scoped workspace and worker tools, but no supported external application inference interface was established. Do not register it as a provider, use browser automation, or interpret fixture results as live model evidence.

The caller prepares synthetic text for one role (Vision, Formatter or Grader). A single in-memory request may be outstanding; review returns its exact immutable text and opaque identifier. Approval must reference that identifier. Only after approval may the caller inject a bounded fixture reply against that same identifier. Cancel, abort, timeout and completion invalidate the identifier. No disk persistence, sockets, credentials, environment access, account sessions, automatic retry or provider fallback. Access is restricted to the process and the closure returned to the explicit caller; no renderer or IPC registration. The seam accepts only synthetic text, not PDF images, files or real student answers. The consumer must apply its normal role-specific validation; this utility does not grade or extract anything itself.

Run focused tests with `node --test scripts/cos-fixture-diagnostic.node-check.mjs`. This is a diagnostic contract only; integration with production caller interfaces and live provider coverage remain unverified.
