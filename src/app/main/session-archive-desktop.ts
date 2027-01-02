/**
 * Desktop (Electron) `ShellHost.sessionArchive` implementation.
 *
 * Bridges Electron native open/save dialogs, SQLite durable snapshots,
 * and streaming ZIP32 I/O without exposing paths to the renderer.
 */

import { dialog, type BrowserWindow } from "electron";
import { basename } from "node:path";
import { rm } from "node:fs/promises";
import {
  SESSION_ARCHIVE_MAX_COMPRESSED_BYTES,
  SUBJECT_ARCHIVE_MAX_COMPRESSED_BYTES,
} from "@shared/session-archive.js";
import type { AppPaths } from "./paths.js";
import type { ClientPeer, SessionArchiveExportHandle, SessionArchiveHost } from "./router-host.js";
import {
  exportSqliteDurableSnapshot,
  importSqliteDurableSnapshot,
  inspectSqliteDurableSummary,
} from "./session-archive-sqlite.js";
import {
  extractSessionArchiveZip,
  validateExternalExportDestination,
  writeSessionArchiveZip,
} from "./session-archive-zip.js";

export function createDesktopSessionArchiveHost(
  paths: AppPaths,
  windowFor: (peer: ClientPeer) => BrowserWindow,
): SessionArchiveHost {
  return {
    inspectDurableSummary: (_subjectId, _sessionId, storagePath) => inspectSqliteDurableSummary(storagePath),
    exportDurable: (_subjectId, _sessionId, storagePath) => exportSqliteDurableSnapshot(storagePath),
    importDurable: (_subjectId, _sessionId, storagePath, snapshot) => importSqliteDurableSnapshot(storagePath, snapshot),
    async deleteDurable(_subjectId, _sessionId, storagePath) {
      await Promise.all([
        rm(storagePath, { force: true }).catch(() => undefined),
        rm(`${storagePath}-wal`, { force: true }).catch(() => undefined),
        rm(`${storagePath}-shm`, { force: true }).catch(() => undefined),
      ]);
    },
    async prepareExport(defaultName, peer, kind = "session"): Promise<SessionArchiveExportHandle | null> {
      const result = await dialog.showSaveDialog(windowFor(peer), {
        title: kind === "subject" ? "Export subject" : "Export session",
        defaultPath: defaultName,
        filters: [{ name: "YapExam Archive", extensions: ["yapexam"] }],
      });
      if (result.canceled || !result.filePath) return null;
      const destPath = result.filePath;
      // Validate external path outside userData immediately before acquiring the session lock.
      await validateExternalExportDestination(destPath, paths.userData);
      const maxCompressedBytes = kind === "subject" ? SUBJECT_ARCHIVE_MAX_COMPRESSED_BYTES : SESSION_ARCHIVE_MAX_COMPRESSED_BYTES;
      let written = false;
      return {
        async write(entries, check) {
          await writeSessionArchiveZip(destPath, paths.userData, entries, check, maxCompressedBytes);
          written = true;
        },
        async finish() {
          return written ? "saved" : "canceled";
        },
        async abort() {
          // Uncommitted temp files are already unlinked by writeSessionArchiveZip.
        },
      };
    },
    async pickArchive(peer) {
      const result = await dialog.showOpenDialog(windowFor(peer), {
        title: "Import YapExam archive",
        properties: ["openFile"],
        filters: [
          { name: "YapExam Archive", extensions: ["yapexam", "zip"] },
        ],
      });
      if (result.canceled || result.filePaths.length !== 1) return null;
      const path = result.filePaths[0]!;
      return { path, fileName: basename(path) };
    },
    extractArchive: (archivePath, stageDir) => extractSessionArchiveZip(archivePath, stageDir),
  };
}
