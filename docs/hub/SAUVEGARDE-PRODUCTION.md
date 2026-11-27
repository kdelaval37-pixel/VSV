# Sauvegarder VSV officiel avant la fusion

## Accès et couverture

Configurer une seule fois les [accès de la livraison](LIVRAISON-AUTOMATIQUE-PRODUCTION.md). Le workflow collecte en mémoire les URL et paramètres Auth, les réglages SMTP non secrets, le périmètre et les limites des buckets, le déploiement Edge et sa source, ainsi que les paramètres Pages. Le fichier `configuration.json` existe uniquement dans le dossier temporaire privé du runner et dans l’archive age. L’ancien secret à composer manuellement `VSV_BACKUP_CONFIGURATION_JSON` et le jeton de session `VSV_BACKUP_STORAGE_SESSION_TOKEN` ne sont plus utilisés.

La connexion PostgreSQL du projet officiel doit pouvoir lire les lignes protégées par RLS des schémas `public`, `auth` et `storage`. Le workflow utilise PostgreSQL 17 et un instantané en lecture seule. Le compte Auth dédié à la sauvegarde lit les fichiers des deux buckets VSV et ne dispose d’aucun droit VSV. Un nouveau bucket contenant des fichiers nécessite une révision explicite du périmètre de sauvegarde.

Les valeurs des secrets restent au coffre de l’exploitant. Conserver la clé age, les identifiants SMTP éventuellement utilisés, les secrets de fournisseurs Auth externes, les secrets Edge et des connecteurs (en particulier la clé de chiffrement si elle est configurée), les valeurs des secrets Pages et les accès renouvelables GitHub. Voir les références de récupération dans l’archive. Une configuration archivée permet de retrouver les emplacements des secrets, sans récupérer leurs valeurs depuis GitHub.

## Installer age et préparer la clé

Installer **age** sur l’ordinateur de récupération depuis les binaires officiels, avec `age` et `age-keygen` disponibles dans PowerShell. [Téléchargements age](https://github.com/FiloSottile/age/releases)

```powershell
age-keygen -o .\vsv-backup.agekey
age-keygen -y .\vsv-backup.agekey
```

Copier **uniquement** la ligne publique `age1…` dans la variable GitHub. Conserver le fichier `vsv-backup.agekey` dans un emplacement protégé, avec une copie sûre séparée de l’archive. Ni ce fichier ni le jeton de session ni le JSON de configuration ne doivent être envoyés dans le chat.

## Lancement volontaire après autorisation

Un commit de tête intitulé exactement `Inventorier VSV en lecture seule` active uniquement le travail `inventory`. Il vérifie le périmètre SQL, les accès aux API de configuration et le téléchargement de la source Edge en mémoire. Seuls les résultats des contrôles apparaissent dans les journaux. Il ne télécharge aucun fichier Storage, ne crée pas de sauvegarde et ne vérifie pas la restauration.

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

Pour la qualification initiale, déchiffrer l’archive avec la clé du propriétaire, puis copier la clé publique qualifiée dans la variable GitHub `VSV_BACKUP_AGE_VERIFIED_RECIPIENT`. Les publications suivantes exigent cette même clé publique et exécutent la sauvegarde et tous les contrôles dans le job qui effectue la publication.
