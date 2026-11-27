# Livrer le code validé sur VSV-TEST

## Cibles

| Environnement | Site | Pages | Supabase |
| --- | --- | --- | --- |
| TEST | https://vsv-test.pages.dev/ | `vsv-test` | `grgvwyedfrxnwhgdqpoj` |
| Production | https://vsv-byl.pages.dev/ | `vsv` sur `main` | `zbbxhhtqcyryabfftbvq` |

Le workflow `.github/workflows/vsv-test.yml` continue à déployer TEST sur sa branche dédiée. En production, il accepte seulement un lancement explicite sur `main`, avec le SHA complet et l’identifiant de la version actuellement servie sur TEST. La fusion seule ne déclenche aucun job de publication dans GitHub Actions. Le workflow exige que le commit TEST appartienne à la branche TEST, que `main` contienne ce commit et que le code, les assets, les migrations et la compilation correspondent au candidat validé. Les différences de documentation, de tests et des outils de livraison dédiés sont admises. Aucune source de données TEST n’intervient pendant la publication.

Les deux historiques actuels diffèrent sur du code applicatif. Pour la première livraison, réunir les correctifs officiels et associatifs sur TEST, déployer l’ensemble sur TEST et valider sa version avant de publier. Toute modification de code après validation impose un nouveau passage TEST.

## Configuration initiale et renouvellement des accès

Conserver les secrets existants de déploiement, la connexion PostgreSQL et les variables publiques dans `VSV-PRODUCTION`. Laisser seulement `main` et, jusqu’à la fin de la qualification, `release/vsv-association-production` dans la règle de branches de cet environnement.

| Entrée supplémentaire | Configuration |
| --- | --- |
| `VSV_BACKUP_SUPABASE_ACCESS_TOKEN` | Secret. Créer un jeton personnel **à périmètre limité** sur le seul projet officiel. Sélectionner Auth configuration lecture (`auth_config_read`, scope OAuth `auth:read`), Storage configuration lecture (`storage_config_read`), Storage lecture pour les buckets (`storage_read`, `storage:read`) et Edge Functions lecture (`edge_functions_read`, `edge_functions:read`). Aucune permission d’écriture ou de lecture des secrets Edge pour ce jeton. Conserver séparément le jeton de déploiement existant. |
| `VSV_BACKUP_STORAGE_EMAIL` et `VSV_BACKUP_STORAGE_PASSWORD` | Deux secrets. Créer dans Supabase Auth une identité réservée à l’automatisation, confirmer son courriel et utiliser un mot de passe dédié. Ne pas l’autoriser dans VSV. Le job initial, déclenché par un commit de tête `Préparer la lecture Storage de VSV` sur la branche de livraison, vérifie les identifiants et applique `scripts/production-storage-backup-access.sql` à l’UUID retourné par Auth. Il ajoute la lecture des deux buckets privés connus et refuse les écritures Storage pour cette identité. |
| `VSV_BACKUP_CLOUDFLARE_API_TOKEN` | Facultatif. **Account → Cloudflare Pages → Read** sur le compte propriétaire. Le workflow peut réutiliser le jeton Pages existant, déjà autorisé à lire ce projet. Cloudflare borne ces permissions au compte, et le code fixe le projet `vsv`. |
| `VSV_BACKUP_AGE_RECIPIENT` | Variable déjà configurée. Clé publique `age1…`. |
| `VSV_BACKUP_AGE_VERIFIED_RECIPIENT` | Variable. Renseigner la même clé publique après avoir téléchargé et déchiffré avec succès la première archive de qualification. Requalifier après une rotation de clé age. |

