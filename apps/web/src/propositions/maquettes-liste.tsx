import { Bookmark, BookmarkPlus, ChevronDown, ChevronRight, ChevronsUpDown, Columns3, Link2, List, ListPlus, Search, Trash2, TriangleAlert, X } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { LabelBadge } from "../components/LabelBadge";
import { useToast } from "../components/Toast";
import { FAKE_LABELS, FAKE_PEOPLE, FAKE_TEAMS, type FakeStatus, type FakeTask, STATUS_LABEL, addDays, fakeTasks, fold, today } from "./donnees-fictives";
import { MockFrame } from "./kit";
import { Chip, MiniCard, Prio, Row, Segmented, StatusPill, highlight, tokens } from "./ui";

const TODAY = today();
const STATUSES = Object.keys(STATUS_LABEL) as FakeStatus[];

// ── Filtres communs aux maquettes (le futur serveur les appliquerait en SQL, liste blanche) ──
type Due = "toutes" | "retard" | "aujourdhui" | "semaine" | "sans";
const DUE: { id: Due; label: string }[] = [
  { id: "toutes", label: "Toutes les dates" }, { id: "retard", label: "En retard" }, { id: "aujourdhui", label: "Aujourd'hui" },
  { id: "semaine", label: "7 prochains jours" }, { id: "sans", label: "Sans date" },
];
type SortKey = "echeance" | "date" | "priorite" | "titre";
const SORTS: { id: SortKey; label: string }[] = [
  { id: "echeance", label: "Échéance" }, { id: "date", label: "Date" }, { id: "priorite", label: "Priorité" }, { id: "titre", label: "Titre" },
];
export type Filters = { statuts: FakeStatus[]; due: Due; person: number; label: number; important: boolean; archived: boolean; sort: SortKey };
export const NO_FILTER: Filters = { statuts: ["a_faire", "en_cours"], due: "toutes", person: 0, label: 0, important: false, archived: false, sort: "echeance" };

