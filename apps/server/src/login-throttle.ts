import type { Db } from "./db.js";

/*
 * Ralentissement progressif des échecs de connexion (S-05, ASVS 6.3.1), à la place de l'ancien verrouillage global.
 *
 * Compteur par couple (compte visé, source), la source étant l'adresse IPv4 ou le préfixe IPv6 /48. Seuls les échecs
 * des 15 dernières minutes comptent (fenêtre glissante). Les 5 premiers échecs d'un couple sont libres ; ensuite chaque
 * nouvel essai attend 30 s, 1 min, 2 min… jusqu'à 15 min après le dernier échec. Un attaquant ne ralentit donc que
 * lui-même : la personne qui se connecte depuis une autre adresse, sans échec récent, passe toujours.
 *
 * Attaque répartie (plus de 50 échecs en 15 min sur un même compte, toutes sources confondues) : chaque source n'a plus
 * droit qu'à un essai libre sur ce compte. Une rafale est journalisée (auth.rafale) à 20, 50, 100, 200… échecs.
 *
 * Identifiant inconnu : compté de la même façon, sous l'identifiant saisi, pour que la réponse ne révèle pas si le
 * compte existe. Mémoire seulement (un redémarrage remet les compteurs à zéro), bornée : 20 000 cibles, 1 000 sources
 * par cible, les plus anciennes oubliées d'abord.
 */

export const WINDOW_MS = 15 * 60_000;
const FREE = 5;
const FIRST_DELAY_MS = 30_000;
const MAX_DELAY_MS = WINDOW_MS;
const SPREAD = 50; // échecs sur un compte, toutes sources, au-delà desquels chaque source n'a qu'un essai libre
const MAX_TARGETS = 20_000;
const MAX_SOURCES = 1_000;
const BURSTS = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000];

type Target = { fails: number[]; sources: Map<string, number[]> };

const recent = (list: number[], t: number) => {
  while (list.length && list[0]! <= t - WINDOW_MS) list.shift();
  return list;
};

export class LoginThrottle {
  private targets = new Map<string, Target>();

  /** Millisecondes à attendre avant un nouvel essai de ce couple (0 : essai permis). */
  wait(target: string, source: string, t = Date.now()): number {
    const tg = this.targets.get(target);
    if (!tg) return 0;
    const pair = recent(tg.sources.get(source) ?? [], t);
    const free = recent(tg.fails, t).length >= SPREAD ? 1 : FREE;
    if (pair.length < free) return 0;
    const delay = Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** (pair.length - free));
    return Math.max(0, pair.at(-1)! + delay - t);
  }

  /** Note un échec ; renvoie le seuil de rafale franchi (pour le journal), sinon null. */
  fail(target: string, source: string, t = Date.now()): { count: number; sources: number } | null {
    let tg = this.targets.get(target);
    if (tg) this.targets.delete(target); // réinséré en fin : la Map garde l'ordre d'usage (plus ancien en tête)
    else tg = { fails: [], sources: new Map() };
    this.targets.set(target, tg);
    if (this.targets.size > MAX_TARGETS) this.targets.delete(this.targets.keys().next().value!);
    const before = recent(tg.fails, t).length;
    tg.fails.push(t);
    if (tg.fails.length > 20_000) tg.fails.shift(); // borne mémoire : le compte reste au-delà de tous les seuils
    const pair = recent(tg.sources.get(source) ?? [], t);
    tg.sources.delete(source);
    pair.push(t);
    tg.sources.set(source, pair);
    if (tg.sources.size > MAX_SOURCES) tg.sources.delete(tg.sources.keys().next().value!);
    const crossed = BURSTS.find((b) => before < b && tg.fails.length >= b);
    if (!crossed) return null;
    let sources = 0;
    for (const l of tg.sources.values()) if (recent(l, t).length) sources++;
    return { count: tg.fails.length, sources };
  }

  /** Connexion réussie : le couple repart de zéro (les échecs du compte restent comptés pour les autres sources). */
  success(target: string, source: string) {
    this.targets.get(target)?.sources.delete(source);
  }

  /** Déverrouillage par la gestion, réinitialisation du mot de passe : tous les compteurs du compte effacés (codes compris). */
  clear(target: string) {
    this.targets.delete(target);
    this.targets.delete(`${target}${CODE_SUFFIX}`);
  }

  /** Vrai si au moins une source est actuellement ralentie sur ce compte (affiché dans la gestion des comptes). */
  slowed(target: string, t = Date.now()): boolean {
    const tg = this.targets.get(target);
    if (!tg) return false;
    for (const source of tg.sources.keys()) if (this.wait(target, source, t) > 0) return true;
    return false;
  }

  /** Purge périodique : cibles sans échec récent oubliées. */
  prune(t = Date.now()) {
    for (const [k, tg] of this.targets) {
      for (const [s, l] of tg.sources) if (!recent(l, t).length) tg.sources.delete(s);
      if (!recent(tg.fails, t).length && !tg.sources.size) this.targets.delete(k);
    }
  }
}

/** Cible d'un compte existant (par son numéro, stable même si l'identifiant ou l'e-mail change). */
export const userTarget = (id: number) => `u:${id}`;
const CODE_SUFFIX = ":code";
/**
 * Codes de double authentification faux d'un compte : une seule source (CODE_SOURCE), toutes adresses confondues.
 * Seule une personne qui connaît déjà le mot de passe (ou qui tient une session) peut remplir ce compteur.
 */
export const codeTarget = (id: number) => `${userTarget(id)}${CODE_SUFFIX}`;
export const CODE_SOURCE = "*";
/** Cible d'un identifiant saisi qui ne désigne aucun compte. */
export const nameTarget = (typed: string) => `n:${typed.toLowerCase().slice(0, 254)}`;

const byDb = new WeakMap<Db, LoginThrottle>();
/** Compteurs de l'instance (une application = une base) : jamais partagés entre deux applications (tests). */
export function throttleOf(db: Db): LoginThrottle {
  let t = byDb.get(db);
  if (!t) byDb.set(db, (t = new LoginThrottle()));
  return t;
}
