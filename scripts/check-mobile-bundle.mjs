// Inspect emitted code (including PDF.js worker) rather than treating a Node
// import mentioned in an SDK error message as an executable dependency.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../dist-mobile/", import.meta.url));
const forbidden = /^(?:node:|electron(?:\/|$)|@aws-sdk\/|http-proxy-agent(?:\/|$)|@agentclientprotocol\/|pdfjs-dist(?:\/|$))/;
const forbiddenText = /\belectron\b|@aws-sdk|http-proxy-agent|@agentclientprotocol|yapexam-role\.md|__vite-browser-external/i;
const violations = [];
let scanned = 0;
let imports = 0;
async function scan(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { await scan(path); continue; }
    if (!/\.(?:[cm]?js|css|html|json)$/.test(entry.name)) continue;
    scanned++;
    const source = await readFile(path, "utf8");
    if (forbiddenText.test(source)) violations.push(`${path}: forbidden desktop reference`);
    if (!/\.[cm]?js$/.test(entry.name)) continue;
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    function inspect(node) {
      let specifier;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier;
      if (ts.isCallExpression(node) &&
          (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
           ts.isIdentifier(node.expression) && node.expression.text === "require")) specifier = node.arguments[0];
      if (specifier && ts.isStringLiteralLike(specifier)) {
        imports++;
        if (forbidden.test(specifier.text)) violations.push(`${path}: ${specifier.text}`);
      }
      ts.forEachChild(node, inspect);
    }
    inspect(file);
  }
}
await scan(root);
if (!scanned) throw new Error("No mobile build output to inspect.");
if (violations.length) throw new Error(violations.join("\n"));
console.log(`Mobile bundle purity: ${scanned} text assets, ${imports} literal imports; 0 bare node: or PDF.js imports, 0 electron/@aws-sdk/http-proxy-agent references.`);