const late = (t: FakeTask) => (t.deadline ?? t.date ?? "9999") < TODAY && (t.status === "a_faire" || t.status === "en_cours");
function matchDue(t: FakeTask, d: Due) {
  if (d === "toutes") return true;
  if (d === "sans") return !t.date;
  if (d === "retard") return late(t);
  if (d === "aujourdhui") return t.date === TODAY || t.deadline === TODAY;
  const end = addDays(TODAY, 7);
  return (!!t.date && t.date >= TODAY && t.date <= end) || (!!t.deadline && t.deadline >= TODAY && t.deadline <= end);
}
const cmp: Record<SortKey, (a: FakeTask, b: FakeTask) => number> = {
  echeance: (a, b) => (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999") || (a.date ?? "9999").localeCompare(b.date ?? "9999"),
  date: (a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"),
  priorite: (a, b) => a.priority - b.priority || (a.date ?? "9999").localeCompare(b.date ?? "9999"),
  titre: (a, b) => a.title.localeCompare(b.title, "fr"),
};
export function applyFilters(all: FakeTask[], f: Filters) {
  return all
    .filter((t) => (f.archived || !t.archived) && (f.statuts.length === 0 || f.statuts.includes(t.status)) && matchDue(t, f.due)
      && (!f.person || t.people.some((p) => p.id === f.person)) && (!f.label || t.labels.some((l) => l.id === f.label)) && (!f.important || t.important))
    .sort(cmp[f.sort]);
}
/** Paramètres d'adresse équivalents (ce que l'interface enverrait à GET /api/tasks/liste et garderait dans l'URL). */
export function query(f: Filters, extra: Record<string, string> = {}) {
  const p = new URLSearchParams();
  if (f.statuts.length) p.set("statut", f.statuts.join(","));
  if (f.due !== "toutes") p.set("echeance", f.due);
  if (f.person) p.set("attribue", String(f.person));
  if (f.label) p.set("etiquette", String(f.label));
  if (f.important) p.set("importante", "1");
  if (f.archived) p.set("archivees", "1");
  p.set("tri", f.sort);
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
}

function FilterBar({ f, set }: { f: Filters; set: (f: Filters) => void }) {
  const id = useId();
  const toggle = (s: FakeStatus) => set({ ...f, statuts: f.statuts.includes(s) ? f.statuts.filter((x) => x !== s) : [...f.statuts, s] });
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
      <div role="group" aria-label="Statut" className="flex flex-wrap gap-1">
        {STATUSES.map((s) => (
          <button key={s} type="button" aria-pressed={f.statuts.includes(s)} onClick={() => toggle(s)}
            className={`btn h-8 rounded-full border px-3 text-sm ${f.statuts.includes(s) ? "border-ink bg-ink text-paper" : "border-control bg-surface text-ink hover:bg-surface-2"}`}>{STATUS_LABEL[s]}</button>
        ))}
      </div>
      <label className="flex items-center gap-1.5"><span className="sr-only">Échéance</span>
        <select className="input h-8 w-auto py-0 text-sm" value={f.due} onChange={(e) => set({ ...f, due: e.target.value as Due })}>
          {DUE.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-1.5">Attribuée à
        <select className="input h-8 w-auto py-0 text-sm" value={f.person} onChange={(e) => set({ ...f, person: Number(e.target.value) })}>
          <option value={0}>Tout le monde</option>
          {FAKE_PEOPLE.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-1.5">Catégorie
        <select className="input h-8 w-auto py-0 text-sm" value={f.label} onChange={(e) => set({ ...f, label: Number(e.target.value) })}>
          <option value={0}>Toutes</option>
          {FAKE_LABELS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-1.5">Trier par
        <select className="input h-8 w-auto py-0 text-sm" value={f.sort} onChange={(e) => set({ ...f, sort: e.target.value as SortKey })}>
          {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      </label>
      <label htmlFor={`${id}-imp`} className="flex items-center gap-1.5">
        <input id={`${id}-imp`} type="checkbox" className="size-4 accent-accent" checked={f.important} onChange={(e) => set({ ...f, important: e.target.checked })} />Importantes
      </label>
      <label htmlFor={`${id}-arc`} className="flex items-center gap-1.5">
        <input id={`${id}-arc`} type="checkbox" className="size-4 accent-accent" checked={f.archived} onChange={(e) => set({ ...f, archived: e.target.checked })} />Avec les archives
      </label>
    </div>
  );
}

function Request({ children }: { children: string }) {
  return <p className="overflow-x-auto rounded-lg border hairline bg-field px-3 py-2 font-mono text-xs whitespace-nowrap text-ink-2">{children}</p>;
}

// ── A · Fondations (A3) ──
export function MockFondations() {
  const [mode, setMode] = useState<"avant" | "apres">("apres");
  const all = fakeTasks();
  const CAP = 250;
  const loaded = all.slice(0, CAP);
  const far = all[CAP + 40]!;
  return (
    <MockFrame caption="« Mes tâches » quand il y a plus de tâches que la limite de chargement (limite abaissée à 250 pour la démonstration)">
      <div className="mb-4"><Segmented label="Comparer" value={mode} onChange={setMode} options={[{ id: "avant", label: "Aujourd'hui" }, { id: "apres", label: "Après la proposition" }]} /></div>
      {mode === "apres" ? (
        <div role="status" className="mb-4 flex flex-wrap items-start gap-3 rounded-lg border border-accent bg-accent-soft/40 p-3 text-sm text-ink">
          <TriangleAlert aria-hidden className="mt-0.5 size-[18px] shrink-0" strokeWidth={1.5} />
          <p className="min-w-0 flex-1">Liste tronquée : <span className="tabular-nums">{CAP}</span> tâches affichées sur <span className="tabular-nums">{all.length}</span>. Affinez la recherche ou passez en vue Liste pour tout parcourir.</p>
          <button type="button" className="btn-secondary h-8 px-3 text-sm"><List aria-hidden />Vue Liste</button>
        </div>
      ) : (
        <p className="mb-4 text-sm text-ink-3">Rien n'indique que {all.length - CAP} tâches ne sont pas chargées.</p>
      )}
      <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-4">
        {STATUSES.map((s) => {
          const items = loaded.filter((t) => t.status === s && !t.archived);
          return (
            <section key={s} aria-label={STATUS_LABEL[s]} className="rounded-xl border hairline bg-surface/60 p-3">
              <h3 className="mb-2 flex items-baseline justify-between px-1 font-display text-lg text-ink">{STATUS_LABEL[s]} <span className="meta font-sans">{items.length}</span></h3>
              <ul className="space-y-2">{items.slice(0, 2).map((t) => <MiniCard key={t.id} t={t} compact />)}</ul>
              <p className="mt-2 px-1 text-xs text-ink-3">… et {items.length - 2} autres</p>
            </section>
          );
        })}
      </div>
      <div className="mt-4 rounded-lg border hairline bg-surface p-3 text-sm">
        <p className="mb-2 flex items-center gap-2 text-ink-2"><Link2 aria-hidden className="size-4" strokeWidth={1.5} />Ouverture d'une tâche depuis un rappel : /taches/{far.id}</p>
        {mode === "apres" ? (
          <>
            <ul><MiniCard t={far} compact /></ul>
            <p className="mt-2 text-xs text-ink-3">Chargée seule (GET /api/tasks/{far.id}), même hors des {CAP} premières.</p>
          </>
        ) : (
          <p className="text-danger">Tâche introuvable dans la liste chargée : la fenêtre ne s'ouvre pas.</p>
        )}
      </div>
    </MockFrame>
  );
}

// ── B · Liste filtrée et paginée par le serveur (A1) ──
export function MockServeur() {
  const [f, setF] = useState<Filters>(NO_FILTER);
  const [pages, setPages] = useState(1);
  const PAGE = 25;
  const res = useMemo(() => applyFilters(fakeTasks(), f), [f]);
  const shown = res.slice(0, pages * PAGE);
  const set = (x: Filters) => { setF(x); setPages(1); };
  const cursor = pages > 1 ? `&apres=${btoa(String(shown[(pages - 1) * PAGE - 1]?.id ?? "")).replace(/=+$/, "")}` : "";
  return (
    <MockFrame caption="filtres envoyés au serveur, 25 tâches par page">
      <FilterBar f={f} set={set} />
      <div className="mt-3"><Request>{`GET /api/tasks/liste?${query(f, { limit: String(PAGE) })}${cursor}`}</Request></div>
      <p role="status" className="mt-3 mb-2 text-sm text-ink-2 tabular-nums">{shown.length} affichées sur {res.length} (total compté jusqu'à 1 000)</p>
      <ul className="rounded-xl border hairline bg-surface">
        {shown.map((t) => <Row key={t.id} t={t} trailing={<Prio p={t.priority} withText={false} />} />)}
        {res.length === 0 && <li className="px-3 py-6 text-center text-sm text-ink-3">Aucune tâche ne correspond</li>}
      </ul>
      {shown.length < res.length && (
        <button type="button" className="btn-secondary mt-3" onClick={() => setPages((p) => p + 1)}>
          <ListPlus aria-hidden />Afficher {Math.min(PAGE, res.length - shown.length)} de plus
        </button>
      )}
    </MockFrame>
  );
}

// ── C · Recherche plein texte (A2) ──
export function MockRecherche() {
  const id = useId();
  const [q, setQ] = useState("fact mars");
  const toks = tokens(q);
  const all = fakeTasks();
  const hay = (t: FakeTask) => fold([t.title, t.description, ...t.labels.map((l) => l.name)].join(" ")).split(/[^\p{L}\p{N}]+/u);
  const fts = toks.length ? all.filter((t) => { const w = hay(t); return toks.every((k) => w.some((x) => x.startsWith(k))); }) : [];
  // Rang façon bm25, simplifié : d'abord les tâches dont le titre contient tous les mots.
  const ranked = [...fts].sort((a, b) => Number(toks.every((k) => fold(b.title).includes(k))) - Number(toks.every((k) => fold(a.title).includes(k))));
  const inPage = toks.length ? all.slice(0, 250).filter((t) => !t.archived && toks.every((k) => fold([t.title, t.description, ...t.labels.map((l) => l.name)].join(" ")).includes(k))).length : 0;
  return (
    <MockFrame caption="recherche faite par le serveur sur toutes les tâches visibles, archives comprises">
      <div role="search" className="relative w-full sm:w-96">
        <label htmlFor={id} className="sr-only">Rechercher dans toutes mes tâches</label>
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-3" strokeWidth={1.75} />
        <input id={id} type="search" className="input h-9 pr-8 pl-8" maxLength={200} autoComplete="off" placeholder="Essayez : fact mars, ete, sauveg serv" value={q}
          onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape" && q) { e.preventDefault(); setQ(""); } }} />
        {q && <button type="button" className="btn-icon absolute top-1/2 right-1 h-7 w-7 -translate-y-1/2" aria-label="Effacer la recherche" title="Effacer la recherche" onClick={() => setQ("")}><X aria-hidden /></button>}
      </div>
      <div className="mt-3"><Request>{toks.length ? `MATCH ${toks.map((t) => `"${t}"*`).join(" ")}   (mots découpés par l'interface, jamais la saisie brute)` : "Saisissez un ou plusieurs débuts de mots"}</Request></div>
      {toks.length > 0 && (
        <>
          <p role="status" className="mt-3 mb-2 text-sm text-ink-2 tabular-nums">
            {ranked.length} résultat{ranked.length > 1 ? "s" : ""} · recherche actuelle (dans la page, sans les archives, sur les tâches chargées) : {inPage}
          </p>
          <ul className="rounded-xl border hairline bg-surface">
            {ranked.slice(0, 12).map((t) => <Row key={t.id} t={t} title={highlight(t.title, toks)} />)}
            {ranked.length === 0 && <li className="px-3 py-6 text-center text-sm text-ink-3">Aucune tâche ne correspond</li>}
          </ul>
          {ranked.length > 12 && <p className="mt-2 text-sm text-ink-3">Les suivants arrivent avec « Afficher plus ».</p>}
        </>
      )}
    </MockFrame>
  );
}

// ── D · Vue Liste dense (A5 + A4 + A6) ──
type Group = "aucun" | "statut" | "echeance" | "etiquette" | "equipe";
const GROUPS: { id: Group; label: string }[] = [
  { id: "aucun", label: "Aucun" }, { id: "statut", label: "Statut" }, { id: "echeance", label: "Échéance" }, { id: "etiquette", label: "Étiquette" }, { id: "equipe", label: "Calendrier" },
];
const groupOf = (t: FakeTask, g: Group) =>
  g === "statut" ? STATUS_LABEL[t.status]
    : g === "echeance" ? (late(t) ? "En retard" : !t.deadline && !t.date ? "Sans date" : (t.deadline ?? t.date)! <= addDays(TODAY, 7) ? "Cette semaine" : "Plus tard")
      : g === "etiquette" ? (t.labels[0]?.name ?? "Sans étiquette")
        : g === "equipe" ? (t.team ?? "Personnel") : "Toutes";
type Col = "titre" | "statut" | "date" | "echeance" | "priorite";
const COLS: { id: Col; label: string }[] = [{ id: "titre", label: "Titre" }, { id: "statut", label: "Statut" }, { id: "date", label: "Date" }, { id: "echeance", label: "Échéance" }, { id: "priorite", label: "Priorité" }];

export function MockVueListe() {
  const [view, setView] = useState<"tableau" | "liste">("liste");
  const [scope, setScope] = useState("toutes");
  const [group, setGroup] = useState<Group>("statut");
  const [sort, setSort] = useState<{ col: Col; asc: boolean }>({ col: "echeance", asc: true });
  const [statuts, setStatuts] = useState<FakeStatus[]>(["a_faire", "en_cours"]);
  const [important, setImportant] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [more, setMore] = useState<Record<string, number>>({});
  const rows = useMemo(() => {
    const key = (t: FakeTask) => ({ titre: t.title, statut: STATUS_LABEL[t.status], date: t.date ?? "9999", echeance: t.deadline ?? "9999", priorite: String(t.priority) })[sort.col];
    return fakeTasks()
      .filter((t) => !t.archived && (scope === "toutes" || (scope === "perso" ? !t.team : t.team === scope)) && (!statuts.length || statuts.includes(t.status)) && (!important || t.important))
      .sort((a, b) => key(a).localeCompare(key(b), "fr") * (sort.asc ? 1 : -1));
  }, [scope, statuts, important, sort]);
  const groups = useMemo(() => {
    const m = new Map<string, FakeTask[]>();
    for (const t of rows) { const g = groupOf(t, group); m.set(g, [...(m.get(g) ?? []), t]); }
    return [...m.entries()];
  }, [rows, group]);
  const url = `/taches?${new URLSearchParams({ vue: view, portee: scope, ...(statuts.length ? { statut: statuts.join(",") } : {}), ...(important ? { importante: "1" } : {}), groupe: group, tri: `${sort.col}${sort.asc ? "" : "-"}` })}`;
  const th = (c: (typeof COLS)[number]) => (
    <th key={c.id} scope="col" aria-sort={sort.col === c.id ? (sort.asc ? "ascending" : "descending") : "none"} className="px-3 py-2 text-left font-medium">
      <button type="button" className="inline-flex items-center gap-1 rounded text-ink-2 hover:text-ink" onClick={() => setSort((s) => ({ col: c.id, asc: s.col === c.id ? !s.asc : true }))}>
        {c.label}<ChevronsUpDown aria-hidden className={`size-3.5 ${sort.col === c.id ? "text-accent" : "text-ink-3"}`} strokeWidth={1.5} />
      </button>
    </th>
  );
  return (
    <MockFrame caption="vue Liste dense, filtres en puces gardés dans l'adresse">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Segmented label="Affichage" value={view} onChange={setView} options={[{ id: "tableau", label: "Tableau", Icon: Columns3 }, { id: "liste", label: "Liste", Icon: List }]} />
        <label className="flex items-center gap-1.5 text-sm text-ink-2">Portée
          <select className="input h-8 w-auto py-0 text-sm" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="toutes">Toutes mes tâches</option><option value="perso">Personnelles</option>
            {FAKE_TEAMS.map((t) => <option key={t} value={t}>Équipe {t}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-sm text-ink-2">Regrouper par
          <select className="input h-8 w-auto py-0 text-sm" value={group} onChange={(e) => setGroup(e.target.value as Group)}>
            {GROUPS.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
          </select>
        </label>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {statuts.map((s) => <Chip key={s} label={STATUS_LABEL[s]} onRemove={() => setStatuts(statuts.filter((x) => x !== s))}>{STATUS_LABEL[s]}</Chip>)}
        {important && <Chip label="Importantes" onRemove={() => setImportant(false)}>Importantes</Chip>}
        <select aria-label="Ajouter un filtre" className="input h-8 w-auto py-0 text-sm" value="" onChange={(e) => {
          const v = e.target.value;
          if (v === "importante") setImportant(true);
          else if (v) setStatuts([...statuts, v as FakeStatus]);
        }}>
          <option value="">+ Ajouter un filtre</option>
          {STATUSES.filter((s) => !statuts.includes(s)).map((s) => <option key={s} value={s}>Statut : {STATUS_LABEL[s]}</option>)}
          {!important && <option value="importante">Importantes</option>}
        </select>
      </div>
      <Request>{url}</Request>
      {view === "tableau" ? (
        <p className="mt-3 rounded-lg border hairline bg-surface p-4 text-sm text-ink-2">Le tableau actuel (colonnes glissables) reste disponible ; mêmes filtres, même adresse.</p>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-xl border hairline bg-surface">
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="border-b hairline bg-surface-2/50"><tr>{COLS.map(th)}<th scope="col" className="px-3 py-2 text-left font-medium text-ink-2">Étiquettes</th></tr></thead>
            {groups.map(([g, items]) => {
              const isOpen = open[g] ?? true;
              const n = more[g] ?? 8;
              return (
                <tbody key={g}>
                  {group !== "aucun" && (
                    <tr className="border-b hairline bg-paper/70">
                      <th colSpan={6} scope="rowgroup" className="px-2 py-1.5 text-left">
                        <button type="button" aria-expanded={isOpen} className="btn-ghost h-7 px-2 text-sm text-ink" onClick={() => setOpen({ ...open, [g]: !isOpen })}>
                          {isOpen ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}{g} <span className="meta">{items.length}</span>
                        </button>
                      </th>
                    </tr>
                  )}
                  {isOpen && items.slice(0, n).map((t) => (
                    <tr key={t.id} className="border-b hairline hover:bg-surface-2/40">
                      <td className="px-3 py-1.5 text-ink">{t.important && <span className="sr-only">Importante : </span>}{t.title}</td>
                      <td className="px-3 py-1.5"><StatusPill s={t.status} /></td>
                      <td className="px-3 py-1.5 whitespace-nowrap text-ink-2 tabular-nums">{t.date ?? "sans date"}</td>
                      <td className={`px-3 py-1.5 whitespace-nowrap tabular-nums ${late(t) ? "text-danger" : "text-ink-2"}`}>{t.deadline ?? "aucune"}{late(t) && <span className="sr-only"> (en retard)</span>}</td>
                      <td className="px-3 py-1.5"><Prio p={t.priority} /></td>
                      <td className="px-3 py-1.5"><span className="flex gap-1">{t.labels.map((l) => <LabelBadge key={l.id} label={l} />)}</span></td>
                    </tr>
                  ))}
                  {isOpen && items.length > n && (
                    <tr className="border-b hairline"><td colSpan={6} className="px-3 py-1.5">
                      <button type="button" className="btn-ghost h-7 px-2 text-sm" onClick={() => setMore({ ...more, [g]: n + 25 })}><ListPlus aria-hidden />Afficher plus ({items.length - n} restantes)</button>
                    </td></tr>
                  )}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
    </MockFrame>
  );
}

// ── E · Vues enregistrées (A8) ──
type View = { id: number; name: string; f: Filters };
const START_VIEWS: View[] = [
  { id: 1, name: "Mes urgences", f: { ...NO_FILTER, important: true } },
  { id: 2, name: "En retard", f: { ...NO_FILTER, due: "retard" } },
  { id: 3, name: "Compta de la semaine", f: { ...NO_FILTER, due: "semaine", label: 2 } },
];
export function MockVues() {
  const id = useId();
  const toast = useToast();
  const [views, setViews] = useState(START_VIEWS);
  const [active, setActive] = useState<number | null>(1);
  const [f, setF] = useState<Filters>(START_VIEWS[0]!.f);
  const [name, setName] = useState("");
  const res = useMemo(() => applyFilters(fakeTasks(), f), [f]);
  const current = views.find((v) => v.id === active);
  const dirty = !current || JSON.stringify(current.f) !== JSON.stringify(f);
  const save = () => {
    const n = name.trim();
    if (!n || views.length >= 20) return;
    const v = { id: Math.max(0, ...views.map((x) => x.id)) + 1, name: n.slice(0, 60), f };
    setViews([...views, v]);
    setActive(v.id);
    setName("");
    toast({ message: <>Vue « {v.name} » enregistrée</>, undo: () => setViews((l) => l.filter((x) => x.id !== v.id)) });
  };
  const remove = (v: View) => {
    const before = views;
    setViews(views.filter((x) => x.id !== v.id));
    if (active === v.id) setActive(null);
    toast({ message: <>Vue « {v.name} » supprimée</>, undo: () => setViews(before) });
  };
  return (
    <MockFrame caption="vues enregistrées par personne (20 au plus), rappelées en un clic">
      <div className="grid gap-4 md:grid-cols-[15rem_minmax(0,1fr)]">
        <nav aria-label="Mes vues" className="space-y-0.5 rounded-xl border hairline bg-surface/75 p-3">
          <p className="mb-1 px-3 text-sm text-ink-3">Mes vues <span className="tabular-nums">({views.length}/20)</span></p>
          {views.map((v) => (
            <div key={v.id} className="group flex items-center">
              <button type="button" aria-current={active === v.id ? "true" : undefined} onClick={() => { setActive(v.id); setF(v.f); }}
                className={`relative flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-3 text-left text-[0.9375rem] ${active === v.id ? "bg-surface-2 text-ink before:absolute before:top-2 before:bottom-2 before:-left-3 before:w-0.5 before:rounded-full before:bg-accent" : "text-ink-2 hover:bg-surface-2/60 hover:text-ink"}`}>
                <Bookmark aria-hidden className="size-[18px] shrink-0" strokeWidth={1.5} /><span className="truncate">{v.name}</span>
              </button>
              <button type="button" className="btn-icon h-7 w-7 hover:text-danger" aria-label={`Supprimer la vue ${v.name}`} title="Supprimer la vue" onClick={() => remove(v)}><Trash2 aria-hidden /></button>
            </div>
          ))}
        </nav>
        <div className="min-w-0 space-y-3">
          <FilterBar f={f} set={setF} />
          {dirty && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
              <div className="w-full sm:w-64">
                <label htmlFor={id} className="label">Nom de la vue</label>
                <input id={id} className="input h-9" maxLength={60} value={name} placeholder="Ex. : Relances clients" onChange={(e) => setName(e.target.value)} />
              </div>
              <button type="submit" className="btn-secondary h-9" disabled={!name.trim() || views.length >= 20}><BookmarkPlus aria-hidden />Enregistrer la vue</button>
            </form>
          )}
          <p role="status" className="text-sm text-ink-2 tabular-nums">{current && !dirty ? `Vue « ${current.name} » · ` : ""}{res.length} tâche{res.length > 1 ? "s" : ""}</p>
          <ul className="rounded-xl border hairline bg-surface">
            {res.slice(0, 8).map((t) => <Row key={t.id} t={t} />)}
            {res.length === 0 && <li className="px-3 py-6 text-center text-sm text-ink-3">Aucune tâche ne correspond</li>}
          </ul>
        </div>
      </div>
    </MockFrame>
  );
}
