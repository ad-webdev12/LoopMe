// Builds docs/privacy.html and docs/index.html from PRIVACY.md, so the page
// GitHub Pages serves and the copy in the repo cannot drift apart.
//   node scripts/build-privacy.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('..', import.meta.url);
const md = readFileSync(new URL('PRIVACY.md', root), 'utf8');
const page = readFileSync(new URL('docs/privacy.html', root), 'utf8');
const head = page.slice(0, page.indexOf('<body>') + '<body>'.length);

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s) =>
  esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');

const out = [];
const blocks = md.replace(/\r/g, '').split(/\n{2,}/);
for (const raw of blocks) {
  const lines = raw.split('\n').filter((l) => l.trim() !== '');
  if (!lines.length) continue;
  const first = lines[0];
  if (first.startsWith('# ')) out.push(`<h1>${inline(first.slice(2))}</h1>`);
  else if (first.startsWith('## ')) out.push(`<h2>${inline(first.slice(3))}</h2>`);
  else if (first.startsWith('|')) {
    const rows = lines.filter((l) => !/^\|[\s|:-]+\|$/.test(l)).map((l) => l.slice(1, -1).split('|').map((c) => c.trim()));
    const [th, ...tds] = rows;
    out.push(
      `<table><thead><tr>${th.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>` +
        tds.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('') +
        '</tbody></table>',
    );
  } else if (first.startsWith('- ')) {
    const items = [];
    for (const l of lines) {
      if (l.startsWith('- ')) items.push(l.slice(2));
      else items[items.length - 1] += ' ' + l.trim();
    }
    out.push(`<ul>${items.map((i) => `<li>${inline(i)}</li>`).join('')}</ul>`);
  } else out.push(`<p>${inline(lines.map((l) => l.trim()).join(' '))}</p>`);
}

const html = `${head}\n${out.join('\n')}\n</body>\n</html>\n`;
writeFileSync(new URL('docs/privacy.html', root), html);
writeFileSync(new URL('docs/index.html', root), html);
console.log(`privacy page written, ${out.length} blocks`);
