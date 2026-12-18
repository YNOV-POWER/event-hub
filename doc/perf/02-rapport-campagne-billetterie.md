# Rapport de campagne de tests de charge — Ouverture de billetterie EventHub

**Ticket** : `SCRUM-74` (`US29`) · **Date** : 18/12/2026 · **Plan de référence** : [01-plan-campagne-billetterie.md](./01-plan-campagne-billetterie.md)

---

## 1. Contexte et question de décision

La campagne vise à trancher si l'API EventHub (`back/`, Express 5 + Prisma 7 + PostgreSQL 18) soutient une ouverture de billetterie (consultation catalogue + inscriptions concurrentes + débordement en liste d'attente FIFO) en respectant les SLO définis avant les mesures (`http_req_failed < 1 %`, `checks > 99 %`, `GET /events` & `/events/:id` `p95 < 300 ms`, `POST /registrations` `p95 < 800 ms` et `p99 < 1500 ms`).

---

## 2. Configuration reproductible

- **Code testé** : branche `feature/k6-load-testing` (socle `develop` `19c6650`, incluant `SCRUM-57`, `59`, `65`, `75`)
- **Outil générateur** : Grafana `k6 v2.4.0` (`commit/dd9395906d, go1.27.3, linux/amd64`, image `grafana/k6:latest`)
- **Topologie** : conteneurs Docker locaux `event-hub-db-1` (PostgreSQL 18) et `event-hub-back-1` (`NODE_ENV=development`, `AUTH_RATE_LIMIT_MAX=10`, `SENSITIVE_RATE_LIMIT_MAX=30`), ciblés par `grafana/k6` sur le réseau `event-hub_default` *(colocalisés sur la même machine hôte)*.
- **Données** : 150 comptes anonymisés seedés via `docker compose exec -T back npx tsx prisma/seed-load-users.ts` (`k6/data/users.json`), événement temporaire créé/publié en `setup()` (capacité `50`) et annulé en `teardown()`.
- **Commandes exécutées** :
  ```bash
  # Smoke
  docker run --rm --network event-hub_default -v "$PWD/k6:/scripts" -e BASE_URL=http://back:3000/api -e CAMPAIGN_ID=smoke-2026-12-18 grafana/k6:latest run --out json=/scripts/results/smoke-raw.json --summary-export=/scripts/results/smoke-summary.json /scripts/src/smoke.ts
  # Load (et Stress avec -e PROFILE=stress)
  docker run --rm --network event-hub_default -v "$PWD/k6:/scripts" -e BASE_URL=http://back:3000/api -e PROFILE=load -e CAMPAIGN_ID=load-2026-12-18 grafana/k6:latest run --out json=/scripts/results/load-raw.json --summary-export=/scripts/results/load-summary.json /scripts/src/load.ts
  ```

---

## 3. Résultats et seuils

| Profil | Statut & Code | Itérations / Débit | `http_req_failed` | `checks` | `list` `p95` | `detail` `p95` | `register` `p95` / `p99` | Métier (`CONFIRMED` / `WAITLISTED`) | `dropped_iterations` |
|---|---|---|---|---|---|---|---|---|---|
| **`smoke`** (`smoke.ts`) | **PASS** (`0`) | 150 (`4.91/s`) · 151 req | `0.00%` (0/151) | `100.00%` (300/300) | `34.42 ms` *(seuil `<500`)* | — | — | — | `0` |
| **`load`** (`load.ts`) | **PASS** (`0`) | 504 (`11.93/s`) · 1013 req (`23.99/s`) | `0.00%` (0/1013) | `100.00%` (1367/1367) | `16.77 ms` *(seuil `<300`)* | `12.40 ms` *(seuil `<300`)* | `23.82 ms` / `28.38 ms` | `100.00%` (`50` / `95`) | `0` |
| **`stress`** (`load.ts`) | **FAIL** (`99`, arrêt anticipé `28.2 s`) | 751 (`26.60/s`) · 1553 req (`55.01/s`) | **`1.93%`** (30/1553 `429`) | `100.00%` (1930/1930) | `37.97 ms` *(seuil `<300`)* | `26.45 ms` *(seuil `<300`)* | `211.99 ms` / max `474.92 ms` | `100.00%` (`50` / `183`) | `0` |

