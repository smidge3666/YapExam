import { describe, expect, it } from "vitest";
import { editSchemaBody, editSchemaLanguage, inspectSchemaDraft } from "./schema-draft.js";

describe("schema draft", () => {
  it("preserves exact prose, comments and CRLF during language edit", () => {
    const source = "---\r\nlanguage: en # target\r\n---\r\n\r\n# Guide\r\n";
    const edited = editSchemaLanguage(source, "ms");
    expect(edited).toBe(source.replace("en #", '"ms" #'));
    expect(inspectSchemaDraft(edited)).toEqual({ mode: "structured", language: "ms", body: "\r\n# Guide\r\n" });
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
