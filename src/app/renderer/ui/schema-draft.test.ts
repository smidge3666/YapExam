import { describe, expect, it } from "vitest";
import { editMarkSetting, editSchemaBody, editSchemaLanguage, inspectSchemaDraft, editSchemaVisionGrading } from "./schema-draft.js";

describe("schema draft", () => {
  it("preserves exact prose, comments and CRLF during language edit", () => {
    const source = "---\r\nlanguage: en # target\r\n---\r\n\r\n# Guide\r\n";
    const edited = editSchemaLanguage(source, "ms");
    expect(edited).toBe(source.replace("en #", '"ms" #'));
    expect(inspectSchemaDraft(edited)).toEqual({ mode: "structured", language: "ms", body: "\r\n# Guide\r\n" });
  });
  it("canonicalizes custom language tags using the existing policy without rewriting other bytes", () => {
    const source = "---\r\nlanguage: en # target\r\nvisionGrading: true\r\n---\r\n# Guide\r\n";
    const edited = editSchemaLanguage(source, "zh-hant-tw");
    expect(edited).toBe(source.replace("en #", '"zh-Hant-TW" #'));
    expect(inspectSchemaDraft(edited)).toMatchObject({mode: "structured", language: "zh-Hant-TW", visionGrading: true});
    expect(editSchemaLanguage(edited, "ZH-hant-tw")).toBe(edited);
    for (const invalid of ["", "en_US", " en", "zh-Hant-TW "]) expect(() => editSchemaLanguage(source, invalid)).toThrow();
  });
  it("edits the visual checkbox without rewriting comments, prose or newline style", () => {
    const source = '---\r\nlanguage: en # note\r\n---\r\n# guide\r\n';
    const enabled = editSchemaVisionGrading(source,true);
    expect(enabled).toBe(source.replace('# note\r\n','# note\r\nvisionGrading: true\r\n'));
    expect(inspectSchemaDraft(enabled)).toMatchObject({mode:'structured',visionGrading:true});
    const disabled = editSchemaVisionGrading(enabled,false);
    expect(disabled).toBe(enabled.replace('true','false'));
    expect(inspectSchemaDraft(disabled)).toMatchObject({mode:'structured',visionGrading:false});
    expect(inspectSchemaDraft(enabled.replace('true','"true"')).mode).toBe('raw');
  });
  it("sets and clears defaults while preserving comments, language and CRLF", () => {
    const raw = "---\r\nlanguage: ms\r\ndefaultMcqMarks: 3 # key\r\n---\r\nGuide";
    const text = editMarkSetting(raw, "defaultMcqMarks", 1);
    expect(text).toBe(raw.replace("3 #", "1 #"));
    const required = editMarkSetting(text, "requireMaximumMarks", true);
    expect(inspectSchemaDraft(required)).toMatchObject({ mode: "structured", defaultMcqMarks: 1, requireMaximumMarks: true });
    expect(editMarkSetting(required, "requireMaximumMarks", false)).toBe(text);
    const cleared = "---\r\nlanguage: ms\r\n---\r\nGuide";
    expect(editMarkSetting(text, "defaultMcqMarks", null)).toBe(cleared);
    expect(editMarkSetting(editMarkSetting(cleared, "defaultMarks", 3), "defaultMarks", null)).toBe(cleared);
    expect(editMarkSetting(cleared, "requireMaximumMarks", false)).toBe(cleared);
    expect(() => editMarkSetting("---\n{language: en, defaultMarks: 2}\n---", "defaultMarks", null)).toThrow();
    expect(() => editMarkSetting(text, "defaultMarks", 0.5)).toThrow();
  });
  it("preserves header when editing prose", () => {
    expect(editSchemaBody("---\nlanguage: zh-Hant\n---", "# Guide")).toBe("---\nlanguage: zh-Hant\n---\n# Guide");
  });
  it("leaves invalid and legacy input editable as raw source", () => {
    for (const source of ["---\nlanguage: [en]\n---\n", "---\nlanguage: en\nsections: []\n---\n", "not YAML"]) {
      expect(inspectSchemaDraft(source)).toEqual({ mode: "raw", language: null, body: source });
      expect(() => editSchemaLanguage(source, "ms")).toThrow();
    }
  });
});