Un jeton Supabase personnel **non restreint** peut atteindre tous les projets accessibles à son titulaire. Le filtrage des cibles dans le code ne limite pas les droits d’un tel jeton. Sélectionner un jeton à périmètre explicite dans [Supabase → Access Tokens](https://supabase.com/dashboard/account/tokens). Les scopes OAuth et permissions détaillées sont indiqués par l’[OpenAPI Supabase](https://api.supabase.com/api/v1-json).

Le job de préparation désactive les déploiements automatiques de production et vérifie que le déploiement canonique reste inchangé. Le réglage est visible dans **Cloudflare → Workers & Pages → vsv → Settings → Builds & deployments**. Vérifier branche `main`, dépôt `kdelaval37-pixel/VSV` et site canonique `vsv-byl.pages.dev`. Laisser TEST en place. Effectuer ce réglage avant toute fusion sur `main`. Chaque livraison vérifie de nouveau la configuration et s’arrête si la publication automatique est active ou si la liaison a changé. [Branches Cloudflare Pages](https://developers.cloudflare.com/pages/configuration/branch-build-controls/)

Les permissions se contrôlent via la procédure d’[inventaire et de qualification](SAUVEGARDE-PRODUCTION.md) depuis la branche de livraison. Après la qualification, retirer son autorisation de l’environnement si elle n’est plus nécessaire. À échéance d’un jeton, remplacer le secret correspondant dans GitHub avec les mêmes droits. GitHub obtient une session Storage de courte durée au moment de l’exécution et la renouvelle au besoin avec l’identité dédiée.

## Exécution après l’ordre explicite

1. Relever `version.json` sur VSV-TEST et résoudre son commit en SHA complet sur la branche TEST. Confirmer que c’est la version validée. Préparer et contrôler l’arbre à fusionner. Pour la première publication, vérifier avant fusion que le contrôle Cloudflare et la sauvegarde de qualification ont réussi.
2. Fusionner le candidat sur `main` après ces contrôles. Lancer le workflow existant sur `main` avec les paramètres `test_sha` et `test_version`. Exemple avec la CLI GitHub :

   ```sh
   gh workflow run vsv-test.yml --ref main -f test_sha=SHA_COMPLET -f test_version=VERSION_VALIDEE
   ```

   Le fichier du workflow doit d’abord exister sur la branche par défaut pour que GitHub accepte ce lancement. Aucun lancement de production sur une autre branche.
3. Les tests sont suivis d’une sauvegarde de la base officielle, d’Auth, de Storage, de la configuration et du code Edge précédent. Le runner teste le déchiffrement, restaure dans PostgreSQL 17 isolé, valide les empreintes et met à disposition le seul fichier chiffré. L’archive doit être publiée par GitHub Actions avant que l’étape SQL soit autorisée. Une exécution incomplète exige une nouvelle sauvegarde vérifiée. Les jobs de publication sont sérialisés.
4. Appliquer les migrations requises dans la transaction de conservation existante, puis déployer et contrôler l’API, compiler et publier le site. Les migrations inconnues ou partielles arrêtent la livraison et nécessitent une adaptation testée du plan SQL. L’API et le site attendent la réussite des étapes précédentes.
5. GitHub Actions vérifie la version réellement servie, l’URL du backend officiel et les réponses attendues de l’API. Ces sondes publiques ne se connectent pas à un compte métier. Le résumé fournit les migrations appliquées et l’identifiant de version.

## Retour arrière

Utiliser l’archive de l’exécution concernée. La configuration contient l’identifiant du déploiement Pages précédent. Réactiver ce déploiement depuis les déploiements de `vsv`, puis contrôler la version canonique. Pour Edge, `vsv-api.multipart` est la réponse multipart de téléchargement du code précédemment déployé. Le type MIME est dans `configuration.json`. Extraire les fichiers source localement en suivant la structure du téléchargement de la CLI Supabase. Examiner l’entrypoint, l’import map et `verify_jwt`, puis redéployer la fonction vers le seul projet officiel après essai de compatibilité avec le schéma additif. Le workflow vérifie l’intégrité de la copie de ce code. Il ne lance pas une ancienne fonction sur la production pendant la répétition de restauration.

Laisser en place le schéma additif, les comptes et les écritures survenues depuis la livraison. Si le site et l’API précédents sont incompatibles avec le schéma disponible, préparer un correctif ou une courte maintenance. Une récupération de base se prépare dans un environnement isolé et réconcilie les écritures récentes. [Téléchargement du code Edge](https://supabase.com/docs/reference/cli/supabase-functions-download)
