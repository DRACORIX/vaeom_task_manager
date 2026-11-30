import { Archive, ArrowRight, CalendarDays, Check, Command, CornerDownLeft, Keyboard, ListTodo, Pin, PinOff, Plus, Rows3, Rows4, Search, Sun, Trash2, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useToast } from "../components/Toast";
import { type FakeStatus, type FakeTask, STATUS_LABEL, addDays, fakeTasks, fold, today } from "./donnees-fictives";
import { MockFrame } from "./kit";
import { MiniCard, PRIORITIES, Prio, Row, Segmented, TaskMeta, duration, highlight, tokens } from "./ui";

const TODAY = today();
const open = (t: FakeTask) => t.status === "a_faire" || t.status === "en_cours";

// ── F · « Ma journée » (A9) ──
export function MockMaJournee() {
  const all = fakeTasks();
  const toast = useToast();
  const [pinned, setPinned] = useState<number[]>(() => all.filter((t) => open(t) && t.date === TODAY).slice(0, 3).map((t) => t.id));
  const [done, setDone] = useState<number[]>([]);
  const byId = (id: number) => all.find((t) => t.id === id)!;
  const why = (t: FakeTask) =>
    (t.deadline ?? t.date ?? "9999") < TODAY ? "En retard" : t.deadline === TODAY ? "Échéance aujourd'hui" : t.date === TODAY ? "Prévue aujourd'hui"
      : t.deadline && t.deadline <= addDays(TODAY, 2) ? "Échéance proche" : t.status === "en_cours" ? "En cours" : null;
  const suggestions = all.filter((t) => open(t) && !t.archived && !pinned.includes(t.id) && why(t)).slice(0, 6);
  const mine = pinned.map(byId);
  const minutes = mine.filter((t) => !done.includes(t.id)).reduce((s, t) => s + (t.estimate ?? 30), 0);
  const unpin = (t: FakeTask) => { setPinned((p) => p.filter((x) => x !== t.id)); toast({ message: <>« {t.title} » retirée de Ma journée</>, undo: () => setPinned((p) => [...p, t.id]) }); };
  return (
    <MockFrame caption="liste du jour choisie par la personne, remise à zéro chaque nuit">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-labelledby="mj-t" className="rounded-xl border hairline bg-surface p-4">
          <h3 id="mj-t" className="flex items-center gap-2 font-display text-xl text-ink"><Sun aria-hidden className="size-5 text-accent" strokeWidth={1.5} />Ma journée</h3>
          <p className="meta mt-1">{new Date(`${TODAY}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })} · {done.length} faite{done.length > 1 ? "s" : ""} sur {mine.length} · reste ≈ {duration(minutes)}</p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
            <div className="h-full bg-ok transition-[width] duration-200" style={{ width: `${mine.length ? (done.length / mine.length) * 100 : 0}%` }} />
          </div>
          <ul className="mt-3 space-y-2">
            {mine.map((t) => {
              const isDone = done.includes(t.id);
              return (
                <li key={t.id} className="flex items-start gap-3 rounded-lg border hairline bg-paper/60 p-2.5">
                  <input type="checkbox" className="mt-1 size-4 accent-accent" aria-label={`Marquer « ${t.title} » comme faite`} checked={isDone}
                    onChange={() => setDone((d) => (isDone ? d.filter((x) => x !== t.id) : [...d, t.id]))} />
                  <span className="min-w-0 flex-1">
                    <span className={`block ${isDone ? "text-ink-3 line-through" : "text-ink"}`}>{t.title}</span>
                    <TaskMeta t={t} />
                  </span>
                  <button type="button" className="btn-icon h-7 w-7" aria-label={`Retirer « ${t.title} » de Ma journée`} title="Retirer de Ma journée" onClick={() => unpin(t)}><PinOff aria-hidden /></button>
                </li>
              );
            })}
            {mine.length === 0 && <li className="py-6 text-center text-sm text-ink-3">Journée vide : piochez dans les suggestions</li>}
          </ul>
        </section>
        <section aria-labelledby="mj-s" className="rounded-xl border hairline bg-surface/60 p-4">
          <h3 id="mj-s" className="font-display text-lg text-ink">Suggestions</h3>
          <p className="meta mb-2">En retard, échéance proche, prévues aujourd'hui, en cours</p>
          <ul className="space-y-1.5">
            {suggestions.map((t) => (
              <li key={t.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-surface-2/50">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink">{t.title}</span>
                  <span className={`text-xs ${why(t) === "En retard" ? "text-danger" : "text-ink-3"}`}>{why(t)}</span>
                </span>
                <button type="button" className="btn-ghost h-8 px-2 text-sm" onClick={() => setPinned((p) => [...p, t.id])} aria-label={`Ajouter « ${t.title} » à Ma journée`}><Pin aria-hidden />Ajouter</button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </MockFrame>
  );
}

// ── G · Palette Ctrl+K et raccourcis (A10) ──
type Cmd = { id: string; label: string; hint: string; Icon: typeof Plus };
const CMDS: Cmd[] = [
  { id: "new", label: "Nouvelle tâche", hint: "N", Icon: Plus },
  { id: "day", label: "Aller à Ma journée", hint: "G puis J", Icon: Sun },
  { id: "tasks", label: "Aller à Mes tâches", hint: "G puis T", Icon: ListTodo },
  { id: "agenda", label: "Aller à Mon agenda", hint: "G puis A", Icon: CalendarDays },
  { id: "search", label: "Rechercher dans toutes les tâches", hint: "/", Icon: Search },
];

export function MockPalette() {
  const toast = useToast();
  const [single, setSingle] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [active, setActive] = useState(0);
  const list = useMemo(() => fakeTasks().filter((t) => open(t) && !t.archived).slice(0, 8), []);
  const listRef = useRef<HTMLUListElement>(null);
  // Ctrl+K (avec modificateur : toujours actif) ; N, J, K, Entrée : touches seules, désactivables (WCAG 2.1.4).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPaletteOpen(true); return; }
      const el = e.target as HTMLElement;
      if (!single || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || document.querySelector("dialog[open]")) return;
      if (!listRef.current?.contains(el) && el !== document.body) return;
      if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        setActive((a) => { const n = Math.max(0, Math.min(list.length - 1, a + (e.key === "j" ? 1 : -1))); (listRef.current?.children[n] as HTMLElement | undefined)?.focus(); return n; });
      } else if (e.key === "n") { e.preventDefault(); toast({ message: "Raccourci N : ouvrirait « Nouvelle tâche »" }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [single, list, toast]);
  const id = useId();
  return (
    <MockFrame caption="Ctrl+K ouvre la palette ; cliquez dans la liste puis J et K pour naviguer, N pour créer">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-secondary" onClick={() => setPaletteOpen(true)}><Command aria-hidden />Ouvrir la palette <kbd className="rounded border border-control bg-field px-1.5 text-xs text-ink-2">Ctrl K</kbd></button>
        <label htmlFor={`${id}-s`} className="flex items-center gap-2 text-sm text-ink-2">
          <input id={`${id}-s`} type="checkbox" className="size-4 accent-accent" checked={single} onChange={(e) => setSingle(e.target.checked)} />
          Raccourcis d'une seule touche (réglable dans Compte)
        </label>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ul ref={listRef} aria-label="Tâches (J : suivante, K : précédente)" className="rounded-xl border hairline bg-surface">
          {list.map((t, i) => (
            <li key={t.id} tabIndex={i === active ? 0 : -1} onFocus={() => setActive(i)}
              className={`flex items-center gap-2 border-b hairline px-3 py-2 last:border-b-0 focus:outline-2 focus:-outline-offset-2 focus:outline-accent ${i === active ? "bg-surface-2/60" : ""}`}>
              <span className="min-w-0 flex-1 truncate text-ink">{t.title}</span><Prio p={t.priority} withText={false} />
            </li>
          ))}
        </ul>
        <div className="rounded-xl border hairline bg-surface p-4 text-sm">
          <h3 className="mb-2 flex items-center gap-2 font-medium text-ink"><Keyboard aria-hidden className="size-[18px]" strokeWidth={1.5} />Raccourcis</h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-ink-2">
            {[["Ctrl K", "Palette de commandes"], ["?", "Aide (existe déjà)"], ["N", "Nouvelle tâche"], ["J / K", "Tâche suivante / précédente"], ["Entrée", "Ouvrir la tâche"], ["/", "Rechercher"]].map(([k, v]) => (
              <div key={k} className={`contents ${k !== "Ctrl K" && k !== "?" && !single ? "opacity-50" : ""}`}>
                <dt><kbd className="rounded border border-control bg-field px-1.5 text-xs text-ink">{k}</kbd></dt><dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
      {paletteOpen && <Palette onClose={() => setPaletteOpen(false)} onPick={(m) => { setPaletteOpen(false); toast({ message: m }); }} />}
    </MockFrame>
  );
}

function Palette({ onClose, onPick }: { onClose: () => void; onPick: (message: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  useEffect(() => ref.current?.showModal(), []);
  const toks = tokens(q);
  const cmds = CMDS.filter((c) => toks.every((k) => fold(c.label).includes(k)));
  const tasks = toks.length ? fakeTasks().filter((t) => toks.every((k) => fold(t.title).includes(k))).slice(0, 6) : [];
  const items = [...cmds.map((c) => ({ key: c.id, text: c.label, run: `Commande simulée : ${c.label}` })), ...tasks.map((t) => ({ key: `t${t.id}`, text: t.title, run: `Ouvrirait la tâche « ${t.title} »` }))];
  const cur = Math.min(sel, Math.max(0, items.length - 1));
  const id = useId();
  return (
    <dialog ref={ref} onClose={onClose} aria-label="Palette de commandes" className="mx-auto mt-[12vh] w-[min(560px,calc(100vw-2rem))] rounded-xl border hairline bg-surface p-0 text-ink shadow-xl backdrop:bg-ink/25">
      <div className="relative border-b hairline">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-4 size-[18px] -translate-y-1/2 text-ink-3" strokeWidth={1.5} />
        <input autoFocus role="combobox" aria-expanded="true" aria-controls={`${id}-l`} aria-activedescendant={items[cur] ? `${id}-${items[cur].key}` : undefined}
          aria-label="Commande ou tâche" className="h-12 w-full bg-transparent pr-12 pl-11 text-[0.9375rem] text-ink outline-none placeholder:text-ink-3" placeholder="Tapez une commande ou le début d'une tâche" value={q}
          onChange={(e) => { setQ(e.target.value); setSel(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setSel(Math.min(items.length - 1, cur + 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setSel(Math.max(0, cur - 1)); }
            else if (e.key === "Enter" && items[cur]) { e.preventDefault(); onPick(items[cur].run); }
          }} />
        <button type="button" className="btn-icon absolute top-2 right-2" aria-label="Fermer la palette" title="Fermer (Échap)" onClick={onClose}><X aria-hidden /></button>
      </div>
      <ul id={`${id}-l`} role="listbox" aria-label="Résultats" className="max-h-80 overflow-y-auto p-2">
        {items.map((it, i) => {
          const c = CMDS.find((x) => x.id === it.key);
          const Icon = c?.Icon ?? ArrowRight;
          return (
            <li key={it.key} id={`${id}-${it.key}`} role="option" aria-selected={i === cur} onMouseEnter={() => setSel(i)} onClick={() => onPick(it.run)}
              className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm ${i === cur ? "bg-surface-2 text-ink" : "text-ink-2"}`}>
              <Icon aria-hidden className="size-4 shrink-0" strokeWidth={1.5} />
              <span className="min-w-0 flex-1 truncate">{c ? it.text : highlight(it.text, toks)}</span>
              {c && <kbd className="rounded border border-control bg-field px-1.5 text-xs text-ink-2">{c.hint}</kbd>}
              {i === cur && <CornerDownLeft aria-hidden className="size-4 text-ink-3" strokeWidth={1.5} />}
            </li>
          );
        })}
        {items.length === 0 && <li className="px-3 py-6 text-center text-sm text-ink-3">Aucune commande ni tâche</li>}
      </ul>
    </dialog>
  );
}