- **Synthèses sauvegardées** : [`smoke-summary.json`](../../k6/results/smoke-summary.json), [`load-summary.json`](../../k6/results/load-summary.json), [`stress-summary.json`](../../k6/results/stress-summary.json) et snapshot Prometheus [`metrics-after-campaign.prom`](../../k6/results/metrics-after-campaign.prom).
- **Corrélation Prometheus (`GET /metrics` après les 3 runs)** :
  - `GET /api/events` : `999` req (`13 137 ms` cumulés) · `GET /api/events/:id` : `847` req (`8 539 ms`) · `POST /api/events/:id/registrations` : `378` req (`16 598 ms`, `100 %` `2xx`) · `DELETE .../registrations/me` : `86` req (`7 096 ms`).
  - `POST /api/auth/login` : `401` req (`371` `2xx`, **`30` `4xx`** dont `30` rejetées en `<= 25 ms`, `371` réussies en `250–1000+ ms`, cumul `133 909 ms`).
  - Mémoire RSS Node.js : `141.7 MB` (`141 680 640` octets) avant campagne → `252.4 MB` (`252 436 480` octets) après les 3 campagnes (`GET /health` toujours `200 ok`).

---

## 4. Analyse et diagnostic

- **Comportement nominal (`load`)** : tous les budgets de latence sont tenus avec une marge large (`list p95 = 16.77 ms`, `detail p95 = 12.40 ms`, `register p95 = 23.82 ms`, `0` erreur, `0` itération abandonnée) et l'intégrité `R2`/`US20` est vérifiée (`50 CONFIRMED` exacts, puis `95 WAITLISTED`).
- **Goulot identifié sous `stress` (démarche `symptôme → hypothèse → mesure`)** :
  - *Symptôme* : arrêt anticipé à `28.2 s` (`abortOnFail`) sur `http_req_failed = 1.93%` (`30` HTTP `429` sur `POST /api/auth/login` à partir de `t = 15.5 s`, ~`9.65 iters/s` inscription).
  - *Hypothèse* : `express-rate-limit` avec `skipSuccessfulRequests: true` (`AUTH_RATE_LIMIT_MAX=10`, [`back/src/app.ts`](../../back/src/app.ts#L163)) incrémente le compteur dès l'entrée de la requête et ne le décrémente qu'à la fin de la réponse (`< 400`). Comme `bcrypt.compare` (`rounds = 12`) prend ~`334 ms` en moyenne (jusqu'à `1 359 ms` sous contention), dès que `> 10` logins s'exécutent simultanément depuis la même IP (générateur unique), les requêtes en excès reçoivent un `429` provisoire avant que les précédentes aient abouti.
  - *Mesure associée* : côté inscription (`SELECT ... FOR UPDATE`), `p(95)` passe de `23.82 ms` (`load`) à `211.99 ms` (`stress`), ce qui traduit la sérialisation attendue sur la ligne `events` mais reste largement sous les `800 ms` budgétés.

---

## 5. Recommandations priorisées

1. **[P1 — Environnement de charge / CI]** Configurer `AUTH_RATE_LIMIT_MAX` (ou pré-authentifier le pool de sessions dans `setup()`) sur les environnements de tests de charge, et exécuter le générateur depuis une machine distincte pour la référence préproduction.
2. **[P2 — Résilience campus / NAT]** Évaluer le remplacement de `skipSuccessfulRequests: true` par un décompte uniquement sur échec réel *après* vérification (`RateLimit` sur tentative échouée) ou par clé `(IP, email)` afin d'éviter de bloquer plus de 10 connexions légitimes simultanées derrière une même IP campus.
3. **[P3 — Suivi continu]** Exécuter `perf-ci.yml` (`smoke`) sur chaque PR touchant `back/` ou `k6/`, et `load` en planifié nocturne sur staging.

---

## 6. Décision

**GO pour la charge nominale (`smoke` & `load` validés à 100 % sous SLO)**, **GO sous conditions pour les pics > 10 connexions/s depuis une même IP** (appliquer la recommandation P1/P2 sur `/auth/login` avant un pic massif derrière NAT partagé, puis relancer `PROFILE=stress`).
