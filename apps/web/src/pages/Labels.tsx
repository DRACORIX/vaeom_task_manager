import { DEFAULT_LABELS, INK, LABEL_ICONS, LABEL_PATTERNS, LABEL_TEXT, type Label, type LabelInput, WHITE, contrastRatio, isSingleEmoji, labelTextColor } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Clock, Pencil, Plus, Save, Sparkles, Trash2, TriangleAlert, UserRound, X } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { api } from "../api";
import { ColorPicker } from "../components/ColorPicker";
import { ErrorText, Field, PageHeader } from "../components/Form";
import { useToast } from "../components/Toast";
import { ICONS, LabelBadge, LabelIcon, cardGradient, labelStyle, patternImage } from "../components/LabelBadge";

type Draft = { name: string; icon: Label["icon"]; emoji: string; fill: string | null; outline: string | null; pattern: Label["pattern"]; patternColor: string; text: Label["text"] };
const EMPTY: Draft = { name: "", icon: "tag", emoji: "", fill: "#CADBEF", outline: null, pattern: "aucun", patternColor: "#3368A0", text: "auto" };
const EMOJIS = ["🚨", "⭐", "📌", "💼", "📞", "⚖️", "🏛️", "🧾", "✈️", "🎓", "☕", "🔥", "✅", "🗂️", "💡", "🎯", "🏠", "💶"];
const toInput = (d: Draft): LabelInput => ({ ...d, emoji: d.emoji || null });
const fromLabel = (l: Label): Draft => ({ name: l.name, icon: l.icon, emoji: l.emoji ?? "", fill: l.fill, outline: l.outline, pattern: l.pattern, patternColor: l.patternColor, text: l.text });

/**
 * Étiquettes personnelles, ou d'une équipe (`teamId`). Équipe : visibles des membres, gérées par qui a le droit
 * « Gérer les étiquettes » (`canManage`, revérifié par le serveur à chaque action).
 */
