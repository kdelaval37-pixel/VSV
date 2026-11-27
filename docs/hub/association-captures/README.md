# Parcours compilé avec données fictives

- [Proposition soumise par un adhérent sur mobile](adherent-mobile.png)
- [Vote du CA sur ordinateur](ca-vote-bureau.png)
- [Diagnostic réservé à l’administration technique](administration-technique.png)
- [Réponse par un profil CA et administrateur sur tablette](ca-et-administration-tablette.png)
- [Suivi de publication manuelle](suivi-publication-bureau.png)

Reproduction depuis la racine du dépôt avec Chromium et Docker.

```sh
VSV_ASSOCIATION_BROWSER=1 VSV_ASSOCIATION_CAPTURES=docs/hub/association-captures npm run test:sql
```

Les captures proviennent du site compilé local. L’authentification et Realtime sont simulés. Les dossiers, bulletins et réponses sont réellement écrits dans un PostgreSQL 17 jetable. Aucune donnée réelle ne figure dans ces captures.
