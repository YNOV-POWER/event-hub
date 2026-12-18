# 2. Sécurité de l'API et stockage du jeton côté front

Date : 2026-12-04
Statut : Accepté (révisé le 2026-12-18 : comptage du rate limiting du login)

## Contexte

EventHub expose une API publique (catalogue) et des routes protégées (création d'événements, inscriptions). Les tickets SCRUM-52 (BE, US17 « Sécurité de base côté API ») et SCRUM-53 (FE) demandent un socle commun : validation des entrées, requêtes paramétrées, contrôle d'accès par objet (IDOR), en-têtes de sécurité, CORS restrictif, aucun secret dans le dépôt et aucune fuite technique dans les erreurs. L'authentification par jeton Bearer est déjà actée dans le contrat d'API (décision n° 2) : il faut fixer ses paramètres et décider où le front conserve le jeton.

## Décision

- **Authentification** : JWT HS256 signé avec `JWT_SECRET`, transmis dans `Authorization: Bearer`, valable 1 heure. L'algorithme est figé à la vérification, les claims `sub` (UUID) et `exp` sont obligatoires. Pas de refresh token au MVP. Mots de passe hachés avec bcrypt (coût 12) ; un hash factice est comparé quand l'email est inconnu, pour que la réponse `401 INVALID_CREDENTIALS` ne révèle pas l'existence d'un compte, ni par son contenu ni par son temps de réponse.
- **Stockage du jeton côté front** : en mémoire uniquement (state React). Ni `localStorage`, ni `sessionStorage`, ni cookie. L'utilisateur doit se reconnecter après un rechargement de page. Aucun changement du contrat d'API. Alternatives écartées : cookie `HttpOnly` (contrat à changer, et protection CSRF à ajouter) et Web Storage (jeton lisible par tout script injecté en cas de XSS).
- **Autorisation** : chaque route protégée enchaîne `requireAuth` (`401 UNAUTHENTICATED`), `requireRole` (`403 FORBIDDEN`), puis le service vérifie la propriété de l'objet (`403`, ou `404` pour le `DRAFT` d'un autre organisateur, dont l'existence n'est pas révélée). Les routes « me » ne prennent jamais d'identifiant d'utilisateur en paramètre. Des tests d'intégration IDOR couvrent les événements et les inscriptions.
- **Durcissement HTTP** :
  - `helmet` sur toutes les réponses : HSTS, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, CSP `default-src 'none'`. Swagger UI (`/docs`) garde la CSP par défaut de Helmet et n'est pas servi quand `NODE_ENV=production`.
  - CORS limité à la liste blanche `CORS_ORIGIN` (origines exactes, séparées par des virgules), sans credentials. Si la liste est vide, aucun en-tête CORS n'est envoyé.
  - Rate limiting par IP sur `POST /auth/login` (seuls les échecs `401` restent comptés) et `POST /auth/register` : 10 requêtes par 15 minutes par défaut (`AUTH_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_MS`), puis `429 TOO_MANY_REQUESTS` avec `Retry-After`. `TRUST_PROXY` indique le nombre de proxies devant l'API.
  - Corps JSON limité à 64 Ko (`413 PAYLOAD_TOO_LARGE`), schémas Zod stricts (champ inconnu refusé), paramètre `{id}` non UUID rejeté en `404` sans requête en base.
- **Données** : accès par Prisma uniquement, donc requêtes paramétrées. `$queryRaw` n'est utilisé qu'en template taggé ; les jokers de la recherche `ILIKE` sont échappés.
- **Erreurs** : format RFC 9457, sans stack trace ni SQL. Les erreurs 5xx sont journalisées côté serveur avec le `requestId`, également renvoyé au client.
- **Secrets** : uniquement par variables d'environnement, validées au démarrage. `JWT_SECRET` fait au moins 32 caractères et n'a pas de valeur par défaut dans `compose.yaml` : chaque développeur la définit dans un `.env` ignoré par Git (modèle `.env.example`).

## Conséquences

- **Positif** : le jeton n'est jamais persisté dans le navigateur, ce qui limite l'impact d'une XSS. Le contrat d'API ne change pas. Les attaques courantes (force brute sur le login, IDOR, injection SQL, clickjacking, appels cross-origin non prévus) sont bloquées et couvertes par des tests automatisés.
- **Négatif** : l'utilisateur est déconnecté à chaque rechargement de page ou nouvel onglet. Un jeton ne peut pas être révoqué avant son expiration, et le rôle qu'il porte reste figé jusqu'à une heure après un changement. Les compteurs du rate limiting sont en mémoire : ils sont remis à zéro à chaque redémarrage et ne sont pas partagés entre plusieurs instances. Derrière un proxy, `TRUST_PROXY` doit être correctement réglé, sinon tous les clients partagent le même compteur. Sur le login, une connexion compte dès son arrivée et n'est libérée qu'à sa réponse, si ce n'est pas un `401` : au-delà de 10 connexions simultanées depuis une même IP, les suivantes reçoivent un `429` passager, avec un `Retry-After` qui annonce la fin de la fenêtre alors que le client peut réessayer dès la fin des connexions en cours. Révision du 2026-12-18 : avant, avec `skipSuccessfulRequests` seul, ces `429` restaient comptés jusqu'à la fin de la fenêtre et un pic de connexions bloquait l'IP pendant 15 minutes (campagne k6, `doc/2026-12-18_k6-performance-report.md`). Enfin, `docker compose` échoue tant que `JWT_SECRET` n'est pas défini.
