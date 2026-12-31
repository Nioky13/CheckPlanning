# Security Planning

Application Android de planning ONET (ADS et Parking). Elle lit le PDF mensuel e-bmsoft et trouve les échanges et dépannages qui respectent les règles. Tout reste sur le téléphone, et l'application ne contient aucun nom ni planning. À l'ouverture, elle regarde seulement si une nouvelle version est publiée ici.

- **Par Jour** : l'équipe de jour et l'équipe de nuit, et les jours du mois où il manque des agents (moins de 3 le jour ou la nuit, `MIN_TEAM` dans `www/engine.js`).
- **Planning** : ta prochaine vacation, puis tout le monde sur un tableau ; toucher un jour met en surbrillance ceux qui travaillent.
- **Permuter** : toucher la vacation à laisser, puis un jour vert à prendre ; ou comparer 2 agents.
- **Dépannage** : qui appeler en cas d'absence ou de renfort.
- **Paie** : estimation personnelle du net à partir du planning et du coefficient choisi avec son nom (grille 2026, `PAY_GRID` dans `www/engine.js`). Le panier d'heures est payé en fin de période de modulation. Un seul nom par téléphone ; un chef de site ou de poste choisit son statut : pas de planning, et une paie sur le salaire de base de son coefficient ; les réglages y restent et ne sont pas dans la sauvegarde.
- **PDF** : importer un mois, voir ce qui a changé quand il est réimporté, choisir son nom, sauvegarder.

Règles vérifiées : 48h par semaine, 11h de repos, 6 jours d'affilée. Une nuit de dimanche compte 5h sur la semaine qui finit et 7h sur la suivante. Les mois voisins sont pris en compte s'ils sont importés.

## Obtenir l'APK

Chaque modification de la branche par défaut compile l'application et publie une nouvelle version (0.5.1, 0.5.2…) dans **Releases**, avec le fichier `Security-Planning-0.5.x.apk`. Il s'installe par-dessus l'ancienne version et garde les plannings, grâce au secret `ANDROID_KEYSTORE_BASE64`.

## Modifier le code

| Fichier | Rôle |
|---|---|
| `www/engine.js` | règles et calcul des heures |
| `www/parser.js` | lecture du PDF |
| `www/app.js`, `www/style.css` | écrans |

```bash
npm install && npm run prepare-web && npm test
npx serve www
```

Les tests ouvrent l'application dans Chrome. S'il n'est pas à l'emplacement habituel, indique-le dans `CHROME_PATH`.
