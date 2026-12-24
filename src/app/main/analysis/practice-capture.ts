import { createHash, randomUUID } from "node:crypto";
import type { Box, PageAnalysis, PageUnit, StoredGrade } from "@shared/analysis.js";
import { eligibleLocalChoice, type GradableUnit } from "@shared/gradable-unit.js";
import type { PracticeAsset, PracticeRegion, PracticeSnapshot } from "@shared/practice.js";
import { ankiSource } from "@shared/anki.js";
import { isFullPageEvidence, type PracticeDetail, practiceVisualEvidenceReady } from "@shared/practice.js";
import { assertGradeReview, hasVisualGradeSources, type DiagramLink, type LinkedDiagram } from "../grading/grader.js";
import { linksFor, linksForVisual, questionVisualLinks } from "../grading/grade-task.js";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { repairError } from "./manual-scheme.js";
import { pageKeyFor, parsePageKey } from "./run-manifest.js";
import { orderedFigureIds } from "./figure-links.js";
import type { ManifestDoc, PageDoc } from "./analysis-docs.js";
import { buildStructureSnapshot } from "./paper-structure-snapshot.js";
import { practiceContentDigest } from "../practice-store.js";

function check(ok: unknown, message: string): asserts ok { if (!ok) throw repairError(message); }
const sha = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const MAX_REGIONS = 24;
const MAX_BYTES = 16_000_000;
const incomplete = "Question context is incomplete. Review the original paper before saving.";

/** Remove only a long, completely opaque white suffix; preserve a generous
 * buffer after the last printed pixel. Unknown bitmap layouts stay untouched. */
export function cleanQuestionHeight(pixels: Uint8Array, width: number, height: number): number {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 2 || height < 2 ||
      pixels.length !== width * height * 4) return height;
  const stride = width * 4;
  let last = height - 1;
  for (; last >= 0; last--) {
    let white = true;
    for (let i = last * stride; i < (last + 1) * stride; i++) {
      if (pixels[i] !== 255) { white = false; break; }
    }
    if (!white) break;
  }
  if (last < 0) return height;
  const keep = Math.min(height, last + 1 + Math.max(24, Math.ceil(width * .025)));
  return height - keep >= Math.max(32, Math.ceil(height * .1)) ? keep : height;
}

/** Crop normal source pixels, never the viewer's composited or inverted image. */
export async function cropSourceImage(bytes: Uint8Array, box: Box | undefined, trimQuestion: boolean, allowWholePage = false) {
  const { nativeImage } = await import("electron");
  const page = nativeImage.createFromBuffer(Buffer.from(bytes));
  check(!page.isEmpty(), "Could not decode the original source page.");
  const {width,height} = page.getSize();
  const rect = box ? cropPixels(box,width,height,allowWholePage) : {x:0,y:0,width,height};
  let crop = box ? page.crop(rect) : page;
  check(!crop.isEmpty() && crop.getSize().width === rect.width && crop.getSize().height === rect.height, "Could not crop the source region.");
  if (trimQuestion) {
    const h = cleanQuestionHeight(crop.toBitmap(),rect.width,rect.height);
    if (h < rect.height) {
      crop = crop.crop({x:0,y:0,width:rect.width,height:h});
      check(!crop.isEmpty() && crop.getSize().width === rect.width && crop.getSize().height === h, "Could not trim the source region.");
    }
  }
  const png = box ? crop.toPNG() : Buffer.from(bytes);
  check(png.length > 0 && png.length <= ANALYSIS_CONFIG.imageBytesCap, "Source image exceeds the image size limit.");
  return {bytes: new Uint8Array(png), checksum: sha(png), visualDigest: sha(Buffer.concat([Buffer.from(`${crop.getSize().width}x${crop.getSize().height}:`),crop.toBitmap()]))};
}

/** Normalized boxes use [x,y,width,height]; keep all boundary pixels. */
export function cropPixels(box: Box, width: number, height: number, allowWholePage = false) {
  check(Array.isArray(box) && box.length === 4 && box.every(Number.isFinite), incomplete);
  const [x,y,w,h] = box;
  check(x >= 0 && y >= 0 && w > 0 && h > 0 && x+w <= 1 && y+h <= 1 && (allowWholePage || !(x === 0 && y === 0 && w === 1 && h === 1)), "Select a bounded source region, not the whole page.");
  const left = Math.floor(x*width), top = Math.floor(y*height);
  const right = Math.min(width, Math.ceil((x+w)*width)), bottom = Math.min(height, Math.ceil((y+h)*height));
  check(Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0 && right-left >= 2 && bottom-top >= 2, "Source region is too small.");
  return { x: left, y: top, width: right-left, height: bottom-top };
}

