import { DEFAULT_PREFS, type Preferences, type PreferencesPatch } from "@vaeom/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";

/** Préférences d'affichage de la personne connectée (stockées et validées par le serveur). Mise à jour optimiste. */
export function usePrefs() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["prefs"], queryFn: api.prefs, staleTime: 5 * 60_000 });
  const m = useMutation({
    mutationFn: api.savePrefs,
    onMutate: (p: PreferencesPatch) => {
      const prev = qc.getQueryData<Preferences>(["prefs"]);
      qc.setQueryData<Preferences>(["prefs"], { ...(prev ?? DEFAULT_PREFS), ...(p as Partial<Preferences>) });
      return { prev };
    },
    onError: (_e, _p, ctx) => qc.setQueryData(["prefs"], ctx?.prev),
    onSuccess: (p) => qc.setQueryData(["prefs"], p),
  });
  return { prefs: q.data ?? DEFAULT_PREFS, ready: q.isSuccess, save: m.mutate, saving: m.isPending, error: m.error };
}
