import { type Person, avatarInk } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Trash2 } from "lucide-react";
import { type ChangeEvent, useRef, useState } from "react";
import { api } from "../api";
import { ErrorText } from "./Form";
import { useToast } from "./Toast";

/** Pastille d'une personne : sa photo, sinon ses initiales sur sa couleur (attribuée par le serveur). */
export function Avatar({ p, size = 24, ring = false, title }: { p: Person; size?: number; ring?: boolean; title?: string }) {
  const style = { width: size, height: size, fontSize: Math.max(8, Math.round(size * 0.42)) };
  const cls = `inline-grid shrink-0 place-items-center overflow-hidden rounded-full font-medium leading-none select-none ${ring ? "ring-2 ring-surface" : ""}`;
  return p.avatar ? (
    <img src={p.avatar} alt={title ?? p.name} title={title ?? p.name} className={`${cls} object-cover`} style={style} loading="lazy" />
  ) : (
    <span role="img" aria-label={title ?? p.name} title={title ?? p.name} className={cls} style={{ ...style, background: p.color, color: avatarInk(p.color) }}>{p.initials}</span>
  );
}

/**
 * Pastilles en ligne, qui se chevauchent de gauche à droite : plus il y en a, plus elles sont serrées.
 * Au-delà de 5 personnes, une seule pastille avec le nombre.
 */
export function AvatarStack({ people, size = 20, className = "" }: { people: Person[]; size?: number; className?: string }) {
  if (!people.length) return null;
  const names = people.map((p) => p.name).join(", ");
  if (people.length > 5) {
    return (
      <span role="img" aria-label={`${people.length} personnes : ${names}`} title={names}
        className={`inline-grid shrink-0 place-items-center rounded-full bg-ink text-paper font-medium tabular-nums ring-2 ring-surface ${className}`}
        style={{ width: size, height: size, fontSize: Math.max(8, Math.round(size * 0.45)) }}>{people.length}</span>
    );
  }
  const overlap = [0, 0.2, 0.3, 0.38, 0.45][people.length - 1]! * size;
  return (
    <span className={`inline-flex shrink-0 items-center ${className}`} title={names}>
      {people.map((p, i) => <span key={p.id} style={{ marginLeft: i ? -overlap : 0, zIndex: people.length - i }} className="relative inline-flex"><Avatar p={p} size={size} ring /></span>)}
    </span>
  );
}

/** Ma pastille (menu, compte). */
export function useMyPerson() {
  return useQuery({ queryKey: ["personne"], queryFn: api.person, staleTime: 5 * 60_000 });
}

/** Réduit l'image choisie à 256 × 256 (recadrage centré) dans le navigateur ; le serveur revérifie tout. */
async function shrink(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    c.getContext("2d")!.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
    const webp = c.toDataURL("image/webp", 0.85);
    return webp.startsWith("data:image/webp") ? webp : c.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Carte « Photo de profil » de la page Compte : choisir, remplacer, retirer. Confirmée seulement après la réponse du serveur. */
export function AvatarCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const me = useMyPerson();
  const input = useRef<HTMLInputElement>(null);
  const [local, setLocal] = useState<Error | null>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["personne"] });
    qc.invalidateQueries({ queryKey: ["tasks"] });
  };
  const up = useMutation({ mutationFn: api.uploadAvatar, onSuccess: () => { refresh(); toast({ message: "Photo de profil enregistrée" }); } });
  const del = useMutation({ mutationFn: api.deleteAvatar, onSuccess: () => { refresh(); toast({ message: "Photo retirée : vos initiales s'affichent" }); } });
  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setLocal(null);
    try {
      up.mutate(await shrink(f));
    } catch {
      setLocal(new Error("Image illisible : choisissez un fichier PNG, JPEG ou WebP"));
    }
  };
  const p = me.data;
  return (
    <section className="card space-y-3" aria-labelledby="h-photo">
      <h2 id="h-photo">Photo de profil</h2>
      <div className="flex flex-wrap items-center gap-4">
        {p && <Avatar p={p} size={72} />}
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={pick} />
            <button className="btn-secondary" disabled={up.isPending} onClick={() => input.current?.click()}><ImagePlus aria-hidden />{p?.avatar ? "Changer" : "Ajouter une photo"}</button>
            {p?.avatar && <button className="btn-ghost hover:text-danger" disabled={del.isPending} onClick={() => del.mutate()}><Trash2 aria-hidden />Retirer</button>}
          </div>
          <p className="text-sm text-ink-3">Sans photo, vos initiales sur votre couleur, unique dans l'application. La photo est recadrée en carré et visible des personnes connectées.</p>
        </div>
      </div>
      <ErrorText error={local ?? up.error ?? del.error} />
    </section>
  );
}
