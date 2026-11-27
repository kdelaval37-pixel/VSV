# Livraison associative sur VSV officiel

La branche de livraison `release/vsv-association-production` réunit le commit TEST vérifié `5557ec4` et la tête officielle `e9b0aaa`. Elle conserve les correctifs de sélection des destinataires, de confidentialité et de connecteurs déjà publiés sur VSV. Les cibles officielles sont `https://vsv-byl.pages.dev/`, Supabase `zbbxhhtqcyryabfftbvq`, Pages `vsv` et la branche `main`.

## Configurer les accès avant la fusion

1. Dans GitHub **Settings → Environments**, créer **VSV-PRODUCTION**. Dans **Deployment branches and tags**, sélectionner **Selected branches and tags**, puis autoriser uniquement la branche **main**. Conserver **VSV-TEST** et ses réglages.
2. Toujours dans **VSV-PRODUCTION**, renseigner les éléments ci-dessous. Les permissions de production sont accordées à des identités et connexions officielles. Tous les mots de passe et jetons restent dans les secrets de l’environnement GitHub.
3. Dans **Cloudflare → Workers & Pages → vsv → Settings → Builds & deployments**, vérifier le dépôt `kdelaval37-pixel/VSV`, la branche de production `main` et le domaine canonique `vsv-byl.pages.dev`. Désactiver **les déploiements automatiques de la branche de production** avant toute fusion. Conserver le dernier déploiement et son identifiant de restauration. Le workflow interroge aussi Cloudflare et s’arrête si le déclenchement GitHub est actif ou si la liaison attendue est invérifiable. Le projet Pages prévisualisant TEST garde son propre déclenchement.
4. Dans Supabase officiel, vérifier les origines, l’URL de retour, et les réglages Edge déjà utilisés. Conserver les secrets et les clés de chiffrement existants. Vérifier aussi que l’identité Supabase peut consulter et déployer `vsv-api` sur le projet officiel. Relever la version ou l’archive de la fonction actuelle pour le retour arrière. En cas de doute, vérifier son historique avant de substituer une archive Git.

| Entrée dans VSV-PRODUCTION | Type et valeur |
| --- | --- |
| `VSV_PRODUCTION_DATABASE_URL` | Secret. URI PostgreSQL du projet officiel, connexion directe ou Session pooler sur 5432, avec `sslmode=require`. Le rôle doit pouvoir lire les tables protégées par le contrôle de conservation et appliquer les migrations prévues. |
| `VSV_PRODUCTION_SUPABASE_ACCESS_TOKEN` | Secret. Identité autorisée à consulter et déployer les Edge Functions du projet officiel. Un jeton personnel hérite du périmètre de son titulaire. |
| `VSV_PRODUCTION_CLOUDFLARE_API_TOKEN` | Secret. Permission **Account → Cloudflare Pages → Edit** sur le compte officiel. Cloudflare accorde cette permission à l’échelle du compte. Le workflow vérifie ensuite projet, domaine et branche. |
| `CLOUDFLARE_ACCOUNT_ID` | Variable. Identifiant du compte propriétaire de `vsv`. Il peut correspondre au compte TEST si les deux services y sont hébergés. |
| `VSV_SUPABASE_PUBLISHABLE_KEY` | Variable. Clé publique **Publishable** du projet officiel. Avant écriture, un appel Auth en lecture vérifie qu’elle fonctionne sur cet hôte. |
| `VSV_PRODUCTION_BACKUP_RECEIPT` | Variable. Attestation décrite ci-dessous, après vérification de la sauvegarde. Ne contient ni lien signé ni données personnelles. |

## Sauvegarde, reprise isolée et attestation

La [sauvegarde privée avec vérification isolée](SAUVEGARDE-PRODUCTION.md) peut être lancée volontairement depuis la branche de livraison avant toute fusion.

Planifier une courte fenêtre et laisser terminer les formulaires, paiements et paniers ouverts. Vérifier avec l’exploitant que les écritures sont maîtrisées pendant la prise de sauvegarde et le passage SQL/API. L’application ne force aucun rechargement et le workflow ne suspend aucun compte.