type Source = { page: PageAnalysis; part: PageUnit; index: number };
type PhysicalRef = { pageKey: string; partIndex?: number; fragmentId?: string; box?: Box };
const sameBox = (a: Box | undefined, b: Box | undefined) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
const physicalOrder = (a: {page: PageDoc; index: number}, b: {page: PageDoc; index: number}) =>
  a.page.pageNumber - b.page.pageNumber || a.index - b.index;
function v4Source(pages: readonly PageDoc[], unit: GradableUnit, ref: PhysicalRef, slot: "question" | "scheme") {
  const matching = pages.filter(p => p.pageKey === ref.pageKey);
  const page = matching[0];
  check(matching.length === 1 && page?.extractionVersion === 4 && page.status === "committed" &&
    page.runId === unit.runId && page.slot === slot && page.pageKey === pageKeyFor(slot,page.pageNumber) &&
    page.observation?.version === 4 && Number.isSafeInteger(ref.partIndex) && ref.partIndex! >= 0, incomplete);
  const part = page.observation.fragments[ref.partIndex!];
  check(part && ref.fragmentId === part.fragmentId && (!ref.box || sameBox(ref.box,part.box)), incomplete);
  return {page,part,index:ref.partIndex!};
}
function v4Ready(unit: GradableUnit) {
  check(!unit.structureReview && /^[a-f0-9]{64}$/.test(unit.structureRevision ?? "") &&
    unit.rubric?.contractVersion === 4 && unit.rubric.completeness === "complete" &&
    (unit.marks?.status === "resolved" || unit.marks?.status === "unknown") && typeof unit.requiresVisualGrading === "boolean", incomplete);
}
/** Rebind the full selected extraction, including failed pages, before a
 * verified unit can become an independent saved snapshot. Pure local work. */
export function assertPracticeStructure(manifest: ManifestDoc, pages: readonly PageDoc[], unit: GradableUnit): void {
  if (manifest.extractionVersion !== 4) {
    check(unit.structureRevision === undefined && unit.rubric?.contractVersion !== 4,incomplete);
    return;
  }
  v4Ready(unit);
  const structure = manifest.structure;
  check(structure && (structure.state === "ready" || structure.state === "review") && structure.promptHash &&
    structure.projection?.inputDigest === structure.inputDigest,incomplete);
  let digest: string;
  try {
    digest = buildStructureSnapshot({manifest,pages,pageCounts:structure.pageCounts,promptHash:structure.promptHash}).input.inputDigest;
  } catch { throw repairError(incomplete); }
  check(digest === structure.inputDigest && unit.structureRevision === sha(JSON.stringify([digest,unit.unitId,...(unit.choice ? [unit.choice] : []),
    unit.questionRepairRevision ?? null,unit.manualScheme?.revision ?? null,unit.structureReview ?? null])),incomplete);
}
function canonicalTasks(unit: GradableUnit) {
  const duplicates = new Set((unit.duplicateSources ?? []).map(s => s.fragmentId));
  return unit.fragments.filter(f => !duplicates.has(f.fragmentId!));
}
function source(pages: readonly PageAnalysis[], unit: GradableUnit, ref: {pageKey: string; partIndex?: number}, expected: string): Source {
  const page = pages.find(p => p.pageKey === ref.pageKey && p.runId === unit.runId && p.status === "committed" && p.slot === "question");
  check(page, incomplete);
  const candidates = page.units.map((part,index) => ({part,index})).filter(x => x.part.unitId === expected);
  const item = ref.partIndex === undefined ? (candidates.length === 1 ? candidates[0] : undefined) : candidates.find(x => x.index === ref.partIndex);
  check(item && !item.part.provisionalFamily, incomplete);
  return {page,...item};
}

