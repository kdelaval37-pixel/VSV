# Validation du portail associatif sur VSV-TEST

## Livraison

Le workflow GitHub Actions `.github/workflows/vsv-test.yml` utilise uniquement l’environnement **VSV-TEST** et la branche `feature/fonctions-associatives-votes`. Il exécute les tests Node, PostgreSQL et le parcours Chromium compilé, vérifie la cible Pages, sauvegarde la base TEST, applique la migration `202611270002_portal.sql`, publie `vsv-api` puis le site et contrôle sa version canonique.

Le dump PostgreSQL du workflow couvre le schéma applicatif public que la migration modifie. Il est privé et temporaire. Le catalogue est vérifié avant toute migration. Il disparaît à la fin du runner et ne couvre pas les fichiers Storage. Le parcours de restauration automatisé porte sur la base locale fictive. Pour conserver un point de reprise durable, utiliser une sauvegarde séparée sous contrôle de l’équipe TEST, avec les fichiers Storage si nécessaire.

Le réglage de durée échouait sur la requête `UPDATE public.vsv_association_config SET publication_hours=…` de `vsv_association`. La clause `WHERE singleton=true` vise désormais la ligne de configuration. Le formulaire transmet aussi la durée qu’il a lue. Un changement concurrent exige une actualisation avant confirmation. Les scrutins déjà ouverts gardent leur échéance.

Une désignation présidentielle assure un mandat CA dans la même transaction. La migration complète les cas compatibles à partir de sa date d’effet actuelle ou future et conserve la référence technique du mandat existant dans l’audit. Les calendriers de mandats incompatibles sont signalés par l’événement `migration-president-board-review` pour examen. Les anciens scrutins conservent leur instantané.

## Invitations

Les demandes publiques partagent une limite persistante de 30 nouvelles adresses par heure sur TEST, quelle que soit l’origine, avec une seule demande conservée par adresse. Elles sont examinées par l’administration par défaut. Le formulaire renvoie un message commun et les envois incertains ne sont pas rejoués.

Pour activer les essais d’envoi automatique, définir le réglage Edge Function **`VSV_TEST_INVITATION_EMAILS`** dans le projet **`grgvwyedfrxnwhgdqpoj`**, avec uniquement les boîtes TEST explicitement autorisées, séparées par des virgules. Le mode automatique exige la capacité d’exécution en arrière-plan et une adresse autorisée. Le serveur réserve l’envoi pour une unique fiche active, exclut les comptes existants et vérifie à nouveau l’identité au moment de créer la liaison, après confirmation du courriel par Auth. Les catégories Paheko n’accordent aucun droit.

L’invitation groupée présente les adresses et leur état avant toute confirmation. Les invitations manuelles créent un accès ordinaire. Pour un résultat incertain, vérifier Authentication et l’historique avant une intervention. Pour un lien expiré, utiliser le parcours de réinitialisation Auth ou demander une vérification administrative. L’administration technique se nomme sur un compte actif avec motif obligatoire et audit.

## Parcours utilisateur unique — 18 minutes

| Temps | Vérification sur VSV-TEST avec données fictives |
| --- | --- |
| 0–4 min | Se connecter comme adhérent. Ouvrir **Portail associatif**, puis **Propositions**, **Publications** et **Votes**. Sur téléphone, recharger un lien de vote et vérifier l’ouverture de la catégorie ainsi que la page sélectionnée. |
| 4–8 min | Depuis **Notifications**, ouvrir un scrutin et une tâche explicitement affectée. Marquer une information lue, voter, puis terminer la tâche. Vérifier le compteur et les vues **Mes votes** et **Votes en cours**. |
| 8–12 min | Comme CA, ouvrir la file des scrutins clos, consigner une décision de publication motivée et vérifier le résultat original et l’historique. Vérifier la durée depuis deux comptes autorisés. |
| 12–16 min | Comme administrateur technique, ouvrir l’aperçu d’un lot comprenant des doublons, une adresse partagée et une adresse externe fictive. Vérifier la demande publique dans la file. Confirmer un envoi uniquement pour une boîte TEST autorisée. |
| 16–18 min | Nommer puis retirer l’administration d’un autre compte fictif actif avec un motif. Vérifier que la fonction CA n’autorise pas cette opération, puis ouvrir un document et son aperçu PDF. |

## Retour arrière

Depuis le projet Cloudflare Pages **vsv-test**, rétablir le déploiement précédent du site si l’interface bloque, ou remettre la page de maintenance. Garder la migration additive, la base TEST et la fonction serveur actuelle pour conserver les droits et historiques. L’ancien écran d’invitation peut nécessiter le panneau mis à jour pour envoyer un lot. Si l’API doit être corrigée, déployer le correctif sur TEST avec la migration conservée. Les sauvegardes durables éventuelles se restaurent d’abord dans une base isolée. Aucun rejeu d’envoi, de vote ou de notification.
