# Point d'avancement & Feuille de route Back-end — Démarrage Sprint 2

**Date** : 04/12/2026 · **Branche de référence** : `develop` (`080f3f9`) · **Tableau Jira** : [`SCRUM` — Board 1](https://ynov-eventhub.atlassian.net/jira/software/projects/SCRUM/boards/1) · **Sprint cible** : `SCRUM Sprint 2` *(état Jira : `future`)*

---

## 1. Synthèse de l'état actuel (Jira vs Code sur `develop`)

- **Gouvernance Git & Sprints** :
  - `SCRUM Sprint 0` et `SCRUM Sprint 1` sont clôturés sur Jira, et la release Sprint 1 (`PR #24`) est fusionnée sur `main`.
  - `SCRUM Sprint 2` est préparé sur Jira (état `future`) avec deux tickets Back déjà affectés à **Soukina** : `SCRUM-30` (`[BE] US05` — *En cours*, aucune branche distante poussée à ce stade) et `SCRUM-34` (`[BE] US07` — *À faire*).
- **Avance du Front-end (`front/`)** :
  - L'intégralité des 10 écrans Figma est implémentée, mais [`front/next.config.ts`](../front/next.config.ts) route encore `/api/auth/*`, `/api/me/*` et toutes les mutations vers le mock **Prism** (`:4010`), tandis que les écrans organisateur `08` et `09` s'appuient sur [`front/src/mocks/organizerDemo.ts`](../front/src/mocks/organizerDemo.ts).
- **Couverture actuelle du Back-end (`back/`)** :
  - Architecture en couches opérationnelle (`routes` → `controller` → `service` → `repository` Prisma 7 / PostgreSQL 18), validation Zod v4 normalisée (`parse-body.ts`), erreurs RFC 9457 (`problem-details.ts`), Swagger UI (`/docs`) et workflow GitHub Actions [`back-ci.yml`](../.github/workflows/back-ci.yml) vert.
  - **5 endpoints sur les 10 du contrat v0.1** sont livrés (et **0 endpoint** du périmètre inscriptions Sprint 2).

### Cartographie des endpoints Back-end

| Réf. | Méthode & Route | Statut Back | Ticket Jira | Détail / Écart éventuel |
|---|---|---|---|---|
| **A1** | `POST /api/auth/register` | **Livré** | `SCRUM-22` *(Terminé)* | Hash `bcrypt` (coût 12, max 72 octets), rôle forcé `PARTICIPANT`, `409 EMAIL_ALREADY_USED`, `422 VALIDATION_FAILED`. |
| **A2** | `POST /api/auth/login` | **Livré** | `SCRUM-24` *(Terminé)* | JWT HS256 (`jose`, TTL 1 h), protection anti-énumération (`DUMMY_HASH`), `401 INVALID_CREDENTIALS`. |
| **A3** | `GET /api/me` | **Livré** | `SCRUM-24` *(Terminé)* | Protégé par `requireAuth` (`401 UNAUTHENTICATED` + `WWW-Authenticate: Bearer`). |
| **E1** | `GET /api/events` | **Livré** | `SCRUM-79` *(Terminé)* / `SCRUM-38` & `SCRUM-55` *(À clore)* | Pagination offset, tri déterministe, filtres `from`, `to`, `category` et `q` (échappement `ILIKE` déjà inclus). |
| **E2** | `GET /api/events/{id}` | **Partiel** | `SCRUM-80` *(Terminé)* / `SCRUM-40` *(À faire)* | Publiés/annulés OK, mais `viewerId` est fixé à `null` dans [`event.controller.ts`](../back/src/modules/events/event.controller.ts) : un `DRAFT` renvoie toujours `404`, même à son organisateur. |
| **E3** | `GET /api/me/events` | **À faire** | `SCRUM-30` *(En cours — Soukina)* | Liste paginée de l'organisateur connecté (filtre `status`, événements passés inclus). |
| **E4** | `POST /api/events` | **À faire** | `SCRUM-30` *(En cours — Soukina)* | Création en `DRAFT` par un `ORGANIZER`, `201` + en-tête `Location`. |
| **E5** | `PATCH /api/events/{id}` | **À faire** | `SCRUM-34` *(À faire — Soukina)* | Modification par le propriétaire, règles `409 EVENT_NOT_EDITABLE` et `409 CAPACITY_BELOW_CONFIRMED` (R6). |
| **E6** | `POST /api/events/{id}/publish` | **À faire** | `SCRUM-32` *(À faire — Non assigné)* | Transition `DRAFT → PUBLISHED`, revalidation date future & lieu, `409 INVALID_STATE_TRANSITION`. |
| **E7** | `POST /api/events/{id}/cancel` | **À faire** | `SCRUM-36` *(À faire — Non assigné)* | Transition idempotente vers `CANCELLED` + annulation transactionnelle des inscriptions (R7). |
| **S2-1** | `POST /api/events/{id}/registrations` | **À faire** | `SCRUM-42` & `SCRUM-44` *(À faire — Non assignés)* | Inscription participant + garantie atomique de la dernière place sous concurrence (`N >= 50`). |
| **S2-2** | `DELETE /api/events/{id}/registrations/me` | **À faire** | `SCRUM-45` *(À faire — Non assigné)* | Désinscription atomique et idempotente (`204`). |
| **S2-3** | `GET /api/me/registrations` | **À faire** | `SCRUM-47` *(À faire — Non assigné)* | Liste paginée des inscriptions à venir et passées du participant connecté. |
| **S2-4** | `GET /api/events/{id}/registrations` | **À faire** | `SCRUM-49` *(À faire — Non assigné)* | Liste des inscrits d'un événement pour son organisateur propriétaire (avec `email`). |

> **Hygiène Jira à noter** : `SCRUM-38` (`[BE] US09`) et `SCRUM-55` (`[BE] US19`) figurent encore en « À faire » dans le backlog alors que leurs critères d'acceptation sont déjà couverts dans `back/src/modules/events/` (livrés sous `SCRUM-79` au Sprint 0).

---

## 2. Les 3 verrous techniques identifiés dans `back/`

1. **Comptes du seed non connectables (`SCRUM-28` / écart `C5`)** :
   - Dans [`back/prisma/seed.ts`](../back/prisma/seed.ts), `PLACEHOLDER_PASSWORD_HASH = "!seed-placeholder-no-login"` empêche toute connexion via `POST /api/auth/login` pour les 6 utilisateurs seedés (`grace@example.com` et `alan@example.com` en `ORGANIZER`, `ada@example.com` en `PARTICIPANT`, etc.).
   - Comme `POST /api/auth/register` attribue exclusivement le rôle `PARTICIPANT`, **aucun jeton `ORGANIZER` valide ne peut être obtenu sans modifier la base manuellement**.
2. **Absence du contrôle de rôle `403 FORBIDDEN` et d'authentification optionnelle (`SCRUM-26` & `SCRUM-40` / écart `C6`)** :
   - [`back/src/errors/app-error.ts`](../back/src/errors/app-error.ts) déclare le code `"FORBIDDEN"` dans `ErrorCode`, mais ne fournit pas encore la classe `ForbiddenError` (`403`).
   - [`back/src/modules/auth/auth.middleware.ts`](../back/src/modules/auth/auth.middleware.ts) expose `requireAuth`, mais ni `requireRole("ORGANIZER")` (requis par `E3`–`E7` et `US15`), ni `optionalAuth` (requis par `GET /api/events/{id}` pour qu'un organisateur voie ses propres `DRAFT`).
3. **Absence de suite de tests automatisés Back-end** :
   - [`back/package.json`](../back/package.json) ne contient aucun runner de test (`vitest`, `supertest`), alors que [`back-ci.yml`](../.github/workflows/back-ci.yml) provisionne déjà un service `postgres:18-alpine` prêt à exécuter les tests d'intégration exigés par `SCRUM-26` (tests `401`/`403` par route), `SCRUM-44` (concurrence `N >= 50`) et `SCRUM-51` (règles `R1` à `R10`).

---

## 3. Plan d'action recommandé pour démarrer côté Back-end

### Étape 1 (Priorité immédiate — Socle débloquant, tickets libres)
Regrouper dans une première branche courte les prérequis transverses qui débloquent à la fois le Front et tous les autres tickets Back :

1. **Seed `bcrypt` & attribution minimale `ORGANIZER` (`SCRUM-28` / `C5`)** :
   - Remplacer `PLACEHOLDER_PASSWORD_HASH` dans [`back/prisma/seed.ts`](../back/prisma/seed.ts) par un vrai hash `bcrypt` de développement (mot de passe ≥ 12 caractères documenté dans [`back/README.md`](../back/README.md)).
   - Documenter le mécanisme retenu pour `US04` (rôle fixé en base / seed, refus `422 UNKNOWN_FIELD` sur `register`).
2. **Contrôle d'accès par rôle (`SCRUM-26` — `[BE] US03`)** :
   - Ajouter `ForbiddenError` (`403 FORBIDDEN`) dans [`app-error.ts`](../back/src/errors/app-error.ts).
   - Ajouter `requireRole(...roles)` et `optionalAuth(authService)` dans [`auth.middleware.ts`](../back/src/modules/auth/auth.middleware.ts).
3. **Visibilité `DRAFT` propriétaire sur le détail (`SCRUM-40` — `[BE] US10`)** :
   - Brancher `optionalAuth` sur `GET /api/events/:id` et transmettre `res.locals.authUser?.id ?? null` à `eventService.getVisibleById` (déjà prêt dans [`event.service.ts`](../back/src/modules/events/event.service.ts)).
4. **Socle de tests d'intégration (`Vitest` + `Supertest`)** :
   - Installer `vitest` et `supertest` dans `back/`, ajouter `npm test` dans [`back-ci.yml`](../.github/workflows/back-ci.yml), et écrire les premiers tests d'intégration (`auth`, `401`/`403`, visibilité `DRAFT`).

---

### Étape 2 (Enchaînement métier selon la répartition d'équipe)

Une fois l'Étape 1 en place, deux chantiers peuvent être menés (en parallèle sans conflit Git si l'équipe se répartit les modules) :

#### Option A — Chantier isolé sans conflit Git : Lot 3 « Inscriptions & concurrence » (`src/modules/registrations/`)
Idéal pour avancer en parallèle pendant que Soukina traite `SCRUM-30` et `SCRUM-34` dans `src/modules/events/` (la table `registrations` et ses contraintes SQL existent déjà dans Prisma) :
- **`SCRUM-42` (`[BE] US11`) + `SCRUM-44` (`[BE] US12`)** : `POST /api/events/:id/registrations` avec transaction atomique / verrouillage ligne (`SELECT ... FOR UPDATE` sur l'événement) garantissant l'absence de surréservation sous `N >= 50` requêtes simultanées, et gestion des erreurs `422 REGISTRATION_CLOSED`, `409 ALREADY_REGISTERED`, `409 EVENT_FULL`.
- **`SCRUM-45` (`[BE] US13`)** : `DELETE /api/events/:id/registrations/me` (`204`, idempotent, libération atomique).
- **`SCRUM-47` (`[BE] US14`)** : `GET /api/me/registrations` (paginé, événements à venir et passés).
- **`SCRUM-49` (`[BE] US15`)** : `GET /api/events/:id/registrations` (vue organisateur propriétaire avec `email` des inscrits).
- *Mise à jour associée* : documenter ces routes dans [`back/openapi.yaml`](../back/openapi.yaml) et basculer les rewrites correspondants de Prism vers le Back réel dans [`front/next.config.ts`](../front/next.config.ts).

#### Option B — Boucler le Lot 2 « Gestion des événements organisateur » (`src/modules/events/`)
À coordonner avec Soukina autour de `SCRUM-30` (`POST /events`, `GET /me/events`) et `SCRUM-34` (`PATCH /events/:id`) :
- **`SCRUM-32` (`[BE] US06`)** : `POST /api/events/:id/publish` (`DRAFT → PUBLISHED`, revalidation date future et `location`, `409 INVALID_STATE_TRANSITION`, propriété `403` / `404` si `DRAFT`).
- **`SCRUM-36` (`[BE] US08`)** : `POST /api/events/:id/cancel` (transition idempotente vers `CANCELLED` + annulation de toutes les inscriptions dans la même transaction `R7`).
- *(Bonus Should déjà câblé côté Front)* **`SCRUM-68` (`[BE] US26`)** : `POST /api/events/:id/duplicate`.
