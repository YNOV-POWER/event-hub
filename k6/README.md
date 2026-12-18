# Campagnes de tests de charge Grafana k6 (`SCRUM-74` / US29)

Scripts TypeScript natifs (sans bundler) pour valider les budgets de latence (SLO) et l'intégrité transactionnelle de l'API EventHub (`back/`).

- **Plan de campagne** : [`doc/perf/01-plan-campagne-billetterie.md`](../doc/perf/01-plan-campagne-billetterie.md)
- **Rapport & décision** : [`doc/perf/02-rapport-campagne-billetterie.md`](../doc/perf/02-rapport-campagne-billetterie.md)

## Structure

- `src/smoke.ts` : smoke test rapide (`GET /api/events`, 5 VUs, 30 s, bloquant en CI sur code `99`).
- `src/load.ts` : campagne multi-scénarios (`catalogue_browsing` + `ouverture_billetterie` en `ramping-arrival-rate`), sélectionnable via `-e PROFILE=smoke|load|stress`.
- `src/lib/auth.ts` : helpers HTTP typés, login JWT, setup/teardown d'événement et en-tête `X-Load-Test`.
- `data/users.json` : 150 comptes participants anonymisés (`load-user-001..150@perf.eventhub.local`, sans mot de passe).

## Prérequis

1. Vérifier les types TypeScript :
   ```bash
   cd k6
   npm ci
   npm run typecheck
   ```
2. Démarrer la base et l'API (`db` + `back`) puis charger les seeds :
   ```bash
   docker compose up -d --wait db back
   docker compose exec -T back npm run db:seed
   docker compose exec -T back npm run db:seed:load
   ```

## Exécution (Docker `grafana/k6` ou binaire local)

```bash
# Smoke test rapide (par défaut contre back:3000 sur le réseau Docker)
docker run --rm --network event-hub_default \
  -v "$PWD/k6:/scripts" \
  -e BASE_URL=http://back:3000/api \
  -e CAMPAIGN_ID=smoke-local \
  grafana/k6:latest run \
  --out json=/scripts/results/smoke-raw.json \
  --summary-export=/scripts/results/smoke-summary.json \
  /scripts/src/smoke.ts

# Profil load (ou -e PROFILE=stress)
docker run --rm --network event-hub_default \
  -v "$PWD/k6:/scripts" \
  -e BASE_URL=http://back:3000/api \
  -e PROFILE=load \
  -e CAMPAIGN_ID=load-local \
  grafana/k6:latest run \
  --out json=/scripts/results/load-raw.json \
  --summary-export=/scripts/results/load-summary.json \
  /scripts/src/load.ts
```

## Observabilité & Dashboards (Prometheus + Grafana et k6 Web Dashboard)

Deux options sont disponibles pour visualiser les métriques en temps réel :

### Option A — Stack Docker Prometheus + Grafana (recommandée)

1. Démarrer la stack de monitoring (sur le profil `monitoring`) :
   ```bash
   docker compose --profile monitoring up -d
   ```
   - **Grafana** : `http://localhost:3002` — le dashboard pré-provisionné **`EventHub — API & Campagnes k6`** (`monitoring/grafana/dashboards/eventhub-k6.json`) s'ouvre directement en page d'accueil (accès anonyme `Viewer` activé pour le dev/demo local, ou connexion admin via `GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD`, défaut `admin` / `admin` — strictement réservé au dev local).
   - **Prometheus** : `http://localhost:9090` — scrape `http://back:3000/metrics` toutes les 5 s et expose le récepteur Remote Write (`/api/v1/write`).

2. Lancer une campagne k6 en poussant ses métriques vers Prometheus (`--out experimental-prometheus-rw`) :
   ```bash
   docker run --rm --network event-hub_default \
     -v "$PWD/k6:/scripts" \
     -e BASE_URL=http://back:3000/api \
     -e PROFILE=load \
     -e CAMPAIGN_ID=load-grafana \
     -e K6_PROMETHEUS_RW_SERVER_URL=http://prometheus:9090/api/v1/write \
     -e K6_PROMETHEUS_RW_TREND_STATS=p(95),p(99),avg,med,min,max \
     grafana/k6:latest run \
     --out experimental-prometheus-rw \
     /scripts/src/load.ts
   ```

### Option B — k6 Web Dashboard natif (sans stack externe)

k6 inclut un serveur web temps réel sur le port `5665` avec export d'un rapport HTML autonome :
```bash
docker run --rm --network event-hub_default \
  -p 5665:5665 \
  -v "$PWD/k6:/scripts" \
  -e BASE_URL=http://back:3000/api \
  -e PROFILE=load \
  -e K6_WEB_DASHBOARD=true \
  -e K6_WEB_DASHBOARD_HOST=0.0.0.0 \
  -e K6_WEB_DASHBOARD_EXPORT=/scripts/results/load-report.html \
  grafana/k6:latest run /scripts/src/load.ts
```
Ouvrir `http://localhost:5665` pendant le tir, puis consulter `k6/results/load-report.html`.

## Variables d'environnement

| Variable | Défaut | Rôle |
|---|---|---|
| `BASE_URL` | `http://localhost:3000/api` | URL de base de l'API cible |
| `HEALTH_URL` | `<origine>/health` | Endpoint de vérification avant démarrage |
| `PROFILE` | `smoke` | Profil de charge dans `load.ts` (`smoke`, `load`, `stress`) |
| `CAMPAIGN_ID` | `k6-eventhub-local` | Valeur envoyée dans `X-Load-Test` |
| `EVENT_CAPACITY` | `50` | Capacité de l'événement temporaire de campagne |
| `LOAD_PWD` | `correct horse battery` | Mot de passe des comptes de test (jamais stocké en dur dans `users.json`) |

## Cadre légal

N'exécuter ces scripts **que** sur un environnement local ou éphémère EventHub. Ne jamais cibler la production ni un service tiers.
