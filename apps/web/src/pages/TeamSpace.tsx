import { type Me, hasPerm, isStaff } from "@vaeom/shared";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, ListTodo, Network, Tags, Users } from "lucide-react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { api } from "../api";
import { ErrorText } from "../components/Form";
import { IntroBanner } from "../components/IntroBanner";
import { Agenda } from "./Agenda";
import { Labels } from "./Labels";
import { Tasks } from "./Tasks";
import { TeamPanel } from "../components/TeamMembers";

const TABS = [
  { id: "taches", label: "Tâches", icon: ListTodo },
  { id: "agenda", label: "Agenda", icon: CalendarDays },
  { id: "etiquettes", label: "Étiquettes", icon: Tags },
  { id: "membres", label: "Membres", icon: Users },
] as const;
type Tab = (typeof TABS)[number]["id"];

/**
 * Espace d'une équipe : ses tâches, son agenda (avec, au choix, mon agenda personnel à côté), ses étiquettes et ses membres.
 * Séparé de l'espace personnel. Ce qui s'affiche dépend de mes droits dans l'équipe ; le serveur revérifie chaque action.
 */
export function TeamSpace({ me }: { me: Me }) {
  const id = Number(useParams().id);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const mine = useQuery({ queryKey: ["my-teams"], queryFn: api.myTeams });
  const team = mine.data?.find((t) => t.id === id);
  const staff = isStaff(me.role);
  // Administration sans être membre : seulement les membres (les tâches de l'équipe ne lui sont pas visibles).
  const tabs = team ? TABS : TABS.filter((t) => t.id === "membres");
  const wanted = params.get("onglet") as Tab | null;
  const tab: Tab = tabs.some((t) => t.id === wanted) ? wanted! : tabs[0]!.id;
  const detail = useQuery({ queryKey: ["team", id], queryFn: () => api.team(id), enabled: !team && staff });
  const name = team?.name ?? detail.data?.name;

  if (mine.isSuccess && !team && !staff) {
    return (
      <div className="card max-w-2xl text-ink-2">
        Cette équipe n'existe pas ou vous n'en faites pas partie. <Link className="underline" to="/equipes">Mes équipes</Link>
      </div>
    );
  }
  return (
    <>
      <header className="mb-5 space-y-3">
        <p className="flex items-center gap-1.5 text-sm text-ink-3"><Network aria-hidden className="size-4" strokeWidth={1.5} /><Link className="hover:text-ink" to="/equipes">{staff ? "Équipes" : "Mes équipes"}</Link> /</p>
        <h1>{name ? `Équipe ${name}` : "Équipe"}</h1>
        {team && <p className="text-sm text-ink-2">{team.role === "responsable" ? "Vous êtes responsable : tous les droits." : `Vos droits : ${rights(team.perms)}.`}</p>}
        <div role="tablist" aria-label="Espace de l'équipe" className="flex flex-wrap gap-1 border-b hairline">
          {tabs.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setParams({ onglet: t.id }, { replace: true })}
              className={`-mb-px flex h-10 items-center gap-2 border-b-2 px-3 text-[0.9375rem] transition-colors duration-200 [&_svg]:size-[18px] [&_svg]:stroke-[1.5] ${tab === t.id ? "border-accent text-ink" : "border-transparent text-ink-2 hover:text-ink"}`}>
              <t.icon aria-hidden />{t.label}
            </button>
          ))}
        </div>
      </header>
      <ErrorText error={mine.error ?? detail.error} />
      {team && <IntroBanner kind="equipe" />}
      <div role="tabpanel">
        {team && tab === "taches" && <Tasks key={id} me={me} teamId={id} canAdd={hasPerm(team.perms, "ajouter")} />}
        {team && tab === "agenda" && <Agenda key={id} me={me} base={`equipe:${id}`} />}
        {team && tab === "etiquettes" && <Labels key={id} teamId={id} canManage={hasPerm(team.perms, "etiquettes")} />}
        {/* Pas avant de connaître mes droits (« Mes équipes ») : sinon la liste en lecture seule s'affiche un instant pour qui
            gère, et l'onglet Membres se monte (et interroge le serveur) avant de céder la place à l'onglet Tâches. */}
        {tab === "membres" && !mine.isPending && (
          <TeamPanel key={id} id={id} admin={staff} manage={staff || (!!team && hasPerm(team.perms, "gerer"))} chief={me.role === "admin"} meId={me.id} onDeleted={() => navigate("/equipes", { replace: true })} />
        )}
      </div>
    </>
  );
}

const rights = (perms: number) =>
  [["voir", "voir"], ["ajouter", "ajouter"], ["modifier", "modifier"], ["replanifier", "replanifier"], ["supprimer", "supprimer, annuler"], ["archiver", "archiver, restaurer"], ["gerer", "gérer les membres"], ["etiquettes", "gérer les étiquettes"]]
    .filter(([p]) => hasPerm(perms, p as Parameters<typeof hasPerm>[1])).map(([, l]) => l).join(", ") || "aucun";
