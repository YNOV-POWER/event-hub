# Plan de campagne de tests de charge — Ouverture de billetterie EventHub

**Ticket** : `SCRUM-74` (`US29`) · **Date** : 18/12/2026 · **Branche** : `feature/k6-load-testing` (`develop` `19c6650`) · **Référentiel** : [Capsule — Campagnes de tests et Grafana k6](../Cours/Capsule%20%E2%80%94%20Campagnes%20de%20tests%20et%20Grafana%20k6.pptx)

---

## 1. Objectif de décision

> **Question posée avant toute mesure** :
> *« L'API EventHub (`back/`, Express 5 + Prisma 7 + PostgreSQL 18) tient-elle une ouverture de billetterie soutenue sans dégradation des SLO ni erreur technique (`< 1 %`), tout en garantissant l'intégrité des places disponibles et le passage en liste d'attente FIFO (`R2` / `US20`) ? »*

Décision attendue à l'issue de la campagne : **Go**, **Go sous conditions** ou **No-go + correctifs priorisés**.

---

## 2. SLO et critères d'acceptation chiffrés

Les seuils ci-dessous sont fixés **a priori** et vérifiés automatiquement par Grafana k6 (`thresholds`, code de sortie `99` bloquant en cas de dépassement). Les latences sont évaluées sur les percentiles **`p95`** et **`p99`** (jamais sur la moyenne).

| Indicateur (SLI) | Seuil k6 cible | Justification |
|---|---|---|
| Taux d'erreur HTTP global | `http_req_failed: [{ threshold: 'rate<0.01', abortOnFail: true }]` | Moins de 1 % d'erreurs (inclut `429` et `503`), arrêt anticipé en cas de dérive |
| Vérifications fonctionnelles | `checks: ['rate>0.99']` | Rend les `check(...)` bloquants en CI |
| Catalogue `GET /api/events` | `'http_req_duration{endpoint:list}': ['p(95)<300']` *(smoke : `<500`)* | Tag `endpoint: 'list'` (évite l'explosion de cardinalité) |
| Détail `GET /api/events/:id` | `'http_req_duration{endpoint:detail}': ['p(95)<300']` | Tag `endpoint: 'detail'` |
| Inscription `POST /api/events/:id/registrations` | `'http_req_duration{endpoint:register}': ['p(95)<800', 'p(99)<1500']` | Transaction atomique `SELECT ... FOR UPDATE` sous PostgreSQL |
| Latence métier inscription | `eventhub_register_ms: ['p(95)<800']` (`Trend`) | Mesure dédiée à l'action critique d'inscription |
| Succès métier inscription | `eventhub_business_ok: ['rate>0.99']` (`Rate`) | Comptabilise `201 CONFIRMED` et `201 WAITLISTED` comme succès métier |
| Santé du générateur | `dropped_iterations = 0` | Garantit que le générateur k6 ne sature pas avant l'API |

---

## 3. Modèle de charge (loi de Little `N = λ × W`)

La charge est modélisée avec un **modèle ouvert** (`ramping-arrival-rate`) pour l'ouverture de billetterie — les arrivées ne ralentissent pas quand le serveur ralentit — combiné à un flux de consultation catalogue (`70 %` lecture / `30 %` inscription) :

- **Calcul `N = λ × W`** :
  - **Nominal (`load`, 1× pic cible campus)** : `λ_list = 10 req/s` (`W ≈ 0,15 s → N ≈ 1,5`, `preAllocatedVUs: 10`, `maxVUs: 40`) + `λ_register = 4 itér./s` (`W ≈ 0,35 s → N ≈ 1,4`, `preAllocatedVUs: 15`, `maxVUs: 60`).
  - **Stress (`stress`, 2×–3× pic)** : montée jusqu'à `λ_list = 25 req/s` (`preAllocatedVUs: 20`, `maxVUs: 80`) et `λ_register = 14 itér./s` (`preAllocatedVUs: 30`, `maxVUs: 120`) afin d'observer la marge et le comportement des verrous/rate-limits.
  - **Smoke (CI PR)** : `5` VUs pendant `30 s` sur `GET /api/events` (`smoke.ts`) + profil `smoke` multi-scénarios sur `load.ts`.

---

## 4. Scénarios réalistes et jeux de données

1. **Catalogue (`browseCatalogue`)** : `GET /api/events?pageSize=20` (`endpoint: 'list'`) puis `GET /api/events/:id` (`endpoint: 'detail'`).
2. **Ouverture de billetterie (`inscription`)** :
   - Événement temporaire créé et publié dans `setup()` (`capacity = 50` par défaut) puis annulé dans `teardown()`.
   - Jeu de **150 utilisateurs anonymisés** (`k6/data/users.json` : `load-user-001..150@perf.eventhub.local`, seedés via `back/prisma/seed-load-users.ts`, aucune donnée personnelle réelle).
   - Chaque itération indexe `users[exec.scenario.iterationInTest % users.length]` via `SharedArray` (pas de duplication mémoire ni de cache chaud sur un compte unique) et réutilise un JWT isolé par VU (renouvelé uniquement sur `401`).
   - En cas de réutilisation d'un compte au-delà de `150` itérations (`stress`), `DELETE /api/events/:id/registrations/me` est appelé avant réinscription pour exercer la promotion FIFO (`US21`) sans faux `409 ALREADY_REGISTERED`.

---

## 5. Environnement, contraintes & observabilité

- **Topologie testée** : conteneurs Docker locaux `event-hub-db-1` (PostgreSQL 18) et `event-hub-back-1` (Express 5), ciblés par le conteneur générateur `grafana/k6` sur le réseau `event-hub_default` (`BASE_URL=http://back:3000/api`).
- **Limite connue (colocalisation)** : en environnement local, le générateur k6 et l'API partagent le CPU hôte ; les mesures absolues servent de référence relative (*baseline*) et sont vérifiées contre `dropped_iterations`.
- **Rate limiting** : `POST /api/auth/login` est limité par IP sur les échecs (`AUTH_RATE_LIMIT_MAX=10`, les succès sont exclus par `skipSuccessfulRequests: true`), et `POST /api/events/:id/registrations` est limité à `30 req/min` par utilisateur (`SENSITIVE_RATE_LIMIT_MAX=30`), absorbé par la rotation sur 150 comptes distincts.
- **Corrélation** : en-tête `X-Load-Test: <CAMPAIGN_ID>` sur toutes les requêtes k6, corrélé avec `GET /health`, `GET /metrics` (Prometheus : `http_requests_total`, `http_request_duration_ms`, `process_resident_memory_bytes`) et les logs JSON (`X-Request-Id`).

---

## 6. Calendrier, rôles, plan B & cadre légal

- **Exécution** : `18/12/2026` — lancement `smoke` → `load` → `stress` après validation de `tsc --noEmit` et du seed `db:seed:load`.
- **Plan B / arrêt d'urgence** : `abortOnFail: true` sur `http_req_failed` (`rate<0.01`), `Ctrl+C` ou `docker kill` du conteneur k6, et `teardown()` annulant l'événement de test.
- **Cadre légal** : cible exclusivement l'environnement local ou la CI éphémère EventHub. **Interdiction formelle** de cibler un environnement de production ou un service tiers.

---

## 7. Rapport et décision

Les résultats bruts (`--out json=...`, `--summary-export=...`), le diagnostic éventuel (`symptôme → hypothèse → mesure → correctif → relance`) et la décision finale sont consignés dans [02-rapport-campagne-billetterie.md](./02-rapport-campagne-billetterie.md).
