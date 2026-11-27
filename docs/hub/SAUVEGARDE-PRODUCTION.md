# Sauvegarder et vérifier VSV officiel avant la fusion

## Lancement

Le workflow `.github/workflows/vsv-production-backup.yml` s’exécute seulement sur `release/vsv-association-production` dans `kdelaval37-pixel/VSV`. GitHub exige le fichier sur la branche par défaut pour le bouton **Run workflow** et pour `gh workflow run`. Le lancement manuel passe donc par un commit vide dont le message exact est `Lancer la sauvegarde privée VSV`. Il conserve l’arbre Git du candidat. Les autres pushes sur la branche ne lancent aucune sauvegarde. [Règles GitHub sur workflow_dispatch](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch)

Dans **Settings → Environments → VSV-PRODUCTION → Deployment branches and tags**, ajouter temporairement **une règle de branche exacte** `release/vsv-association-production` à côté de celle de `main`. Retirer cette règle après l’exécution et garder celle de `main`. Une fois les accès ci-dessous configurés, depuis un checkout propre et à jour de la branche candidate :

```sh
git switch release/vsv-association-production
git pull --ff-only
git commit --allow-empty -m "Lancer la sauvegarde privée VSV"
git push origin HEAD:refs/heads/release/vsv-association-production
```

L’exécution apparaît sous **Actions → Sauvegarder et vérifier VSV officiel**. Le script de sauvegarde n’exécute aucun SQL d’écriture sur la source. Il n’appelle ni l’API Cloudflare, ni une commande de migration, ni un déploiement. L’unique écriture distante est l’archive dans le coffre privé.

## Accès et configuration

Conserver `VSV_PRODUCTION_DATABASE_URL` déjà configuré. Le rôle de cette URI doit pouvoir lire toutes les lignes des schémas `public`, `auth` et `storage`, indépendamment des limitations RLS. L’export utilise le client PostgreSQL 17 et attend une source de la même version majeure. Il ouvre une transaction en lecture seule et échoue si la visibilité est insuffisante. Le workflow n’utilise ni le jeton de déploiement Supabase ni celui de Cloudflare.

| Entrée de l’environnement GitHub | Valeur et droits |
| --- | --- |
| Secret `VSV_BACKUP_STORAGE_SESSION_TOKEN` | Jeton de session Supabase de courte durée d’un compte de sauvegarde autorisé sur **le projet officiel**. Le compte doit pouvoir lire les objets de tous les buckets inventoriés, y compris `vsv-private` et `vsv-private-admin`. Le protocole S3 doit être activé. Les politiques Storage doivent permettre **SELECT** pour cette identité. Le job utilise seulement **GetObject**, sans besoin de listage S3, d’écriture ou de suppression. |
| Variables `VSV_BACKUP_STORAGE_ANON_KEY`, `VSV_BACKUP_STORAGE_REGION` | Clé publique historique **anon** et région Storage du projet officiel, visibles dans Supabase. La clé publique **Publishable** déjà configurée ne remplace pas la clé **anon** pour l’authentification S3 par session. |
| Variables `VSV_BACKUP_AWS_ROLE_ARN`, `VSV_BACKUP_AWS_REGION` | Rôle d’un coffre AWS privé existant, assumable via GitHub OIDC. Pour AWS IAM, limiter l’audience à `sts.amazonaws.com` et le sujet à `repo:kdelaval37-pixel/VSV:environment:VSV-PRODUCTION`. Autoriser une session de 2 h pour la copie et la relecture. L’environnement GitHub assure la restriction de branche. |
| Variables `VSV_BACKUP_BUCKET`, `VSV_BACKUP_AWS_ACCOUNT_ID`, `VSV_BACKUP_KMS_KEY_ARN` | Bucket privé, ID de son compte propriétaire et **ARN de la clé KMS**. Les quatre protections Block Public Access du bucket doivent être actives. Idéalement le coffre est dans un compte distinct de celui qui exploite la production. |
| Variables `VSV_BACKUP_CONFIG_KEY`, `VSV_BACKUP_CONFIG_SHA256` | Chemin sous `vsv-production/configuration/` et empreinte SHA-256 d’un export de configuration fourni par l’exploitant, stocké dans le même coffre, chiffré avec la même clé. |

