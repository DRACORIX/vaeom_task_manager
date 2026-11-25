import type { ChecklistItem, ChecklistItemInput } from "@vaeom/shared";
import { MAX_CHECKLIST, MAX_CHECKLIST_TEXT } from "@vaeom/shared";
import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";

/** Compteur « cochés / total » d'une liste (affiché « 3/5 »). */
export const checklistCount = (items: { done?: boolean }[]) => ({ done: items.filter((i) => i.done).length, total: items.length });

/**
 * Liste envoyée au serveur (création ou modification) : id conservé pour les éléments existants, texte nettoyé ; l'ordre
 * du tableau fait foi. `done` n'est envoyé pour un élément existant que si sa coche a changé par rapport à `loaded` (la
 * liste chargée à l'ouverture) : sinon le serveur garde la coche en base, qu'une autre personne a pu poser entre-temps.
 * Nouvel élément : `done` toujours envoyé.
 */
export function checklistPayload(l: ChecklistItemInput[], loaded: ChecklistItem[]): ChecklistItemInput[] {
  const was = new Map(loaded.map((c) => [c.id, c.done]));
  return l.map(({ id, text, done }) => {
    const t = text.trim();
    if (!id) return { text: t, done: !!done };
    return was.get(id) === !!done ? { id, text: t } : { id, text: t, done: !!done };
  });
}

/** Pastille « 3/5 », lue « 3 éléments cochés sur 5 ». */
export function ChecklistCounter({ items, className = "" }: { items: { done?: boolean }[]; className?: string }) {
  const { done, total } = checklistCount(items);
  if (!total) return null;
  return (
    <span className={`meta rounded-full bg-surface-2 px-2 py-0.5 ${done === total ? "text-ok" : ""} ${className}`} aria-label={`${done} élément${done > 1 ? "s" : ""} coché${done > 1 ? "s" : ""} sur ${total}`}>
      {done}/{total}
    </span>
  );
}

type Props = {
  value: ChecklistItemInput[];
  /** Liste modifiée (ajout, renommage, coche, suppression, ordre) : la liste complète, dans l'ordre. */
  onChange?: (v: ChecklistItemInput[]) => void;
  /** Lecture seule : ni ajout, ni renommage, ni ordre. Les cases restent actives si `onToggle` est fourni. */
  readOnly?: boolean;
  /** Lecture seule avec droit de cocher : appelé à chaque coche (enregistrement immédiat par l'appelant). */
  onToggle?: (index: number, done: boolean) => void;
  /** Désactive les cases pendant un enregistrement en cours. */
  busy?: boolean;
};

/**
 * Liste de contrôle d'une tâche : ajouter (Entrée), cocher, renommer, supprimer, réordonner (boutons haut / bas).
 * Les limites MAX_CHECKLIST et MAX_CHECKLIST_TEXT sont appliquées ici ; le serveur les revérifie.
 * Réutilisable hors de la boîte de dialogue (page Tâches) : rien d'autre que value / onChange / readOnly / onToggle.
 */
