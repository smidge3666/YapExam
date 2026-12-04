import { useLayoutEffect, useRef } from 'react';
import { Compartment, EditorState, Transaction } from '@codemirror/state';
import type { Range } from '@codemirror/state';
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType } from '@codemirror/view';
import type { DecorationSet, ViewUpdate } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';

type MarkdownNotebookProps = {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
};

class Bullet extends WidgetType {
  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.textContent = '•';
    span.className = 'notebook-bullet';
    span.setAttribute('aria-hidden', 'true');
    return span;
  }
}

const hidden = Decoration.replace({});
const bullet = Decoration.replace({ widget: new Bullet() });
const marker = Decoration.mark({ class: 'notebook-markup' });
const strong = Decoration.mark({ class: 'notebook-strong' });
const emphasis = Decoration.mark({ class: 'notebook-emphasis' });
const inlineCode = Decoration.mark({ class: 'notebook-inline-code' });
const code = Decoration.mark({ class: 'notebook-code' });
const quote = Decoration.mark({ class: 'notebook-quote' });

// Decorations change presentation only. The editable document is always the
// original Markdown source; there is no HTML rendering or Markdown serializer.
function notebookDecorations(view: EditorView): DecorationSet {
  const { state, viewport } = view;
  const ranges: Range<Decoration>[] = [];
  const active = (from: number, to: number): boolean => {
    if (state.readOnly || !view.hasFocus) return false;
    const first = state.doc.lineAt(from).from;
    const last = state.doc.lineAt(to).to;
    return state.selection.ranges.some(selection => selection.from <= last && selection.to >= first);
  };
  const add = (decoration: Decoration, from: number, to: number) => {
    if (from < to) ranges.push(decoration.range(from, to));
  };
  syntaxTree(state).iterate({
    from: viewport.from,
    to: viewport.to,
    enter(node) {
      const { name, from, to } = node;
      const heading = /^(?:ATX|Setext)Heading([1-6])$/.exec(name);
      if (heading) {
        const level = heading[1];
        const line = state.doc.lineAt(from);
        add(Decoration.mark({ class: 'notebook-heading notebook-heading-' + level }), from, line.to);
        return;
      }
      switch (name) {
        case 'HeaderMark': {
          // Setext underlines are left visible as source; never hide a newline.
          if (node.node.parent?.name.startsWith('ATXHeading') && !active(from, to)) {
            const line = state.doc.lineAt(from);
            const spaces = /^[ \t]+/.exec(state.doc.sliceString(to, line.to))?.[0].length ?? 0;
            add(hidden, from, to + spaces);
          } else add(marker, from, to);
          break;
        }
        case 'StrongEmphasis': add(strong, from, to); break;
        case 'Emphasis': add(emphasis, from, to); break;
        case 'InlineCode': add(inlineCode, from, to); break;
        case 'EmphasisMark':
          add(active(from, to) ? marker : hidden, from, to);
          break;
        case 'CodeMark':
          add(node.node.parent?.name === 'InlineCode' && !active(from, to) ? hidden : marker, from, to);
          break;
        case 'ListMark': {
          const unordered = /^[-+*]$/.test(state.doc.sliceString(from, to));
          add(unordered && !active(from, to) ? bullet : marker, from, to);
          break;
        }
        case 'Blockquote': add(quote, from, to); break;
        case 'QuoteMark': add(marker, from, to); break;
        case 'FencedCode':
        case 'CodeBlock': add(code, from, to); break;
        case 'CodeInfo': add(marker, from, to); break;
        default: break;
      }
    },
  });
  return Decoration.set(ranges, true);
}

const notebookFormatting = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) {
    this.decorations = notebookDecorations(view);
  }
  update(update: ViewUpdate) {
    if (update.docChanged || update.selectionSet || update.viewportChanged ||
        update.focusChanged || update.startState.readOnly !== update.state.readOnly ||
        syntaxTree(update.startState) !== syntaxTree(update.state)) {
      this.decorations = notebookDecorations(update.view);
    }
  }
}, { decorations: plugin => plugin.decorations });

