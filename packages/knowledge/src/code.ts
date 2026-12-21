import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { estimateTokens, fileSection, firstSentence, sha, type Section } from './sections.ts';

/** The part of web-tree-sitter's API the symbol map uses. */
interface TsNode {
  type: string;
  text: string;
  startPosition: { row: number };
  endPosition: { row: number };
  namedChildren: (TsNode | null)[];
  previousNamedSibling: TsNode | null;
  childForFieldName(name: string): TsNode | null;
}
interface TsParser {
  setLanguage(lang: unknown): void;
  parse(text: string): { rootNode: TsNode; delete(): void } | null;
}
interface TreeSitter {
  Parser: { init(): Promise<void>; new (): TsParser };
  Language: { load(path: string): Promise<unknown> };
}

type Grammar = 'typescript' | 'tsx' | 'javascript' | 'python' | 'rust' | 'go' | 'java' | 'c-sharp';

const GRAMMAR: Record<string, Grammar> = {
  '.ts': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.tsx': 'tsx',
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'javascript',
  '.py': 'python',
  '.rs': 'rust',
  '.go': 'go',
  '.java': 'java',
  '.cs': 'c-sharp',
};

export const grammarFor = (path: string): Grammar | undefined =>
  GRAMMAR[/\.[^./]+$/.exec(path)?.[0]?.toLowerCase() ?? ''];

const require = createRequire(import.meta.url);
let loading: Promise<{ ts: TreeSitter; parsers: Map<Grammar, TsParser> }> | undefined;

/** Load tree-sitter and the grammars once (WebAssembly, prebuilt: nothing to compile). */
function treeSitter() {
  loading ??= (async () => {
    const ts = require('@vscode/tree-sitter-wasm') as TreeSitter;
    await ts.Parser.init();
    return { ts, parsers: new Map<Grammar, TsParser>() };
  })();
  return loading;
}

async function parserFor(g: Grammar): Promise<TsParser> {
  const { ts, parsers } = await treeSitter();
  let p = parsers.get(g);
  if (!p) {
    const dir = join(dirname(require.resolve('@vscode/tree-sitter-wasm/package.json')), 'wasm');
    const lang = await ts.Language.load(join(dir, `tree-sitter-${g}.wasm`));
    p = new ts.Parser();
    p.setLanguage(lang);
    parsers.set(g, p);
  }
  return p;
}

interface Sym {
  name: string;
  /** Node whose text is the symbol (with `export`). */
  node: TsNode;
  /** Where the doc comment starts, if any. */
  docStart: number;
  doc: string;
  signature: string;
}

const DECLS: Record<Grammar, Set<string>> = {
  typescript: new Set([
    'function_declaration',
    'generator_function_declaration',
    'class_declaration',
    'abstract_class_declaration',
    'interface_declaration',
    'type_alias_declaration',
    'enum_declaration',
    'lexical_declaration',
    'variable_declaration',
  ]),
  tsx: new Set(),
  javascript: new Set([
    'function_declaration',
    'generator_function_declaration',
    'class_declaration',
    'lexical_declaration',
    'variable_declaration',
  ]),
  python: new Set(['function_definition', 'class_definition', 'decorated_definition']),
  rust: new Set([
    'function_item',
    'struct_item',
    'enum_item',
    'trait_item',
    'impl_item',
    'type_item',
    'const_item',
    'static_item',
    'mod_item',
    'macro_definition',
  ]),
  go: new Set([
    'function_declaration',
    'method_declaration',
    'type_declaration',
    'const_declaration',
    'var_declaration',
  ]),
  java: new Set([
    'class_declaration',
    'interface_declaration',
    'enum_declaration',
    'record_declaration',
    'annotation_type_declaration',
  ]),
  'c-sharp': new Set([
    'class_declaration',
    'interface_declaration',
    'struct_declaration',
    'enum_declaration',
    'record_declaration',
    'delegate_declaration',
  ]),
};
DECLS.tsx = DECLS.typescript;

const kids = (n: TsNode | null | undefined): TsNode[] =>
  (n?.namedChildren ?? []).filter((c): c is TsNode => c !== null);