export function Labels({ teamId, canManage = true }: { teamId?: number; canManage?: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["labels", teamId ?? "moi"], queryFn: () => api.labels(teamId) });
  const can = !teamId || canManage;
  const [edit, setEdit] = useState<{ id: number | null; d: Draft } | null>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["labels"] });
    qc.invalidateQueries({ queryKey: ["tasks"] });
  };
  const save = useMutation({
    mutationFn: () => (edit!.id ? api.updateLabel(edit!.id, toInput(edit!.d), teamId) : api.createLabel(toInput(edit!.d), teamId)),
    onSuccess: () => {
      refresh();
      setEdit(null);
    },
  });
  const del = useMutation({ mutationFn: (id: number) => api.deleteLabel(id, teamId), onSuccess: refresh });
  // Étiquettes proposées (Urgent, Important, Facultatif…) : le serveur ajoute celles dont le nom manque et dit combien.
  const toast = useToast();
  const missing = q.isSuccess ? DEFAULT_LABELS.filter((l) => !q.data.some((x) => x.name === l.name)).length : 0;
  const seed = useMutation({
    mutationFn: () => api.addDefaultLabels(teamId),
    onSuccess: (r) => {
      refresh();
      toast({ message: r.added ? `${r.added} étiquette${r.added > 1 ? "s" : ""} ajoutée${r.added > 1 ? "s" : ""}` : `Aucune étiquette ajoutée : ${teamId ? "l'équipe les a" : "vous les avez"} déjà (ou la limite de 100 est atteinte)` });
    },
  });
  const [confirm, setConfirm] = useState<number | null>(null);
  const d = edit?.d;
  const set = (p: Partial<Draft>) => setEdit((x) => x && { ...x, d: { ...x.d, ...p } });
  const emojiBad = !!d?.emoji && !isSingleEmoji(d.emoji);
  const empty = !!d && !d.fill && !d.outline && d.pattern === "aucun";
  const problem = !d ? null : !d.name.trim() ? "Donnez un nom" : emojiBad ? "Un seul emoji" : empty ? "Choisissez au moins un fond, un contour ou une forme" : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!problem) save.mutate();
  };

  return (
    <>
      <PageHeader title={teamId ? "Étiquettes de l'équipe" : "Mes étiquettes"}
        intro={teamId
          ? `Partagées par toute l'équipe, pour ses tâches uniquement. ${can ? "Vous pouvez les créer, les modifier et les supprimer." : "Lecture seule : il faut le droit « Gérer les étiquettes », donné par le responsable."}`
          : "Classez vos tâches personnelles à votre façon : fond, contour, forme, couleur du texte et icône. Elles sont privées."}
        actions={!edit && can && (
          <>
            {missing > 0 && (
              <button className="btn-secondary" disabled={seed.isPending} title={DEFAULT_LABELS.map((l) => l.name).join(", ")} onClick={() => seed.mutate()}>
                <Sparkles aria-hidden />Ajouter les étiquettes proposées ({missing})
              </button>
            )}
            <button className="btn-primary" onClick={() => setEdit({ id: null, d: EMPTY })}><Plus aria-hidden />Nouvelle étiquette</button>
          </>
        )} />
      <ErrorText error={seed.error} />

      {edit && d && (
        <form onSubmit={submit} className="card mb-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]" noValidate>
          <div className="space-y-6">
            <h2>{edit.id ? "Modifier l'étiquette" : "Nouvelle étiquette"}</h2>
            <Field label="Nom" required maxLength={40} autoFocus placeholder="Client, Urgent, Juridique…" value={d.name} onChange={(e) => set({ name: e.target.value })} />

            <Part title="Icône" hint="une icône de la liste, ou un emoji">
              <div className="grid grid-cols-[repeat(auto-fill,minmax(36px,1fr))] gap-1">
                {LABEL_ICONS.map((i) => {
                  const Icon = ICONS[i];
                  const on = !d.emoji && d.icon === i;
                  return (
                    <button key={i} type="button" aria-label={`Icône ${i}`} aria-pressed={on} title={i} onClick={() => set({ icon: i, emoji: "" })}
                      className={`grid size-9 place-items-center rounded-lg transition-colors duration-200 ${on ? "bg-ink text-paper" : "text-ink-2 hover:bg-surface-2"}`}>
                      <Icon aria-hidden className="size-[18px]" strokeWidth={1.5} />
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <span className="mr-1 text-sm text-ink-2">Emoji</span>
                {EMOJIS.map((e) => (
                  <button key={e} type="button" aria-label={`Emoji ${e}`} aria-pressed={d.emoji === e} onClick={() => set({ emoji: e })}
                    className={`grid size-8 place-items-center rounded-lg text-base transition-colors duration-200 ${d.emoji === e ? "bg-surface-2 shadow-[0_0_0_2px_var(--color-ink)]" : "hover:bg-surface-2"}`}>{e}</button>
                ))}
                <input className="input ml-1 h-8 w-20 text-center" aria-label="Autre emoji" placeholder="autre" maxLength={16} value={EMOJIS.includes(d.emoji) ? "" : d.emoji}
                  onChange={(e) => set({ emoji: e.target.value.trim() })} />
                {d.emoji && <button type="button" className="btn-ghost h-8 px-2 text-sm" onClick={() => set({ emoji: "" })}><X aria-hidden />Retirer l'emoji</button>}
              </div>
              {emojiBad && <p className="text-sm text-danger">Un seul emoji, sans texte.</p>}
            </Part>

            <Layer title="Fond plein" on={d.fill !== null} onToggle={(on) => set({ fill: on ? "#CADBEF" : null })}>
              <ColorPicker label="Fond" value={d.fill ?? "#CADBEF"} onChange={(c) => set({ fill: c })} />
            </Layer>
            <Layer title="Contour" on={d.outline !== null} onToggle={(on) => set({ outline: on ? "#3368A0" : null })}>
              <ColorPicker label="Contour" value={d.outline ?? "#3368A0"} onChange={(c) => set({ outline: c })} />
            </Layer>
            <Part title="Forme" hint="motif léger posé sur le fond">
              <div className="flex flex-wrap gap-2">
                {LABEL_PATTERNS.map((p) => (
                  <button key={p.id} type="button" aria-pressed={d.pattern === p.id} onClick={() => set({ pattern: p.id })}
                    className={`flex flex-col items-center gap-1 rounded-lg p-1.5 text-xs transition-colors duration-200 ${d.pattern === p.id ? "bg-surface-2 text-ink shadow-[0_0_0_1.5px_var(--color-ink)]" : "text-ink-2 hover:bg-surface-2/60"}`}>
                    <span className="block h-8 w-14 rounded-md border hairline" style={{ backgroundColor: d.fill ?? "var(--color-field)", ...patternImage(p.id, d.patternColor) }} />
                    {p.label}
                  </button>
                ))}
              </div>
              {d.pattern !== "aucun" && <ColorPicker label="Forme" value={d.patternColor} onChange={(c) => set({ patternColor: c })} />}
            </Part>

            <Part title="Texte" hint="noir ou blanc ; « Auto » choisit le plus lisible">
              <div role="radiogroup" aria-label="Couleur du texte" className="flex w-fit rounded-lg border hairline bg-surface p-0.5">
                {LABEL_TEXT.map((t) => (
                  <button key={t.id} type="button" role="radio" aria-checked={d.text === t.id} onClick={() => set({ text: t.id })}
                    className={`h-8 rounded-md px-3 text-sm transition-colors duration-200 ${d.text === t.id ? "bg-surface-2 text-ink" : "text-ink-2 hover:text-ink"}`}>{t.label}</button>
                ))}
              </div>
              <Readability d={d} onAuto={() => set({ text: "auto" })} />
            </Part>

            {problem && d.name.trim() && <ErrorText error={new Error(problem)} />}
            <ErrorText error={save.error} />
            <div className="flex gap-2">
              <button className="btn-primary" disabled={save.isPending || !!problem} title={problem ?? undefined}><Save aria-hidden />Enregistrer</button>
              <button type="button" className="btn-ghost" onClick={() => setEdit(null)}><X aria-hidden />Annuler</button>
            </div>
          </div>
          <Preview d={d} />
        </form>
      )}

      <ErrorText error={q.error ?? del.error} />
      {q.isSuccess && q.data.length === 0 && !edit && (
        <div className="card max-w-xl text-ink-2">Aucune étiquette. {can ? "Ajoutez les étiquettes proposées, ou créez les vôtres." : "Un responsable (ou un membre ayant le droit « Gérer les étiquettes ») peut ajouter les étiquettes proposées."}</div>
      )}
      <ul className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
        {q.data?.map((l) => (
          <li key={l.id} className="card flex items-center gap-3 p-3" style={cardGradient([l])}>
            <LabelBadge label={l} size="md" />
            <span className="meta ml-auto">{[l.fill && "fond", l.outline && "contour", l.pattern !== "aucun" && LABEL_PATTERNS.find((p) => p.id === l.pattern)?.label.toLowerCase()].filter(Boolean).join(" · ")}</span>
            {!can ? null : confirm === l.id ? (
              <span className="flex items-center gap-1">
                <button className="btn-danger h-8 px-2 text-sm" onClick={() => { del.mutate(l.id); setConfirm(null); }}><Trash2 aria-hidden />Supprimer</button>
                <button className="btn-ghost h-8 px-2 text-sm" onClick={() => setConfirm(null)}><X aria-hidden />Annuler</button>
              </span>
            ) : (
              <>
                <button className="btn-icon" aria-label={`Modifier ${l.name}`} title="Modifier" onClick={() => setEdit({ id: l.id, d: fromLabel(l) })}><Pencil aria-hidden /></button>
                <button className="btn-icon hover:text-danger" aria-label={`Supprimer ${l.name}`} title="Supprimer (les tâches sont conservées)" onClick={() => setConfirm(l.id)}><Trash2 aria-hidden /></button>
              </>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function Part({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-2.5">
      <legend className="mb-1 text-sm font-medium text-ink-2">{title}{hint && <span className="ml-2 font-normal text-ink-3">{hint}</span>}</legend>
      {children}
    </fieldset>
  );
}

function Layer({ title, on, onToggle, children }: { title: string; on: boolean; onToggle: (on: boolean) => void; children: ReactNode }) {
  return (
    <fieldset className="space-y-2.5">
      <legend className="mb-1">
        <label className="flex items-center gap-2 text-sm font-medium text-ink-2">
          <input type="checkbox" className="size-4 accent-accent" checked={on} onChange={(e) => onToggle(e.target.checked)} />{title}
        </label>
      </legend>
      {on && children}
    </fieldset>
  );
}

/** Lisibilité du texte sur le fond choisi (seuil WCAG AA : 4,5:1). */
function Readability({ d, onAuto }: { d: Draft; onAuto: () => void }) {
  if (!d.fill) return <p className="text-sm text-ink-3">Sans fond, le texte suit celui de la page.</p>;
  const text = labelTextColor(d);
  const best = labelTextColor({ fill: d.fill, text: "auto" });
  const fmt = (c: string) => contrastRatio(d.fill!, c).toFixed(1).replace(".", ",");
  const name = (c: string) => (c === WHITE ? "blanc" : c === INK ? "noir" : "");
  // Choix forcé moins lisible que celui d'« Auto » : avertissement et retour en un clic.
  if (d.text !== "auto" && text !== best && contrastRatio(d.fill, text) < contrastRatio(d.fill, best))
    return (
      <p className="flex flex-wrap items-center gap-1.5 text-sm text-danger">
        <TriangleAlert aria-hidden className="size-4" strokeWidth={1.5} />
        Texte {name(text)} forcé · contraste {fmt(text)}:1, moins lisible que le {name(best)} ({fmt(best)}:1).
        <button type="button" className="btn-ghost h-7 px-2 text-sm" onClick={onAuto}>Revenir en Auto</button>
      </p>
    );
  return (
    <p className="text-sm text-ink-3">
      Texte {name(text)}{d.text === "auto" ? " (le plus lisible sur ce fond)" : ""} · contraste {fmt(text)}:1
      {contrastRatio(d.fill, text) < 4.5 ? " · fond de teinte moyenne : une couleur plus claire ou plus foncée sera encore plus lisible" : ""}
    </p>
  );
}

/** Aperçu : pastilles, bloc d'agenda et grand format avec horaires et description. */
function Preview({ d }: { d: Draft }) {
  const look = { ...d, emoji: d.emoji && isSingleEmoji(d.emoji) ? d.emoji : null, name: d.name || "Nom" };
  const style = labelStyle(look);
  return (
    <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
      <p className="label">Aperçu</p>
      <div className="flex flex-wrap items-center gap-2">
        <LabelBadge label={look} />
        <LabelBadge label={look} size="md" />
      </div>
      <div className="space-y-1">
        <p className="text-xs text-ink-3">Dans l'agenda</p>
        <div className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[0.8125rem]" style={style}>
          <span className="tabular-nums opacity-80">10:00</span><span className="truncate">Réunion client</span>
        </div>
      </div>
      <div className="space-y-1">
        <p className="text-xs text-ink-3">Grand format</p>
        <article className="rounded-xl p-4 shadow-sm" style={style}>
          <p className="flex items-center gap-2 text-xs opacity-85"><Clock aria-hidden className="size-3.5" strokeWidth={1.75} /><span className="tabular-nums">Mardi 24 · 10:00 – 11:30</span><Bell aria-hidden className="ml-auto size-3.5" strokeWidth={1.75} /></p>
          <p className="mt-1.5 flex items-center gap-2 font-display text-lg leading-snug"><LabelIcon label={look} className="size-5 text-lg" />Réunion client</p>
          <p className="mt-1.5 text-sm opacity-90">Préparer le dossier, relire les pièces et confirmer la salle avec l'accueil.</p>
          <p className="mt-3 flex items-center gap-1.5 text-xs opacity-80"><UserRound aria-hidden className="size-3.5" strokeWidth={1.75} />Créée par vous</p>
        </article>
      </div>
      <div className="space-y-1">
        <p className="text-xs text-ink-3">Carte de la liste des tâches</p>
        <div className="card p-3" style={cardGradient([{ ...look, id: 0, color: look.fill ?? look.outline ?? look.patternColor }])}>
          <p>Réunion client</p>
          <p className="mt-1 text-xs text-ink-2">Mar. 24 nov. · 10:00</p>
        </div>
      </div>
    </div>
  );
}
