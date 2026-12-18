const arity = { fraction: 2, mixed: 3, power: 1, sqrt: 1, cbrt: 1, root: 2, log: 2 };
export type Structure = keyof typeof arity;
export type Node = string | { kind: Structure; fields: Row[] };
export type Row = Node[];
type Cursor = { row: Row; offset: number };
export type Layer = "SHIFT" | "ALPHA" | "STO" | "RCL" | null;
export type History = { tree: Row; result: string };

export function validHistory(entry: History): boolean {
  let remaining = 256;
  const validRow = (row: Row, depth: number): boolean => depth <= 64 && Array.isArray(row) && row.every(node => {
    if (--remaining < 0) return false;
    if (typeof node === "string") return node.length <= 32;
    return node && typeof node.kind === "string" && Object.hasOwn(arity, node.kind) &&
      Array.isArray(node.fields) && node.fields.length === arity[node.kind] &&
      node.fields.every(field => validRow(field, depth + 1));
  });
  return typeof entry?.result === "string" && entry.result.length <= 256 && validRow(entry.tree, 0);
}

// The 10ˣ key inserts one base token. Show the same grouping that the parser sees.
export function tokenText(token: string, previous?: Node) {
  return token === "10" && typeof previous === "string" && /[\d.]$/.test(previous) ? "(10)" : token;
}

export function serialize(row: Row): string {
  return row.map((node, i) => {
    // Keep ordinary multiplication distinct from the single ×10ˣ key.
    if (typeof node === "string") return node === "×" ? "*" : tokenText(node, row[i - 1]);
    const [a, b, c] = node.fields.map(serialize);
    switch (node.kind) {
      case "fraction": return "((" + a + ")/(" + b + "))";
      case "mixed": return "mixed(" + a + "," + b + "," + c + ")";
      case "power": return "^(" + a + ")";
      case "sqrt": case "cbrt": return node.kind + "(" + a + ")";
      case "root": case "log": return node.kind + "(" + a + "," + b + ")";
    }
  }).join("");
}

/** Cursor locations are gaps in rows, in depth-first reading order. */
export class Editor {
  tree: Row = [];
  cursor: Cursor = { row: this.tree, offset: 0 };
  layer: Layer = null;
  private historyIndex = -1;
  private pending: Row = [];

  private positions() {
    const positions: Cursor[] = [];
    const visit = (row: Row) => {
      positions.push({ row, offset: 0 });
      row.forEach((node, i) => {
        if (typeof node !== "string") node.fields.forEach(visit);
        positions.push({ row, offset: i + 1 });
      });
    };
    visit(this.tree);
    return positions;
  }
  move(step: 1 | -1) {
    const all = this.positions();
    const index = all.findIndex(p => p.row === this.cursor.row && p.offset === this.cursor.offset);
    this.cursor = all[index + step] ?? this.cursor;
  }
  input(text: string) {
    if (this.positions().length >= 256) return;
    this.cursor.row.splice(this.cursor.offset++, 0, text);
  }
  template(kind: Structure) {
    if (this.positions().length >= 256) return;
    const { row, offset } = this.cursor;
    const fields: Row[] = Array.from({ length: arity[kind] }, () => []);
    // Wrap the preceding operand when the fraction key follows a number.
    let start = offset;
    if (kind === "fraction") {
      while (start > 0 && typeof row[start - 1] === "string" && /^[0-9.]$/.test(String(row[start - 1]))) start--;
      if (start === offset && start && (typeof row[start - 1] !== "string" || /^(Ans|π|[A-FMxy])$/.test(String(row[start - 1])))) start--;
      fields[0] = row.splice(start, offset - start);
    }
    row.splice(start, 0, { kind, fields });
    this.cursor = { row: fields[start < offset ? 1 : 0]!, offset: 0 };
  }
  del() {
    const { row, offset } = this.cursor;
    if (offset) {
      const node = row[offset - 1]!;
      if (typeof node !== "string" && node.fields.some(field => field.length)) this.move(-1);
      else row.splice(--this.cursor.offset, 1);
    } else if (row !== this.tree) {
      this.move(-1);
      const previous = this.cursor.row[this.cursor.offset];
      if (previous && typeof previous !== "string" && previous.fields.every(field => !field.length)) {
        this.cursor.row.splice(this.cursor.offset, 1);
      }
    }
  }
  reset(tree: Row = []) {
    this.tree = structuredClone(tree);
    this.cursor = { row: this.tree, offset: this.tree.length };
    this.layer = null;
    this.historyIndex = -1;
  }
  replay(history: History[], step: 1 | -1) {
    if (!history.length) return;
    if (this.historyIndex === -1) this.pending = structuredClone(this.tree);
    const index = Math.max(-1, Math.min(history.length - 1, this.historyIndex + step));
    this.reset(history[index]?.tree ?? this.pending);
    this.historyIndex = index;
  }
}
