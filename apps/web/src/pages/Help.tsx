import { isStaff } from "@vaeom/shared";
import type { Me } from "@vaeom/shared";
import { useNavigate, useParams } from "react-router";
import { DocLink } from "../components/DocLink";
import { Markdown } from "../components/Markdown";

// Wiki embarqué : chaque page commence par <!-- titre: … | public: tous|admin | ordre: N -->.
const RAW = import.meta.glob("../wiki/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

export type WikiPage = { slug: string; title: string; audience: "tous" | "admin"; order: number; body: string };
export const WIKI: WikiPage[] = Object.entries(RAW)
  .map(([path, body]) => {
    const meta = /<!--\s*titre:\s*([^|]+)\|\s*public:\s*(tous|admin)\s*\|\s*ordre:\s*(\d+)\s*-->/.exec(body);
    return { slug: path.split("/").pop()!.slice(0, -3), title: meta?.[1]?.trim() ?? path, audience: (meta?.[2] ?? "tous") as "tous" | "admin", order: Number(meta?.[3] ?? 99), body };
  })
  .sort((a, b) => a.order - b.order);

export function Help({ me }: { me: Me }) {
  const { page = "accueil" } = useParams();
  const navigate = useNavigate();
  const pages = WIKI.filter((p) => p.audience === "tous" || isStaff(me.role));
  const current = pages.find((p) => p.slug === page) ?? pages[0]!;
  const go = (slug: string) => {
    navigate(`/aide/${slug}`);
    window.scrollTo({ top: 0 });
  };
  const group = (a: "tous" | "admin") => pages.filter((p) => p.audience === a);

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[240px_minmax(0,1fr)]">
      <nav aria-label="Pages de l'aide" className="space-y-5 lg:sticky lg:top-8">
        {(["tous", "admin"] as const).map((a) => group(a).length > 0 && (
          <div key={a}>
            <p className="mb-1.5 px-3 text-sm text-ink-3">{a === "tous" ? "Utilisateurs" : "Administrateurs"}</p>
            <ul className="space-y-0.5">
              {group(a).map((p) => (
                <li key={p.slug}>
                  <button onClick={() => go(p.slug)} aria-current={p.slug === current.slug ? "page" : undefined}
                    className={`w-full rounded-lg px-3 py-1.5 text-left transition-colors duration-200 ${p.slug === current.slug ? "bg-surface-2 text-ink" : "text-ink-2 hover:bg-surface-2/60 hover:text-ink"}`}>
                    {p.title}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <DocLink />
      </nav>
      <article className="card max-w-3xl px-8 py-7">
        <Markdown source={current.body} onNavigate={(slug) => go(pages.some((p) => p.slug === slug) ? slug : "accueil")} />
      </article>
    </div>
  );
}