export function stableQuestionLocator(unit: GradableUnit, pages: readonly PageDoc[]): string {
  if (unit.structureRevision !== undefined || unit.rubric?.contractVersion === 4) v4Ready(unit);
  if (unit.manualQuestion) {
    const first = unit.manualQuestion.regions[0];
    check(first && Number.isSafeInteger(first.pageNumber) && first.pageNumber > 0, incomplete);
    // A drawing names a specific durable question. Its label and physical page
    // do not identify its occurrence, even when it happens to be called "1".
    if (unit.rubric?.contractVersion === 4) {
      check(unit.runId.trim() && unit.unitId.trim(), incomplete);
      return "manual-v4:" + JSON.stringify([unit.runId,unit.unitId]);
    }
    return JSON.stringify([unit.manualQuestion.content.printedUnitId,first.pageNumber,1]);
  }
  if (unit.rubric?.contractVersion === 4) {
    const tasks = canonicalTasks(unit).map(ref => v4Source(pages,unit,ref,"question")).sort(physicalOrder);
    const first = tasks[0];
    check(first && unit.printedUnitId, incomplete);
    // The first canonical physical observation is independent of run IDs and
    // Formatter-generated keys. Explicit duplicate aliases are not anchors.
    return JSON.stringify([unit.printedUnitId,first.page.pageNumber,first.index+1]);
  }
  check(unit.fragments.length && !unit.driftFlags.includes("family_uncertain") && !unit.childCollisions?.length, incomplete);
  const label = unit.printedUnitId ?? unit.unitId;
  const first = source(pages,unit,unit.fragments[0]!,label);
  check(!first.part.isContinuation && !first.part.stimulusOnly && first.part.identityEvidence !== "roman_collision" && first.part.identityEvidence !== "roman_fragment", incomplete);
  // Physical page and occurrence within that label on that page are independent of
  // scheme revisions, run IDs and unrelated labels appearing before the question.
  const occurrence = first.page.units.slice(0,first.index+1).filter(p => p.unitId === label && !p.isContinuation && p.identityEvidence !== "roman_fragment").length;
  check(occurrence > 0, incomplete);
  return JSON.stringify([label,first.page.pageNumber,occurrence]);
}

function captureV4Evidence(unit: GradableUnit, pages: readonly PageDoc[], questionKeys: readonly string[], regions: PracticeRegion[] | undefined, schemaVisionGrading: boolean) {
  v4Ready(unit);
  check(regions === undefined, "Use Fix question to change verified question context.");
  check(unit.questionText.trim() && unit.fragments.length && unit.rubric!.schemeText.trim(), incomplete);
  const sources = [...canonicalTasks(unit),...(unit.stimulusSources ?? [])].map(ref => {
    check(ref.box && questionKeys.includes(ref.pageKey),incomplete);
    return v4Source(pages,unit,ref,"question");
  }).sort(physicalOrder);
  check(sources.length && new Set(sources.map(s => s.part.fragmentId)).size === sources.length, incomplete);
  check(sources.map(s => s.part.markdown).join("\n") === unit.questionText,incomplete);
  // Check every clickable alias and explicit figure source, even if it is
  // not used as another displayed question passage.
  for (const ref of unit.fragments) v4Source(pages,unit,ref,"question");
  for (const ref of unit.figureSources ?? []) v4Source(pages,unit,ref,ref.slot);
  for (const ref of unit.answerSpaces ?? []) {
    check(questionKeys.includes(ref.pageKey),incomplete);
    const {part} = v4Source(pages,unit,ref,"question");
    check(part.kind === "answer_space" && part.requiresVisualGrading === ref.requiresVisualGrading,incomplete);
  }
  if (!unit.manualScheme) {
    const refs = unit.rubric!.fragments;
    check(refs.length && refs.length === unit.schemeRegions?.length,incomplete);
    const rubric = refs.map((ref,i) => {
      const region = unit.schemeRegions![i]!;
      const s = v4Source(pages,unit,ref,"scheme");
      check(region.pageNumber === s.page.pageNumber && region.pageKey === ref.pageKey &&
        region.partIndex === ref.partIndex && region.fragmentId === ref.fragmentId && sameBox(region.box,s.part.box),incomplete);
      return s;
    });
    check(new Set(rubric.map(s => s.part.fragmentId)).size === rubric.length &&
      rubric.every((s,i) => !i || physicalOrder(rubric[i-1]!,s) < 0) &&
      rubric.map(s => s.part.markdown).join("\n") === unit.rubric!.schemeText,incomplete);
  } else check(unit.manualScheme.content.schemeText === unit.rubric!.schemeText &&
    JSON.stringify(unit.manualScheme.regions) === JSON.stringify(unit.schemeRegions),incomplete);
  const assets: {pageKey:string;figureId:string|null;box:Box;evidenceKind?: "question" | "scheme"}[] = [];
  const seen = new Set<string>();
  const figureSources = (unit.figureSources ?? []).filter(f => f.slot === "question").map(ref => v4Source(pages,unit,ref,"question"));
  for (const {page,part} of [...sources,...figureSources]) {
    const figures = page.observation!.figures;
    for (const id of part.figureRefs) {
      const matching = figures.filter(f => f.id === id);
      check(matching.length === 1,incomplete);
      if (seen.has(id)) continue;
      const figure = matching[0]!;
      cropPixels(figure.box,1600,1600);
      assets.push({pageKey:page.pageKey,figureId:id,box:figure.box});
      seen.add(id);
    }
  }
  const verifiedChoice = eligibleLocalChoice(unit);
  let gradingBlock: string | null = null;
  if (!verifiedChoice && !(unit.marks!.maximum! > 0)) gradingBlock = "The marking scheme or positive maximum is missing or incomplete.";
  if (!gradingBlock && unit.marks?.status === "conflict") gradingBlock = "The marking scheme or positive maximum is missing or incomplete.";
  if (!gradingBlock) try { assertGradeReview(unit); } catch { gradingBlock = "The marking scheme or question identity requires review."; }
  // Keep the same matched full pages as session grading. The verified
  // fragments above remain the source of the unit's text and rubric.
  if (!gradingBlock && !verifiedChoice && (unit.requiresVisualGrading || schemaVisionGrading || unit.answerSpaces?.some(s => s.requiresVisualGrading))) {
    const visual = linksForVisual(unit,pages);
    check(visual.length && visual.every(l => l.figureId === `source-page-${l.pageKey}`),incomplete);
    for (const l of visual) {
      check(l.box && l.evidenceKind,incomplete);
      cropPixels(l.box,1600,1600,true);
      assets.push({pageKey:l.pageKey,figureId:l.figureId,box:l.box,evidenceKind:l.evidenceKind});
    }
    check(practiceVisualEvidenceReady({unit,schemaVisionGrading,snapshotVersion:4,assets}),incomplete);
  }
  check(assets.length <= MAX_REGIONS,"Too many context regions.");
  return {locator:stableQuestionLocator(unit,pages),assets,
    stimuli:sources.map(s => ({pageKey:s.page.pageKey,text:s.part.markdown})),gradingBlock,capture:"automatic" as const};
}

