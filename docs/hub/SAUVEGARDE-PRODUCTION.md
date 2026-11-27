# Sauvegarder VSV officiel avant la fusion

## Les trois réglages supplémentaires

Dans **Settings → Environments → VSV-PRODUCTION**, conserver les accès existants. GitHub a déjà confirmé les deux règles exactes `main` et `release/vsv-association-production`. Retirer la règle de livraison après avoir récupéré et vérifié l’archive.

| Réglage | Valeur |
| --- | --- |
| Variable `VSV_BACKUP_AGE_RECIPIENT` | Clé **publique** age qui commence par `age1`, générée sur l’ordinateur qui récupérera l’archive. La clé privée reste sur cet ordinateur. |
| Secret `VSV_BACKUP_STORAGE_SESSION_TOKEN` | Jeton d’accès d’une session Supabase récente du projet `zbbxhhtqcyryabfftbvq`. Le compte doit pouvoir lire chaque objet inventorié dans Storage, y compris dans `vsv-private` et `vsv-private-admin`. Le workflow utilise le droit **SELECT** sur `storage.objects` via les politiques en place, et n’effectue que des requêtes GET authentifiées. Il réutilise `VSV_SUPABASE_PUBLISHABLE_KEY`. |
| Secret `VSV_BACKUP_CONFIGURATION_JSON` | Inventaire JSON privé de la configuration officielle, limité à 48 Kio par GitHub. Voir son contenu ci-dessous. |

Le rôle de `VSV_PRODUCTION_DATABASE_URL` doit pouvoir lire tous les enregistrements des schémas `public`, `auth` et `storage`, y compris ceux protégés par RLS. Le workflow utilise PostgreSQL 17, un instantané partagé et une transaction en lecture seule. Les enregistrements source, les droits et les services restent intacts. La session Storage doit rester valide pendant la copie. Si l’identité ne voit aucun objet d’un bucket sensible, utiliser une identité de sauvegarde autorisée via une politique **SELECT** ciblée. Les clés S3, AWS et la clé `service_role` peuvent rester hors du workflow.

Le JSON de configuration contient `project: "zbbxhhtqcyryabfftbvq"` et cinq objets non vides : `auth` (origines, redirections et fournisseurs), `storage` (buckets, politiques et réglages hors SQL), `edge` (version, emplacement du code récupérable, réglages), `cloudflare` (projet, domaines, build, déploiement courant et retour arrière) et `secretRecovery` (références privées permettant de retrouver les valeurs nécessaires à une reprise). Inclure les tâches externes utilisées. Les valeurs des secrets que les plateformes ne permettent pas de relire doivent rester dans un coffre privé accessible à l’exploitant. Le workflow vérifie l’intégrité et la lisibilité de cet inventaire et ne réactive aucun fournisseur. Vérifier séparément la récupération des valeurs référencées avant d’attester la couverture de configuration.

## Installer age et préparer la clé

Installer **age** sur l’ordinateur de récupération depuis les binaires officiels, avec `age` et `age-keygen` disponibles dans PowerShell. [Téléchargements age](https://github.com/FiloSottile/age/releases)

```powershell
age-keygen -o .\vsv-backup.agekey
age-keygen -y .\vsv-backup.agekey
```

Copier **uniquement** la ligne publique `age1…` dans la variable GitHub. Conserver le fichier `vsv-backup.agekey` dans un emplacement protégé, avec une copie sûre séparée de l’archive. Ni ce fichier ni le jeton de session ni le JSON de configuration ne doivent être envoyés dans le chat.

## Lancement volontaire après autorisation

Un commit de tête intitulé exactement `Inventorier VSV en lecture seule` active uniquement le travail `inventory`. Il compte les objets du projet officiel via PostgreSQL, contrôle leurs métadonnées et lit les réglages accessibles des API Supabase et Cloudflare. Le résumé contient des agrégats et des champs de configuration sélectionnés. Il exclut les noms de fichiers, les valeurs des secrets et les données des comptes. Ce contrôle ne télécharge aucun objet et n’atteste ni l’accès individuel aux fichiers ni la récupération de la configuration.

GitHub exige le fichier sur la branche par défaut pour **Run workflow**. GitHub a déjà enregistré le workflow via un push sur la branche de livraison et ignoré ce premier push de préparation. Le lancement explicite utilise un commit vide avec le message exact ci-dessous, ce qui conserve l’arbre Git du candidat :

```sh
git switch release/vsv-association-production
git pull --ff-only
git commit --allow-empty -m "Lancer la sauvegarde privée VSV"
git push origin HEAD:refs/heads/release/vsv-association-production
```

Aucun autre push sur cette branche ne lance le travail de sauvegarde. Le workflow ne fuse aucune branche, n’applique aucune migration et ne déploie aucun service. Il prend le même verrou de concurrence GitHub que le déploiement de production.

[Exécution de préparation](https://github.com/kdelaval37-pixel/VSV/actions/runs/46041090094) · [Règles de déclenchement GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch)

## Télécharger et vérifier sur Windows

Quand l’exécution a réussi, ouvrir **Actions → Sauvegarder et vérifier VSV officiel → l’exécution concernée → Artifacts**. Télécharger `vsv-production-chiffre-<exécution>-<tentative>`, puis décompresser le ZIP dans un dossier privé. Il contient seulement `vsv-production.tar.age`. L’artefact expire au bout de sept jours. Le dépôt est public et le **fichier chiffré** peut être téléchargeable par d’autres personnes connectées à GitHub. La clé propriétaire détermine qui peut lire son contenu.

Dans PowerShell, depuis ce dossier, vérifier l’empreinte du fichier contre le SHA-256 du **fichier chiffré** affiché dans le résumé GitHub. Déchiffrer ensuite vers un dossier privé sur disque chiffré en utilisant le chemin de la clé privée.

```powershell
Get-FileHash .\vsv-production.tar.age -Algorithm SHA256
age -d -i "C:\chemin-prive\vsv-backup.agekey" -o .\vsv-production.tar .\vsv-production.tar.age
tar -tf .\vsv-production.tar
```

Le runner vérifie le chiffrement par un déchiffrement avec une seconde identité temporaire, détruite avant la publication de l’artefact. Ton propre déchiffrement confirme que tu disposes de la bonne clé de récupération. Conserver l’archive chiffrée en lieu sûr. Garder toute copie en clair hors des dossiers partagés ou synchronisés.

## Couverture et limites de récupération

- **Base et Auth** — Dump de `public`, `auth` et `storage`. La restauration PostgreSQL 17 est faite dans un conteneur sans réseau et compare les empreintes par table. Le dump contient les propriétaires et privilèges, que l’essai isolé n’applique pas. Les schémas gérés hors de ce périmètre ne sont pas exportés.
- **Fichiers Storage** — Copie des octets de l’inventaire SQL, avec contrôle de taille et ETag à la lecture et SHA-256 à la récupération. Un objet non lisible, manquant ou modifié interrompt la sauvegarde. L’essai récupère les fichiers sur disque, sans recréer les buckets Supabase.
- **Configuration** — Copie incluse dans l’archive et contrôlée par empreinte. La reconstruction des fournisseurs, des secrets référencés et des services externes reste une vérification distincte.

Aucune attestation `VSV_PRODUCTION_BACKUP_RECEIPT` n’est créée par le workflow. L’attestation pourra être renseignée après une sauvegarde réelle réussie, le déchiffrement propriétaire et la vérification de la couverture requise.
