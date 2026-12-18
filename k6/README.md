# EventHub — Tests de performance (Grafana k6)

Campagne de tests de charge de l'API (`back/`) et des pages rendues par le front (`front/`), écrite en TypeScript et exécutée par [Grafana k6](https://grafana.com/docs/k6/latest/) 2.4.0, qui lit le TypeScript sans étape de build.

Rapport de la campagne : [`doc/2026-12-18_k6-performance-report.md`](../doc/2026-12-18_k6-performance-report.md).

> **Cadre** : ces tests visent uniquement la stack locale (Docker Compose) ou une préproduction du projet. Ne jamais les lancer contre un système qui n'est pas le nôtre, ni contre la production sans accord écrit : vu de l'extérieur, un test de charge ressemble à une attaque par déni de service.

## Tests

| Test | Script | Forme de la charge | Question posée |
|---|---|---|---|
| Smoke | `src/smoke.ts` | 2 VUs pendant 30 s, tous les parcours | Les scripts et l'application fonctionnent-ils ? |
| Load | `src/load.ts` | Montée 1 min puis palier de 5 min au trafic nominal | Les SLO sont-ils tenus en usage normal ? |
| Stress | `src/stress.ts` | Paliers x1, x2, x4, x6, x8 du trafic nominal (30 s de montée, 1 min 30 de palier) | Où et comment ça se dégrade au-delà du nominal ? |
| Spike | `src/spike.ts` | Connexions : 1/s, puis 20/s en 10 s pendant 1 min, puis retour à 1/s ; catalogue et pages au nominal | Absorbe-t-on un pic de connexions, et récupère-t-on ? |
| Breakpoint | `src/breakpoint.ts` | Débit croissant par marches de 30 s jusqu'à la rupture, un flux à la fois | Quelle est la capacité maximale de chaque flux ? |

Tous les tests de charge utilisent un **modèle ouvert** (`ramping-arrival-rate` / `constant-arrival-rate`) : les arrivées ne dépendent pas des réponses, comme le public d'une ouverture d'inscriptions. Un serveur qui ralentit ne « protège » donc pas le test : la file s'allonge et se voit dans les latences, puis dans `dropped_iterations`.

### Parcours (`src/lib/journeys.ts`)

| Flux | Requêtes par itération | Débit nominal (hypothèse) |
|---|---|---|
| `catalogue` | `GET /api/events` (requêtes du front : page, catégorie, recherche) puis `GET /api/events/{id}` | 10 it/s |
| `pages` | `GET /events` puis `GET /events/{id}` sur le front Next.js (HTML seul, sans exécution du JavaScript) | 5 it/s |
| `members` | `POST /api/auth/login` (bcrypt), `GET /api/me`, `GET /api/me/registrations` | 1 it/s |