// ── H · Actions groupées (A11) ──
export function MockGroupees() {
  const toast = useToast();
  const [rows, setRows] = useState<FakeTask[]>(() => fakeTasks().filter((t) => open(t) && !t.archived).slice(0, 30));
  const [sel, setSel] = useState<number[]>([]);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [to, setTo] = useState<FakeStatus>("fait");
  const [confirm, setConfirm] = useState(false);
  // Démonstration des droits : une tâche sur sept est en lecture seule (le serveur revérifie chaque tâche).
  const locked = (t: FakeTask) => t.id % 7 === 0;
  const click = (i: number, shift: boolean) => {
    const id = rows[i]!.id;
    if (shift && anchor !== null) {
      const [a, b] = [Math.min(anchor, i), Math.max(anchor, i)];
      setSel([...new Set([...sel, ...rows.slice(a, b + 1).map((t) => t.id)])]);
    } else setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);
    setAnchor(i);
  };
  const run = (verb: string, change: (t: FakeTask) => FakeTask | null) => {
    const before = rows;
    const targets = rows.filter((t) => sel.includes(t.id));
    const refused = targets.filter(locked).length;
    setRows(rows.flatMap((t) => (sel.includes(t.id) && !locked(t) ? (change(t) ? [change(t)!] : []) : [t])));
    setSel([]);
    setConfirm(false);
    toast({ message: `${targets.length - refused} tâche${targets.length - refused > 1 ? "s" : ""} ${verb}${refused ? ` · ${refused} refusée${refused > 1 ? "s" : ""} : droit « Modifier » manquant` : ""}`, undo: () => setRows(before) });
  };
  const all = sel.length === rows.length && rows.length > 0;
  const id = useId();
  return (
    <MockFrame caption="sélection multiple (Maj+clic pour une plage), droits revérifiés tâche par tâche, annulation">
      <div className={`mb-2 flex min-h-12 flex-wrap items-center gap-2 rounded-lg border p-2 ${sel.length ? "border-ink bg-surface" : "hairline bg-surface/60"}`} role="toolbar" aria-label="Actions sur la sélection">
        <label htmlFor={`${id}-all`} className="flex items-center gap-2 px-1 text-sm text-ink-2">
          <input id={`${id}-all`} type="checkbox" className="size-4 accent-accent" checked={all} onChange={() => setSel(all ? [] : rows.map((t) => t.id))} />
          <span className="tabular-nums">{sel.length ? `${sel.length} sélectionnée${sel.length > 1 ? "s" : ""}` : "Tout sélectionner"}</span>
        </label>
        {sel.length > 0 && (confirm ? (
          <span className="ml-auto flex items-center gap-1 rounded-lg bg-danger-soft p-1">
            <span className="px-1 text-sm text-ink">Supprimer {sel.length} tâche{sel.length > 1 ? "s" : ""} ?</span>
            <button type="button" className="btn h-8 bg-danger px-2 text-sm text-on-danger hover:bg-danger-hover" onClick={() => run("supprimées", () => null)}><Trash2 aria-hidden />Supprimer</button>
            <button type="button" className="btn-ghost h-8 px-2 text-sm" onClick={() => setConfirm(false)}><X aria-hidden />Annuler</button>
          </span>
        ) : (
          <span className="ml-auto flex flex-wrap items-center gap-1">
            <label className="flex items-center gap-1 text-sm text-ink-2">Vers
              <select className="input h-8 w-auto py-0 text-sm" value={to} onChange={(e) => setTo(e.target.value as FakeStatus)}>
                {(Object.keys(STATUS_LABEL) as FakeStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
              </select>
            </label>
            <button type="button" className="btn-secondary h-8 px-2 text-sm" onClick={() => run(`déplacées vers « ${STATUS_LABEL[to]} »`, (t) => ({ ...t, status: to }))}><Check aria-hidden />Appliquer</button>
            <button type="button" className="btn-ghost h-8 px-2 text-sm" onClick={() => run("archivées", () => null)}><Archive aria-hidden />Archiver</button>
            <button type="button" className="btn-danger h-8 px-2 text-sm" onClick={() => setConfirm(true)}><Trash2 aria-hidden />Supprimer</button>
          </span>
        ))}
      </div>
      <ul className="max-h-96 overflow-y-auto rounded-xl border hairline bg-surface">
        {rows.map((t, i) => (
          <Row key={t.id} t={t} leading={
            <input type="checkbox" className="size-4 accent-accent" aria-label={`Sélectionner « ${t.title} »`} checked={sel.includes(t.id)}
              onClick={(e) => click(i, e.shiftKey)} onChange={() => {}} />
          } trailing={locked(t) ? <span className="text-xs text-ink-3">Lecture seule</span> : undefined} />
        ))}
      </ul>
    </MockFrame>
  );
}

// ── I · Densité compacte et priorité à 4 niveaux (A12, A16) ──
export function MockDensite() {
  const [density, setDensity] = useState<"confort" | "compact">("compact");
  const [rows, setRows] = useState<FakeTask[]>(() => fakeTasks().filter((t) => open(t) && !t.archived).slice(0, 6));
  const setPrio = (id: number, p: FakeTask["priority"]) => setRows(rows.map((t) => (t.id === id ? { ...t, priority: p, important: p === 1 } : t)));
  return (
    <MockFrame caption="mêmes cartes en affichage confortable ou compact ; la case « Importante » devient une priorité de 1 à 4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Segmented label="Densité" value={density} onChange={setDensity} options={[{ id: "confort", label: "Confortable", Icon: Rows3 }, { id: "compact", label: "Compact", Icon: Rows4 }]} />
        <span className="flex flex-wrap items-center gap-3 text-sm text-ink-2">{PRIORITIES.map((p) => <Prio key={p.p} p={p.p} />)}</span>
      </div>
      <ul className={`grid items-start md:grid-cols-2 xl:grid-cols-3 ${density === "compact" ? "gap-2" : "gap-3"}`}>
        {rows.map((t) => (
          <MiniCard key={t.id} t={t} compact={density === "compact"}>
            <label className="mt-2 flex items-center gap-1.5 text-xs text-ink-2">Priorité
              <select className="input h-7 w-auto py-0 text-xs" value={t.priority} onChange={(e) => setPrio(t.id, Number(e.target.value) as FakeTask["priority"])}>
                {PRIORITIES.map((p) => <option key={p.p} value={p.p}>P{p.p} {p.label}</option>)}
              </select>
            </label>
          </MiniCard>
        ))}
      </ul>
    </MockFrame>
  );
}
