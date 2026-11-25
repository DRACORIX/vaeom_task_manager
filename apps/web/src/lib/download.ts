/** Enregistre un fichier (Blob) sur le poste : lien temporaire cliqué puis libéré. */
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Enregistre un objet en fichier JSON sur le poste (export des données). */
export function downloadJson(data: unknown, name: string) {
  downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), name);
}

export const exportName = (username: string) => `vaeom-export-${username}-${new Date().toISOString().slice(0, 10)}.json`;

/** Nom de fichier proposé par le serveur (Content-Disposition), limité à des caractères sûrs ; sinon le nom de repli. */
export function fileNameOf(disposition: string | null, fallback: string) {
  return /filename="([\w.-]+)"/.exec(disposition ?? "")?.[1] ?? fallback;
}
