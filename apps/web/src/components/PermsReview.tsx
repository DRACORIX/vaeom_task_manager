import { PERM } from "@vaeom/shared";
import { Check, RotateCcw, Save, Undo2 } from "lucide-react";
import type { ReactNode } from "react";

type PermDef = { bit: number; id: string; label: string };

/** Droits ajoutés et retirés entre deux masques (libellés, dans l'ordre de la liste donnée). */
export function permDiff(before: number, after: number, defs: readonly PermDef[]) {
  return {
    added: defs.filter((p) => (after & p.bit) === p.bit && (before & p.bit) !== p.bit).map((p) => p.label),
    removed: defs.filter((p) => (before & p.bit) === p.bit && (after & p.bit) !== p.bit).map((p) => p.label),
  };
}

/** Bascule d'un droit dans un brouillon : tout droit implique « voir » ; « voir » seul peut être retiré (alors plus rien). */
export function togglePerm(perms: number, bit: number) {
  const next = perms ^ bit;
  return next === 0 ? 0 : next | PERM.voir;
}

/** Récapitulatif d'un changement de droits : « ajoutés » / « retirés ». */
export function DiffText({ before, after, defs }: { before: number; after: number; defs: readonly PermDef[] }) {
  const d = permDiff(before, after, defs);
  return (
    <span className="block space-y-0.5 text-sm">
      {d.added.length > 0 && <span className="block"><span className="font-medium text-ok">Ajoutés :</span> {d.added.join(", ")}</span>}
      {d.removed.length > 0 && <span className="block"><span className="font-medium text-danger">Retirés :</span> {d.removed.join(", ")}</span>}
      {after === 0 && <span className="block text-ink-2">Plus aucun droit : la personne ne verra plus le calendrier.</span>}
    </span>
  );
}

/**
 * Barre « modifications non enregistrées » puis confirmation dans la page (jamais window.confirm, que le navigateur peut
 * bloquer). `confirming` : étape de confirmation affichée ; `summary` : le détail des changements.
 */
export function RightsBar({ count, confirming, pending, onAsk, onCancel, onBack, onConfirm, summary }: {
  count: number; confirming: boolean; pending: boolean; onAsk: () => void; onCancel: () => void; onBack: () => void; onConfirm: () => void; summary: ReactNode;
}) {
  if (count === 0) return null;
  if (!confirming) {
    return (
      <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-accent bg-accent-soft/40 px-3 py-2 text-sm">
        <span className="mr-auto text-ink">Droits modifiés, pas encore envoyés{count > 1 ? ` (${count} personnes)` : ""}.</span>
        <button type="button" className="btn-primary h-8 px-3 text-sm" onClick={onAsk}><Save aria-hidden />Enregistrer les droits</button>
        <button type="button" className="btn-ghost h-8 px-2 text-sm" onClick={onCancel}><RotateCcw aria-hidden />Annuler</button>
      </div>
    );
  }
  return (
    <div role="alertdialog" aria-label="Confirmer les droits" className="space-y-2 rounded-lg border border-accent bg-surface-2 p-3 text-sm">
      <p className="font-medium text-ink">Confirmer l'envoi des nouveaux droits ?</p>
      {summary}
      <p className="text-ink-2">La personne sera prévenue.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary h-8 px-3 text-sm" disabled={pending} autoFocus onClick={onConfirm}><Check aria-hidden />{pending ? "Envoi…" : "Confirmer et envoyer"}</button>
        <button type="button" className="btn-ghost h-8 px-2 text-sm" disabled={pending} onClick={onBack}><Undo2 aria-hidden />Revenir</button>
      </div>
    </div>
  );
}
