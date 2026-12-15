/**
 * Markdown-lite for coach replies and lesson text. The input is HTML-escaped first, so the only
 * markup in the result is what this function generates. Links must be http(s) and open in a new tab;
 * images are never rendered (no exfiltration through image URLs).
 */
import { tr } from '../i18n';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function inline(s: string): string {
  let t = esc(s);
  t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  t = t.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
  return t;
}

/** A fenced code block. The Copy button is wired by one delegated listener in the panel (the CSP allows no inline handlers). */
function codeBlock(lines: string[]): string {
  return `<div class="ac-code"><button type="button" class="ac-copy" title="${esc(tr('Copy to the clipboard'))}">${esc(tr('Copy'))}</button><pre><code>${esc(lines.join('\n'))}</code></pre></div>`;
}

const FENCE = /^\s*```/;


export function renderMarkdown(src: string): string {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let list: 'ol' | 'ul' | null = null;
  let code: string[] | null = null;
  const close = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const raw of lines) {
    if (code) {
      if (FENCE.test(raw)) {
        out.push(codeBlock(code));
        code = null;
      } else code.push(raw.trimEnd());
      continue;
    }
    if (FENCE.test(raw)) {
      close();
      code = [];
      continue;
    }
    const line = raw.trimEnd();
    const ol = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    const ul = line.match(/^\s*[-*•]\s+(.*)$/);
    if (ol || ul) {
      const kind = ol ? 'ol' : 'ul';
      if (list !== kind) {
        close();
        // A numbered list split by a code block continues: keep the number the reply gave ("2. …").
        const n = ol ? parseInt(ol[1], 10) : 1;
        out.push(kind === 'ol' && n > 1 ? `<ol start="${n}">` : `<${kind}>`);
        list = kind;
      }
      out.push(`<li>${inline(ol ? ol[2] : ul![1])}</li>`);
      continue;
    }
    close();
    if (!line.trim()) continue;
    const h = line.match(/^#{1,4}\s+(.*)$/);
    out.push(h ? `<p><strong>${inline(h[1])}</strong></p>` : `<p>${inline(line)}</p>`);
  }
  if (code) out.push(codeBlock(code)); // an unclosed fence (a cut-off reply) still shows as code
  close();
  return out.join('');
}