- Conserver une sauvegarde récupérable de la base du **projet officiel**, données applicatives et comptes Auth compris. Utiliser un point géré Supabase avec contrôle de restauration, ou un export logique administrateur qui couvre explicitement les schémas applicatifs et Auth. Préserver les identifiants, les versions et relations. Un export borné à `public` n’est qu’un complément.
- Exporter séparément les **objets** Storage, avec inventaire par bucket et empreintes. Les métadonnées SQL ne couvrent pas les octets des fichiers. Conserver aussi les réglages de buckets, permissions et Auth, les références aux secrets nécessaires et le code Edge actuel. Les valeurs secrètes de restauration restent sous contrôle privé.
- Dans un emplacement chiffré privé, consigner projet, date, couverture, inventaire et empreinte de chaque archive. Vérifier les empreintes et restaurer dans une instance isolée. Garder les services externes sortants inactifs pendant l’essai. Comparer les identifiants et relations utiles, Auth et accès privés, stocks, caisse, historiques et fichiers. Aucun fichier de sauvegarde ni extrait nominatif dans GitHub Actions ou Git.
- Après le test, enregistrer l’attestation ci-dessous dans la variable de production. `tree` est le résultat de `git rev-parse HEAD^{tree}` sur la branche de livraison validée. La fusion doit produire ce même arbre. Le workflow contrôle l’attestation et la cible. La vérification des archives elles-mêmes s’effectue dans leur emplacement privé, auquel ce workflow n’a pas accès.

```json
{
  "project": "zbbxhhtqcyryabfftbvq",
  "tree": "ARBRE_GIT_DE_LA_LIVRAISON",
  "capturedAt": "DATE_ISO_DE_LA_SAUVEGARDE",
  "verifiedAt": "DATE_ISO_DU_CONTROLE",
  "privateBackupId": "REFERENCE_PRIVE_SANS_LIEN",
  "manifestSha256": "SHA256_DU_MANIFESTE_PRIVE",
  "coverage": {"application": true, "auth": true, "storageObjects": true, "configuration": true},
  "integrityVerified": true,
  "isolatedRestoreVerified": true
}
```

## Automatisation et vérifications

La fusion n’intervient qu’après vérification des accès, de la sauvegarde et du déclenchement Cloudflare. La fusion dans `main` lance le workflow existant `.github/workflows/vsv-test.yml`. Le workflow utilise **VSV-PRODUCTION** uniquement pour `main`. La version et le périmètre du premier site TEST restent distincts. Un arbre de fusion différent invalide l’attestation. Le workflow accepte une sauvegarde datant de moins de 24 heures.

L’étape SQL appelle `scripts/prepare-production.mjs`. Les marqueurs distinguent les migrations présentes, manquantes et partielles. Le contrôle transactionnel compare des empreintes privées des tables préexistantes, notamment les adhérents, les comptes, les références, les documents, la caisse, les stocks et les métadonnées Storage. Un écart annule la transaction. Les dates et données d’exploitation restent invisibles dans les journaux. Il faut encore mesurer l’état réel de production, car la version du site ne prouve pas le schéma en service. Les trois migrations associatives attendues sont `202611270001`, `202611270002` et `202611270003`.

Le workflow publie ensuite l’API puis le site, contrôle la version canonique et son URL Supabase, et résume les migrations dans GitHub Actions. Les contrôles hébergés automatiques couvrent la réponse d’Auth/API sans session, le manifeste du site et sa configuration publique. Après publication, avec un compte de vérification officiel existant, vérifier la connexion, la navigation et les droits, puis consulter un stock, un historique de caisse et un fichier privé avec les rôles autorisés et ordinaires. Comparer aux vérifications prises avant publication. Garder le contrôle en lecture seule, sans invitation, vente, vote ni mouvement de démonstration.

## Retour arrière

Pour un défaut de site, restaurer le précédent déploiement Cloudflare du projet `vsv`. Pour un défaut d’API, rétablir la fonction Edge archivée, après vérification de sa compatibilité avec le schéma additif, ou publier un correctif compatible. Si la compatibilité est incertaine, maintenir la page de maintenance le temps du diagnostic. Consigner l’ancienne et la nouvelle version et vérifier les retours hébergés. Conserver le schéma, les nouvelles opérations et les historiques. Une restauration de base se prépare d’abord dans un environnement isolé et réconcilie les écritures postérieures à la sauvegarde.