export function captureEvidence(unit: GradableUnit, pages: readonly PageDoc[], questionKeys: readonly string[], schemeComplete: boolean, regions?: PracticeRegion[], manualPageCount?: number, partialQuestionRange = false, schemaVisionGrading = false) {
  if (unit.structureRevision !== undefined || unit.rubric?.contractVersion === 4) {
    v4Ready(unit);
    if (!unit.manualQuestion) return captureV4Evidence(unit,pages,questionKeys,regions,schemaVisionGrading);
  }
  if (unit.manualQuestion) {
    check(regions === undefined, "Use Fix question to change manually selected question context.");
    check(unit.questionText.trim(), incomplete);
    const locator = stableQuestionLocator(unit,pages);
    const question = questionVisualLinks(unit,pages);
    let gradingBlock: string | null = null;
    const maximum = unit.marks?.status === "resolved" ? unit.marks.maximum : null;
    const verifiedChoice = eligibleLocalChoice(unit);
    if (!unit.manualQuestion.contextComplete) gradingBlock = "Review context: the manually selected question may be incomplete.";
    if (!gradingBlock && (!schemeComplete && !unit.manualScheme || unit.rubric?.completeness !== "complete" || !unit.rubric?.schemeText.trim() || (!verifiedChoice && (typeof maximum !== "number" || !Number.isFinite(maximum) || maximum <= 0)) || unit.driftFlags.includes("rubric_undercoverage") || unit.driftFlags.includes("question_only"))) gradingBlock = "The marking scheme or positive maximum is missing or incomplete.";
    if (!gradingBlock) try { assertGradeReview(unit); } catch { gradingBlock = "The marking scheme or question identity requires review."; }
    if (!gradingBlock && typeof unit.requiresVisualGrading !== "boolean") gradingBlock = "Visual grading classification is missing. Fix the question and update this card.";
    const visual = !gradingBlock && !verifiedChoice && (unit.requiresVisualGrading || schemaVisionGrading || unit.answerSpaces?.some(s => s.requiresVisualGrading));
    const links = visual ? linksForVisual(unit,pages) : question;
    check(links.length > 0 && links.length <= MAX_REGIONS, incomplete);
    const assets = links.map(l => {
      check(l.box, incomplete);
      cropPixels(l.box,1600,1600,l.evidenceKind === "scheme" || l.figureId.startsWith("manual-") || l.figureId.startsWith("source-answer-space-") || l.figureId === `source-page-${l.pageKey}`);
      return {pageKey:l.pageKey,box:l.box,figureId:l.figureId,evidenceKind:l.evidenceKind};
    });
    if (visual && unit.rubric?.contractVersion === 4)
      check(links.every(l => l.figureId === `source-page-${l.pageKey}`) &&
        practiceVisualEvidenceReady({unit,schemaVisionGrading,snapshotVersion:4,assets}),incomplete);
    return {locator,assets,stimuli:[{pageKey:pageKeyFor("question",unit.manualQuestion.regions[0]!.pageNumber),text:unit.questionText}],gradingBlock,capture:"automatic" as const};
  }
  check(unit.fragments.length && unit.questionText.trim() && !unit.driftFlags.includes("family_uncertain") && !unit.childCollisions?.length, incomplete);
  check(questionKeys.length && questionKeys.every(k => pages.some(p => p.pageKey === k && p.slot === "question" && p.runId === unit.runId && p.status === "committed")), incomplete);
  const label = unit.printedUnitId ?? unit.unitId;
  const own = unit.fragments.map(f => source(pages,unit,f,label));
  const stem = (unit.stimulusSources ?? []).map(s => source(pages,unit,s,label.split("(")[0]!));
  const first = own[0]!;
  check(!first.part.isContinuation && !first.part.stimulusOnly && own.every(s => s.part.identityEvidence !== "roman_collision"), incomplete);
  // A custom selected range can omit an earlier shared stem. For an automatic
  // capture require the contiguous prefix or a preceding, independently printed
  // family boundary in the committed range. Otherwise require local review.
  if (partialQuestionRange && regions === undefined) {
    const earliest = stem[0] ?? first;
    let boundary = false;
    const family = label.split("(")[0]!;
    for (let n = earliest.page.pageNumber; n >= 1; n--) {
      const p = pages.find(p => p.slot === "question" && p.pageNumber === n);
      if (!p) break;
      const earlier = n === earliest.page.pageNumber ? p.units.slice(0,earliest.index) : p.units;
      if (n === 1 || earlier.some(part => !part.isContinuation && !part.provisionalFamily && part.unitId.split("(")[0] !== family)) { boundary = true; break; }
    }
    check(boundary,"Review context: the selected page range may omit an earlier shared stem.");
  }
  // Verify the exact stitched text. A fragment omitted from the projection because its
  // overlay was missing must not silently disappear from a card.
  const stitch = (parts: Source[]) => parts.map(s => s.part.questionText).filter(Boolean).join("\n");
  const expectedText = stem.length ? stitch(stem) + "\n" + stitch(own) : stitch(own);
  check(expectedText === unit.questionText, incomplete);
  for (const group of [stem, own]) {
    for (let i=0; i<group.length; i++) {
      const s = group[i]!, prev = group[i-1];
      check(questionKeys.includes(s.page.pageKey) && (s.part.questionText?.trim() || s.part.isContinuation && !s.part.figureRefs.length), incomplete);
      if (prev) {
        const gap = pages.filter(p => p.slot === "question" && p.pageNumber > prev.page.pageNumber && p.pageNumber < s.page.pageNumber);
        const adjacent = s.page.pageNumber > prev.page.pageNumber && gap.length === s.page.pageNumber-prev.page.pageNumber-1 && gap.every(p => p.producer === "local_blank");
        check((adjacent && prev.page.openUnitAtPageEnd === prev.part.unitId && s.part.isContinuation) || (s.part.identityEvidence === "roman_fragment" && (adjacent || s.page === prev.page && s.index > prev.index)), incomplete);
      } else check(!s.part.isContinuation, incomplete);
    }
    const last = group.at(-1);
    if (last?.page.openUnitAtPageEnd === last?.part.unitId && last) {
      let n = last.page.pageNumber + 1;
      let next = pages.find(p => p.slot === "question" && p.pageNumber === n);
      while (next?.producer === "local_blank") { n += 1; next = pages.find(p => p.slot === "question" && p.pageNumber === n); }
      check(next && next.units[0] && !next.units[0].isContinuation && next.units[0].unitId !== last.part.unitId, incomplete);
    }
  }
  const locator = stableQuestionLocator(unit,pages);
  const manual = regions !== undefined;
  check(!manual || Array.isArray(regions) && regions.length > 0 && regions.length <= MAX_REGIONS, "Select at least one bounded context region.");
  let linked: DiagramLink[];
  try { linked = linksFor(unit,pages); } catch {
    if (!manual) throw repairError("Review context: a question figure link is missing or ambiguous.");
    // Explicitly reviewed regions may supply missing visuals. Keep other independently
    // established links and never create fake figure IDs for the reviewed regions.
    linked = [];
    const seen = new Set<string>();
    for (const {page,part} of [...stem,...own]) {
      const figures = new Map(page.figures.map(f => [f.id,f]));
      if (figures.size !== page.figures.length) continue;
      for (const id of orderedFigureIds(part.questionText ?? "",part.figureRefs,figures) ?? []) {
        const key = JSON.stringify([page.pageKey,id]);
        if (!seen.has(key)) linked.push({pageKey:page.pageKey,figureId:id,box:figures.get(id)!.box});
        seen.add(key);
      }
    }
  }
  const assets: {pageKey:string;figureId:string|null;box:Box;evidenceKind?: "question" | "scheme"}[] = [];
  for (const l of linked) {
    try {
      check(l.box,incomplete);
      cropPixels(l.box,1600,1600);
      assets.push({pageKey:l.pageKey,figureId:l.figureId,box:l.box});
    } catch (error) {
      if (!manual) throw error;
    }
  }
  for (const r of regions ?? []) {
    const parsed = r && typeof r.pageKey === "string" && parsePageKey(r.pageKey);
    check(parsed && parsed.slot === "question" && r.pageKey === pageKeyFor("question",parsed.pageNumber) && Number.isSafeInteger(manualPageCount) && parsed.pageNumber <= manualPageCount!, "Choose a valid page of the original question PDF.");
    assets.push({pageKey:r.pageKey,figureId:null,box:r.box});
  }
  check(assets.length <= MAX_REGIONS, "Too many context regions.");
  for (const a of assets) cropPixels(a.box,1600,1600);
  let gradingBlock: string | null = manual ? "Manually reviewed context is not mapped to the grading figure contract." : null;
  const maximum = unit.marks?.status === "resolved" ? unit.marks.maximum : null;
  if (!gradingBlock && (!schemeComplete && !unit.manualScheme || unit.rubric?.completeness !== "complete" || !unit.rubric?.schemeText.trim() || typeof maximum !== "number" || !Number.isFinite(maximum) || maximum <= 0 || unit.driftFlags.includes("rubric_undercoverage") || unit.driftFlags.includes("question_only"))) gradingBlock = "The marking scheme or positive maximum is missing or incomplete.";
  if (!gradingBlock) try { assertGradeReview(unit); } catch { gradingBlock = "The marking scheme or question identity requires review."; }
  if (!gradingBlock && typeof unit.requiresVisualGrading !== "boolean")
    gradingBlock = "Visual grading classification is missing. Reanalyse the original paper and update this card.";
  if (!gradingBlock && (unit.requiresVisualGrading || schemaVisionGrading)) {
    // Snapshot the same clean source regions that a paper grade would resolve.
    // Keep figure-only assets for the existing inline question display.
    const visual = linksForVisual(unit,pages);
    check(hasVisualGradeSources(unit, visual), incomplete);
    for (const l of visual) {
      check(l.box && l.evidenceKind, incomplete);
      cropPixels(l.box,1600,1600,l.evidenceKind === "scheme");
      assets.push({pageKey:l.pageKey,figureId:l.figureId,box:l.box,evidenceKind:l.evidenceKind});
    }
  }
  check(assets.length <= MAX_REGIONS, "Too many context regions.");
  // The ordered passages are the rendering projection; the stitched unit question
  // remains the grading projection. Each placeholder retains its source page.
  const stimuli = [...stem,...own].map(s => ({pageKey:s.page.pageKey,text:s.part.questionText ?? ""}));
  return {locator,assets,stimuli,gradingBlock,capture: manual ? "reviewed" as const : "automatic" as const};
}

