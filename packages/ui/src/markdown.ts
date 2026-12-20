import rehypeShiki from '@shikijs/rehype';
import type { Root as HastRoot } from 'hast';
import type { Blockquote, Code, Heading, PhrasingContent, Root as MdRoot } from 'mdast';
import rehypeSanitize, { defaultSchema, type Options as SanitizeSchema } from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';
import { visit } from 'unist-util-visit';
import { parse as parseYaml } from 'yaml';
import { t } from './i18n.ts';

/**
 * Markdown for the DOCS tab (RF-M7-01, ADR-0015): GFM, frontmatter, callouts (`> [!NOTE]`),
 * code highlighted with Shiki and Mermaid blocks left for the client to draw. Raw HTML is
 * dropped and the result is sanitised: a document is data, never code.
 */
export interface TocEntry {
  depth: number;
  text: string;
  id: string;
}

export interface RenderedDoc {
  html: string;
  toc: TocEntry[];
  /** The frontmatter, parsed; `undefined` when there is none or it is not a YAML map. */
  frontmatter: Record<string, unknown> | undefined;
  /** The first level-1 heading. */
  title: string | undefined;
  /** How many Mermaid diagrams the client has to draw (`div.mermaid`). */
  diagrams: number;
}

export const CALLOUTS = ['note', 'tip', 'important', 'warning', 'caution'] as const;
export type CalloutKind = (typeof CALLOUTS)[number];
const CALLOUT_TITLE: Record<CalloutKind, string> = {
  note: t('NOTA'),
  tip: t('CONSEJO'),
  important: t('IMPORTANTE'),
  warning: t('AVISO'),
  caution: t('PRECAUCIÓN'),
};

/** GitHub-style anchor, as the memory index makes it (knowledge/sections.ts): lower case, punctuation out, spaces to `-`. */
export function slug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s/g, '-');
}

const plain = (nodes: readonly PhrasingContent[]): string =>
  nodes
    .map((n) => ('value' in n ? n.value : 'children' in n ? plain(n.children as PhrasingContent[]) : ''))
    .join('');

const schema: SanitizeSchema = {
  ...defaultSchema,
  // Anchors keep their ids: the index links to them.
  clobber: [],
  attributes: {
    ...defaultSchema.attributes,
    div: [
      ...(defaultSchema.attributes?.['div'] ?? []),
      ['className', 'callout', 'mermaid', ...CALLOUTS.map((k) => `callout-${k}`)],
    ],
    p: [...(defaultSchema.attributes?.['p'] ?? []), ['className', 'callout-title']],
  },
};

export async function renderMarkdown(
  text: string,
  opts: { theme?: 'light' | 'contrast' } = {},
): Promise<RenderedDoc> {
  const toc: TocEntry[] = [];
  let frontmatter: Record<string, unknown> | undefined;
  let title: string | undefined;
  let diagrams = 0;

  const transform = () => (tree: MdRoot) => {
    const seen = new Map<string, number>();
    visit(tree, (node, index, parent) => {
      if (node.type === 'yaml') {
        try {
          const v: unknown = parseYaml(node.value);
          if (v && typeof v === 'object' && !Array.isArray(v)) frontmatter = v as Record<string, unknown>;
        } catch {
          // A broken frontmatter is shown as nothing, not as an error in the document.
        }
        return;
      }
      if (node.type === 'heading') {
        const h = node as Heading;
        const t = plain(h.children);
        const base = slug(t) || 'seccion';
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        const id = n ? `${base}-${n}` : base;
        h.data = { ...h.data, hProperties: { id } };
        toc.push({ depth: h.depth, text: t, id });
        if (h.depth === 1) title ??= t;
        return;
      }
      if (
        node.type === 'code' &&
        (node as Code).lang?.toLowerCase() === 'mermaid' &&
        parent &&
        index !== undefined
      ) {
        diagrams++;
        // A plain block (no <pre><code>): Shiki leaves it alone and the client draws it.
        parent.children[index] = {
          type: 'paragraph',
          data: { hName: 'div', hProperties: { className: ['mermaid'] } },
          children: [{ type: 'text', value: (node as Code).value }],
        };
        return;
      }
      if (node.type === 'blockquote') callout(node as Blockquote);
    });
  };

  const file = await unified()
    .use(remarkParse)
    .use(remarkFrontmatter, ['yaml'])
    .use(remarkGfm)
    .use(transform)
    .use(remarkRehype)
    .use(rehypeSanitize, schema)
    .use(rehypeShiki, {
      theme: opts.theme === 'contrast' ? 'github-light-high-contrast' : 'min-light',
      fallbackLanguage: 'text',
      lazy: true,
    })
    .use(() => (tree: HastRoot) => {
      // Shiki paints a background of its own: the paper of the theme shows through instead.
      visit(tree, 'element', (el) => {
        if (el.tagName === 'pre' && typeof el.properties['style'] === 'string')
          el.properties['style'] = el.properties['style'].replace(/background-color:[^;]+;?/, '');
      });
    })
    .use(rehypeStringify)
    .process(text);

  return { html: String(file), toc, frontmatter, title, diagrams };
}

/** `> [!NOTE]` … → a callout box with its title (GitHub's syntax). */
function callout(q: Blockquote) {
  const first = q.children[0];
  if (first?.type !== 'paragraph') return;
  const lead = first.children[0];
  if (lead?.type !== 'text') return;
  const m = /^\[!(\w+)\][ \t]*(?:\r?\n)?/.exec(lead.value);
  const kind = m?.[1]?.toLowerCase() as CalloutKind | undefined;
  if (!m || !kind || !CALLOUTS.includes(kind)) return;
  lead.value = lead.value.slice(m[0].length);
  if (!lead.value) first.children.shift();
  if (!first.children.length) q.children.shift();
  q.data = { ...q.data, hName: 'div', hProperties: { className: ['callout', `callout-${kind}`] } };
  q.children.unshift({
    type: 'paragraph',
    data: { hProperties: { className: ['callout-title'] } },
    children: [{ type: 'text', value: CALLOUT_TITLE[kind] }],
  });
}
