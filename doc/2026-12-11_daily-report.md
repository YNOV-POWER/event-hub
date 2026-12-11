# Point d'avancement & Feuille de route — Mi-Sprint 2

**Date** : 11/12/2026 · **Branche de référence** : `develop` (`be4e66a`) · **Tableau Jira** : [`SCRUM` — Board 1](https://ynov-eventhub.atlassian.net/jira/software/projects/SCRUM/boards/1) · **Sprint cible** : `SCRUM Sprint 2` *(état Jira : `active`, 04/12 → 18/12/2026)*

---

## 1. Synthèse de l'état actuel (Jira vs Code sur `develop`)

- **Gouvernance Git & Sprints** :
  - `SCRUM Sprint 2` est **actif** sur Jira (`04/12/2026 → 18/12/2026`). Depuis le point du [04/12/2026](./2026-12-04_backend-sprint-2-roadmap.md) (`080f3f9`), **10 PR (`#26` à `#35`)** ont été fusionnées sur `develop` (aucune PR ouverte en attente) :
    - **Back-end** : `#27` (inscriptions & concurrence `N >= 50`), `#28` (`POST /events`, `GET /me/events`, `PATCH /events/:id`), `#30` (liste des inscrits & export CSV), `#32` (`publish` & `cancel`), `#34` (`SCRUM-52` sécurité API + [ADR 0002](./adr/0002-securite-api.md)).
    - **Front-end & SEO/Sécurité** : `#29` (favicon), `#31` (`robots.txt` + `sitemap.xml`), `#33` (liens canoniques & Open Graph), `#35` (`SCRUM-53` sécurité front, CSP, `413`/`429` + stabilisation CI).
  - Sur les **17 tickets** rattachés à `SCRUM Sprint 2`, **13 sont « Terminé »**, **1 est « En cours »** (`SCRUM-53`, livré dans la PR `#35`) et **3 restent « À faire »** : `SCRUM-51` (`[BE] US16` — *Soukina*), `SCRUM-102` (`[BE] test e2e` — *Soukina*) et `SCRUM-103` (`[BE+FE] CI - secrets et variables GitHub Actions` — *Ismail*).
- **Avance du Back-end (`back/`)** :
  - Les **3 verrous techniques** du 04/12 sont **tous levés** : comptes seedés connectables en `bcrypt` (`correct horse battery`, `SCRUM-28`), middlewares `requireRole` / `identifyCaller` + visibilité `DRAFT` propriétaire (`SCRUM-26`, `SCRUM-40`), et suite de tests automatisés Vitest + Supertest opérationnelle (`6` fichiers dans `back/test/`, incluant intégration PostgreSQL, concurrence `N >= 50`, IDOR, `helmet`, CORS et rate limiting).
  - **15 endpoints sur 15** du périmètre MVP + Sprint 2 (+ export CSV `US23`) sont livrés et sécurisés (`PR #34`). Le socle Docker local (`db`, `back`, `prism`, `front`, `storybook`) est validé avec `.env` (`JWT_SECRET`, `CORS_ORIGIN`).
- **Avance vs Intégration du Front-end (`front/`)** :
  - Les 10 écrans, le SEO (favicon, sitemap, robots.txt, canoniques, OG) et le socle sécurité front (`headers.ts`, ESLint ADR 0002, gestion `413`/`429` + `Retry-After`, bandeau session expirée) sont livrés ; les **73 tests Vitest (12 fichiers)**, `eslint` et `typecheck` passent au vert.
  - **Écart principal** : malgré la livraison complète du Back-end, [`front/next.config.ts`](../front/next.config.ts) route encore **toutes les routes sauf `E1` et `E2` vers Prism (`:4010`)**, [`front/src/app/login/page.tsx`](../front/src/app/login/page.tsx) utilise toujours `signInDemo()`, et les écrans organisateur `08` et `09` s'appuient encore sur [`front/src/mocks/organizerDemo.ts`](../front/src/mocks/organizerDemo.ts).

### Cartographie des endpoints Back-end & câblage Front-end

| Réf. | Méthode & Route | Statut Back | Câblage Front | Ticket Jira | Détail / Écart éventuel |
|---|---|---|---|---|---|
| **A1** | `POST /api/auth/register` | **Livré** | **Prism** | `SCRUM-22` / `SCRUM-23` *(Terminés)* | Rate limit IP (`429` + `Retry-After`) ajouté en `#34`. Présent dans `client.ts`, mais proxifié vers Prism dans `next.config.ts`. |
| **A2** | `POST /api/auth/login` | **Livré** | **Démo locale** | `SCRUM-24` / `SCRUM-25` *(Terminés)* | Rate limit échecs ajouté en `#34`. Absent de `client.ts` : `login/page.tsx` appelle `signInDemo()` (`demo-jwt-*`). |
| **A3** | `GET /api/me` | **Livré** | **Non câblé** | `SCRUM-24` / `SCRUM-25` *(Terminés)* | Protégé par `requireAuth` (`401 UNAUTHENTICATED`). Non appelé par `auth-context.tsx`. |
| **E1** | `GET /api/events` | **Livré** | **Back réel** | `SCRUM-79`, `SCRUM-38`, `SCRUM-55` *(Terminés)* | Branché sur `apiEventsBase` dans `next.config.ts`. |
| **E2** | `GET /api/events/{id}` | **Livré** | **Back réel** | `SCRUM-80`, `SCRUM-40` *(Terminés)* | `identifyCaller` + visibilité `DRAFT` propriétaire livrés (`#28`), validation `isUuid` (`#34`). |
| **E3** | `GET /api/me/events` | **Livré** | **Prism** | `SCRUM-30` / `SCRUM-31` *(Terminés)* | Livré en `#28` (`organizerOnly`). Présent dans `client.ts`, proxifié vers Prism. |
| **E4** | `POST /api/events` | **Livré** | **Mock mémoire** | `SCRUM-30` / `SCRUM-31` *(Terminés)* | Livré en `#28` (`201` + `Location`). `useSaveEvent.ts` appelle encore `saveDemoOrganizerEvent`. |
| **E5** | `PATCH /api/events/{id}` | **Livré** | **Mock mémoire** | `SCRUM-34` / `SCRUM-35` *(Terminés)* | Livré en `#28` (R6 sous verrou `SELECT ... FOR UPDATE`). `useSaveEvent.ts` appelle encore `organizerDemo.ts`. |
| **E6** | `POST /api/events/{id}/publish` | **Livré** | **Prism** | `SCRUM-32` / `SCRUM-33` *(Terminés)* | Livré en `#32`, sécurisé `isUuid`/IDOR en `#34`. Présent dans `client.ts`, proxifié vers Prism. |
| **E7** | `POST /api/events/{id}/cancel` | **Livré** | **Prism** | `SCRUM-36` / `SCRUM-37` *(Terminés)* | Livré en `#32` (annulation transactionnelle R7). Présent dans `client.ts`, proxifié vers Prism. |
| **S2-1** | `POST /api/events/{id}/registrations` | **Livré** | **Prism** | `SCRUM-42`, `SCRUM-44` *(Terminés)* | Livré en `#27` (verrou atomique `SELECT ... FOR UPDATE`, concurrence `N >= 50`). Proxifié vers Prism. |
| **S2-2** | `DELETE /api/events/{id}/registrations/me` | **Livré** | **Prism** | `SCRUM-45` / `SCRUM-46` *(Terminés)* | Livré en `#27` (`204`, idempotent). Présent dans `client.ts`, proxifié vers Prism. |
| **S2-3** | `GET /api/me/registrations` | **Livré** | **Prism** | `SCRUM-47` / `SCRUM-48` *(Terminés)* | Livré en `#27` (paginé, à venir & passées). Présent dans `client.ts`, proxifié vers Prism. |
| **S2-4** | `GET /api/events/{id}/registrations` | **Livré** | **Mock mémoire** | `SCRUM-49` *(Terminé)* / `SCRUM-50` *(À faire)* | Livré en `#30` (`organizerOnly`, `email`). `useEventRegistrants` lit encore `organizerDemo.ts`. |
| **S2-5** | `GET /api/events/{id}/registrations/export` | **Livré** | **Non câblé** | `SCRUM-63` *(Terminé)* / `SCRUM-64` *(À faire)* | Livré en `#30` (CSV BOM UTF-8, anti-injection de formules). Non branché côté Front. |

> **Hygiène Jira à noter** :
> - `SCRUM-53` (`[FE] US17` — *Ismail*) figure encore « En cours » dans `SCRUM Sprint 2` alors que la PR `#35` est fusionnée sur `develop` → **à passer en Terminé**.
> - `SCRUM-65` et `SCRUM-66` (`[BE]`/`[FE] US24 - Rate limiting`) sont toujours « À faire » dans le backlog alors que le rate limiting `429 TOO_MANY_REQUESTS` + `Retry-After` a été livré dans les PR `#34` et `#35` → **à vérifier / clore**.
> - `SCRUM-27` (`[FE] US03`), `SCRUM-50` (`[FE] US15`) et `SCRUM-64` (`[FE] US23`) restent « À faire » hors sprint : leurs écrans existent déjà en UI, il ne manque que le câblage sur le Back réel.

---

## 2. Les 3 verrous techniques identifiés (intégration & fin de Sprint 2)

1. **Authentification Front encore simulée et proxy Next.js bloqué sur Prism (`front/next.config.ts`, `auth-context.tsx`)** :
   - [`front/src/app/login/page.tsx`](../front/src/app/login/page.tsx) appelle toujours `signInDemo(demoRole)` (jeton fictif `demo-jwt-*` dans [`front/src/auth/auth-context.tsx`](../front/src/auth/auth-context.tsx)), et `POST /api/auth/login` / `GET /api/me` ne sont pas exposés dans [`front/src/api/client.ts`](../front/src/api/client.ts).
   - Tant que l'authentification réelle n'est pas branchée et que [`front/next.config.ts`](../front/next.config.ts) ne bascule pas les rewrites de `apiMockBase` vers `apiEventsBase`, **aucun parcours authentifié (inscription, gestion d'événement, liste d'inscrits) ne s'exécute réellement contre PostgreSQL**.
   - *(Point d'attention CORS)* : si le Front appelle un jour le Back en cross-origin sans le proxy Next.js, [`back/src/http/middlewares/security.ts`](../back/src/http/middlewares/security.ts) n'autorise actuellement que `Authorization` et `Content-Type` dans `allowedHeaders`, alors que [`front/src/api/http.ts`](../front/src/api/http.ts) envoie `X-Request-Id` et `Idempotency-Key`.
2. **Écrans organisateur `08` et `09` encore couplés à `organizerDemo.ts` et contrat OpenAPI Front en retard** :
   - [`front/src/hooks/useOrganizerEvent.ts`](../front/src/hooks/useOrganizerEvent.ts) et [`front/src/hooks/useSaveEvent.ts`](../front/src/hooks/useSaveEvent.ts) appellent toujours [`front/src/mocks/organizerDemo.ts`](../front/src/mocks/organizerDemo.ts) au lieu de `GET /api/events/:id`, `POST /api/events`, `PATCH /api/events/:id`, `GET /api/events/:id/registrations` et `GET /api/events/:id/registrations/export`.
   - [`front/openapi.contract.yaml`](../front/openapi.contract.yaml) ne déclare pas encore toutes les opérations ajoutées dans [`back/openapi.yaml`](../back/openapi.yaml) (`POST /auth/login`, `GET /me`, `POST /events`, `PATCH /events/:id`, `GET /events/:id/registrations/export`), ce qui empêche de typer ces méthodes automatiquement via `npm run api:generate`.
3. **Bouclage des tests transverses et de la configuration CI avant release Sprint 2 (`SCRUM-51`, `SCRUM-102`, `SCRUM-67`, `SCRUM-103`)** :
   - La matrice complète de tests d'intégration des règles métier `R1` à `R10` (`SCRUM-51`) et les tests E2E (`SCRUM-102` côté Back, `SCRUM-67` côté Front) ne sont pas encore livrés.
   - `SCRUM-103` (secrets & variables GitHub Actions) reste à finaliser pour pérenniser la CI/CD avant la release de fin de Sprint 2.

---

## 3. Plan d'action recommandé pour la seconde moitié du Sprint 2

### Étape 1 (Priorité immédiate — Intégration réelle Front ↔ Back)
Supprimer la dépendance à Prism et aux mocks locaux pour que l'application complète tourne de bout en bout sur PostgreSQL :

1. **Synchroniser le contrat OpenAPI Front et enrichir `client.ts`** :
   - Aligner [`front/openapi.contract.yaml`](../front/openapi.contract.yaml) avec [`back/openapi.yaml`](../back/openapi.yaml) (auth `login`/`me`, CRUD `POST`/`PATCH /events`, `GET /events/:id/registrations` et `/export`) puis exécuter `npm run api:generate`.
   - Ajouter les méthodes correspondantes dans [`front/src/api/client.ts`](../front/src/api/client.ts).
2. **Brancher l'authentification réelle dans `AuthProvider` et `/login` (`SCRUM-25` / `SCRUM-27`)** :
   - Remplacer `signInDemo` dans [`front/src/app/login/page.tsx`](../front/src/app/login/page.tsx) par `POST /api/auth/login` (stockage du `accessToken` en mémoire uniquement selon [ADR 0002](./adr/0002-securite-api.md)) + affichage des erreurs `401 INVALID_CREDENTIALS` et `429 TOO_MANY_REQUESTS` via `getApiErrorMessage`.
   - Vérifier que `onUnauthorized` ne déclenche pas « session expirée » sur un échec de connexion (`401 INVALID_CREDENTIALS`).
3. **Basculer les hooks organisateur et les rewrites Next.js sur le Back réel (`SCRUM-50`, `SCRUM-64`)** :
   - Remplacer les appels à [`organizerDemo.ts`](../front/src/mocks/organizerDemo.ts) dans [`useOrganizerEvent.ts`](../front/src/hooks/useOrganizerEvent.ts) et [`useSaveEvent.ts`](../front/src/hooks/useSaveEvent.ts) par `api.getEvent`, `api.createEvent`, `api.updateEvent`, `api.listEventRegistrants` et le téléchargement CSV (`/export`).
   - Basculer dans [`front/next.config.ts`](../front/next.config.ts) toutes les routes livrées côté Back vers `apiEventsBase` (en ne laissant sur Prism que les routes *Should* non implémentées, comme `POST /api/events/:id/duplicate`).

---

### Étape 2 (Finalisation qualité Sprint 2 & préparation de la release du 18/12)

Une fois le Front câblé de bout en bout sur le Back réel, deux chantiers parallèles permettent de clôturer proprement `SCRUM Sprint 2` :

#### Option A — Qualité, tests et CI/CD (tickets actifs du Sprint 2)
- **`SCRUM-51` (`[BE] US16` — *Soukina*)** : consolider la couverture des règles `R1` à `R10` en vérifiant chaque cas limite encore non couvert par les suites `events.lifecycle` et `registrations`.
- **`SCRUM-102` (*Soukina*) & `SCRUM-67` (`[FE] US25`)** : livrer les tests E2E du parcours critique complet (inscription → connexion → catalogue → inscription événement → annulation → création/publication/inscrits côté organisateur) sur la stack Docker réelle.
- **`SCRUM-103` (*Ismail*)** : configurer les secrets et variables GitHub Actions et valider la CI complète (`back-ci.yml`, `front-ci.yml`, audit RGAA & SEO).
- **Hygiène** : passer `SCRUM-53` en Terminé, vérifier `SCRUM-65`/`SCRUM-66`, et préparer la PR de release `develop → main` pour la fin du Sprint 2 (`18/12/2026`).

#### Option B — Fonctionnalités *Should* déjà pré-câblées côté Front (si bande passante disponible)
- **`SCRUM-68` (`[BE] US26`)** : `POST /api/events/:id/duplicate` — seule route encore appelée sur Prism par l'écran `07 · Mes événements` (`SCRUM-69` déjà livré côté Front).
- **`SCRUM-57` / `SCRUM-59` (`[BE] US20` / `US21`)** : liste d'attente et promotion automatique (déjà modélisées dans Prisma et dans l'UI `MyRegistrationsView`).
- **`SCRUM-70` (`[BE] US27` — *Ismail*)** : endpoint / agrégations pour le tableau de bord organisateur si nécessaire au-delà de `GET /api/me/events`.
