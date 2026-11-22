/** Enregistre un objet en fichier JSON sur le poste (export des données). */
export function downloadJson(data: unknown, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const exportName = (username: string) => `vaeom-export-${username}-${new Date().toISOString().slice(0, 10)}.json`;
