import { protocol } from "electron";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { stat } from "node:fs/promises";
import { basename } from "node:path";
import type { AppPaths } from "./paths.js";
import { assertId, sessionDir } from "./paths.js";
import { log } from "./logger.js";

/** Fixed filenames per slot. The renderer never supplies a filename or path. */
const PDF_SLOT_FILES: Readonly<Record<string, string>> = {
  question: "question.pdf",
  scheme: "scheme.pdf",
};

/** Registers the only Phase 2 privileged PDF scheme: question://subject/session/slot. */
export function registerQuestionProtocol(paths: AppPaths): void {
  protocol.handle("question", async (request) => {
    const parsed = new URL(request.url);
    let subjectId: string;
    let sessionId: string;
    let slot: string;
    try {
      const segments = parsed.pathname.split("/").filter(Boolean);
      if (parsed.username || parsed.password || parsed.hash || parsed.port || segments.length !== 1) throw new Error("Invalid PDF URL");
      const host = parsed.hostname.startsWith("id-") ? parsed.hostname.slice(3) : parsed.hostname;
      subjectId = assertId(host, "subjectId");
      sessionId = assertId(segments[0]!, "sessionId");
      // Exactly one query parameter, `slot`. Anything else is refused so the
      // URL shape cannot smuggle extra meaning into the handler.
      const keys = [...parsed.searchParams.keys()];
      if (keys.length !== 1 || keys[0] !== "slot") throw new Error("Invalid PDF slot parameter");
      slot = parsed.searchParams.get("slot") ?? "";
      // Allowlist of exactly the two known PDF slots. Anything else is refused
      // before any path join, so the scheme cannot be used to read other files.
      if (!PDF_SLOT_FILES[slot]) throw new Error(`Unknown PDF slot ${slot}`);
    } catch {
      return new Response("Bad request", { status: 400 });
    }
    const filePath = `${sessionDir(paths, subjectId, sessionId)}/${PDF_SLOT_FILES[slot]}`;
    const info = await stat(filePath).catch(() => null);
    if (!info?.isFile()) {
      // The viewer reports the typed document error over renderer:log; avoid a
      // second error record/toast here for the same cause.
      return new Response("Not found", { status: 404 });
    }

    const rangeHeader = request.headers.get("range");
    const match = rangeHeader?.match(/^bytes=(\d*)-(\d*)$/);
    let start = 0;
    let end = info.size - 1;
    if (match) {
      if (match[1]) start = Number(match[1]);
      if (match[2]) end = Number(match[2]);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= info.size) {
        return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${info.size}` } });
      }
      end = Math.min(end, info.size - 1);
      log.info("pdf.range", "PDF range request", { subjectId, sessionId, slot, start, end });
    } else {
      log.info("pdf.full", "PDF full request", { subjectId, sessionId, slot, bytes: info.size });
    }

    const length = end - start + 1;
    const stream = createReadStream(filePath, { start, end });
    const headers = new Headers({
      "Content-Type": "application/pdf",
      "Content-Length": String(length),
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
      "Content-Disposition": `inline; filename="${basename(filePath)}"`,
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Range",
      "Access-Control-Expose-Headers": "Accept-Ranges, Content-Length, Content-Range",
    });
    if (match) headers.set("Content-Range", `bytes ${start}-${end}/${info.size}`);
    return new Response(Readable.toWeb(stream) as unknown as ReadableStream, { status: match ? 206 : 200, headers });
  });
}
