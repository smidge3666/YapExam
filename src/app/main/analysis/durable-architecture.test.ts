import { readdir, readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import ts from "typescript";

it("keeps production Pi Durable runtime imports in durable.ts only", async () => {
  const main = new URL("../", import.meta.url);
  const files = (await readdir(main, { recursive: true })).filter(name =>
    name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.startsWith("test-support/"));
  const references = (await Promise.all(files.map(async name => {
    const source = ts.createSourceFile(name, await readFile(new URL(name, main), "utf8"), ts.ScriptTarget.Latest, true);
    const matches = (n: ts.Node | undefined) => n && ts.isStringLiteral(n) && n.text.startsWith("@earendil-works/pi-durable");
    let usesRuntime = false;
    function walk(n: ts.Node) {
      if (ts.isImportDeclaration(n) && !n.importClause?.isTypeOnly && matches(n.moduleSpecifier) ||
          ts.isExportDeclaration(n) && !n.isTypeOnly && matches(n.moduleSpecifier) ||
          ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || n.expression.getText(source) === "require") && matches(n.arguments[0])) usesRuntime = true;
      ts.forEachChild(n, walk);
    }
    walk(source);
    return usesRuntime ? name : null;
  }))).filter(Boolean);
  expect(references).toEqual(["durable.ts"]);
});
