# EventHub — Back

API REST Node.js / Express 5, PostgreSQL 18 via Prisma 7. Tout tourne dans Docker (`compose.yaml` à la racine du dépôt).

## Démarrer

```bash
cp ../.env.example ../.env   # une fois, puis renseigner JWT_SECRET (openssl rand -base64 48)
docker compose up -d --build
docker compose exec back npm run db:seed
```

- API : <http://localhost:3000/api>
- Swagger UI : <http://localhost:3000/docs> (désactivé quand `NODE_ENV=production`)
- PostgreSQL : `localhost:5432` (utilisateur, mot de passe et base : `eventhub`, surchargeables via `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `DB_PORT`, `BACK_PORT`)

Au démarrage, le conteneur `back` applique les migrations (`prisma migrate deploy`) puis lance `tsx watch`. `src/`, `prisma/` et `openapi.yaml` sont montés depuis l'hôte : le serveur redémarre à chaque modification (le watcher fonctionne en polling, cf. `compose.yaml`). Après une sauvegarde, attendre le message `EventHub API listening on port 3000` avant de relancer une requête, sinon elle reste sans réponse pendant le redémarrage.

## Variables d'environnement

Validées au démarrage dans `src/config/env.ts` : le serveur refuse de démarrer si l'une d'elles est invalide.

| Variable | Rôle |
|---|---|
| `NODE_ENV` | `development` (défaut), `test` ou `production`. En `production`, Swagger UI (`/docs`) n'est pas servi |
| `LOG_LEVEL` | Niveau de logs structurés JSON (`debug`, `info` par défaut, `warn`, `error`, `silent`) |
| `PORT` | Port HTTP (défaut `3000`) |
| `DATABASE_URL` | Chaîne de connexion PostgreSQL |
| `JWT_SECRET` | Secret de signature des jetons d'accès, 32 caractères minimum, sans valeur par défaut |
| `CORS_ORIGIN` | Origines autorisées par CORS, séparées par des virgules (`http://localhost:3001,https://app.example.com`). Origines exactes uniquement (pas de `*`, de chemin ni de `/` final). Vide par défaut : aucun en-tête CORS, appels same-origin uniquement. `compose.yaml` met `http://localhost:3001` |
| `AUTH_RATE_LIMIT_MAX` | Requêtes autorisées par IP et par fenêtre sur `POST /auth/login` (seuls les échecs `401` restent comptés) et `POST /auth/register` (défaut `10`) |
| `AUTH_RATE_LIMIT_WINDOW_MS` | Durée de la fenêtre du rate limiting auth en millisecondes (défaut `900000`, 15 minutes) |
| `SENSITIVE_RATE_LIMIT_MAX` | Requêtes autorisées par utilisateur authentifié et par fenêtre sur les mutations sensibles (`registrations`, `organizer-role`, mutations `events`) (défaut `30`) |
| `SENSITIVE_RATE_LIMIT_WINDOW_MS` | Durée de la fenêtre du rate limiting des routes sensibles en millisecondes (défaut `60000`, 1 minute) |
| `TRUST_PROXY` | Nombre de reverse proxies devant l'API (défaut `0`). À renseigner derrière un proxy pour que le rate limiting lise l'IP cliente dans `X-Forwarded-For` au lieu de celle du proxy |

`compose.yaml` ne fournit aucune valeur par défaut de `JWT_SECRET` : la définir dans le fichier `.env` à la racine (copié depuis `.env.example`, ignoré par Git), ou via une vraie variable d'environnement en production, jamais dans le dépôt. Changer le secret invalide tous les jetons déjà émis.

## Commandes utiles

| Commande | Effet |
|---|---|
| `docker compose exec back npm run db:seed` | Seed de développement, idempotent (ids fixes + upsert) |
| `docker compose exec back npx prisma migrate dev --name <nom>` | Crée et applique une migration après modification de `prisma/schema.prisma` |
| `docker compose exec back npm run db:reset` | Supprime toutes les données et rejoue les migrations (Prisma 7 ne relance pas le seed : enchaîner avec `db:seed`) |
| `docker compose logs -f back` | Logs de l'API |
| `docker compose down` | Arrête la stack (ajouter `-v` supprime aussi les données PostgreSQL) |

Sur l'hôte (après `npm ci` et `npm run prisma:generate`) : `npm run typecheck`, `npm run lint`, `npm run build`, `npm test` (nécessite `DATABASE_URL` pointant vers PostgreSQL migré). Sans `prisma:generate`, le dossier `generated/prisma` n'existe pas et TypeScript comme ESLint remontent des centaines d'erreurs sans rapport avec le code.

> Les dépendances (`bcrypt`, `jose`, `zod`…) doivent être déclarées dans `package.json` et installées au build de l'image. Ne pas les installer avec `docker exec ... npm i` : elles seraient perdues à la prochaine reconstruction. Ajouter une dépendance depuis `back/` sur l'hôte, puis `docker compose up -d --build back`.

## Tests

Vitest, contre un vrai PostgreSQL migré (`DATABASE_URL`, par défaut `postgresql://eventhub:eventhub@localhost:5432/eventhub`, celui de `docker compose`). `npm test` lance les trois niveaux, `npm run test:e2e` les e2e seuls. Les fichiers s'exécutent l'un après l'autre (`fileParallelism: false`).

| Niveau | Fichiers | Ce qui est testé |
|---|---|---|
| Unitaire | `test/*.service.test.ts`, `test/env.test.ts` | Règles métier des services avec un faux dépôt en mémoire, parseurs de requête, configuration |
| Intégration | `test/*.integration.test.ts` | Chaque route via `createApp` sur un port éphémère, base réelle. Jetons signés par le test (`test/support/http.ts`), données insérées avec Prisma |
| E2E | `test/e2e/*.e2e.test.ts` | Le processus `src/server.ts` lancé comme `npm run dev` (tsx), configuré par ses seules variables d'environnement, piloté uniquement en HTTP : inscription et connexion réelles (bcrypt, JWT émis par l'API), parcours organisateur/participant complets (liste d'attente et promotion comprises), démarrage refusé sur configuration invalide, arrêt propre sur `SIGTERM` |

Isolation : chaque fichier crée ses propres lignes, sous des UUID d'un espace réservé (`namespacedId` dans `test/support/fixtures.ts`, espaces déjà pris listés dans ce fichier) ou sous un domaine email dédié, et les supprime avant et après son exécution. Les données du seed ne sont jamais modifiées. Les tests du catalogue utilisent des événements en janvier 2091 pour ne voir que les leurs.

Dans les e2e, la base ne sert qu'au nettoyage : l'organisateur s'inscrit comme participant puis passe `ORGANIZER` par `POST /api/me/organizer-role` (US22).

## Architecture

```
src/
  app.ts                  composition : middlewares, routes, injection des dépendances
  server.ts               bootstrap HTTP, arrêt propre (SIGTERM/SIGINT)
  config/env.ts           variables d'environnement validées (Zod)
  lib/prisma.ts           PrismaClient + adapter pg
  lib/uuid.ts             isUuid : un id non UUID ne peut pas exister (404 sans requête SQL)
  errors/app-error.ts     AppError, erreurs métier et codes du contrat (§5.1)
  http/
    problem-details.ts    construction des réponses RFC 9457
    parse-body.ts         validation d'un corps de requête avec un schéma Zod -> ValidationError (422), codes de champ du contrat
    middlewares/          request-id, 404, gestionnaire d'erreurs, security (helmet, CORS, rate limiting)
  docs/openapi.ts         chargement de openapi.yaml pour Swagger UI
  modules/events/
    event.routes.ts       routes Express
    event.controller.ts   couche HTTP : parse la requête, appelle le service, sérialise
    event.query.ts        validation des paramètres de GET /events et GET /me/events
    event.schema.ts       schémas Zod des bodies de POST /events et PATCH /events/{id}
    event.presenter.ts    modèle -> ressource Event du contrat
    event.service.ts      règles métier (visibilité DRAFT, pagination, création en DRAFT, startsAt dans le futur,
                          modification : propriété, statut, dates, R6)
    event.repository.ts   accès aux données (Prisma), seule couche qui connaît la base
    event.model.ts        types du domaine
  modules/auth/
    auth.routes.ts        routes Express (createAuthRouter, createMeRouter)
    auth.middleware.ts    requireAuth : vérifie le jeton Bearer (sinon 401) ; requireRole : vérifie le rôle (sinon 403) ;
                          identifyCaller : lit un jeton facultatif sur une route publique (jamais de 401)
    auth.controller.ts    couche HTTP : valide le body, appelle le service, enveloppe la réponse dans { data }
    auth.schema.ts        schémas Zod de register et login
    auth.service.ts       hachage bcrypt, création de l'utilisateur, vérification des identifiants, signature et vérification du JWT
  modules/registrations/
    registration.routes.ts      routes Express (inscription, désinscription, mes inscriptions, inscrits d'un événement, export CSV)
    registration.controller.ts  couche HTTP : parse body/query, appelle le service, sérialise (JSON ou CSV)
    registration.schema.ts      validation Zod optionnelle du corps d'inscription
    registration.query.ts       validation Zod des paramètres de query des listes et de l'export
    registration.presenter.ts   modèle -> ressources Registration, MyRegistrationItem et EventRegistrant
    registration.csv.ts         génération CSV (BOM UTF-8, CRLF) et neutralisation des formules de tableur
    registration.service.ts     règles métier d'inscription, désinscription idempotente, contrôle propriétaire
    registration.repository.ts  accès Prisma + verrouillage atomique SELECT ... FOR UPDATE
    registration.model.ts       types du domaine
```

Le service `events` dépend de l'interface `EventRepository`, pas de Prisma : il peut être testé avec un faux dépôt. Le service `auth` appelle pour l'instant Prisma directement et reçoit `JWT_SECRET` par son constructeur ; extraire un dépôt `auth.repository.ts` suivra la même logique si besoin.

## Endpoints implémentés

| # | Route | Notes |
|---|---|---|
| E1 | `GET /api/events` | `PUBLISHED` uniquement, `from` = maintenant par défaut, filtres `from`, `to`, `category`, `q`, tri `sort`, pagination `page` / `pageSize`. Paramètre inconnu ou invalide : `400 INVALID_QUERY_PARAM` |
| E2 | `GET /api/events/{id}` | Public. `PUBLISHED` et `CANCELLED` lisibles par tous ; `DRAFT` lisible par son seul organisateur (jeton facultatif), `404` pour tout autre appelant. Id non UUID : 404. Voir ci-dessous |
| A1 | `POST /api/auth/register` | Crée un compte `PARTICIPANT` (US01). Ne connecte pas l'utilisateur |
| A2 | `POST /api/auth/login` | Vérifie les identifiants et renvoie un jeton d'accès (US02) |
| A3 | `GET /api/me` | Profil de l'utilisateur connecté (US02, US03). Jeton `Bearer` obligatoire |
| — | `POST /api/me/organizer-role` | Attribution du rôle `ORGANIZER` en self-service (US22), idempotent, renvoie un nouveau jeton `Bearer` |
| E4 | `POST /api/events` | Crée un événement en `DRAFT` (US05). Rôle `ORGANIZER`. Voir ci-dessous |
| E3 | `GET /api/me/events` | Événements de l'organisateur connecté, passés inclus (US05). Rôle `ORGANIZER`. Voir ci-dessous |
| — | `GET /api/me/dashboard` | Tableau de bord agrégé de l'organisateur connecté : KPIs (`upcomingPublishedCount`, `averageFillPercent`, `totalWaitlistCount`…), 4 prochains événements, brouillons et alertes (`almostFullEvent`, `topWaitlistedEvent`) (US27). Rôle `ORGANIZER` |
| E5 | `PATCH /api/events/{id}` | Modifie un événement (US07) + déclenche le hook de notification `EventChangeNotifier` si date/lieu change sur un événement publié (US18). Rôle `ORGANIZER`, propriétaire |
| E6 | `POST /api/events/{id}/publish` | Publie un brouillon (US06). Rôle `ORGANIZER`, propriétaire. Voir ci-dessous |
| E7 | `POST /api/events/{id}/cancel` | Annule un événement et toutes ses inscriptions (US08, R7), de façon idempotente. Rôle `ORGANIZER`, propriétaire. Voir ci-dessous |
| — | `POST /api/events/{id}/duplicate` | Duplique un événement (`DRAFT`, `PUBLISHED` ou `CANCELLED`) en nouveau brouillon `DRAFT` sans inscriptions (`201` + `Location`, US26). Rôle `ORGANIZER`, propriétaire |
| — | `GET /health` | Healthcheck HTTP + ping PostgreSQL (`SELECT 1`) : `200 { status: "ok", db: "up", uptimeSeconds }` ou `503` (US30) |
| — | `GET /metrics` | Métriques Prometheus (`http_requests_total`, `http_request_duration_ms`, `process_uptime_seconds`, `process_resident_memory_bytes`, routes normalisées `:id`, US30) |
| — | `POST /api/events/{id}/registrations` | Inscrit l'utilisateur connecté de façon atomique (`SELECT ... FOR UPDATE`). Refuse l'organisateur propriétaire (`403 FORBIDDEN`), un événement non publié ou commencé (`422 REGISTRATION_CLOSED`) ou un doublon (`409 ALREADY_REGISTERED`) ; si complet, inscrit automatiquement en liste d'attente FIFO (`201 WAITLISTED`, US20) |
| — | `DELETE /api/events/{id}/registrations/me` | Désinscription atomique et idempotente (`204`) avec promotion automatique FIFO du premier inscrit en liste d'attente (`promotedAt`, US21) |
| — | `GET /api/me/registrations` | Liste paginée des inscriptions à venir et passées de l'utilisateur connecté (`page`, `pageSize`, `status`, `timeframe`) |
| — | `GET /api/events/{id}/registrations` | Inscrits d'un événement (`displayName`, `email`, `status`, `position`, `createdAt`), paginés. Rôle `ORGANIZER`, propriétaire : `403` pour un autre organisateur (ou `404` si `DRAFT`), `403` pour un participant. Par défaut `CONFIRMED` et `WAITLISTED` |
| — | `GET /api/events/{id}/registrations/export` | Mêmes règles, export CSV complet (`text/csv`, BOM UTF-8). Cellules commençant par `=`, `+`, `-`, `@`, tabulation ou retour chariot préfixées par `'` (anti-injection de formules) |

Toutes les réponses de succès sont enveloppées dans `{ "data": ... }` (avec `meta` pour les listes), conformément au contrat.

Les erreurs de validation (`422 VALIDATION_FAILED`) portent dans `errors` un code de champ stable : `MIN_LENGTH`, `MAX_LENGTH`, `MIN_VALUE`, `MAX_VALUE`, `INVALID_FORMAT`, `INVALID_TYPE`, `INVALID_VALUE`, `INVALID_RANGE`, `PAST_DATE` ou `UNKNOWN_FIELD`.

### `POST /api/auth/register`

Corps JSON :

```json
{ "email": "ada@example.com", "password": "correct horse battery", "displayName": "Ada" }
```

| Champ | Règle |
|---|---|
| `email` | format email valide, 254 caractères max, normalisé (espaces retirés, minuscules) |
| `password` | 12 caractères minimum, 72 octets maximum (limite de bcrypt), aucune règle de composition |
| `displayName` | 2 à 80 caractères, espaces retirés |

Tout champ inconnu est refusé (`422`, code de champ `UNKNOWN_FIELD`), y compris `role` : le rôle n'est jamais fourni par le client. Tout compte créé est `PARTICIPANT`. Les organisateurs sont créés par un autre chemin (seed, administration).

Réponses :

| Statut | Code | Cas |
|---|---|---|
| `201` | — | Compte créé. Corps : `{ "data": { id, email, displayName, role, createdAt } }`. Le hash n'est jamais renvoyé |
| `422` | `VALIDATION_FAILED` | Corps invalide ou champ inconnu. `errors` liste chaque champ fautif (`field`, `code`, `message`) |
| `409` | `EMAIL_ALREADY_USED` | Un compte existe déjà avec cet email (contrainte d'unicité en base, code Prisma `P2002`) |

Le mot de passe est haché avec bcrypt (12 tours) avant stockage.

### `POST /api/auth/login`

Corps JSON :

```json
{ "email": "ada@example.com", "password": "correct horse battery" }
```

Réponses :

| Statut | Code | Cas |
|---|---|---|
| `200` | — | Corps : `{ "data": { accessToken, tokenType: "Bearer", expiresIn: 3600, user: { id, displayName, role } } }` |
| `422` | `VALIDATION_FAILED` | Corps invalide ou champ inconnu |
| `401` | `INVALID_CREDENTIALS` | Email inconnu ou mot de passe incorrect |

Le jeton est un JWT signé en HS256 avec `JWT_SECRET`, valable 1 heure (`sub` = id de l'utilisateur, `role` = rôle). Le même `401` est renvoyé que l'email existe ou non : pas d'énumération de comptes. Quand l'email est inconnu, un hash factice est tout de même comparé pour que le temps de réponse ne révèle pas non plus l'existence du compte.

### Routes protégées et `GET /api/me`

Une route protégée est montée derrière le middleware `requireAuth(authService)` (`src/modules/auth/auth.middleware.ts`). Il exige l'en-tête `Authorization: Bearer <accessToken>` et vérifie le JWT : algorithme `HS256` uniquement, signature avec `JWT_SECRET`, claims `sub` et `exp` présents, jeton non expiré. Sinon : `401 UNAUTHENTICATED`. Le gestionnaire d'erreurs ajoute l'en-tête `WWW-Authenticate: Bearer` à toute réponse `UNAUTHENTICATED`. L'identité vérifiée (`id`, `role`) est lue dans le handler avec `getAuthUser(res)`.

`GET /api/me` renvoie l'utilisateur connecté, relu en base :

| Statut | Code | Cas |
|---|---|---|
| `200` | — | Corps : `{ "data": { id, email, displayName, role, createdAt } }` |
| `401` | `UNAUTHENTICATED` | En-tête absent ou mal formé, jeton invalide, expiré, ou compte supprimé depuis l'émission du jeton |

Le contrôle de rôle se monte après `requireAuth` : `requireRole(UserRole.ORGANIZER)` renvoie `403 FORBIDDEN` si le rôle signé dans le jeton n'est pas dans la liste. Le rôle est lu dans le jeton, pas en base : un changement de rôle prend effet au prochain login (le jeton vit 1 heure). Dans `app.ts`, le couple `[requireAuth, requireRole(ORGANIZER)]` est partagé sous le nom `organizerOnly`.

Une route publique dont la réponse dépend de l'appelant se monte derrière `identifyCaller(authService)` : un jeton valide fixe l'identité, lue avec `findAuthUser(res)` (`null` pour un appelant anonyme). Un en-tête absent, mal formé, ou un jeton invalide ou expiré laisse l'appelant anonyme, sans `401` : le contrat ne prévoit pas de `401` sur une route publique.

### `GET /api/events/{id}`

Route publique, montée derrière `identifyCaller`. Le jeton est facultatif.

| Événement | Appelant | Réponse |
|---|---|---|
| `PUBLISHED` ou `CANCELLED` | Tous, avec ou sans jeton | `200` |
| `DRAFT` | Son organisateur, avec un jeton valide | `200` |
| `DRAFT` | Anonyme, autre utilisateur, ou jeton invalide ou expiré | `404 NOT_FOUND` (l'existence du brouillon n'est pas révélée) |
| Inexistant ou id non UUID | Tous | `404 NOT_FOUND` |

Un organisateur dont le jeton a expiré reçoit donc `404` sur son propre brouillon : le front doit le reconnecter, pas conclure que l'événement n'existe pas.

### `POST /api/events`

Rôle `ORGANIZER`. Corps JSON :

```json
{
  "title": "TypeScript Workshop",
  "description": "Hands-on session.",
  "category": "WORKSHOP",
  "location": "Hub Central, 12 rue de la République, Lyon",
  "startsAt": "2026-12-10T18:00:00Z",
  "endsAt": "2026-12-10T21:00:00Z",
  "capacity": 30
}
```

| Champ | Règle | Code de champ si invalide |
|---|---|---|
| `title` | 3 à 120 caractères, espaces retirés | `MIN_LENGTH`, `MAX_LENGTH` |
| `description` | 0 à 5000 caractères, facultatif (défaut `""`) | `MAX_LENGTH` |
| `category` | `CONFERENCE`, `WORKSHOP`, `CONCERT` ou `OTHER` | `INVALID_VALUE` |
| `location` | 1 à 200 caractères, espaces retirés | `MIN_LENGTH`, `MAX_LENGTH` |
| `startsAt` | ISO 8601 UTC avec `Z`, dans le futur | `INVALID_FORMAT`, `PAST_DATE` |
| `endsAt` | ISO 8601 UTC avec `Z`, strictement après `startsAt` | `INVALID_FORMAT`, `INVALID_RANGE` |
| `capacity` | entier, `>= 1` (R1), `<= 2147483647` (type `integer` de PostgreSQL) | `INVALID_TYPE`, `MIN_VALUE`, `MAX_VALUE` |

L'événement est toujours créé en `DRAFT` et l'organisateur est celui du jeton. Tout champ inconnu est refusé (`422 UNKNOWN_FIELD`), y compris `status`, `organizerId` et `organizer`.

| Statut | Code | Cas |
|---|---|---|
| `201` | — | Corps : `{ "data": Event }`. Header `Location: /api/events/{id}` |
| `401` | `UNAUTHENTICATED` | Jeton absent ou invalide (vérifié avant le corps), ou compte organisateur supprimé depuis l'émission du jeton |
| `403` | `FORBIDDEN` | Jeton valide mais rôle autre que `ORGANIZER` (vérifié avant le corps) |
| `422` | `VALIDATION_FAILED` | Corps invalide, `errors` liste chaque champ fautif |

`Location` pointe vers `GET /api/events/{id}` (E2), lisible par l'organisateur avec le même jeton.

### `GET /api/me/events`

Rôle `ORGANIZER`. Même pagination (`page`, `pageSize`) et même tri (`sort`) que `GET /api/events`, avec un filtre `status` (une ou plusieurs valeurs parmi `DRAFT`, `PUBLISHED`, `CANCELLED`, séparées par des virgules). Pas de filtre de date implicite : les événements passés sont inclus. Sans `status`, tous les statuts sont renvoyés.

Paramètre inconnu (`from`, `category`… ne sont pas acceptés ici) ou invalide : `400 INVALID_QUERY_PARAM`. Sans jeton : `401`, rôle insuffisant : `403`. Corps de succès : `{ "data": Event[], "meta": { page, pageSize, totalItems, totalPages } }`.

### `PATCH /api/events/{id}`

Rôle `ORGANIZER`, propriétaire de l'événement. Le corps contient tout ou partie des champs modifiables : `title`, `description`, `category`, `location`, `startsAt`, `endsAt`, `capacity`. Un champ absent reste inchangé ; `null` est refusé (`INVALID_TYPE`, pour vider la description envoyer `""`). Les règles de chaque champ sont celles de `POST /api/events`. Tout autre champ est refusé (`422 UNKNOWN_FIELD`), y compris `status` (modifié par la publication et l'annulation) et `organizerId`. Un corps vide `{}` ne modifie rien et renvoie `200` avec l'événement.

```json
{ "title": "TypeScript Workshop (advanced)", "capacity": 40 }
```

Règles qui dépendent de l'événement stocké :

| Règle | Code de champ |
|---|---|
| Un nouveau `startsAt` doit être dans le futur. Renvoyer la valeur stockée est accepté : un événement passé reste modifiable | `startsAt` : `PAST_DATE` |
| Après modification, `endsAt` reste strictement après `startsAt`. L'erreur porte sur `endsAt` s'il est envoyé, sinon sur `startsAt` | `INVALID_RANGE` |

Les contrôles s'enchaînent dans cet ordre, la première erreur l'emporte :

| Statut | Code | Cas |
|---|---|---|
| `401` | `UNAUTHENTICATED` | Jeton absent ou invalide |
| `403` | `FORBIDDEN` | Rôle autre que `ORGANIZER` |
| `422` | `VALIDATION_FAILED` | Champ invalide ou inconnu (règles propres à chaque champ) |
| `404` | `NOT_FOUND` | Événement inexistant, id non UUID, ou `DRAFT` d'un autre organisateur (existence non révélée) |
| `403` | `FORBIDDEN` | Événement `PUBLISHED` ou `CANCELLED` d'un autre organisateur |
| `409` | `EVENT_NOT_EDITABLE` | Événement `CANCELLED` |
| `422` | `VALIDATION_FAILED` | Règles de dates ci-dessus |
| `409` | `CAPACITY_BELOW_CONFIRMED` | `capacity` inférieure au nombre d'inscriptions confirmées (R6) |
| `200` | — | Corps : `{ "data": Event }` avec les valeurs à jour |

Les contrôles de propriété, de statut, de dates et de R6 sont faits sur l'événement relu sous verrou de ligne (`SELECT … FOR UPDATE`), dans la même transaction que l'écriture : son statut et son `confirmedCount` ne peuvent pas changer entre la vérification et la mise à jour. Les inscriptions et désinscriptions prennent le même verrou (`withLockedEvent` dans `registration.repository.ts`) : une inscription et une baisse de capacité simultanées sont donc sérialisées, et R6 ne peut pas être contourné.

### `POST /api/events/{id}/publish`

Rôle `ORGANIZER`, propriétaire de l'événement. Pas de corps. Seule la transition `DRAFT → PUBLISHED` est permise. Les règles de validité sont revérifiées au moment de la publication, car un brouillon a pu vieillir depuis sa création :

| Règle | Code de champ |
|---|---|
| `startsAt` doit être dans le futur | `startsAt` : `PAST_DATE` |
| `location` doit être renseignée | `location` : `MIN_LENGTH` |

Les contrôles s'enchaînent dans cet ordre, la première erreur l'emporte :

| Statut | Code | Cas |
|---|---|---|
| `401` | `UNAUTHENTICATED` | Jeton absent ou invalide |
| `403` | `FORBIDDEN` | Rôle autre que `ORGANIZER` |
| `404` | `NOT_FOUND` | Événement inexistant, id non UUID, ou `DRAFT` d'un autre organisateur (existence non révélée) |
| `403` | `FORBIDDEN` | Événement `PUBLISHED` ou `CANCELLED` d'un autre organisateur |
| `409` | `INVALID_STATE_TRANSITION` | Événement déjà `PUBLISHED` ou `CANCELLED` |
| `422` | `VALIDATION_FAILED` | Règles de validité ci-dessus, toutes listées dans `errors` |
| `200` | | Corps : `{ "data": Event }` avec `status: "PUBLISHED"` |

### `POST /api/events/{id}/cancel`

Rôle `ORGANIZER`, propriétaire de l'événement. Pas de corps. Passe l'événement à `CANCELLED` depuis `DRAFT` ou `PUBLISHED`, y compris s'il est passé.

L'annulation est idempotente : annuler un événement déjà `CANCELLED` renvoie `200` avec le même état, sans rien écrire.

Dans la même transaction que le changement de statut, toutes les inscriptions de l'événement passent à `CANCELLED` et perdent leur position, liste d'attente comprise (R7). La réponse porte donc `confirmedCount: 0`, et toute nouvelle inscription est refusée (`422 REGISTRATION_CLOSED`).

| Statut | Code | Cas |
|---|---|---|
| `401` | `UNAUTHENTICATED` | Jeton absent ou invalide |
| `403` | `FORBIDDEN` | Rôle autre que `ORGANIZER` |
| `404` | `NOT_FOUND` | Événement inexistant, id non UUID, ou `DRAFT` d'un autre organisateur (existence non révélée) |
| `403` | `FORBIDDEN` | Événement `PUBLISHED` ou `CANCELLED` d'un autre organisateur |
| `200` | | Corps : `{ "data": Event }` avec `status: "CANCELLED"` |

La publication et l'annulation lisent l'événement sous le même verrou de ligne que `PATCH` et les inscriptions (`changeStatus` dans `event.repository.ts`) : une inscription ne peut pas se glisser entre l'annulation de l'événement et celle de ses inscriptions.

## Erreurs (RFC 9457)

Toute réponse non 2xx est servie en `application/problem+json` :

```json
{
  "type": "/problems/invalid-query-param",
  "title": "Invalid query parameter",
  "status": 400,
  "detail": "One or more query parameters are invalid.",
  "instance": "/api/events",
  "code": "INVALID_QUERY_PARAM",
  "requestId": "req_…",
  "errors": [{ "field": "pageSize", "code": "MAX_VALUE", "message": "pageSize must be <= 100." }]
}
```

`code`, `requestId` et `errors` sont des membres d'extension. Le front se base sur `code`, jamais sur le message. `requestId` est aussi renvoyé dans le header `X-Request-Id`. Aucune stack trace ni requête SQL n'est exposée.

> Le contrat d'API v0.1 (§5) décrit un autre corps d'erreur (`{ "error": { code, message, status, details, requestId } }`). Le back répond pour l'instant en RFC 9457, comme ci-dessus : à aligner avec le contrat ou à faire acter côté front.

Erreurs applicatives disponibles dans `src/errors/app-error.ts` :

| Classe | Statut | Code |
|---|---|---|
| `NotFoundError` | 404 | `NOT_FOUND` |
| `PayloadTooLargeError` | 413 | `PAYLOAD_TOO_LARGE` |
| `TooManyRequestsError` | 429 | `TOO_MANY_REQUESTS` |
| `InvalidQueryParamError` | 400 | `INVALID_QUERY_PARAM` |
| `ValidationError` | 422 | `VALIDATION_FAILED` |
| `EmailAlreadyUsedError` | 409 | `EMAIL_ALREADY_USED` |
| `InvalidCredentialsError` | 401 | `INVALID_CREDENTIALS` |
| `UnauthenticatedError` | 401 | `UNAUTHENTICATED` |
| `ForbiddenError` | 403 | `FORBIDDEN` |
| `EventNotEditableError` | 409 | `EVENT_NOT_EDITABLE` |
| `CapacityBelowConfirmedError` | 409 | `CAPACITY_BELOW_CONFIRMED` |
| `AlreadyRegisteredError` | 409 | `ALREADY_REGISTERED` |
| `EventFullError` | 409 | `EVENT_FULL` |
| `RegistrationClosedError` | 422 | `REGISTRATION_CLOSED` |

Pour en ajouter une, déclarer son code dans `ErrorCode` puis créer une classe qui étend `AppError` : le gestionnaire d'erreurs la sérialise sans modification.

## Sécurité

Choix et justification : `doc/adr/0002-securite-api.md`. Couvert par `test/security.integration.test.ts`.

| Mesure | Mise en œuvre |
|---|---|
| En-têtes HTTP | `helmet` sur toutes les réponses : HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, CSP `default-src 'none'; frame-ancestors 'none'` (CSP Helmet par défaut sur `/docs` pour Swagger UI). `X-Powered-By` désactivé |
| CORS | Liste blanche `CORS_ORIGIN`, méthodes `GET POST PATCH DELETE`, en-têtes `Authorization`, `Content-Type`, `X-Request-Id` et `Idempotency-Key`, pas de credentials (jeton Bearer, pas de cookie). Expose `X-Request-Id`, `Location`, `Retry-After`, `RateLimit*` |
| Rate limiting | `express-rate-limit` par IP sur `POST /auth/login` (seuls les échecs `401` restent comptés : une rafale de connexions valides ne bloque pas l'IP) et `POST /auth/register`, et par utilisateur authentifié sur les mutations sensibles (`registrations`, `me/organizer-role`, mutations `events` — US24) : `429 TOO_MANY_REQUESTS` en Problem Details, avec `Retry-After` et `RateLimit-Policy`. Compteurs en mémoire, par instance |
| Taille des corps | `express.json({ limit: "64kb" })` : au-delà, `413 PAYLOAD_TOO_LARGE` |
| Validation | Corps : schémas Zod stricts (champ inconnu refusé). Query : `400 INVALID_QUERY_PARAM`. Paramètre `{id}` non UUID : `404 NOT_FOUND`, sans requête en base |
| SQL | Prisma uniquement ; `$queryRaw` toujours en template taggé (paramètres liés), recherche `ILIKE` échappée |
| Contrôle d'accès | `requireAuth` (401) → `requireRole` (403) → propriété vérifiée dans le service (403, ou 404 pour un `DRAFT` d'autrui). Les routes « me » n'acceptent jamais d'identifiant d'utilisateur |
| Erreurs | RFC 9457, sans stack ni SQL ; les 5xx sont journalisées côté serveur avec le `requestId` |

## Base de données

Tables `users`, `events`, `registrations` (migration `prisma/migrations/*_init`). Pas de table `venues` : le contrat v0.1 (décision n° 1) a remplacé la ressource Venue par le champ texte `events.location`.

Contraintes `CHECK` ajoutées à la main dans la migration (non exprimables dans `schema.prisma`) : `capacity >= 1`, `ends_at > starts_at`, `position` renseignée uniquement en liste d'attente.

`users.email` est unique : c'est cette contrainte, et non une lecture préalable, qui garantit qu'un email n'est inscrit qu'une fois, même sous requêtes simultanées.

## Seed

6 utilisateurs (2 organisateurs, 4 participants), 13 événements (publiés, brouillons, annulé, passé, un complet avec liste d'attente) et 11 inscriptions. Les dates sont relatives au moment du seed.

Tous les comptes seedés (`grace@example.com`, `alan@example.com` en `ORGANIZER` ; `ada@example.com`, `katherine@example.com`, `margaret@example.com`, `hedy@example.com` en `PARTICIPANT`) partagent en développement le mot de passe **`correct horse battery`** (haché avec bcrypt, coût 12).