export function ChecklistEditor({ value, onChange, readOnly = false, onToggle, busy = false }: Props) {
  const id = useId();
  const [draft, setDraft] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const addInput = useRef<HTMLInputElement>(null);
  // Après un déplacement, le focus suit l'élément déplacé (même bouton, nouvelle place).
  const [refocus, setRefocus] = useState<{ index: number; dir: "up" | "down" } | null>(null);
  useEffect(() => {
    if (!refocus) return;
    const row = list.current?.children[refocus.index];
    const btn = row?.querySelector<HTMLButtonElement>(`[data-move="${refocus.dir}"]`);
    // Bouton désactivé en bout de liste : on retombe sur l'autre sens.
    (btn && !btn.disabled ? btn : row?.querySelector<HTMLButtonElement>("[data-move]:not(:disabled)"))?.focus();
  }, [refocus]);

  const editable = !readOnly && !!onChange;
  const full = value.length >= MAX_CHECKLIST;
  const change = (v: ChecklistItemInput[]) => onChange?.(v);
  const patch = (i: number, p: Partial<ChecklistItemInput>) => change(value.map((it, j) => (j === i ? { ...it, ...p } : it)));
  const remove = (i: number) => {
    change(value.filter((_, j) => j !== i));
    // Le focus passe à l'élément suivant (ou précédent), sinon au champ d'ajout.
    requestAnimationFrame(() => {
      const rows = list.current?.children;
      const next = rows?.[Math.min(i, rows.length - 1)]?.querySelector<HTMLInputElement>("input[type=text]");
      (next ?? addInput.current)?.focus();
    });
  };
  const move = (i: number, dir: "up" | "down") => {
    const j = dir === "up" ? i - 1 : i + 1;
    if (j < 0 || j >= value.length) return;
    const v = [...value];
    const [it] = v.splice(i, 1);
    if (!it) return;
    v.splice(j, 0, it);
    change(v);
    setRefocus({ index: j, dir });
  };
  const add = () => {
    const text = draft.trim();
    if (!text || full) return;
    change([...value, { text, done: false }]);
    setDraft("");
    addInput.current?.focus(); // saisie à la chaîne, même après un clic sur « Ajouter »
  };
  const onAddKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault(); // pas d'envoi du formulaire englobant
    add();
  };
  const onItemKey = (e: KeyboardEvent<HTMLInputElement>, i: number) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addInput.current?.focus();
    } else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      // Raccourci : Alt + flèche déplace l'élément.
      e.preventDefault();
      move(i, e.key === "ArrowUp" ? "up" : "down");
    }
  };

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <ol ref={list} className="space-y-1" aria-label="Éléments de la liste">
          {value.map((it, i) => {
            const name = it.text.trim() || `élément ${i + 1}`;
            const canToggle = !busy && (editable || (readOnly && !!onToggle && it.id !== undefined));
            return (
              <li key={i} className="flex items-center gap-1.5">
                <input type="checkbox" className="size-4 shrink-0 accent-ok" checked={!!it.done} disabled={!canToggle} aria-label={`Fait : ${name}`}
                  onChange={(e) => (editable ? patch(i, { done: e.target.checked }) : onToggle?.(i, e.target.checked))} />
                {editable ? (
                  <input type="text" className={`input h-9 min-w-0 flex-1 ${it.done ? "text-ink-3 line-through" : ""}`} value={it.text} maxLength={MAX_CHECKLIST_TEXT}
                    aria-label={`Élément ${i + 1}`} aria-invalid={!it.text.trim() || undefined}
                    onChange={(e) => patch(i, { text: e.target.value })} onKeyDown={(e) => onItemKey(e, i)} />
                ) : (
                  <span className={`min-w-0 flex-1 px-1 py-1.5 break-words ${it.done ? "text-ink-3 line-through" : ""}`}>{it.text}</span>
                )}
                {editable && (
                  <>
                    <button type="button" className="btn-icon shrink-0" data-move="up" disabled={i === 0} aria-label={`Monter : ${name}`} title="Monter (Alt + ↑)" onClick={() => move(i, "up")}><ChevronUp aria-hidden /></button>
                    <button type="button" className="btn-icon shrink-0" data-move="down" disabled={i === value.length - 1} aria-label={`Descendre : ${name}`} title="Descendre (Alt + ↓)" onClick={() => move(i, "down")}><ChevronDown aria-hidden /></button>
                    <button type="button" className="btn-icon shrink-0 hover:text-danger" aria-label={`Supprimer : ${name}`} title="Supprimer" onClick={() => remove(i)}><X aria-hidden /></button>
                  </>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {!editable && value.length === 0 && <p className="text-sm text-ink-3">Liste vide.</p>}
      {editable && (
        full ? (
          <p className="text-sm text-ink-3">{MAX_CHECKLIST} éléments au plus.</p>
        ) : (
          <div className="flex items-center gap-1.5">
            <label htmlFor={`${id}-add`} className="sr-only">Nouvel élément</label>
            <input ref={addInput} id={`${id}-add`} type="text" className="input h-9 min-w-0 flex-1" placeholder="Ajouter un élément (Entrée)" maxLength={MAX_CHECKLIST_TEXT}
              value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onAddKey} />
            <button type="button" className="btn-ghost h-9 shrink-0 px-2 text-sm" disabled={!draft.trim()} onClick={add}><Plus aria-hidden />Ajouter</button>
          </div>
        )
      )}
    </div>
  );
}
