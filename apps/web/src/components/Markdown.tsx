import { Fragment, type ReactNode } from "react";

/**
 * Rendu Markdown minimal pour le wiki embarqué : titres, paragraphes, listes, tableaux, citations, code,
 * gras, code en ligne, liens. Produit uniquement des éléments React (jamais de HTML injecté) : pas de XSS possible.
 * Les liens « page.md » ouvrent la page du wiki ; les liens http(s) s'ouvrent dans un nouvel onglet.
 */
export function Markdown({ source, onNavigate }: { source: string; onNavigate: (page: string) => void }) {
  return <div className="wiki space-y-4">{blocks(source.replace(/\r\n/g, "\n"), onNavigate)}</div>;
}

function inline(text: string, nav: (p: string) => void, key = ""): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${i++}`;
    if (m[2]) out.push(<strong key={k} className="font-medium text-ink">{m[2]}</strong>);
    else if (m[3]) out.push(<code key={k} className="rounded bg-surface-2 px-1 py-0.5 text-[0.875em]">{m[3]}</code>);
    else {
      const href = m[5]!;
      const label = inline(m[4]!, nav, k);
      if (/^https?:\/\//.test(href)) {
        out.push(<a key={k} href={href} target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-4">{label}</a>);
      } else if (/^[a-z0-9-]+\.md$/.test(href)) {
        out.push(<button key={k} type="button" onClick={() => nav(href.slice(0, -3))} className="text-accent underline underline-offset-4">{label}</button>);
      } else out.push(<span key={k}>{label}</span>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function blocks(src: string, nav: (p: string) => void): ReactNode[] {
  const lines = src.split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  const k = () => `b${out.length}`;
  while (i < lines.length) {
    const l = lines[i]!;
    if (!l.trim() || l.startsWith("<!--")) {
      i++;
      continue;
    }
    if (l.startsWith("```")) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i]!.startsWith("```"); i++) code.push(lines[i]!);
      i++;
      out.push(<pre key={k()} className="overflow-x-auto rounded-lg border hairline bg-surface-2/50 p-3 text-sm"><code>{code.join("\n")}</code></pre>);
      continue;
    }
    const h = /^(#{1,3}) (.*)$/.exec(l);
    if (h) {
      const level = h[1]!.length;
      const content = inline(h[2]!, nav, k());
      out.push(level === 1 ? <h1 key={k()}>{content}</h1> : level === 2 ? <h2 key={k()} className="pt-2">{content}</h2> : <h3 key={k()} className="pt-1 font-medium text-ink">{content}</h3>);
      i++;
      continue;
    }
    if (l.startsWith("|")) {
      const rows: string[][] = [];
      for (; i < lines.length && lines[i]!.startsWith("|"); i++) {
        if (/^\|[\s:|-]+\|$/.test(lines[i]!)) continue;
        rows.push(lines[i]!.slice(1, -1).split("|").map((c) => c.trim()));
      }
      const [head, ...body] = rows;
      out.push(
        <div key={k()} className="overflow-x-auto rounded-lg border hairline">
          <table className="w-full text-left text-[0.9375rem]">
            <thead className="border-b hairline bg-surface-2/40 text-sm text-ink-2"><tr>{head!.map((c, j) => <th key={j} scope="col" className="px-3 py-2 font-medium">{inline(c, nav)}</th>)}</tr></thead>
            <tbody>{body.map((r, ri) => <tr key={ri} className="border-b hairline last:border-0">{r.map((c, j) => <td key={j} className="px-3 py-2 align-top">{inline(c, nav)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (l.startsWith("> ")) {
      const q: string[] = [];
      for (; i < lines.length && lines[i]!.startsWith(">"); i++) q.push(lines[i]!.replace(/^> ?/, ""));
      out.push(<blockquote key={k()} className="rounded-lg border-l-4 border-accent bg-accent-soft/30 px-4 py-2 text-ink">{inline(q.join(" "), nav)}</blockquote>);
      continue;
    }
    const li = /^(\s*)([-*]|\d+\.) (.*)$/;
    if (li.test(l)) {
      const ordered = /^\s*\d+\./.test(l);
      const items: { text: string; sub: string[] }[] = [];
      for (; i < lines.length && li.test(lines[i]!); i++) {
        const [, indent, , text] = li.exec(lines[i]!)!;
        if (indent!.length >= 2 && items.length) items.at(-1)!.sub.push(text!);
        else items.push({ text: text!, sub: [] });
      }
      const List = ordered ? "ol" : "ul";
      out.push(
        <List key={k()} className={`space-y-1.5 pl-6 ${ordered ? "list-decimal" : "list-disc"} marker:text-ink-3`}>
          {items.map((it, j) => (
            <li key={j}>
              {inline(it.text, nav)}
              {it.sub.length > 0 && <ul className="mt-1 list-[circle] space-y-1 pl-5">{it.sub.map((s, si) => <li key={si}>{inline(s, nav)}</li>)}</ul>}
            </li>
          ))}
        </List>,
      );
      continue;
    }
    const para: string[] = [];
    for (; i < lines.length && lines[i]!.trim() && !/^(#|\||>|```|\s*([-*]|\d+\.) )/.test(lines[i]!); i++) para.push(lines[i]!);
    out.push(<p key={k()} className="text-ink">{inline(para.join(" "), nav)}</p>);
  }
  return out.map((n, j) => <Fragment key={j}>{n}</Fragment>);
}