/** Reuse the verified paper links before grading expands them to whole pages. */
export function ankiRegions(unit: GradableUnit, pages: readonly PageDoc[]) {
  const links = linksForVisual(unit, pages, "anki");
  check(links.length && links.length <= MAX_REGIONS, "Check the number of question and scheme regions.");
  return links.map(({ pageKey, box, figureId, evidenceKind }) => {
    check(box && evidenceKind, incomplete);
    cropPixels(box, 1600, 1600);
    return { pageKey, box, figureId, evidenceKind };
  });
}

/** The broker supplies original-theme full page pixels; crop before storage. */
export async function captureAssets(regions: ReturnType<typeof captureEvidence>["assets"], images: readonly LinkedDiagram[]): Promise<PracticeAsset[]> {
  check(regions.length === images.length, incomplete);
  if (!regions.length) return [];
  const out: PracticeAsset[] = [];
  let total = 0;
  for (const [i,r] of regions.entries()) {
    const image = images[i]!;
    check(image.pageKey === r.pageKey && image.figureId === (r.figureId ?? `practice-region-${i}`) && image.mimeType === "image/png" && image.evidenceKind === r.evidenceKind, "Could not obtain raw source pixels.");
    const cropped = r.evidenceKind
      ? await cropSourceImage(image.bytes,undefined,false)
      : await cropSourceImage(image.bytes,r.box,false);
    total += cropped.bytes.length;
    check(total <= MAX_BYTES, "Saved question images exceed the storage limit.");
    out.push({...r,id:randomUUID(),mimeType:"image/png",...cropped});
  }
  return out;
}