const notebookTheme = EditorView.theme({
  '&': { color: 'var(--text, #e6e6e6)', backgroundColor: 'var(--panel, #1c1c1c)',
    border: '1px solid var(--line, #3a3a3a)', borderRadius: '8px', fontSize: '14px' },
  '&.cm-focused': { outline: '1px solid var(--accent, #a0a0a0)' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.65', maxHeight: '65vh', overflow: 'auto' },
  '.cm-content': { padding: '16px 18px', minHeight: '120px', caretColor: 'var(--text, #e6e6e6)' },
  '.cm-line': { padding: '0', overflowWrap: 'anywhere' },
  '.cm-cursor': { borderLeftColor: 'var(--text, #e6e6e6)' },
  '.notebook-heading': { fontWeight: '700', lineHeight: '1.45' },
  '.notebook-heading-1': { fontSize: '1.65em' },
  '.notebook-heading-2': { fontSize: '1.38em' },
  '.notebook-heading-3': { fontSize: '1.18em' },
  '.notebook-strong': { fontWeight: '700' },
  '.notebook-emphasis': { fontStyle: 'italic' },
  '.notebook-markup': { color: 'var(--muted, #8d8d8d)' },
  '.notebook-bullet': { color: 'var(--text, #e6e6e6)', fontWeight: '600' },
  '.notebook-inline-code': { fontFamily: 'ui-monospace, monospace', backgroundColor: 'var(--raised, #282c34)', borderRadius: '3px', fontSize: '0.92em' },
  '.notebook-code': { fontFamily: 'ui-monospace, monospace', backgroundColor: 'var(--raised, #282c34)', fontSize: '0.92em' },
  '.notebook-quote': { color: 'var(--muted, #8d8d8d)' },
}, { dark: true });

// CodeMirror uses one logical character per line break. Apply its changes to
// the original string so edits do not normalize untouched CRLF or mixed lines.
function applySourceChanges(source: string, update: ViewUpdate): string {
  const lineOffsets: number[] = [0];
  for (const match of source.matchAll(/\r\n|\r|\n/g)) {
    lineOffsets.push(match.index + match[0].length);
  }
  const offset = (position: number) => {
    const line = update.startState.doc.lineAt(position);
    return (lineOffsets[line.number - 1] ?? 0) + position - line.from;
  };
  const newline = /\r\n|\r|\n/.exec(source)?.[0] ?? '\n';
  let next = '';
  let cursor = 0;
  update.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
    const start = offset(from);
    next += source.slice(cursor, start) + inserted.sliceString(0, inserted.length, newline);
    cursor = offset(to);
  });
  return next + source.slice(cursor);
}

const editMode = (disabled: boolean) => [
  EditorState.readOnly.of(disabled),
  EditorView.editable.of(!disabled),
  EditorView.contentAttributes.of({ 'aria-label': 'Markdown', 'aria-readonly': String(disabled), spellcheck: 'false', tabindex: '0' }),
];

export function MarkdownNotebook({ value, onChange, disabled = false }: MarkdownNotebookProps) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const mode = useRef(new Compartment());
  const source = useRef(value);
  const callback = useRef(onChange);
  const latest = useRef({ value, disabled });
  callback.current = onChange;
  latest.current = { value, disabled };

  const makeState = (doc: string, readOnly: boolean) => EditorState.create({
    doc,
    extensions: [
      markdown({ completeHTMLTags: false, pasteURLAsLink: false }),
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      EditorView.lineWrapping,
      mode.current.of(editMode(readOnly)),
      notebookFormatting,
      notebookTheme,
      EditorView.updateListener.of(update => {
        if (!update.docChanged) return;
        source.current = applySourceChanges(source.current, update);
        callback.current(source.current);
      }),
    ],
  });

  useLayoutEffect(() => {
    if (!host.current) return;
    source.current = latest.current.value;
    const view = new EditorView({
      parent: host.current,
      state: makeState(source.current, latest.current.disabled),
    });
    editor.current = view;
    return () => { editor.current = null; view.destroy(); };
  }, []);

  useLayoutEffect(() => {
    const view = editor.current;
    if (!view) return;
    if (source.current !== value) {
      // A different source supplied by the owner of the draft (cancel/load)
      // must reset history too, so undo cannot resurrect a discarded draft.
      source.current = value;
      view.setState(makeState(value, disabled));
    } else if (view.state.readOnly !== disabled) {
      view.dispatch({ effects: mode.current.reconfigure(editMode(disabled)), annotations: Transaction.addToHistory.of(false) });
    }
  }, [value, disabled]);

  return <div className="schema-notebook" ref={host} />;
}
