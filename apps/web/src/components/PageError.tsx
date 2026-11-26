import { CircleAlert, RefreshCw } from "lucide-react";
import { Component, type ReactNode } from "react";

type Props = { children: ReactNode; onReload?: () => void };

/**
 * Filet autour des pages chargées à la demande : une page qui ne se charge pas (le plus souvent un onglet resté sur
 * l'interface d'avant une mise à jour, après l'échec du rechargement automatique) affiche un message et un bouton
 * « Recharger » au lieu d'un écran vide. À placer avec une `key` qui change à la navigation (erreur oubliée ensuite).
 */
export class PageError extends Component<Props, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    const reload = this.props.onReload ?? (() => window.location.reload());
    return (
      <div role="alert" className="card max-w-xl space-y-3">
        <p className="flex items-start gap-2">
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-danger" strokeWidth={1.5} />
          Cette page n'a pas pu s'afficher. L'application vient peut-être d'être mise à jour : rechargez la page pour
          obtenir la nouvelle version.
        </p>
        <button type="button" className="btn-primary" onClick={reload}>
          <RefreshCw aria-hidden />
          Recharger
        </button>
      </div>
    );
  }
}