/** Grade rows must already have passed the session's exact current input-digest check. */
export function originalGradeSeed(grade: StoredGrade | null | undefined): PracticeSnapshot["originalGrade"] {
  if (!grade) return null;
  const max = grade.effectiveMaximum === undefined ? grade.schemeMaxMarks : grade.effectiveMaximum;
  return typeof max === "number" && Number.isFinite(max) && max > 0 && grade.finalMarks !== null && Number.isFinite(grade.finalMarks) && grade.finalMarks >= 0 && grade.finalMarks <= max ? {score:grade.finalMarks,max} : null;
}

export function practiceDigest(snapshot: Omit<PracticeSnapshot,"digest">): string {
  return practiceContentDigest(snapshot);
}

/** Practice can outlive its PDFs. Only crop regions from the stored snapshot. */
export async function practiceAnkiSource(card: PracticeDetail) {
  const source = ankiSource(card, card.latest?.answer ?? "");
  const pages = card.images.filter(isFullPageEvidence);
  if (!pages.length) return source;
  const { unit } = card;
  const manual = unit.manualQuestion;
  const questionRegion = (r: { pageNumber: number; box: Box }) =>
    ({ pageKey: pageKeyFor("question", r.pageNumber), box: r.box });
  const regions = [
    ...(manual?.stimulusRegions.length ? manual.stimulusRegions.map(questionRegion) : unit.stimulusSources ?? []),
    ...(manual ? manual.regions.map(questionRegion) : unit.fragments),
    ...(unit.answerSpaces ?? []).filter(r => r.requiresVisualGrading),
    ...(unit.figureSources ?? []).filter(r => r.slot === "question" || (!unit.choice && !unit.manualScheme)),
    ...(unit.choice ? [] : unit.schemeRegions ?? []).map(r => ({ pageKey: pageKeyFor("scheme", r.pageNumber), box: r.box })),
  ];
  const seen = new Set(card.images.filter(a => !isFullPageEvidence(a)).map(a => JSON.stringify([a.pageKey, a.box])));
  let total = source.images.reduce((sum, i) => sum + i.bytes.length, 0);
  for (const { pageKey, box } of regions) {
    const page = pages.find(p => p.pageKey === pageKey);
    const key = JSON.stringify([pageKey, box]);
    if (!page || seen.has(key) || (unit.choice && page.evidenceKind === "scheme")) continue;
    check(box && source.images.length < MAX_REGIONS, incomplete);
    const { bytes } = await cropSourceImage(page.bytes, box, false);
    total += bytes.length;
    check(total <= MAX_BYTES, "Saved question images exceed the storage limit.");
    source.images.push({ side: page.evidenceKind === "scheme" ? "back" : "front", bytes, mimeType: "image/png" });
    seen.add(key);
  }
  return source;
}
