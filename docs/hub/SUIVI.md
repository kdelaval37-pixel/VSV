# VSV — évolution vers un hub associatif

Dernière mise à jour : 23 octobre 2026. Branche d’intégration : `feature/hub-associatif-test`, créée depuis `main` à `d6498fc` après lecture de `FETCH_HEAD`. Ne pas fusionner dans main : cette branche déclenche la production. Ce document est le point de reprise pour une autre session.

## Préparation de la publication VSV officiel

Le 27 novembre 2026, l’automatisation de publication a été préparée sur `release/vsv-association-production`. Le workflow de préparation a désactivé le déclenchement automatique Cloudflare de `vsv` et vérifié le maintien du déploiement canonique. `main` et la version officielle `e9b0aaa43b-6f2ca38f39` sont restées en place. [Procédure de livraison](LIVRAISON-AUTOMATIQUE-PRODUCTION.md)

Le contrôle hébergé a confirmé les droits du jeton de lecture Supabase et l’accès en lecture seule de l’identité dédiée aux deux buckets Storage. L’exécution de sauvegarde a vérifié la restauration sur PostgreSQL 17 isolé, les fichiers Storage et la configuration déchiffrée. Le propriétaire a confirmé que l’empreinte de l’archive correspondait, que son déchiffrement local avait réussi et que `configuration.json` était présent dans le TAR et référencé par le manifeste. GitHub Actions a vérifié que `VSV_BACKUP_AGE_VERIFIED_RECIPIENT` correspond à `VSV_BACKUP_AGE_RECIPIENT` dans `VSV-PRODUCTION`, avec la même garde que le déploiement officiel. [Contrôle des accès](https://github.com/kdelaval37-pixel/VSV/actions/runs/46063144756) · [Sauvegarde de qualification](https://github.com/kdelaval37-pixel/VSV/actions/runs/46063210701) · [Contrôle de la clé](https://github.com/kdelaval37-pixel/VSV/actions/runs/46067656861)

Les correctifs officiels et associatifs ont été réunis sur VSV-TEST au commit `42a7c5c72b92d7695e4eef8e2befd099238778b4`. Le site sert la version `42a7c5c72b-e3cc37c794` et pointe vers le projet Supabase TEST. Les 215 tests Node, la suite PostgreSQL et les parcours Chromium sur données fictives ont réussi, y compris la préparation des convocations et invitations jusqu’à l’aperçu. Le propriétaire a validé ce candidat. [Déploiement TEST](https://github.com/kdelaval37-pixel/VSV/actions/runs/46067990462)

Le 27 novembre 2026, le candidat validé a été publié en production depuis `main` au commit `19c3e99589c10b45037be504f38bb246f7c92698`. Le workflow a restauré et vérifié la sauvegarde pré-migration avant la transaction de conservation des données, puis déployé l’API et le site. VSV officiel sert `19c3e99589-0998ac161e`, utilise le projet Supabase officiel et exige une connexion pour accéder au profil. [Déploiement officiel](https://github.com/kdelaval37-pixel/VSV/actions/runs/46068743827) · [Sauvegarde chiffrée pré-migration](https://github.com/kdelaval37-pixel/VSV/actions/runs/46068743827/artifacts/15232540196)

## Cibles et limites

### Suppression personnelle des notifications

Ouvrir une notification d’information la marque comme lue. Les boutons permettent de la marquer comme non lue ou de la supprimer en un clic. La migration `202611290004_notification_dismissal.sql` enregistre la suppression durablement par compte. Le même événement reste visible aux autres destinataires et les rappels d’actions continuent de suivre l’état des votes et des tâches.

### Menu et gestion des membres

Le menu principal place Gestion avant Vie associative. Gestion contient « Fonctions et réglages des membres », avec des boutons pour la nomination, le retrait, l’historique et la liaison compte–adhérent. La liaison et les archives restent accessibles à l’administration technique. Les liens vers Documents et partenaires et Bénévolat et équipes se trouvent dans Paramètres.

Communication est consacrée aux messages. Les réponses déjà enregistrées et les liens d’invitation existants sont conservés. Le réglage de durée se trouve dans Votes. La migration `202611290003_vote_duration_board.sql` réserve sa modification aux membres du CA en exercice. Les échéances enregistrées sont conservées.

### Vote de publication après inscription

La migration `202611290002_publication_late_voters.sql` inscrit un adhérent dont le compte actif est lié après l’ouverture à la liste électorale des publications encore ouvertes. Les comptes déjà liés sous l’ancienne règle sont rattrapés à l’ouverture de la liste des votes ou du profil, ainsi qu’au premier vote envoyé. L’échéance d’origine s’applique et le bulletin reste unique par adhérent. Les listes des votes de projet, les résultats des scrutins clos et les retraits sont préservés.

Le test PostgreSQL vérifie la liaison après ouverture, le rappel d’action, la modification du bulletin et le refus après clôture ou suspension. Le parcours compilé connecte un nouvel adhérent fictif après l’ouverture et vérifie son bulletin enregistré dans PostgreSQL local.

### Documents d’AG en lecture seule pour les adhérents

Les convocations et les PV consultables, avec leurs ordres du jour et leur impression PDF, s’ouvrent en lecture seule pour les adhérents. Le CA et les administrateurs techniques actifs conservent l’édition. Une autorisation explicite est requise dans l’interface et l’API. La migration additive `202611290001_ag_access.sql` renforce le contrôle PostgreSQL sans réécrire les documents, leurs versions ou les règles de visibilité des brouillons.

Les tests vérifient le refus de créer, modifier ou supprimer par appel direct, la lecture des documents publiés, la protection des brouillons et la mise à jour par un membre du CA. Les parcours compilés et les tests PostgreSQL utilisent des données fictives. Livraison initiale sur VSV-TEST.

### Correctifs de Publications, comptes et préférences

Sur la branche `feature/fonctions-associatives-votes`, la migration additive `202611270004_association_account.sql` sépare la couleur de compte de la couleur institutionnelle et ajoute une liaison au premier chargement authentifié. La correspondance se fait sur le courriel confirmé et une seule fiche au statut actif. Les anomalies sont visibles pour l’administration technique. Les changements de courriel et de statut qui influent sur la liaison sont réservés à ce rôle. Les liaisons précédentes sont conservées.

Publications accueille la création et les propositions personnelles. Les retraits restent dans l’historique autorisé. L’export des données associatives confidentielles est intégré à la sauvegarde dans Paramètres pour les administrateurs techniques. Les imports associatifs restent consultables comme archives. Les outils de reprise des copies de travail et les exports PDF sont maintenus.

Les contrôles incluent les permissions et courses PostgreSQL, la restauration isolée et les parcours Chromium dans le paquet compilé. La migration a également été répétée sur l’ancien schéma avec des dossiers fictifs et une couleur institutionnelle existante. Livraison sur VSV-TEST uniquement.

- Autorisé : site https://vsv-test.pages.dev/ ; Supabase `grgvwyedfrxnwhgdqpoj`.
- À préserver : https://vsv-byl.pages.dev/ ; Supabase `zbbxhhtqcyryabfftbvq`.
- Aucun accès aux données réelles, import du CSV personnel, nettoyage, mail ou déploiement de production.
- Le PDF des statuts a été lu, articles 10 et 11 comparés aux contrôles existants. Première convocation : 15 jours. Réserves sur le point de départ des 7 jours de seconde AGO, seconde AGE et AG mixte conservées. Le fichier joint CSV sert à vérifier son en-tête uniquement ; tests et captures : personnes fictives.
- Le logo existant et les modèles PDF sont conservés. Aucun remplacement graphique ni framework ajouté.

## Inventaire et branches examinées

L’application est une application ES modules sans framework. `main` contient les projets, comptes rendus, PV AGO/AGE/mixte, bilans, convocations et invitations liés, répertoires, stocks, courses, fournisseurs, bons de commande, caisse, paramètres et Auth Supabase. L’intégration partagée utilise des enregistrements versionnés, un moteur de commandes serveur, des transactions SQL, Realtime, des copies de travail et des conflits. Ces composants restent la référence.

- `feature/convocations-invitations-navigation` est déjà intégrée dans main via PR #2 : ne pas la réintégrer.
- `feature/partage-supabase` est un travail antérieur : ne pas fusionner aveuglément.
- `fix/doublons-adherents` contient `aa221ad`, absent de main : examiné et repris par cherry-pick (`2cf8763`) dans le lot 1. Diagnostic détaillé et limites de causalité : [DOUBLONS-ADHERENTS](../DOUBLONS-ADHERENTS.md).
- Pas d’instructions AGENTS.md trouvées dans le dépôt ni les répertoires inspectés.

Composants à réutiliser : `referencePicker`, `references-ui`, `article-ui`, `transactions`, `shared/engine`, `shared/store`, `backup`, `theme`, `navigation-ui`, `exportContentPdf`. Distinguer les préférences utilisateur futures, les paramètres communs et les préférences d’appareil actuelles.

## Feuille de route ordonnée

Chaque lot doit livrer un parcours utilisable, tests, captures fictives, documentation, migration additive si nécessaire et retour arrière. Les lignes « à faire » ne sont pas des fonctions livrées, aucun bouton fictif n’est ajouté.

| Lot | Contenu / dépendances | Critère de réussite | État |
| --- | --- | --- | --- |
| 1 | Fiabilité membres/imports ; sécuriser VSV-TEST | Réimports et concurrence sans doublons, tombstones protégés, bilan complet, cible de production refusée | Installé sur VSV-TEST ; essais hébergés partiels confirmés par l’utilisateur |
| 2 | Collaboration et composants communs, après 1 | Conflits lisibles par champs avec comparaison et copie conservée ; états serveur/local/échec cohérents ; même sélecteur et pièce jointe partout | Code livré ; validation hébergée du lot 2 à effectuer |
| 3 | Liens directs, recherche globale, récents/favoris/raccourcis personnels, après 2 | Recherche limitée aux droits, ouverture stable sans perte de saisie, préférences par utilisateur | Intégré : liens/recherche/favoris/récents/raccourcis de compte |
| 4 | Dossier projet/événement, après 3 | Accès aux documents, achats, réservations, caisse, bilan sans copies divergentes ; duplication prochaine édition sans données réelles passées | Intégré : dossiers, liens, commentaires et prochaine édition |
| 5 | Agenda partagé, tâches et décisions, après 4 | Calendrier/liste, jours entiers et heures corrects, décision transformée une seule fois en tâche, source conservée, export calendrier | Intégré : agenda/tâches/ICS ; notifications externes non activées |
| 6 | Association : bibliothèque privée et partenaires, après 2–4 | Classement/recherche/échéances, confidentialité serveur, version validée immuable et correction traçable | Intégré : bibliothèque et partenaires ; visibilité association/administrateurs |
| 7 | Bénévolat et équipes, après 4–5 | Créneaux volontaires, affectations cumulables, chevauchements, mission mobile et temps facultatif | Intégré : équipes, disponibilités, créneaux, missions et temps déclaratif |
| 8 | Stocks/courses/caisse, après 4–5 | Réservations datées, alertes, code-barres manuel/scan, achats pris en charge et justificatifs/avances, aucune régression atomique | Intégré : courses/justificatifs/scan/alertes/retours ; réservation conservatrice |
| 9 | Paheko → VSV, après 1 | Documentation officielle/version réelle vérifiées, simulation paginée, configuration serveur, aperçu et idempotence ; test externe distinct | Adaptateur CSV TEST préparé ; API native/version/accès externes à confirmer |
| 10 | Communication Gmail, après 2/6 | OAuth minimal côté serveur, permissions cumulables, file idempotente/résultats incertains, liste de destinataires test autorisés, aucun mail aveugle | OAuth, droits, file et historique préparés/testés en simulation ; connexion réelle à configurer |
| 11 | Réponses invitations / présence, après 10 | Liens individuels bornés, GET sans mutation, confirmation explicite, invités ≠ présents ≠ pouvoirs/votes | Intégré : liens RSVP individuels et réponses manuelles ; hébergé à vérifier |
| 12 | Mobile/hors connexion et administration, transversal après 2 | Brouillons appareil signalés, révocation/changement compte sûrs, diagnostic sans secrets, restauration isolée vérifiée | Copies/états/fichiers renforcés ; consultation hors ligne complète et caisse hors ligne non promises |
| 13 | Procédure et automatisation de test, puis préparation production | Migrations connues, site/API compatibles, contrôles et retour arrière ; production uniquement sur nouvelle instruction | Paquet SQL/API/site global préparé ; déploiement hébergé bloqué par accès |

Les règles d’accès sensibles doivent être contrôlées côté serveur. Aucun rôle technique tiré des catégories Paheko ni équipes. Gmail/Paheko : aucune connexion opérationnelle livrée dans le lot 1. Aucun abonnement activé.

## Lot 1 — livré

Réutilisation du correctif existant au lieu de le redévelopper : identité textuelle, mises à jour sur UUID conservé, champs absents préservés, homonymes comparés sans fusion automatique, revalidation serveur, index SQL unique et protection contre la réactivation des suppressions. Les 92 copies retirées ne sont pas restaurées. Rapport enrichi : total des lignes ignorées avant confirmation et après résultat serveur.

Construction test : `scripts/test-target.mjs` exige le site et le projet exacts autorisés, une clé publishable et un mode test explicite. Validation avant création de dist ; le script PowerShell enlève aussi l’ancien paquet avant construction. Cela protège les commandes de test documentées, sans prétendre empêcher un administrateur de lancer un autre outil manuellement. Aucun paramètre de production modifié.

### Comparaison visuelle limitée au lot 1

Les compétences externes demandées `emil-design-eng`, `mobile-native`, `break-ui` ont été consultées depuis le dépôt d’Emil Kowalski, sans installation de bibliothèque. Pas d’animation ajoutée dans un import répétitif. Leur application est limitée à la surface modifiée, pas un audit intégral annoncé.

| Avant | Après | Pourquoi |
| --- | --- | --- |
| Bilan : nouveaux, modifiés, inchangés, ambiguïtés, invalides | Même présentation, total ignorées explicites + invalides ajouté | Éviter de confondre ligne ignorée et mise à jour |
| Modèles PDF existants | Modèles inchangés | Préserver la présentation appréciée |

Captures reproductibles : `tests/browser/hub-lot1.mjs` ; données fictives identiques avant/après et mobile sombre. La version « avant » intercepte uniquement l’ancien module UI `2cf8763` ; ce n’est pas une capture du site de production. Artefacts dans `docs/hub/captures/`.

## Reprise de la livraison globale

1. Lire la dernière section « Livraison intégrée » et `ETAT-INTEGRE.md`, vérifier la branche `feature/hub-associatif-test` et les derniers commits.
2. Ne demander aucune installation par lot. Utiliser uniquement `LIVRAISON-GLOBALE.md` pour la mise à jour complète de VSV-TEST.
3. Les quatre essais hébergés du lot 1 restent acquis. Tous les autres essais hébergés sont à distinguer des simulations locales.
4. Les réglages externes connus sont regroupés dans le guide global ; continuer les tâches indépendantes sans attendre une validation de détail.

## Vérifications réellement effectuées pour ce lot

- `npm test` : **157 tests réussis**, aucun échec. Identités, imports successifs/concurrents, colonnes absentes, archives/tombstones, anciennes sauvegardes et liens couverts ; deux nouveaux contrôles de cible et bilan ignorées.
- `npm run test:sql` : PostgreSQL 17 jetable, toutes migrations appliquées à neuf, RLS/droits/suspension, concurrence vente du dernier article, idempotence et imports membres concurrents réussis. Aucun Supabase hébergé utilisé.
- `npm run test:shared:browser` : Chromium, deux contextes, Auth/API/Realtime **simulés**, partage/conflits/copies, imports concurrents, caisse, suspension et tailles d’écran réussis. Ce n’est pas un test réel sur deux appareils.
- `tests/browser/member-import.mjs` : création/réimport inchangé, mise à jour UUID stable, comparaison courriel et annulation réussis.
- `tests/browser/hub-lot1.mjs` : capture avant/après, mobile sombre 390 px, bilan ignorées/annulation et absence de débordement global réussis.
- `tests/browser/notices.mjs` : convocation mixte → PV et invitation → compte rendu, rechargement, aperçu/PDF long et menu mobile réussis. Pas de changement dans les modèles PDF.
- Construction avec cible/clé publique **fictive** de test : réussie, contrôle Deno de l’API réussi. Cette clé fictive ne permet aucune connexion réelle ; ne pas déployer ce paquet.
- Aucun déploiement, migration distante, mail, invitation réelle ni import du CSV joint effectué. Supabase/Cloudflare CLI non installés et aucune configuration d’accès de test présente dans cet environnement. Git push seul ne prouve pas un déploiement.

Limites : PowerShell non exécuté sur Windows ici ; scripts préparés et relus. Safari/iPhone, Android et autres appareils physiques non testés. La configuration effective Cloudflare et l’état des migrations de Supabase TEST restent à vérifier dans leurs tableaux de bord. Pas de garantie de synchronisation externe Gmail/Paheko avant les futurs lots et accès de test. Les offres gratuites ont des limites de stockage, connexions et envoi ; aucun service payant activé.

## Vérifications hébergées rapportées par l’utilisateur — 23 octobre 2026

Le lot 1 a été installé sur VSV-TEST. Résultats communiqués par l’utilisateur, distincts des simulations locales :

- Création de deux adhérents fictifs.
- Réimport du même CSV : **0 création, 2 fiches inchangées**.
- Modification du nom en conservant le numéro Paheko : **0 création, 1 mise à jour, 1 fiche inchangée**.
- Vérification sur téléphone : modification visible et une seule fiche.

Ces résultats confirment ces quatre scénarios uniquement. Les autres essais hébergés (imports simultanés, suppressions logiques, ancienne sauvegarde, conflits de documents, caisse/stock, restauration, etc.) ne sont pas considérés réalisés. Aucune nouvelle intervention de production autorisée.

## Lot 2 — collaboration et composants communs

Livraison : [LOT-2.md](LOT-2.md). Comparaison de conflits par champ et trois versions quand la base est connue ; saisie/copie protégées ; JSON technique replié ; actions explicites sans fusion. État serveur fiable et suivi commun des formulaires manuels (articles, membres, lieux, fournisseurs, catégories). Fenêtres partagées accessibles et sélecteur de fichiers privés réutilisé dans la barre d’outils et les champs existants des convocations/invitations. Présentation générale et modèles PDF conservés. Aucun nouveau champ de pièce jointe imposé aux documents qui n’en possédaient pas.

### Résultats locaux, distincts des essais hébergés

- **166 tests Node réussis**, dont 9 nouveaux tests de collaboration/fichiers/états. Comparaison, données manquantes, suppressions, stabilité de la version de départ, confirmation serveur, échec de copie locale et limites de fichiers couverts.
- `npm run test:shared:browser` : réussi avec deux comptes **simulés** et Chromium réel ; conflits/copie/téléchargement, état du formulaire article, sélection et sauvegarde des fichiers depuis convocation/invitation, non-régressions caisse/stock/imports et suspension.
- `tests/browser/collaboration-ui.mjs` : réussi ; Échap/retour de focus, annulation du rechargement, HTML échappé, recherche de fichiers sans accents, refus d’un faux PDF, ajout/sélection simulés, nettoyage de l’état d’un formulaire annulé.
- `tests/browser/references-smoke.mjs` : réussi (CSV, référentiels, multi-sélection, packs, instantanés, couleur, sauvegarde et mobile). Premier lancement sans chemin du navigateur échoué ; relancé avec le Chromium installé et réussi.
- `tests/browser/notices.mjs` : réussi ; liens convocation/PV, invitation/compte rendu, aperçu et export long. PDF fictif toujours A4 sur 14 pages, modèles inchangés.
- Construction test à clé publique fictive et contrôle Deno de l’API : réussis. Le paquet fictif n’a pas été déployé. Aucun test PostgreSQL supplémentaire nécessaire pour ce lot sans changement serveur/SQL ; les résultats PostgreSQL du lot 1 restent ceux de ce lot.
- Captures avant/après bureau et mobile sombre : [lot2-captures](lot2-captures/README.md). Source de référence : module Auth/UI `ecdc566` intercepté localement, pas production.

**Installation : site VSV-TEST uniquement**, sans nouvelle migration SQL et sans redéploiement API. Checklist et retour arrière dans LOT-2.md. Aucun essai hébergé du lot 2 effectué ici ; tests physiques Safari/iPhone/Android et test du Storage Supabase hébergé à réaliser. Aucun accès/secret/compte de production modifié. Les seules vérifications hébergées acquises restent celles rapportées par l’utilisateur pour le lot 1.

## Changement de méthode — livraison globale en cours

Instruction utilisateur du 23 octobre : continuer les étapes internes sans demander l’installation de chaque lot. Livraison intégrée unique sur VSV-TEST ; amélioration visuelle de l’interface autorisée et demandée, modèles PDF à conserver strictement. Les anciens paragraphes proposant une validation à chaque lot sont remplacés par cette instruction. Ne pas interpréter une étape/commit comme une demande d’intervention utilisateur.

### État technique de reprise (travail intégré non encore livré)

- Branche unique `feature/hub-associatif-test`, aucune fusion main, aucun déploiement distant.
- Accès : CLI Supabase/Cloudflare absents ; aucune configuration d’authentification de ces services ; HTTP public VSV-TEST refusé (403) depuis l’environnement. Aucun accès Google/Paheko associatif. Ne pas exploiter les identifiants techniques de la plateforme pour l’association.
- Implémenté localement : routes document stables et reprise après reload ; conflit recharge le document concerné sans retour accueil ; index global/favoris/récents individuels ; premiers dossiers projet/liens/commentaires ; tâches et actions de réunion ; agenda liste/calendrier/ICS ; bibliothèque et versions validées ; partenaires ; équipes/créneaux ; préparation de messages et réponses manuelles ; avances/affectations de courses ; interface modernisée dans `ui-polish.css` exclusivement écran ; codes-barres/recherche et seuils d’alerte d’articles.
- Ajout de données `hub` : un enregistrement par objet, CAS/RLS existants, validations et sauvegarde V12 rétrocompatible. Préférences de compte protégées côté serveur et filtrées côté API/SQL. Migrations nouvelles non appliquées à distance : `202610230001_hub.sql`, `202610230002_rsvp.sql`.
- Liens RSVP individuels : code ajouté, à terminer/tester avant déclaration utilisable. API publique ne doit accepter que le token opaque, GET/lecture sans mutation, confirmation POST, expiration/révocation, réponse distincte des présences/pouvoirs/votes. Table service-only et mutation atomique de réponse dans le hub. Aucune invitation réelle envoyée.
- Vérifié à ce stade : 174 tests Node ; parcours intégré local navigateur (liens, tâche, agenda/ICS, dossier/duplication, partenaire, communication brouillon, favoris et 3 largeurs/2 thèmes) ; suite partagée avec bouton réel Recharger (reste dans document/copie gardée) ; PostgreSQL jetable pour la première migration hub et anciennes opérations métier. Ces résultats ne couvrent pas encore la migration RSVP ni ses nouveaux écrans.
- À finir avant livraison globale : tests et durcissement RSVP, confidentialité de bibliothèque/fichiers, cohérence des horaires/créneaux, besoins stocks/périodes/courses/justificatifs, intégrations externes préparées et diagnostic honnête, suivi admin/maintenance, tests de restauration et régression/PDF, captures finales, paquet/déploiement global protégé, guide 15–20 minutes et état précis des limites. Ne pas annoncer tout le périmètre comme terminé.

## Livraison intégrée — suite de la méthode globale

Le statut « travail intégré non encore livré » ci-dessus décrit une étape intermédiaire historique. Le code a ensuite été complété : voir [ETAT-INTEGRE.md](ETAT-INTEGRE.md) pour le périmètre précis et les réserves, et [LIVRAISON-GLOBALE.md](LIVRAISON-GLOBALE.md) pour une seule installation SQL/API/site et un essai utilisateur de 18 minutes. Aucun sous-lot ne nécessite une intervention séparée.

### Ajouts depuis l’étape intermédiaire

- Bibliothèque confidentielle et bucket administrateur avec contrôles SQL/API/Storage ; téléchargement réellement vérifié dans Chromium sur transport simulé.
- RSVP individuel finalisé : création, lecture publique sans mutation, confirmation, idempotence, expiration/révocation, réponses modifiables ; aucun présent/pouvoir/vote créé.
- Prise en charge depuis une course et justificatif privé/photo réduite ; seuils et recherche par code ; scanner caméra si disponible, alternative explicite sinon ; périodes conservatrices et retours d’objets dans l’agenda.
- Équipes/créneaux, multi-sélection, inscription, disponibilités/compétences volontaires, missions personnelles et temps facultatif ; reprise d’actions dans la prochaine réunion.
- Préparation de messages depuis les documents ; Google OAuth PKCE/état à usage unique/compte vérifié/tokens chiffrés ; permission d’envoi cumulable, liste de test serveur, file/idempotence/échecs certains/résultats incertains, destinataires individuels et pièces jointes privées. Aucun Google réel connecté ici.
- Adaptateur Paheko de lecture d’export CSV TEST vérifié et assistant commun ; aucune API native ni version d’instance prétendue sans accès/documentation. Aucun Paheko réel lu.
- Historique de communication exporté sans secrets ni liens publics actifs, restauration inerte dans le hub ; préférences d’un autre compte/appareil ignorées avec rapport lors du transfert administrateur.
- Présence discrète sur canaux Realtime privés et politiques restrictives ; alerte de nouvelle version sans remplacement de frappe. Le bouton de rechargement conserve le document courant.
- Interface modernisée uniquement à l’écran. Modèles et style des PDF inchangés par rapport à `6af4f13`.

### Reprise exacte si un accès externe est accordé plus tard

1. Vérifier qu’on est sur `feature/hub-associatif-test` et qu’aucune modification locale n’est perdue. Ne pas utiliser main comme branche de livraison.
2. Relancer `npm test`, `npm run test:sql`, `npm run test:hub:browser`, contrôle Deno et construction TEST si nouveau changement. PostgreSQL et les deux comptes du navigateur sont des simulations/instances jetables, pas les services hébergés.
3. Avec les droits réels de TEST seulement, suivre le guide global : sauvegarde, SQL groupé (six migrations), vsv-api, site canonique vsv-test.pages.dev. Le script global est répétable et refuse une base sans socle ou une installation partielle ; ne pas réappliquer les migrations initiales manuelles.
4. Connecter Google par OAuth et configurer un export Paheko de test uniquement si leurs réglages sont fournis dans Supabase Secrets, jamais dans le chat. Tester d’abord vers les adresses explicitement autorisées.
5. Effectuer un contrôle réel sur deux appareils puis le parcours utilisateur de 18 minutes. Consigner uniquement les scénarios réellement réalisés. Les notifications/synchronisations programmées ne s’activent pas avant cette validation.
6. Aucune production, aucun merge main, aucun transfert des données fictives ou réglages TEST vers production. La préparation de production demeure une instruction future distincte.

### Résultats finaux de la validation locale intégrée

- **188 tests Node réussis**, aucun échec. Nouveaux tests : hub partagé, préférences individuelles, versions de bibliothèque, routes, calendrier/ICS, créneaux, période/retour matériel, prochaine édition, RSVP, confidentialité, file Gmail simulée et OAuth simulé/chiffrement.
- **SQL groupé exécuté réellement deux fois sur PostgreSQL 17 jetable** : six migrations, détection déjà installé, RLS/Storage/Realtime, jetons privés, RSVP atomique/idempotent, permission et prise unique d’un envoi, refus de renvoi incertain. Les tests historiques de concurrence sur dernier article, réimport Paheko et tombstones passent aussi. Aucune migration distante effectuée.
- **Parcours navigateur intégrés réussis** : mauvais ciblage bloqué avant connexion (aucune requête production), tâche/rechargement/lien, agenda/ICS, partenaires, recherche/favoris/raccourcis, équipes/multi-sélection/inscription, dossier/prochaine édition, modes clair/sombre et 1440/768/390 px, clavier/Échap/focus, scanner indisponible avec alternative manuelle, imports/annulation/réimports, documents/PDF, caisse/stocks/concurrence, présence effective de deux comptes simulés, conflits et rechargement dans le bon document.
- Nouveaux écrans partagés : tâche A→B, reprise réelle de copie de travail du hub, prise en charge d’une course et justificatif sans entrée de stock, lien RSVP lu sans mutation puis confirmé, fichier confidentiel téléchargé par l’administrateur et invisible pour B, sauvegarde V12 réellement téléchargée avec les deux espaces de fichiers puis restauration simulée sans rejeu. Les liens RSVP actifs et secrets sont absents de l’export.
- PDF long généré : **14 pages A4**. Les six familles de modèles, `pdf.js` et le style d’impression sont inchangés par rapport à `6af4f13`. Le nouveau style se limite à l’écran.
- Contrôle Deno de vsv-api et construction statique explicitement TEST réussis. La construction locale utilise une clé publique fictive et ne doit pas être téléversée ; elle est retirée après vérification. Le vrai paquet se construit avec la clé publique TEST via le script global.

Ces essais utilisent des données fictives. API/Auth/Realtime/Storage/Google/Paheko simulés dans les tests applicatifs ; PostgreSQL et Chromium sont réels en local. Aucun service hébergé nouvellement vérifié, aucun Google réel connecté, aucun mail réel envoyé, aucun Paheko réel lu. PowerShell, caméra physique, Safari/iPhone/Android réels restent à vérifier ; le parcours utilisateur regroupé dure environ 18 minutes.

### Limites restantes regroupées

La version hébergée n’est pas mise à jour ici, faute d’accès et du fait du refus HTTP vers VSV-TEST. Les réglages Google/Paheko et accès de déploiement sont regroupés dans le guide global, à saisir exclusivement dans leurs interfaces sécurisées. API Paheko native/pagination, automatisation planifiée et notifications externes restent non activées avant documentation/accès et essais réels. Les réservations datées restent conservatrices ; pas de caisse hors ligne ni de partage de documents par sous-groupe arbitraire. Voir ETAT-INTEGRE.md pour ne pas confondre ces limites avec des fonctions livrées.

Dernier contrôle du dossier projet : les réceptions réparties entre plusieurs projets sont comptées par leurs affectations, une seule fois par réception. Test fictif dédié, historique inchangé.


## Correction de la livraison compilée — 23 octobre 2026

Demande : menus du hub ouvrant les projets, style invisible, Google introuvable. Travail réservé à `feature/hub-associatif-test` / VSV-TEST.

Défauts démontrés : titres d’onglets des nouvelles pages retombant sur Fiches projet ; suppression générale du hash lors de la restauration de session Supabase ; accès Google absent des paramètres. Les tests précédents servaient les sources et ne validaient pas le paquet réellement livré. Le renvoi **au clic** du site hébergé n’est pas reproduit localement avec l’ancien paquet : ne pas prétendre sa cause distante établie. L’accès hébergé est refusé par le proxy HTTP (403).

Corrections : table de titres complète, routes conservées à la restauration de session, erreur visible pour un module inconnu, lien du logo #home, point d’entrée et dépendances compilés avec empreintes, styles avec empreintes, identifiant de version visible et manifest. Accès Google administrateur dans Paramètres et Communication, états configuration manquante/serveur indisponible/prêt à connecter. Interface écran réellement remaniée sur les modules, avec icônes, cartes, tableaux, contrôles, hiérarchie et animations réduites à la demande. Modèles et styles PDF inchangés.

Vérifications : 188 tests Node réussis et suite navigateur historique intégrée réussie. Nouveau parcours autonome du **paquet compilé** : 16 menus × administrateur/adhérent, clics et rechargements ; mise à jour depuis `4ef6951` compilée sur même origine/profil avec session et document conservés ; paramètres/version ; Google manquant, indisponible et prêt (simulations) ; captures 1440/390 px clair/sombre ; focus clavier, réduction des animations, absence de débordement global, contraste du bouton secondaire contrôlé. Document projet A4 : rendu raster identique avant/après (1 page). Ancien et nouveau profils : aucun service worker enregistré. Aucune donnée effacée pour réussir le test.

Les captures et résultats exacts sont dans correction-captures/parcours.json. Chromium et PDF réellement exécutés localement ; Auth/API/Realtime/Storage et statuts Google simulés. Aucun nouveau test hébergé annoncé. Les quatre essais hébergés du premier lot restent les seuls confirmés par l’utilisateur. Aucun service worker réel installé/PWA physique, Safari ou Google réel testé.

Mise à jour unique : CORRECTION-VERSION-COMPILEE.md. Aucune migration SQL nouvelle ni code serveur modifié dans cette correction ; reconstruire/téléverser l’intégralité du site TEST puis comparer l’identifiant de version. Si l’API intégrée précédente manque, suivre l’étape API du guide global. Aucun merge main/déploiement de production. Le paquet de test à clé fictive est retiré automatiquement ; reconstruire avec la clé publique TEST via le script de livraison avant téléversement.

## Fonctions associatives et votes — 27 novembre 2026

Branche `feature/fonctions-associatives-votes` issue de `a8337aa`, tête de `feature/hub-associatif-test` vérifiée sur GitHub. Cible exclusivement VSV-TEST. Aucun déploiement ni fusion.

- Portail unique avec compte et fiche adhérente reliés explicitement, fonctions cumulables, commissions et groupes, historique et notifications par compte. Écriture des nouveaux et anciens documents d’AG contrôlée côté serveur, avec conservation de la visibilité historique et accès restreint aux nouveaux brouillons.
- Propositions de projets et de publications avec contenu soumis figé, pièces à accès ciblé, échéances serveur de 72 h et 24 h par défaut, une voix par adhérent, historique de changement de vote et diagnostic administrateur tracé.
- Résultats agrégés, départage du président réservé aux publications, réponse commune et correction historisée, décision ou publication manuelle consignée sans rejouer le vote. Notification interne distincte.
- Tests Node et PostgreSQL jetable, parcours compilé réel sur Chromium et quatre comptes fictifs, capture des écrans et vérification d’une restauration isolée. Voir [LIVRAISON-ASSOCIATION.md](LIVRAISON-ASSOCIATION.md) pour le parcours TEST, le retour arrière, les limites et la préparation d’une publication future soumise à validation.

Validation de cette évolution : 197 tests Node, contrôle Deno de `vsv-api`, migrations groupées appliquées deux fois, tests SQL de confidentialité et de concurrence, puis restauration de la base dans un second PostgreSQL jetable. Le parcours compilé confirme les écritures durables pour les quatre profils ainsi que le suivi d’une publication. La suite historique du paquet compilé passe et le rendu de la fiche projet A4 comparée reste identique au pixel près. Aucun de ces essais ne constitue une validation hébergée de VSV-TEST.

## Navigation, invitations et administration — 27 novembre 2026

Le portail et les trois entrées associatives ont des routes propres. Les publications validées sont séparées des votes. Le compteur d’actions repose sur l’habilitation au scrutin, les bulletins déposés et les tâches explicitement affectées par identifiant. La migration additive corrige le réglage de durée, assure l’appartenance du président au CA et journalise les attributions techniques et les demandes d’invitation. Les envois publics automatiques sont réservés aux boîtes TEST explicitement configurées.

Le workflow VSV-TEST lance Node, PostgreSQL et Chromium compilé, vérifie le catalogue d’un dump privé éphémère et enchaîne migration, API, site et contrôles hébergés. Parcours de 18 minutes et retour arrière dans [VALIDATION-PORTAIL-TEST.md](VALIDATION-PORTAIL-TEST.md).

## Vote individuel et outils partagés — 27 novembre 2026

La file CA sépare le bulletin, la clôture anticipée et la réponse collective. Un compte sans fiche active, sans mandat CA en exercice ou absent de l’instantané reçoit une explication. Les protections, la durée de 72 h et les listes historiques d’habilitation sont conservées. Le nom de l’auteur est figé à l’ouverture par la migration additive `202611270003_proposal_author.sql`. Pour les propositions antérieures sans instantané, le CA voit « Auteur à identifier ».

La clochette et sa liste dédupliquent les actions et les informations non lues par objet. Les entrées associatives sont dans la navigation principale, et l’ancienne route du portail ouvre Propositions en conservant l’identifiant du dossier. Les outils partagés sont répartis entre Documents, Paramètres, le bas du menu et la récupération contextuelle. Le bouton Actualiser relit les données sans réouvrir la page active ni remplacer son formulaire. En cas de repli, republier uniquement le paquet VSV-TEST précédent en conservant le schéma et les instantanés ajoutés.

## Candidat de livraison officielle

La branche `release/vsv-association-production` associe TEST `5557ec4` et la tête officielle `e9b0aaa`, qui contient les correctifs de messagerie déjà servis. Le workflow existant possède une cible distincte pour `main`, une validation de sauvegarde et une comparaison transactionnelle des données. La vérification du déclenchement Cloudflare, la sauvegarde de production et la fusion restent bloquées tant que les accès et contrôles préalables ne sont pas établis. Voir [Livraison automatique en production](LIVRAISON-AUTOMATIQUE-PRODUCTION.md).