Le rôle AWS a besoin de `s3:GetBucketPublicAccessBlock` sur le bucket, de `s3:GetObject` sur l’objet de configuration et de `s3:PutObject`, `s3:GetObject` et `s3:AbortMultipartUpload` sous `vsv-production/backups/`. Le transfert multicomposant a besoin de la permission d’annuler en cas d’échec. Donner `kms:Decrypt` et `kms:GenerateDataKey` sur la clé de ce coffre, via S3, avec une politique de clé compatible. Le rôle n’a pas besoin de `s3:DeleteObject`, d’un accès public, de permissions Pages ou Edge, ni de droits sur la source Supabase. Utiliser les réglages GitHub et le coffre pour les valeurs. Aucun jeton, mot de passe, lien signé ou contenu d’archive dans le chat ou dans le dépôt.

Le JSON de configuration associe `project: "zbbxhhtqcyryabfftbvq"` à cinq objets non vides : `auth` (origines, redirections, fournisseurs et réglages nécessaires), `storage` (buckets, politiques et réglages hors SQL), `edge` (version et code récupérable des fonctions, réglages et noms des secrets), `cloudflare` (projet, domaines, build, déploiement courant et retour arrière) et `secretRecovery` (références privées vérifiées vers les valeurs nécessaires à une reprise). Inclure les tâches ou réglages externes utilisés. Vérifier la configuration dans son coffre et renseigner son SHA-256. Le workflow ne peut pas extraire les valeurs de secrets Supabase ou Cloudflare à partir des accès existants.

[Authentification S3 Supabase et RLS](https://supabase.com/docs/guides/storage/s3/authentication) · [GitHub OIDC dans AWS](https://docs.github.com/en/actions/security-for-github-actions/security-hardening-your-deployments/configuring-openid-connect-in-amazon-web-services)

## Ce qu’une réussite vérifie

- Un instantané PostgreSQL commun au dump et à l’inventaire couvre `public`, `auth` et `storage`. Il préserve les comptes et identités et les métadonnées de buckets. Il ne couvre pas les schémas et extensions gérés hors de ce périmètre, ni la configuration de la plateforme.
- Chaque objet Storage de cet inventaire est téléchargé et vérifié par taille et ETag. Un fichier manquant, modifié pendant l’export ou inaccessible arrête la copie. Prévoir une fenêtre de calme pour la prise de sauvegarde.
- L’archive chiffrée reste sous `vsv-production/backups/<run>-<tentative>.tar` dans le bucket privé. Le workflow la retélécharge, compare son SHA-256, puis récupère les fichiers et vérifie chaque empreinte. Il ne dépose aucune archive dans les artefacts du dépôt public.
- La restauration est un vrai `pg_restore` dans un conteneur PostgreSQL 17 sans réseau, avec comparaison des empreintes de toutes les tables inventoriées. Le dump contient les propriétaires et ACL, mais le test isolé les ignore. Les dépendances gérées incompatibles avec le conteneur font échouer le test. Les octets Storage sont récupérés comme fichiers et contrôlés, sans recréer de bucket hébergé.
- Le JSON de configuration est recopié et relu avec la bonne empreinte. Le workflow ne réactive aucun fournisseur ni service externe et n’éprouve pas le contenu des références de coffre. Il reste à confirmer qu’elles permettent effectivement la reprise de la configuration officielle et des droits requis.

Le résumé GitHub indique la référence privée et les contrôles effectués. Une exécution interrompue après téléversement peut laisser une archive privée **non vérifiée**. L’attestation de publication `VSV_PRODUCTION_BACKUP_RECEIPT` reste une étape séparée, uniquement après réussite réelle et validation de la couverture nécessaire. Aucune fusion n’est nécessaire pour ces opérations.
