import { cp, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import MarkdownIt from 'markdown-it';
import texmath from 'markdown-it-texmath';
import katex from 'katex';
import sanitize from 'sanitize-html';
import { bundledLanguages, createHighlighter } from 'shiki';

const require = createRequire(import.meta.url);
const katexDist = dirname(require.resolve('katex/dist/katex.min.css'));
const aliases = new Map(Object.entries({
  systemverilog: 'system-verilog', system_verilog: 'system-verilog', sv: 'system-verilog',
  v: 'verilog', vlg: 'verilog', 'verilog-hdl': 'verilog',
  'c++': 'cpp', 'cxx': 'cpp', cc: 'cpp', 'h++': 'cpp', hpp: 'cpp',
  py: 'python', bash: 'shellscript', sh: 'shellscript', zsh: 'shellscript',
  console: 'shellsession', terminal: 'shellsession',
  js: 'javascript', ts: 'typescript', yml: 'yaml', h: 'c',
}));
const langs = [
  'system-verilog', 'verilog', 'cpp', 'python', 'c', 'shellscript', 'shellsession', 'javascript',
  'typescript', 'json', 'yaml', 'diff', 'markdown', 'html', 'css', 'sql', 'tcl', 'vhdl', 'cmake',
  'make', 'perl', 'ruby', 'go', 'rust', 'java', 'matlab', 'ini', 'docker', 'latex', 'asm',
].filter(lang => Object.hasOwn(bundledLanguages, lang));
const plain = new Set(['', 'text', 'txt', 'plaintext']);
const htmlTags = [
  'article','section','div','p','span','br','hr','strong','b','em','i','s','strike','del','ins','u','sup','sub',
  'h1','h2','h3','h4','h5','h6','ul','ol','li','dl','dt','dd','details','summary','pre','code','kbd','samp',
  'a','img','figure','figcaption','abbr','mark','small','blockquote',
  'table','caption','thead','tbody','tfoot','tr','th','td',
  // KaTeX HTML wrapper and MathML accessibility tree, including common matrix and accent nodes.
  'eq','eqn','math','semantics','annotation','mrow','mfrac','mi','mo','mn','mtext','ms','mspace','mstyle',
  'msqrt','mroot','mover','munder','munderover','msub','msup','msubsup','mtable','mtr','mtd','mpadded',
  'mphantom','menclose','mmultiscripts','mprescripts','none',
  // KaTeX uses SVG for stretched arrows, brackets and roots. No SVG links or event attributes.
  'svg','path','line',
];
const unit = /^-?(?:\d*\.)?\d+(?:em|ex|px|rem|pt|%)?$|^(?:0|auto|none)$/i;
const paint = /^#[a-f\d]{3,8}$/i;
const mathLengths = [
  'height','width','min-width','max-width','min-height','top','bottom','left','right','font-size','vertical-align',
  'margin-left','margin-right','margin-top','margin-bottom','padding-left','padding-right','padding-top','padding-bottom',
  'border-top-width','border-bottom-width','border-left-width','border-right-width',
];
const attr = {
  '*': ['class','id','title'],
  a: ['href','rel','target'],
  img: ['src','alt','width','height','loading','decoding'],
  ol: ['start','reversed'],
  li: ['value'], details: ['open'],
  th: ['align','colspan','rowspan','scope','style'], td: ['align','colspan','rowspan','style'],
  pre: ['style','tabindex','data-language'], code: ['data-language'],
  span: ['style','aria-hidden'], math: ['xmlns','display'],
  annotation: ['encoding'], mo: ['stretchy','fence','separator','form','lspace','rspace','movablelimits','accent','minsize','maxsize'],
  mtable: ['rowspacing','columnspacing','columnalign','rowalign','displaystyle'], mrow: ['mathcolor'],
  mtd: ['columnalign','rowalign'], mstyle: ['displaystyle','scriptlevel','mathcolor','mathsize','mathvariant'],
  mfrac: ['linethickness'], mi: ['mathvariant'], mtext: ['mathvariant'], mspace: ['style','width','height','depth'],
  mover: ['accent'], munder: ['accentunder'], munderover: ['accent','accentunder'],
  mpadded: ['width','height','depth','lspace','voffset'], menclose: ['notation'],
  svg: ['xmlns','width','height','viewBox','preserveAspectRatio','aria-hidden','focusable'],
  path: ['d','stroke','fill'], line: ['x1','x2','y1','y2','stroke','stroke-width'],
};

export async function copyMathAssets(destDir) {
  await mkdir(destDir, { recursive: true });
  await cp(join(katexDist, 'katex.min.css'), join(destDir, 'katex.min.css'));
  await cp(join(katexDist, 'fonts'), join(destDir, 'fonts'), { recursive: true });
}

export async function createRenderer() {
  const highlighter = await createHighlighter({ themes: ['night-owl'], langs });
  const loaded = new Set(highlighter.getLoadedLanguages());
  const md = new MarkdownIt({ html: true, breaks: false, linkify: true, typographer: false })
    .use(texmath, { engine: katex, delimiters: 'dollars', katexOptions: {
      throwOnError: false, strict: 'ignore', trust: false, output: 'htmlAndMathml',
    } });
  const escape = md.utils.escapeHtml;

  // Archives link to headings. Keep Unicode letters and symbols, and number duplicate IDs.
  md.core.ruler.push('heading_ids', state => {
    const seen = new Map();
    state.tokens.forEach((token, i) => {
      if (token.type !== 'heading_open') return;
      const children = state.tokens[i + 1]?.children ?? [];
      const label = children.map(child => child.content ?? '').join('');
      const base = label.trim().normalize('NFC').toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}\p{So}\s_\-]/gu, '').replace(/\s/g, '-') || 'section';
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      token.attrSet('id', count ? `${base}-${count}` : base);
    });
  });

  md.renderer.rules.fence = (tokens, i) => {
    const { content, info } = tokens[i];
    const tag = md.utils.unescapeAll(info).trim().split(/\s+/)[0].toLowerCase().replace(/[^\w+#.-]/g, '');
    const lang = aliases.get(tag) ?? tag;
    if (!plain.has(lang) && loaded.has(lang)) {
      try {
        return highlighter.codeToHtml(content, { lang, theme: 'night-owl' })
          .replace('<pre class="', `<pre data-language="${escape(tag)}" class="blog-code `) + '\n';
      } catch { /* Never discard imported code if an uncommon grammar cannot render it. */ }
    }
    return `<pre class="blog-code shiki night-owl" data-language="${escape(tag || 'text')}"><code>${escape(content)}</code></pre>\n`;
  };

  function render(source, { rewriteUrl = url => url } = {}) {
    const html = md.render(String(source ?? ''));
    return sanitize(html, {
      allowedTags: htmlTags,
      allowedAttributes: attr,
      allowedSchemes: ['http','https','mailto','tel'],
      allowedSchemesByTag: { img: ['http','https'] },
      allowProtocolRelative: false,
      allowedStyles: {
        pre: { color: [paint], 'background-color': [paint] },
        span: { ...Object.fromEntries(mathLengths.map(p => [p, [unit]])), color: [paint], 'background-color': [paint],
          position: [/^(?:relative|absolute)$/], 'font-style': [/^(?:italic|normal)$/],
          'font-weight': [/^(?:bold|500|600|700)$/], 'text-decoration': [/^(?:underline|line-through)$/],
        },
        th: {'text-align': [/^(?:left|right|center)$/]}, td: {'text-align': [/^(?:left|right|center)$/]},
      },
      nonTextTags: ['script','style','textarea','option','noscript','iframe','object','embed','template'],
      parser: { lowerCaseAttributeNames: false },
      transformTags: {
        a: (tagName, attrs) => {
          if (attrs.href) attrs.href = rewriteUrl(attrs.href, 'href') ?? attrs.href;
          if (attrs.target === '_blank') attrs.rel = 'noopener noreferrer';
          return { tagName, attribs: attrs };
        },
        img: (tagName, attrs) => {
          if (attrs.src) attrs.src = rewriteUrl(attrs.src, 'src') ?? attrs.src;
          attrs.alt ??= '';
          attrs.loading = 'lazy';
          attrs.decoding = 'async';
          return { tagName, attribs: attrs };
        },
      },
    });
  }
  return { render };
}