Le débit nominal est une **hypothèse de travail** (EventHub n'a pas encore de trafic réel) : surchargeable par `NOMINAL_CATALOGUE_RATE`, `NOMINAL_PAGES_RATE`, `NOMINAL_LOGIN_RATE`. La connexion passe directement par l'API : côté front, `/api/auth/*` est encore routé vers le mock Prism (`front/next.config.ts`).

### SLO et seuils (`src/lib/slo.ts`)

| Objectif (hypothèse à valider avec le métier) | Seuil k6 |
|---|---|
| 95 % des lectures API (catalogue, détail, profil, mes inscriptions) en moins de 300 ms | `http_req_duration{endpoint:<route>}` : `p(95)<300` |
| 95 % des connexions en moins de 800 ms | `http_req_duration{endpoint:login}` : `p(95)<800` |
| 95 % des pages rendues par le front en moins de 1 s | `http_req_duration{endpoint:page_catalogue\|page_event}` : `p(95)<1000` |
| Moins de 1 % de requêtes en erreur (statut ≥ 400, erreur réseau, délai de 10 s dépassé) | `http_req_failed` : `rate<0.01` |
| 99 % des vérifications fonctionnelles réussies | `checks` : `rate>0.99` |

Stress, spike et breakpoint posent ces seuils **par palier** grâce au tag `stage` (`src/lib/stages.ts`) : le résumé de fin de test donne, palier par palier, la latence p95 et le taux d'erreur, au lieu d'une moyenne sur tout le test. Un seuil franchi fait sortir k6 avec le code `99` : c'est le résultat attendu d'un stress ou d'un breakpoint, qui cherchent justement la limite.

## Lancer

Prérequis : Docker, et la stack lancée et peuplée (voir le [README racine](../README.md)) :

```bash
docker compose --profile mock --profile front up -d --build
docker compose exec back npm run db:seed
```

Les tests tournent dans l'image officielle `grafana/k6:2.4.0`, sur le réseau Docker Compose (`event-hub_default`) : ils visent `http://back:3000` et `http://front:3001` sans passer par les ports publiés. `USER_PASSWORD` est le mot de passe des comptes du seed (`back/README.md`, section Seed) ; il n'est jamais écrit dans les scripts.

```bash
cd k6
export USER_PASSWORD='<mot de passe du seed>'
./run.sh smoke
./run.sh load
./run.sh stress
BREAKPOINT_TARGET=catalogue ./run.sh breakpoint   # ou pages
./run.sh spike                                    # bloque les connexions de l'IP de k6 pendant 15 min (voir Limites)
BREAKPOINT_TARGET=login ./run.sh breakpoint       # idem : 15 min d'attente avant le prochain test qui se connecte
```

Le résumé de fin de test s'affiche et est exporté dans `results/<test>-<horodatage UTC>.json`. Les arguments après le nom du test sont passés à `k6 run` (par exemple `--out csv=results/raw/stress.csv.gz` pour garder les données brutes, ignorées par Git).

Avec k6 installé sur l'hôte, les mêmes scripts se lancent directement contre les ports publiés : `k6 run -e USER_PASSWORD=... src/load.ts` (`BASE_URL` et `FRONT_URL` valent alors `http://localhost:3000` et `http://localhost:3001` par défaut).

### Variables

| Variable | Défaut | Rôle |
|---|---|---|
| `USER_PASSWORD` | — | Mot de passe des comptes de `data/users.json` (obligatoire sauf breakpoint `catalogue` et `pages`) |
| `BASE_URL`, `FRONT_URL` | `http://back:3000`, `http://front:3001` (`run.sh`) | Cibles |
| `CAMPAIGN` | `<test>-<horodatage>` | Valeur de l'en-tête `X-Load-Test`, pour retrouver le trafic de test dans les journaux |
| `REQUEST_TIMEOUT` | `10s` | Au-delà, la requête est coupée et comptée en erreur |
| `LOAD_DURATION` | `5m` | Durée du palier nominal du load test |
| `STRESS_MULTIPLIERS`, `STRESS_HOLD` | `1,2,4,6,8`, `1m30s` | Paliers du stress test |
| `SPIKE_LOGIN_RATE` | `20` | Connexions par seconde au sommet du pic |
| `BREAKPOINT_TARGET` | `catalogue` | Flux du breakpoint : `catalogue`, `login` ou `pages` |
| `BREAKPOINT_STEP`, `BREAKPOINT_MAX` | selon le flux | Pas et débit maximal (itérations/s) des marches |
| `K6_IMAGE`, `K6_NETWORK` | `grafana/k6:2.4.0`, `event-hub_default` | Image et réseau Docker utilisés par `run.sh` |

### Observer le système testé

Un test de charge se lit des deux côtés. Pendant un test, dans un autre terminal :

```bash
docker stats --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}"   # CPU et mémoire du back, de la base, du front et de k6
curl -s localhost:3000/metrics                                       # métriques Prometheus du back (latences par route)
docker compose logs -f back                                          # une ligne JSON par requête, avec requestId
```

Si le conteneur k6 approche la saturation CPU, ce sont ses limites qui sont mesurées, pas celles d'EventHub.

## Vérifier les scripts

```bash
cd k6
npm ci
npm run typecheck   # tsc --noEmit : k6 retire les types sans les vérifier
```

## Limites connues

- **Rate limiting du login et ordre des tests** : toutes les requêtes de k6 viennent de la même IP. Au-delà d'environ 10 connexions simultanées en cours, `POST /api/auth/login` répond `429`, et ces `429` restent comptés pendant la fenêtre de 15 min (`AUTH_RATE_LIMIT_WINDOW_MS`) : l'IP ne peut plus se connecter. Après un `spike` ou un `breakpoint` login, attendre 15 min avant un test qui se connecte (le `setup()` échoue sinon avec `status 429`). Voir le rapport, constat n° 2.
- **Comptes de test** : 6 comptes seedés seulement. `POST /api/auth/register` est limité à 10 requêtes par IP et par 15 min, et toutes les requêtes de k6 viennent de la même IP : impossible de créer un jeu d'utilisateurs par l'API.
- **Inscriptions à un événement non testées en charge** : limitées à 30 mutations par utilisateur et par minute (US24), et un utilisateur ne s'inscrit qu'une fois par événement. Il faut d'abord un jeu de comptes de test dédié.
- **Pages** : k6 n'est pas un navigateur. Seul le HTML rendu par le serveur Next.js est mesuré, pas le rendu ni les Web Vitals (module `k6/browser`).
- **Environnement** : générateur de charge et application sur la même machine, front en mode développement : les chiffres comparent des versions entre elles, ils ne prédisent pas la production.
