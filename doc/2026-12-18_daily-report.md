# Point d'avancement & Feuille de route — Clôture Sprint 3 & Préparation Sprint 4

**Date** : 18/12/2026 · **Branche de référence** : `develop` (`bf67fa9`) · **Tableau Jira** : [`SCRUM` — Board 1](https://ynov-eventhub.atlassian.net/jira/software/projects/SCRUM/boards/1) · **Sprints** : `SCRUM Sprint 3` *(clôturé le 18/12/2026)* → `SCRUM Sprint 4` *(état Jira : `future`)*

---

## 1. Synthèse de l'état actuel (Jira vs Code sur `develop`)

- **Gouvernance Git, CI & Sprints** :
  - Depuis le point du [11/12/2026](./2026-12-11_daily-report.md) (`be4e66a`), **7 PR (`#36` à `#42`)** ont été fusionnées sur `develop` (**aucune PR ouverte en attente**), portant la branche à `bf67fa9` :
    - **Back-end** : `#37` (Lot 4 *Should* — liste d'attente FIFO, promotion auto, notifications, self-service organisateur, rate limiting mutations sensibles), `#38` (`GET /api/me/dashboard` & `waitlistCount`), `#39` (suites d'intégration PostgreSQL & tests E2E sur serveur réel), `#40` (Lot 5 *Could* & durcissement — duplication d'événement, CORS `X-Request-Id`/`Idempotency-Key`, logs JSON structurés, `/health`, `/metrics`).
    - **Documentation & Supports** : `#36` (compte rendu du 11/12 et réorganisation `doc/Cours/`), `#41` (capsules ADR/post-mortem, tests/k6, Runbook, Storybook + `grille-notation.xlsx`), `#42` (`Capsule — Cybersécurité du développeur.pptx`).
  - **CI GitHub Actions** : tous les runs `Back CI` sur `develop` (dont `#37`, `#38`, `#39`, `#40`) sont au **vert** (`success`).
  - **Dette de release `main`** : la branche `main` est restée sur `Release Sprint 1 (#24)` (`ad7703d`), soit **72 commits de retard** sur `develop`.
  - **État des sprints Jira** :
    - `SCRUM Sprint 2` (`04/12 → 18/12/2026`, clôturé le `11/12/2026`) : **21 / 22 tickets « Terminé » (95 %)** ; seul `SCRUM-103` (*Ismail*) reporté (`SCRUM-51`, `SCRUM-53` et `SCRUM-102` ont bien été clôturés).
    - `SCRUM Sprint 3` (`11/12 → 25/12/2026`, clôturé le `18/12/2026` à `08h29 UTC`) : **9 / 14 tickets « Terminé » (64 %)** (`SCRUM-51`, `53`, `54`, `57`, `59`, `61`, `65`, `70`, `102`), **3 « En cours de revue »** (`SCRUM-68`, `SCRUM-75`, `SCRUM-104` — *Pierre*, livrés ce matin dans la PR `#40`) et **2 « À faire »** (`SCRUM-103` — *Ismail* ; `SCRUM-74` — non assigné).
    - `SCRUM Sprint 4` est à l'état **`future`** (aucun sprint actif sur le board) et contient pour l'instant les **5 tickets reportés** du Sprint 3 (`SCRUM-68`, `75`, `104`, `103`, `74`), tandis que **4 tickets Front / intégration restent « À faire » dans le backlog** (`SCRUM-105`, `SCRUM-58`, `SCRUM-62`, `SCRUM-67`).
- **Avance du Back-end (`back/`)** :
  - **18 endpoints API sur 18** du périmètre complet (MVP + Sprint 2 + Lot 4 *Should* + Lot 5 *Could*) + **2 routes d'observabilité** (`/health`, `/metrics`) sont livrés, documentés dans [`back/openapi.yaml`](../back/openapi.yaml) et testés.
  - La migration Prisma [`20261211110000_add_registration_promoted_at`](../back/prisma/migrations/20261211110000_add_registration_promoted_at/migration.sql) ajoute `promoted_at` et l'index `(event_id, status, position)` pour la liste d'attente FIFO.
  - La suite automatisée Back atteint désormais **15 fichiers / 218 tests passés** (unitaires, intégration PostgreSQL réelle dont concurrence `N = 60` sur dernière place, et E2E sur le processus serveur réel `npm run test:e2e`).
  - Seul **`SCRUM-74`** (`[BE] US29 - Test de charge avec budgets de latence` via Grafana k6) reste à réaliser côté Back.
- **Avance vs Intégration du Front-end (`front/`)** :
  - **Aucun commit** n'a touché `front/` depuis le 11/12 (`be4e66a`). Les 10 écrans, le SEO, le socle sécurité front (`SCRUM-53`) et les 73 tests Vitest (12 fichiers) restent en place, mais l'écart d'intégration s'est accentué face aux nouvelles livraisons Back.
  - [`front/next.config.ts`](../front/next.config.ts) proxifie toujours **toutes les routes hors `E1` et `E2` vers Prism (`:4010`)**, [`front/src/app/login/page.tsx`](../front/src/app/login/page.tsx) appelle toujours `signInDemo()`, [`front/src/hooks/useOrganizerEvent.ts`](../front/src/hooks/useOrganizerEvent.ts) / [`front/src/hooks/useSaveEvent.ts`](../front/src/hooks/useSaveEvent.ts) utilisent encore [`front/src/mocks/organizerDemo.ts`](../front/src/mocks/organizerDemo.ts), et [`front/openapi.contract.yaml`](../front/openapi.contract.yaml) n'expose que 10 des 18 routes API. Cet écart est désormais formalisé dans le ticket prioritaire **`SCRUM-105` (`High`)**.

### Cartographie des endpoints Back-end & câblage Front-end

| Réf. | Méthode & Route | Statut Back | Câblage Front | Ticket Jira | Détail / Écart éventuel |
|---|---|---|---|---|---|
| **A1** | `POST /api/auth/register` | **Livré** | **Prism** | `SCRUM-22` / `SCRUM-23` *(Terminés)* | Présent dans `client.ts` et `openapi.contract.yaml`, mais proxifié vers Prism dans `next.config.ts`. |
| **A2** | `POST /api/auth/login` | **Livré** | **Démo locale** | `SCRUM-24` / `SCRUM-25` *(Terminés)* | Absent de `openapi.contract.yaml` et `client.ts` : `login/page.tsx` appelle `signInDemo()` (`SCRUM-105`). |
| **A3** | `GET /api/me` | **Livré** | **Non câblé** | `SCRUM-24` / `SCRUM-25` *(Terminés)* | Absent de `openapi.contract.yaml` et `client.ts` ; non appelé par `auth-context.tsx` (`SCRUM-105`). |
| **A4** | `POST /api/me/organizer-role` | **Livré (`#37`)** | **Non câblé** | `SCRUM-61` *(Terminé)* / `SCRUM-62` *(À faire)* | Passe le compte en `ORGANIZER` et émet un nouveau JWT. Absent de `openapi.contract.yaml`, `client.ts` et de l'UI. |
| **E1** | `GET /api/events` | **Livré** | **Back réel** | `SCRUM-79`, `SCRUM-38`, `SCRUM-55` *(Terminés)* | Branché sur `apiEventsBase`. Champ `waitlistCount` ajouté côté Back (`#38`), absent de `openapi.contract.yaml`. |
| **E2** | `GET /api/events/{id}` | **Livré** | **Back réel** | `SCRUM-80`, `SCRUM-40` *(Terminés)* | Branché sur `apiEventsBase` (`identifyCaller` + `DRAFT` propriétaire). `waitlistCount` absent de `openapi.contract.yaml`. |
| **E3** | `GET /api/me/events` | **Livré** | **Prism** | `SCRUM-30` / `SCRUM-31` *(Terminés)* | Présent dans `client.ts`, proxifié vers Prism dans `next.config.ts` (`SCRUM-105`). |
| **E4** | `POST /api/events` | **Livré** | **Mock mémoire** | `SCRUM-30` / `SCRUM-31` *(Terminés)* | Absent de `openapi.contract.yaml` et `client.ts` ; `useSaveEvent.ts` appelle `organizerDemo.ts` (`SCRUM-105`). |
| **E5** | `PATCH /api/events/{id}` | **Livré** | **Mock mémoire** | `SCRUM-34` / `SCRUM-35`, `SCRUM-54` *(Terminés)* | `EventChangeNotifier` ajouté en `#37`. Absent de `openapi.contract.yaml` ; `useSaveEvent.ts` lit `organizerDemo.ts`. |
| **E6** | `POST /api/events/{id}/publish` | **Livré** | **Prism** | `SCRUM-32` / `SCRUM-33` *(Terminés)* | Présent dans `client.ts`, proxifié vers Prism dans `next.config.ts` (`SCRUM-105`). |
| **E7** | `POST /api/events/{id}/cancel` | **Livré** | **Prism** | `SCRUM-36` / `SCRUM-37` *(Terminés)* | Présent dans `client.ts`, proxifié vers Prism dans `next.config.ts` (`SCRUM-105`). |
| **E8** | `POST /api/events/{id}/duplicate` | **Livré (`#40`)** | **Prism** | `SCRUM-68` *(En revue)* / `SCRUM-69` *(Terminé)* | Livré en `#40` (nouveau `DRAFT` ` (copie)`). Présent dans `client.ts`, encore proxifié vers Prism (`SCRUM-105`). |
| **E9** | `GET /api/me/dashboard` | **Livré (`#38`)** | **Non câblé** | `SCRUM-70` / `SCRUM-71` *(Terminés)* | Agrégation serveur livrée en `#38`. Absent de `openapi.contract.yaml` et `client.ts` (`SCRUM-105`). |
| **S2-1** | `POST /api/events/{id}/registrations` | **Livré** | **Prism** | `SCRUM-42`, `SCRUM-44`, `SCRUM-57` *(Terminés)* / `SCRUM-58` *(À faire)* | Liste d'attente FIFO ajoutée en `#37` (`WAITLISTED`). Bouton UI encore désactivé quand `isFull` (`EventRegistrationForm.tsx`). |
| **S2-2** | `DELETE /api/events/{id}/registrations/me` | **Livré** | **Prism** | `SCRUM-45` / `SCRUM-46`, `SCRUM-59` / `SCRUM-60` *(Terminés)* | Promotion auto FIFO ajoutée en `#37`. Présent dans `client.ts`, proxifié vers Prism (`SCRUM-105`). |
| **S2-3** | `GET /api/me/registrations` | **Livré** | **Prism** | `SCRUM-47` / `SCRUM-48`, `SCRUM-59` / `SCRUM-60` *(Terminés)* | `promotedAt` persisté en base depuis `#37`. Proxifié vers Prism et `promotedAt` absent de `openapi.contract.yaml`. |
| **S2-4** | `GET /api/events/{id}/registrations` | **Livré** | **Mock mémoire** | `SCRUM-49` / `SCRUM-50` *(Terminés)* | Absent de `client.ts` ; `useOrganizerEvent.ts` (`useEventRegistrants`) lit encore `organizerDemo.ts` (`SCRUM-105`). |
| **S2-5** | `GET /api/events/{id}/registrations/export` | **Livré** | **Non câblé** | `SCRUM-63` / `SCRUM-64` *(Terminés)* | Export CSV serveur livré en `#30`, absent de `openapi.contract.yaml` et `client.ts` (`SCRUM-105`). |
| **OBS-1** | `GET /health` | **Livré (`#40`)** | **N/A (Ops)** | `SCRUM-75` *(En cours de revue)* | Check PostgreSQL (`SELECT 1`) + `uptimeSeconds` (`200` ou `503`, `Cache-Control: no-store`). |
| **OBS-2** | `GET /metrics` | **Livré (`#40`)** | **N/A (Ops)** | `SCRUM-75` *(En cours de revue)* | Métriques Prometheus (`http_requests_total`, `http_request_duration_ms`, mémoire/uptime process). |

> **Hygiène Jira & Ops à traiter aujourd'hui** :
> - **`SCRUM-68`, `SCRUM-75` et `SCRUM-104`** (*Pierre*) sont encore « En cours de revue » dans Jira alors que la PR `#40` est fusionnée sur `develop` et que `Back CI` est au vert → **à passer en « Terminé »** et retirer de `SCRUM Sprint 4`.
> - **`SCRUM Sprint 4` (`future`)** : une fois `SCRUM-68`, `75`, `104` clos, intégrer les **4 tickets « À faire » du backlog** (`SCRUM-105`, `SCRUM-58`, `SCRUM-62`, `SCRUM-67`) aux côtés de **`SCRUM-103`** (*Ismail*) et **`SCRUM-74`**, assigner chaque ticket et démarrer le sprint (pour disposer d'un sprint actif sur le board).
> - **Nuance sur les tickets `[FE]` passés « Terminé »** (`SCRUM-27`, `SCRUM-50`, `SCRUM-60`, `SCRUM-64`, `SCRUM-66`, `SCRUM-71`, `SCRUM-72`) : leurs interfaces/composants existent bien côté UI, mais leur fonctionnement contre l'API réelle reste centralisé dans **`SCRUM-105`** (aucune régression à signaler, mais la complétude E2E dépend de ce ticket).
> - **Environnements Docker / locaux** : suite à la PR `#37`, veiller à appliquer la nouvelle migration Prisma (`docker compose up -d --build back` ou `npx prisma migrate deploy && npm run prisma:generate` dans `back/`).

---

## 2. Les 3 verrous techniques & organisationnels identifiés (Sprint 4)

1. **Intégration réelle Front ↔ Back non démarrée (`SCRUM-105` — priorité `High`)** :
   - [`front/openapi.contract.yaml`](../front/openapi.contract.yaml) n'inclut pas encore `POST /auth/login`, `GET /me`, `POST /me/organizer-role`, `GET /me/dashboard`, `POST /events`, `PATCH /events/{id}`, `GET /events/{id}/registrations/export`, ni les champs `waitlistCount` et `promotedAt`.
   - [`front/src/app/login/page.tsx`](../front/src/app/login/page.tsx) utilise toujours `signInDemo()`, [`front/src/hooks/useOrganizerEvent.ts`](../front/src/hooks/useOrganizerEvent.ts) et [`front/src/hooks/useSaveEvent.ts`](../front/src/hooks/useSaveEvent.ts) appellent [`front/src/mocks/organizerDemo.ts`](../front/src/mocks/organizerDemo.ts), et [`front/next.config.ts`](../front/next.config.ts) route encore tout hors `E1`/`E2` vers Prism.
   - **Impact** : tant que `SCRUM-105` n'est pas livré, **aucun parcours authentifié Front ne tourne sur PostgreSQL**, ce qui bloque directement les tests E2E Playwright (`SCRUM-67`) ainsi que la validation réelle de `SCRUM-58` et `SCRUM-62`. *(Note : côté Back, `SCRUM-104` dans `#40` a déjà ajouté `X-Request-Id` et `Idempotency-Key` à `allowedHeaders` CORS en prévision d'appels cross-origin.)*
2. **Fonctionnalités *Should* Front en retard sur le Back livré (`SCRUM-58`, `SCRUM-62`)** :
   - **`SCRUM-58` (Liste d'attente UI)** : dans [`front/src/components/events/EventRegistrationForm.tsx`](../front/src/components/events/EventRegistrationForm.tsx), le bouton de soumission reste désactivé dès que `isFull` (`remainingSeats <= 0`), empêchant l'inscription en `WAITLISTED` alors que l'API Back (`#37`) et l'affichage `/me/registrations` sont déjà prêts.
   - **`SCRUM-62` (Rôle organisateur en self-service UI)** : aucun parcours UI n'appelle `POST /api/me/organizer-role` (`#37`) ni ne rafraîchit le jeton JWT et le rôle `ORGANIZER` en mémoire dans [`front/src/auth/auth-context.tsx`](../front/src/auth/auth-context.tsx).
3. **Qualité transverse, CI/CD, charge k6 & dette de release `main` (`SCRUM-103`, `SCRUM-67`, `SCRUM-74`)** :
   - **`SCRUM-103`** (*Ismail*) reste « À faire » depuis le Sprint 2 : les secrets et variables GitHub Actions (`JWT_SECRET`, identifiants PostgreSQL) et l'alignement des workflows [`.github/workflows/back-ci.yml`](../.github/workflows/back-ci.yml) et [`.github/workflows/front-ci.yml`](../.github/workflows/front-ci.yml) doivent être finalisés.
   - **`SCRUM-67`** (Playwright E2E parcours critique) et **`SCRUM-74`** (campagne de charge Grafana k6 avec budgets de latence) ne sont pas encore assignés ni démarrés.
   - **`main`** accumule **72 commits de retard** sur `develop` depuis le 27/11 : l'environnement publié (notamment Storybook Pages via `front-ci.yml`) ne reflète ni les évolutions Sprint 2 ni le Sprint 3.

---

## 3. Plan d'action recommandé pour le Sprint 4

### Étape 0 (Immédiat — Gouvernance Jira & arbitrage Release)
1. **Nettoyer et démarrer `SCRUM Sprint 4`** :
   - Passer **`SCRUM-68`**, **`SCRUM-75`** et **`SCRUM-104`** en **`Terminé`** suite au merge de la PR `#40`.
   - Déplacer **`SCRUM-105`**, **`SCRUM-58`**, **`SCRUM-62`** et **`SCRUM-67`** dans `SCRUM Sprint 4` aux côtés de **`SCRUM-103`** et **`SCRUM-74`**, assigner chaque ticket et démarrer le sprint.
2. **Arbitrer la PR de release `develop → main`** : soit ouvrir une release intermédiaire dès maintenant pour rattraper les 72 commits (Sprint 2 + Sprint 3 Back), soit la planifier juste après le merge de `SCRUM-105` pour livrer une stack complète intégrée.

---

### Étape 1 (Priorité absolue — Chemin critique `SCRUM-105`)
Débloquer l'application de bout en bout sur PostgreSQL **sans Prism** :

1. **Synchroniser le contrat OpenAPI Front et `client.ts`** :
   - Aligner [`front/openapi.contract.yaml`](../front/openapi.contract.yaml) avec [`back/openapi.yaml`](../back/openapi.yaml) (`POST /auth/login`, `GET /me`, `POST /me/organizer-role`, `GET /me/dashboard`, `POST /events`, `PATCH /events/{id}`, `GET /events/{id}/registrations/export`, `waitlistCount`, `promotedAt`) et exécuter `npm run api:generate`.
   - Compléter [`front/src/api/client.ts`](../front/src/api/client.ts) avec `login`, `getMe`, `grantOrganizerRole`, `getOrganizerDashboard`, `createEvent`, `updateEvent`, `listEventRegistrations` et `exportEventRegistrationsCsv`.
2. **Brancher l'authentification réelle (`auth-context.tsx` & `login/page.tsx`)** :
   - Remplacer `signInDemo` par `api.login` avec stockage du `accessToken` **en mémoire uniquement** ([ADR 0002](./adr/0002-securite-api.md)), exposition de `updateSession` (prérequis `SCRUM-62`), et affichage des erreurs `401` / `429` sans faux positif « session expirée ».
3. **Retirer `organizerDemo.ts` et basculer `next.config.ts`** :
   - Connecter [`useOrganizerEvent.ts`](../front/src/hooks/useOrganizerEvent.ts), [`useSaveEvent.ts`](../front/src/hooks/useSaveEvent.ts), les vues inscrits/export CSV et le tableau de bord organisateur (`GET /api/me/dashboard`) aux endpoints réels.
   - Basculer [`front/next.config.ts`](../front/next.config.ts) vers `apiEventsBase` (`100 % back réel` par défaut) et vérifier le parcours complet sur `compose.yaml` avec les comptes seedés de [`back/prisma/seed.ts`](../back/prisma/seed.ts).

---

### Étape 2 (Finalisation produit, qualité & soutenance)

Une fois `SCRUM-105` mergé sur `develop`, deux axes peuvent avancer en parallèle pour boucler les **5 tickets restants** :

#### Option A — Parcours utilisateur & E2E Front
- **`SCRUM-58` (`[FE] US20`)** : débloquer la soumission dans [`EventRegistrationForm.tsx`](../front/src/components/events/EventRegistrationForm.tsx) quand `isFull && !isClosed`, afficher le compteur `waitlistCount` et les états déjà inscrit / en attente sur la fiche événement.
- **`SCRUM-62` (`[FE] US22`)** : brancher le passage au rôle `ORGANIZER` en self-service via `POST /api/me/organizer-role` avec mise à jour immédiate du JWT en mémoire.
- **`SCRUM-67` (`[FE] US25`)** : mettre en place la suite Playwright E2E sur le parcours critique réel (connexion → catalogue/détail → inscription → mes inscriptions → désinscription) et l'intégrer à [`front-ci.yml`](../.github/workflows/front-ci.yml).

#### Option B — CI/CD, tests de charge & livrables Ops
- **`SCRUM-103` (`[BE+FE] CI` — *Ismail*)** : configurer les secrets et variables GitHub Actions et valider les pipelines [`back-ci.yml`](../.github/workflows/back-ci.yml) et [`front-ci.yml`](../.github/workflows/front-ci.yml).
- **`SCRUM-74` (`[BE] US29`)** : rédiger et exécuter la campagne de tests de charge Grafana k6 avec budgets de latence en s'appuyant sur [`Capsule — Campagnes de tests et Grafana k6.pptx`](./Cours/Capsule%20%E2%80%94%20Campagnes%20de%20tests%20et%20Grafana%20k6.pptx) et sur les nouveaux endpoints `/health` et `/metrics` (`#40`), en vue de la grille d'évaluation [`grille-notation.xlsx`](./Cours/grille-notation.xlsx).
