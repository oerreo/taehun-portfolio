import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRenderer, copyMathAssets } from './render.mjs';

const { render } = await createRenderer();
test('Night Owl colors are emitted for Verilog, SystemVerilog, C++ and Python; other fences stay readable', () => {
  for (const [lang, code] of [
    ['verilog', 'module counter; reg [7:0] q; endmodule'],
    ['systemverilog', 'always_ff @(posedge clk) begin logic a; end'],
    ['sv', 'interface bus; logic valid; endinterface'],
    ['c++', 'constexpr int reg_w = 4;'],
    ['python', 'def increment(x): return x + 1'],
  ]) {
    const html = render(`\`\`\`${lang}\n${code}\n\`\`\`\n`);
    assert.match(html, /class="blog-code shiki night-owl" style="background-color:#011627/i, lang);
    assert.match(html, /<span style="color:#[A-F\d]{6}/i, lang);
  }
  const fallback = render('\`\`\`unsupported\n<x>&\n\`\`\`\n');
  assert.match(fallback, /<code>&lt;x&gt;&amp;\n<\/code>/);
});
test('inline and display LaTeX produce accessible MathML, layout CSS and SVG path', () => {
  const html = render('신호 $x^2$는 이렇게.\n\n$$\n\\sqrt{x} = \\frac{a}{b}\n$$');
  assert.match(html, /class="katex"/);
  assert.match(html, /class="katex-display"/);
  assert.match(html, /<math xmlns="http:\/\/www.w3.org\/1998\/Math\/MathML">/);
  assert.match(html, /<mfrac>/);
  assert.match(html, /<svg[^>]+viewBox=/);
  assert.match(html, /<path d=/);
  assert.match(html, /style="height:[\d.]+em/);
});
test('preserves Markdown and safe raw HTML media; rejects unsafe script, URLs and attributes', () => {
  const html = render(`![회로도](https://example.org/diagram.png)

[a](https://example.org/old)

<img src="https://example.org/pin.png" alt="핀" onerror="bad()"/>
<script>alert("evil")</script>
<a href="javascript:alert(1)" target="_blank" onclick="bad()">unsafe</a>
<img SRC="data:text/html,unsafe" onload="bad()">
<iframe src="https://evil.invalid"></iframe>`, {
    rewriteUrl: (url, kind) => url.startsWith('https://example.org/') ? (kind === 'src' ? './media/' : './posts/') + url.split('/').at(-1) : url,
  });
  assert.match(html, /src="\.\/media\/diagram.png" alt="회로도"/);
  assert.match(html, /href="\.\/posts\/old"/);
  assert.match(html, /src="\.\/media\/pin.png" alt="핀"/);
  assert.doesNotMatch(html, /javascript:|onerror|onload|onclick|alert\(|<script|<iframe|data:text/);
  assert.match(html, /rel="noopener noreferrer"/);
});
test('ships the KaTeX CSS and fonts together', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'portfolio-math-'));
  try {
    await copyMathAssets(dir);
    await access(join(dir, 'katex.min.css'));
    await access(join(dir, 'fonts', 'KaTeX_Main-Regular.woff2'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