/** Comments right above a node (no blank line between). */
function docAbove(node: TsNode): { start: number; text: string } {
  let start = node.startPosition.row;
  const parts: string[] = [];
  let prev = node.previousNamedSibling;
  while (
    prev &&
    (prev.type === 'comment' || prev.type === 'line_comment' || prev.type === 'block_comment') &&
    prev.endPosition.row >= start - 1
  ) {
    parts.unshift(prev.text);
    start = prev.startPosition.row;
    prev = prev.previousNamedSibling;
  }
  return { start, text: parts.join('\n') };
}

/** Python docstring: first statement of the body when it is a string. */
function pyDoc(node: TsNode): string {
  const body = node.childForFieldName('body');
  const first = kids(body)[0];
  if (first?.type === 'expression_statement' && kids(first)[0]?.type === 'string')
    return kids(first)[0]!.text;
  return '';
}

const cleanDoc = (doc: string) =>
  doc
    .replace(/^\s*(\/\*\*?|\*\/|\*|\/\/\/?|#|"""|''')/gm, '')
    .replace(/\*\/\s*$/g, '')
    .replace(/"""|'''/g, '')
    // C# XML doc: the text, without its tags.
    .replace(
      /<\/?(summary|remarks|returns|value|para|example)>|<(param|typeparam|see|seealso)\b[^>]*\/?>|<\/(param|typeparam|see)>/g,
      '',
    )
    .split('\n')
    .filter((l) => !/^\s*[-=#*~_]{3,}\s*$/.test(l))
    .join('\n')
    .trim();

/** The declaration line(s) up to the body. */
function signatureOf(node: TsNode, g: Grammar): string {
  const text = node.text;
  const body = node.childForFieldName('body') ?? node.childForFieldName('value');
  let head =
    body && body.startPosition.row >= node.startPosition.row ? text.slice(0, text.indexOf(body.text)) : text;
  if (!head.trim()) head = text;
  head = head.split('\n').slice(0, 6).join('\n').trimEnd();
  if (g === 'python') head = head.replace(/:\s*$/, '');
  return head.replace(/\s*[{=(]\s*$/, '').slice(0, 400);
}

function nameOf(node: TsNode): string | undefined {
  const n = node.childForFieldName('name') ?? node.childForFieldName('type');
  if (n) return n.text;
  // Go: type, const and var declarations name their first spec.
  const spec = kids(node).find((c) => /^(type|const|var)_spec$/.test(c.type));
  if (spec) return spec.childForFieldName('name')?.text;
  // const a = …, b = …: the first declarator.
  const decl = kids(node).find((c) => c.type === 'variable_declarator');
  return decl?.childForFieldName('name')?.text;
}

const VALUE_FN = /^(arrow_function|function|function_expression|class|generator_function)$/;

/** Top-level symbols and, one level down, methods of classes, impls and traits. */
function symbols(root: TsNode, g: Grammar): Sym[] {
  const out: Sym[] = [];
  const add = (node: TsNode, decl: TsNode, prefix = '') => {
    let target = decl;
    if (g === 'python' && decl.type === 'decorated_definition')
      target = decl.childForFieldName('definition') ?? decl;
    let name = nameOf(target);
    if (g === 'go' && target.type === 'method_declaration') {
      // func (s *Server) Start(): Server.Start
      const recv = target.childForFieldName('receiver');
      const ty = /[\w.]+(?=\s*(\[[^\]]*\])?\s*\)$)/.exec(recv?.text ?? '')?.[0];
      if (ty) name = `${ty}.${name}`;
    }
    if (target.type === 'impl_item') {
      const trait = target.childForFieldName('trait')?.text;
      const ty = target.childForFieldName('type')?.text;
      name = trait ? `${trait} for ${ty}` : ty;
    }
    if (!name) return;
    const isVar = target.type === 'lexical_declaration' || target.type === 'variable_declaration';
    const exported = node.type === 'export_statement';
    if (isVar) {
      const value = kids(target)
        .find((c) => c.type === 'variable_declarator')
        ?.childForFieldName('value');
      // Constants only when exported or when they hold a function or a class.
      if (!exported && !(value && VALUE_FN.test(value.type))) return;
    }
    const above = docAbove(node);
    const doc = above.text || (g === 'python' ? pyDoc(target) : '');
    out.push({
      name: prefix + name,
      node,
      docStart: above.text ? above.start : node.startPosition.row,
      doc,
      signature: signatureOf(target, g),
    });
    // Members.
    const body = target.childForFieldName('body');
    const memberTypes =
      g === 'python'
        ? new Set(['function_definition', 'decorated_definition'])
        : g === 'rust'
          ? new Set(['function_item'])
          : g === 'java' || g === 'c-sharp'
            ? new Set(['method_declaration'])
            : new Set(['method_definition', 'abstract_method_signature', 'method_signature']);
    const container =
      g === 'java' || g === 'c-sharp'
        ? /^(class|interface|struct|record|enum)_declaration$/
        : /class|impl_item|trait_item/;
    if (container.test(target.type))
      for (const m of kids(body))
        if (memberTypes.has(m.type)) {
          const def =
            g === 'python' && m.type === 'decorated_definition'
              ? (m.childForFieldName('definition') ?? m)
              : m;
          const mName = nameOf(def);
          if (!mName || mName === 'constructor' || mName === '__init__') continue;
          const mAbove = docAbove(m);
          out.push({
            name: `${prefix}${target.type === 'impl_item' ? (target.childForFieldName('type')?.text ?? name) : name}.${mName}`,
            node: m,
            docStart: mAbove.text ? mAbove.start : m.startPosition.row,
            doc: mAbove.text || (g === 'python' ? pyDoc(def) : ''),
            signature: signatureOf(def, g),
          });
        }
  };
  const top = (n: TsNode): TsNode[] =>
    // C#: what a namespace holds (a file-scoped one leaves it at the top level).
    n.type === 'namespace_declaration' ? kids(n.childForFieldName('body')).flatMap(top) : [n];
  for (const n of kids(root).flatMap(top)) {
    if (n.type === 'export_statement') {
      const decl = n.childForFieldName('declaration') ?? kids(n).find((c) => DECLS[g].has(c.type));
      if (decl && DECLS[g].has(decl.type)) add(n, decl);
      continue;
    }
    if (DECLS[g].has(n.type)) add(n, n);
  }
  return out;
}

const MAX_BODY = 24_000;

/**
 * Symbol map of a source file (the «repo map»): one section per declaration, with its doc
 * comment, its signature as the summary and its source as the body. Files without symbols
 * become one section if they are small.
 */
export async function chunkCode(path: string, text: string): Promise<Section[]> {
  const g = grammarFor(path);
  if (!g) return [fileSection(path, text)];
  const parser = await parserFor(g);
  const tree = parser.parse(text);
  if (!tree) return [fileSection(path, text)];
  try {
    const lines = text.split(/\r?\n/);
    const used = new Map<string, number>();
    const syms = symbols(tree.rootNode, g);
    if (!syms.length) return lines.length <= 400 ? [fileSection(path, text)] : [];
    return syms.map((s): Section => {
      const start = s.docStart;
      const end = s.node.endPosition.row;
      let body = lines.slice(start, end + 1).join('\n');
      if (body.length > MAX_BODY) body = `${body.slice(0, MAX_BODY)}\n…`;
      const base = s.name.replace(/\s+/g, '-');
      const n = used.get(base) ?? 0;
      used.set(base, n + 1);
      const doc = cleanDoc(s.doc);
      return {
        path,
        anchor: n ? `${base}-${n}` : base,
        title: s.name,
        heading: `${path} › ${s.name}`,
        kind: 'symbol',
        summary: doc ? firstSentence(doc) : s.signature.split('\n')[0]!.slice(0, 160),
        body,
        startLine: start + 1,
        endLine: end + 1,
        tokens: estimateTokens(body),
        hash: sha(body),
        links: [],
      };
    });
  } finally {
    tree.delete();
  }
}

export { estimateTokens };
