import { protocol } from "electron";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { stat } from "node:fs/promises";
import { basename } from "node:path";
import type { AppPaths } from "./paths.js";
import { assertId, sessionDir } from "./paths.js";
import { log } from "./logger.js";

/** Registers the only Phase 2 privileged PDF scheme: question://subject/session. */
export function registerQuestionProtocol(paths: AppPaths): void {
  protocol.handle("question", async (request) => {
    log.info("pdf.request", "Question PDF request", { url: request.url, range: request.headers.get("range") });
    const parsed = new URL(request.url);
    let subjectId: string;
    let sessionId: string;
    try {
      if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.port || parsed.pathname.split("/").filter(Boolean).length !== 1) throw new Error("Invalid question URL");
      subjectId = assertId(parsed.hostname, "subjectId");
      sessionId = assertId(parsed.pathname.slice(1), "sessionId");
    } catch {
      return new Response("Bad request", { status: 400 });
    }
    const filePath = `${sessionDir(paths, subjectId, sessionId)}/question.pdf`;
    const info = await stat(filePath).catch(() => null);
    if (!info?.isFile()) {
      log.warn("pdf.missing", "Question PDF is missing", { subjectId, sessionId });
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
      log.info("pdf.range", "Question PDF range request", { subjectId, sessionId, start, end });
    } else {
      log.info("pdf.full", "Question PDF full request", { subjectId, sessionId, bytes: info.size });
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
