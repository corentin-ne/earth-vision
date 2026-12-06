// A little markdown, enough for reports: headings, paragraphs, lists, tables, quotes, rules,
// **bold**, *italics* and `code`. Text only: nothing is ever read as HTML.
import { Fragment, useMemo, type ReactNode } from 'react';

function inline(text: string, key: number): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g;
  let last = 0;
  let k = key;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push(<Fragment key={k++}>{text.slice(last, m.index)}</Fragment>);
    const t = m[0];
    if (t.startsWith('**')) out.push(<strong key={k++}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith('`')) out.push(<code key={k++}>{t.slice(1, -1)}</code>);
    else out.push(<em key={k++}>{t.slice(1, -1)}</em>);
    last = m.index! + t.length;
  }
  if (last < text.length) out.push(<Fragment key={k++}>{text.slice(last)}</Fragment>);
  return out;
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

export function Markdown({ text, className }: { text: string; className?: string }) {
  const nodes = useMemo(() => {
    const lines = text.split(/\r?\n/);
    const out: ReactNode[] = [];
    let k = 0;
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const t = line.trim();
      if (!t) {
        i++;
        continue;
      }
      const h = t.match(/^(#{1,6})\s+(.*)$/);
      if (h) {
        const level = Math.min(6, h[1].length + 2);
        const Tag = `h${level}` as 'h3';
        out.push(<Tag key={k++}>{inline(h[2], k * 100)}</Tag>);
        i++;
        continue;
      }
      if (/^(-{3,}|\*{3,})$/.test(t)) {
        out.push(<hr key={k++} />);
        i++;
        continue;
      }
      if (t.startsWith('|')) {
        const rows: string[][] = [];
        while (i < lines.length && lines[i].trim().startsWith('|')) {
          if (!/^\|?[\s:|-]+\|?$/.test(lines[i].trim())) rows.push(cells(lines[i]));
          i++;
        }
        if (!rows.length) continue;
        const [head, ...body] = rows;
        out.push(
          <div className="md-table" key={k++}>
            <table>
              <thead>
                <tr>{head.map((c, j) => <th key={j}>{inline(c, j)}</th>)}</tr>
              </thead>
              <tbody>
                {body.map((r, n) => (
                  <tr key={n}>{r.map((c, j) => <td key={j}>{inline(c, j)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }
      if (t.startsWith('>')) {
        const quote: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) quote.push(lines[i++].trim().replace(/^>\s?/, ''));
        out.push(<blockquote key={k++}>{inline(quote.join(' '), 0)}</blockquote>);
        continue;
      }
      const bullet = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
      if (bullet.test(line)) {
        const ordered = /^\s*\d/.test(line);
        const items: { depth: number; text: string }[] = [];
        while (i < lines.length && (bullet.test(lines[i]) || (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length))) {
          const m = lines[i].match(bullet);
          if (m) items.push({ depth: Math.floor(m[1].length / 2), text: m[3] });
          else items[items.length - 1].text += ' ' + lines[i].trim();
          i++;
        }
        const List = ordered ? 'ol' : 'ul';
        out.push(
          <List key={k++}>
            {items.map((it, n) => (
              <li key={n} style={it.depth ? { marginLeft: `${it.depth * 1.2}em` } : undefined}>
                {inline(it.text, n * 100)}
              </li>
            ))}
          </List>,
        );
        continue;
      }
      const para: string[] = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\||>|(-{3,}|\*{3,})$)/.test(lines[i].trim()) && !bullet.test(lines[i])) para.push(lines[i++].trim());
      out.push(<p key={k++}>{inline(para.join(' '), 0)}</p>);
    }
    return out;
  }, [text]);
  return <div className={'md' + (className ? ' ' + className : '')}>{nodes}</div>;
}
