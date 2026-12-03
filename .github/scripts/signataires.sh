#!/usr/bin/env bash
# Contrôle du fichier des clés autorisées à signer les versions (format allowed_signers d'OpenSSH, voir
# docs/DEPOT-GITHUB.md, « Versions signées »).
#   signataires.sh <fichier>           : chaque ligne utile porte une clé SSH valide sur clé matérielle FIDO2
#                                         (sk-ssh-ed25519 ou sk-ecdsa) ; fichier vide accepté.
#   signataires.sh --exiger <fichier>  : idem, et au moins une clé (contrôle des tags : sans clé, rien n'est vérifiable).
# Ligne utile : « principal [options] type clé [commentaire] » ; lignes vides et commentaires (#) ignorés.
set -euo pipefail

exiger=0
if [[ "${1:-}" == "--exiger" ]]; then exiger=1; shift; fi
fichier="${1:?usage : signataires.sh [--exiger] <fichier>}"

if [[ ! -f "$fichier" ]]; then
  if (( exiger )); then echo "::error::$fichier introuvable : aucune clé autorisée à signer les versions"; exit 1; fi
  echo "$fichier introuvable (accepté hors tag)"; exit 0
fi

tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
cles=0
num=0
erreurs=0
while IFS= read -r ligne || [[ -n "$ligne" ]]; do
  num=$((num + 1))
  ligne="${ligne%$'\r'}"
  [[ "$ligne" =~ ^[[:space:]]*(#|$) ]] && continue
  read -r -a champs <<< "$ligne"
  type=""; cle=""
  for i in "${!champs[@]}"; do
    (( i == 0 )) && continue # le principal ne peut pas être le type de clé
    case "${champs[$i]}" in
      sk-ssh-ed25519@openssh.com|sk-ecdsa-sha2-nistp256@openssh.com)
        type="${champs[$i]}"; cle="${champs[$((i + 1))]:-}"; break ;;
      ssh-*|ecdsa-*|rsa-*)
        echo "::error::$fichier:$num : clé ${champs[$i]} refusée, seules les clés sur clé matérielle FIDO2 (sk-...) sont admises"
        erreurs=$((erreurs + 1)); type="refusé"; break ;;
    esac
  done
  [[ "$type" == "refusé" ]] && continue
  if [[ -z "$type" || -z "$cle" ]]; then
    echo "::error::$fichier:$num : ligne illisible (attendu : principal [options] sk-ssh-ed25519@openssh.com AAAA...)"
    erreurs=$((erreurs + 1)); continue
  fi
  printf '%s %s\n' "$type" "$cle" > "$tmp"
  if ! empreinte="$(ssh-keygen -l -f "$tmp" 2>/dev/null)"; then
    echo "::error::$fichier:$num : clé $type invalide"
    erreurs=$((erreurs + 1)); continue
  fi
  echo "Clé autorisée : ${champs[0]} $empreinte"
  cles=$((cles + 1))
done < "$fichier"

(( erreurs == 0 )) || { echo "$erreurs ligne(s) refusée(s) dans $fichier"; exit 1; }
if (( exiger && cles == 0 )); then
  echo "::error::$fichier ne contient aucune clé : une version ne peut pas être publiée sans signature vérifiable"
  exit 1
fi
echo "$cles clé(s) autorisée(s) dans $fichier"
