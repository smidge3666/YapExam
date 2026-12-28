import { appPaths, sessionDir, subjectDir } from "../../app/main/paths.js";
import { importDurableIdb, result } from "../mobile/durable-backup.js";
import { INDEXED_DB_MARKER, mobileDurableDatabaseName } from "../mobile/durable-mobile.js";
import { MOBILE_DATA_ROOT, type MobileFsBackend } from "../mobile/fs-backend.js";
import sample from "./sample.json";

// Install the bundled, already analysed paper only in an empty library. Publish
// the subject last so a failed import cannot expose half a paper.
export async function installSample(fs: MobileFsBackend) {
  const paths = appPaths(MOBILE_DATA_ROOT);
  const { subject, paper, snapshot } = sample;
  const destination = subjectDir(paths, subject.id);
  const marker = sessionDir(paths, subject.id, paper.id) + "/analysis-v5.sqlite";
  try { await fs.mkdir(paths.subjectsDir, 0o700); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  const requireEmptyLibrary = async () => {
    if ((await fs.readdir(paths.subjectsDir)).length) throw new Error("Library already in use.");
  };
  await requireEmptyLibrary();
  const stage = MOBILE_DATA_ROOT + "/sample-staging";
  const dir = stage + "/sessions/" + paper.id;
  const createdAt = new Date().toISOString();
  const write = (path: string, data: string, encoding: BufferEncoding = "utf8") =>
    fs.writeFile(path, Buffer.from(data, encoding), 0o600);
  try { await fs.rm(stage, true); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const database = mobileDurableDatabaseName(marker);
  let importing = false;
  try {
    await fs.mkdir(stage, 0o700);
    await fs.mkdir(stage + "/sessions", 0o700);
    await fs.mkdir(dir, 0o700);
    await write(stage + "/subject.json", JSON.stringify({ ...subject, createdAt }));
    await write(dir + "/session.json", JSON.stringify({ ...paper, createdAt }));
    await write(dir + "/question.pdf", sample.question, "base64");
    await write(dir + "/scheme.pdf", sample.scheme, "base64");
    await write(dir + "/analysis-v5.sqlite", INDEXED_DB_MARKER);
    importing = true;
    await importDurableIdb(database, snapshot, indexedDB);
    await requireEmptyLibrary();
    await fs.rename(stage, destination);
    return subject.id;
  } catch (error) {
    try { await fs.rm(stage, true); } catch { /* preserve the installation error */ }
    if (importing) {
      try { await result(indexedDB.deleteDatabase(database)); } catch { /* best effort */ }
    }
    throw error;
  }
}
