# Rapport de campagne de performance — EventHub (Grafana k6)

**Date** : 18/12/2026 · **Branche** : `feature/k6-performance-tests` (base `develop` `bf67fa9`) · **Outil** : k6 v2.4.0 (image `grafana/k6:2.4.0`) · **Scripts** : [`k6/`](../k6/README.md) · **Résumés de fin de test** : [`k6/results/`](../k6/results/)

Rapport construit sur la démarche « Du SLO au seuil k6 » (capsule *Campagnes de tests et Grafana k6*, diapo 6) : chaque objectif est traduit en seuil k6, puis confronté à la mesure. Il se termine par la rubrique « Rapport et décision » du plan de campagne (diapo 5) : résultats, analyse, recommandations et décision.

**Question de la campagne** : EventHub tient-il ses objectifs avec le trafic habituel, quand on le dépasse progressivement, et pendant un pic de connexions ? Où sont ses limites ?

**Décision proposée** : **no-go en l'état** pour une ouverture des inscriptions avec un pic de connexions, à cause du blocage de l'IP par le rate limiting du login. **Go sous conditions** : correctif du rate limiting mergé (fait et vérifié sur `fix/login-rate-limit-lockout`), et pic attendu, chiffré avec le métier, sous la capacité mesurée du login (16 connexions/s par instance). Les chiffres de capacité restent à confirmer par une nouvelle campagne sur un build de production. Détail en section 5.

---

## 1. SLI, SLO, SLA

| Notion | Définition | Pour EventHub |
|---|---|---|
| **SLI** | Indicateur mesuré | Latence p95 par route (`http_req_duration{endpoint:…}`), taux d'erreur (`http_req_failed`), taux de vérifications fonctionnelles réussies (`checks`) |
| **SLO** | Objectif interne sur un SLI | Tableau ci-dessous. Hypothèses de travail posées **avant** les mesures, à valider avec le métier |
| **SLA** | Engagement contractuel, avec conséquences | Aucun : projet de formation, sans client externe |

## 2. Du SLO au seuil k6, et résultat

| Objectif d'EventHub (hypothèse) | Seuil k6 | Load (nominal) | Stress (paliers x1 à x8) | Spike (20 connexions/s) | Breakpoint (capacité sous SLO) |
|---|---|---|---|---|---|
| 95 % des lectures du catalogue en moins de 300 ms | `http_req_duration{endpoint:events_list}` et `{endpoint:event_detail}` : `p(95)<300` | ✓ 4,2 ms et 2,3 ms | ✓ jusqu'à x8 (4,6 ms) | ✓ 4,8 ms | 900 it/s (≈ 1 800 req/s) |
| 95 % des lectures authentifiées en moins de 300 ms | `http_req_duration{endpoint:me}` et `{endpoint:my_registrations}` : `p(95)<300` | ✓ 1,4 ms et 2,2 ms | non mesuré par palier | non mesuré par palier | non mesuré |
| 95 % des connexions en moins de 800 ms | `http_req_duration{endpoint:login}` : `p(95)<800` | ✓ 232 ms | ✓ jusqu'à x8 (239 ms) | latence ✓ (2 ms), mais refus : voir ligne erreurs | 16 à 18 connexions/s |
| 95 % des pages en moins de 1 s | `http_req_duration{endpoint:page_catalogue}` et `{endpoint:page_event}` : `p(95)<1000` | ✓ 33 ms et 80 ms | ✓ jusqu'à x4 (113 ms), **✗ dès x6 (7,1 s)** | ✓ 129 ms | 25 it/s (50 pages/s), front en mode dev |
| Moins de 1 % de requêtes en erreur | `http_req_failed` : `rate<0.01` | ✓ 0 % | ✓ 0 % | **✗ login 97,5 % pendant le pic, 100 % après** (`429`) | rupture du login à 20/s (`429`) ; aucune erreur sur le catalogue ni les pages |
| 99 % des vérifications fonctionnelles réussies | `checks` : `rate>0.99` | ✓ 100 % | ✓ 100 % | **✗ 86,2 %** | — |

**En bref**

- **Trafic habituel** : tous les SLO sont tenus (load test, 0 erreur).
- **Dépassement progressif** : l'API reste stable jusqu'à 8 fois le nominal. Les pages du front cèdent à 6 fois le nominal, mais le front tournait en mode développement.
- **Pic de connexions** : non absorbé, et **pas de récupération**. Le rate limiting du login bloque l'IP pendant 15 min dès que plus de 10 connexions sont en cours en même temps (constat n° 2). Corrigé sur `fix/login-rate-limit-lockout` : plus aucun refus après le pic (section 5.2).
- **Limites** : connexion 16 à 18/s (bcrypt sur 4 threads), pages 50/s (front en mode dev), catalogue environ 1 800 requêtes/s (base presque vide).

**Pourquoi le p95 et pas la moyenne ?** Sur l'ensemble du stress test (77 281 requêtes), la médiane est de 2,3 ms et la moyenne de 860 ms, mais le p95 atteint 7,2 s. Aucun de ces chiffres globaux ne dit qui attend. Les seuils par route et par palier le disent : les 5 % de requêtes au-delà de 7,2 s sont toutes des pages, servies pendant la saturation du front (paliers x6 et x8). Aucune requête des autres flux ne dépasse 1,1 s. Le p95 révèle la queue de distribution que la moyenne dilue. Et le p95 ne suffit pas seul : pendant le pic de connexions, il tombe à 2 ms parce que 97,5 % des connexions sont refusées instantanément (section 3.4). D'où un seuil sur `http_req_failed` en plus de chaque seuil de latence.

---

## 3. Résultats par test

Chaque test pose ses seuils **par palier** (tag `stage`) : les valeurs ci-dessous sont celles du palier, pas une moyenne sur tout le test.

### 3.1 Smoke : les scripts et l'API fonctionnent

2 VUs pendant 30 s, tous les parcours : 325 requêtes, 0 % d'erreur, 100 % des 644 vérifications réussies, tous les seuils tenus. Login p95 = 232 ms, lectures API p95 ≤ 11 ms, pages p95 ≤ 71 ms.

### 3.2 Load : trafic habituel

Trafic nominal (hypothèse) : catalogue 10 it/s, pages 5 it/s, connexions 1/s, soit environ 30 requêtes/s. Montée de 1 min puis palier de 5 min, modèle ouvert.

| Route | p95 mesuré | Seuil | |
|---|---|---|---|
| `GET /api/events` | 4,2 ms | 300 ms | ✓ |
| `GET /api/events/{id}` | 2,3 ms | 300 ms | ✓ |
| `POST /api/auth/login` | 232 ms | 800 ms | ✓ |
| `GET /api/me` | 1,4 ms | 300 ms | ✓ |
| `GET /api/me/registrations` | 2,2 ms | 300 ms | ✓ |
| Page `/events` | 33 ms | 1 000 ms | ✓ |
| Page `/events/{id}` | 80 ms | 1 000 ms | ✓ |

10 891 requêtes, **0 % d'erreur**, 100 % des 21 776 vérifications réussies, 0 itération abandonnée : **tous les SLO sont tenus**. Côté système testé : back à 23 % de CPU en moyenne (43 % au maximum), PostgreSQL à 2 %, front Next.js déjà à 127 % en moyenne pour 10 pages/s.

### 3.3 Stress : dépassement progressif de la charge habituelle

Les trois flux nominaux, multipliés palier après palier (30 s de montée, 1 min 30 de palier), en même temps.

| Palier | x1 | x2 | x4 | x6 | x8 |
|---|---|---|---|---|---|
| Débit visé (catalogue / pages / connexions, it/s) | 10 / 5 / 1 | 20 / 10 / 2 | 40 / 20 / 4 | 60 / 30 / 6 | 80 / 40 / 8 |
| Catalogue API p95 (seuil 300 ms) | 3,5 ms ✓ | 3,4 ms ✓ | 3,6 ms ✓ | 3,7 ms ✓ | 4,6 ms ✓ |
| Login p95 (seuil 800 ms) | 226 ms ✓ | 228 ms ✓ | 231 ms ✓ | 233 ms ✓ | 239 ms ✓ |
| Pages p95 (seuil 1 000 ms) | 68 ms ✓ | 66 ms ✓ | 113 ms ✓ | **7,1 s ✗** | **8,3 s ✗** |
| Erreurs (tous flux) | 0 % | 0 % | 0 % | 0 % | 0 % |
| CPU max back / front | 32 % / 167 % | 53 % / 200 % | 106 % / 248 % | 152 % / 248 % | 210 % / 265 % |

- **Premier palier qui cède : x6, et uniquement sur les pages.** Entre x4 et x6, le p95 des pages passe de 113 ms à 7,1 s : le serveur Next.js (mode dev) plafonne vers 250 % de CPU, la file s'allonge, 300 VUs sont occupés (plafond atteint) et 2 939 itérations ne sont pas lancées. Aucune erreur HTTP : les pages finissent par arriver, mais en 7 à 8 s.
- **Le back n'est pas affecté par la saturation du front** : catalogue et login restent stables jusqu'à x8 (77 281 requêtes, 0 erreur). Le CPU du back monte avec les connexions (bcrypt) mais reste loin de sa limite à 8 connexions/s.
- Les vérifications fonctionnelles restent à 100 % : sous charge, EventHub ralentit mais ne renvoie pas de réponse fausse.

### 3.4 Spike : pic de connexions

Hypothèse : l'ouverture des inscriptions provoque une vague de connexions. Connexions à 1/s pendant 1 min, montée à **20/s en 10 s**, palier de 1 min, retour à 1/s pendant 2 min. Catalogue et pages restent au nominal pendant tout le test.

| Phase | Avant le pic (1/s) | Pic (20/s) | Récupération (1/s) |
|---|---|---|---|
| Login p95 | 242 ms ✓ | 2 ms | 2,4 ms |
| Login en erreur (seuil 1 %) | 0 % ✓ | **97,5 % ✗** (`429`) | **100 % ✗** (`429`) |
| Catalogue API p95 / erreurs | 4,3 ms / 0 % ✓ | 4,8 ms / 0 % ✓ | 4,5 ms / 0 % ✓ |
| Pages p95 / erreurs | 115 ms / 0 % ✓ | 129 ms / 0 % ✓ | 128 ms / 0 % ✓ |

- **Le pic n'est pas absorbé** : pendant la montée, les connexions dépassent la capacité de bcrypt (16 à 18/s, voir 3.5), la file s'allonge, et le rate limiter du login répond `429` dès 09:47:08. Dernier login accepté : 09:47:09.
- **Pas de récupération** : revenu à 1 connexion/s, **100 % des connexions sont refusées** pendant les 2 min de la phase de récupération. D'après les journaux du back, 1 396 connexions ont reçu un `429` entre 09:47 et 09:50. Lors du breakpoint login, l'IP n'a pu se reconnecter que 14 min après le premier `429` (09:13:28 → 09:27:12).
- **Les visiteurs ne voient rien** : catalogue et pages gardent leur latence. bcrypt tourne hors de la boucle d'événements de Node.js, et le refus `429` ne coûte presque rien.
- **Piège de lecture** : pendant le pic, le p95 du login *baisse* à 2 ms, parce qu'un refus `429` est instantané. Une latence seule ferait croire à un succès : c'est le seuil sur `http_req_failed` qui révèle l'échec.

### 3.5 Breakpoint : limites de chaque flux

Débit croissant par marches de 30 s (5 s de montée, 25 s de palier), un flux à la fois.

#### Connexion (`BREAKPOINT_TARGET=login`, pas de 2 connexions/s)

| Palier (connexions/s) | 2 | 4 à 14 | 16 | 18 | 20 |
|---|---|---|---|---|---|
| Login p95 | 253 ms | 224 à 226 ms | 226 ms | **287 ms** | 227 ms (palier interrompu après quelques secondes) |
| Erreurs | 0 % | 0 % | 0 % | 0 % | **60 %** (`429`), arrêt du test |

- **Capacité sous SLO : 16 à 18 connexions/s.** La latence reste plate (le coût de bcrypt) jusqu'à 16/s, commence à monter à 18/s.
- **CPU du back plafonné à 406 %**, soit 4 cœurs pleins sur les 12 disponibles. Explication déduite, cohérente avec la mesure : `bcrypt.compare` (coût 12, environ 220 ms) s'exécute dans le pool de threads de libuv, limité à 4 threads par défaut (`UV_THREADPOOL_SIZE` n'est pas défini dans le conteneur). Capacité théorique : 4 / 0,22 s ≈ 18 connexions/s, ce qui correspond à la rupture observée.
- **La rupture n'est pas un timeout mais des `429`** répondus en moins de 1 ms par le rate limiter du login (voir constat n° 2).

#### Pages du front (`BREAKPOINT_TARGET=pages`, pas de 5 it/s, 2 pages par itération)

| Palier (it/s) | 5 à 20 | 25 | 30 | 35 | 40 | 45 |
|---|---|---|---|---|---|---|
| p95 | 37 à 47 ms | 66 ms | **2,07 s** | 5,52 s | 7,96 s | 8,04 s |
| Erreurs | 0 % | 0 % | 0 % | 0 % | 0 % | 0 % |

- **Capacité sous SLO : 25 it/s, soit 50 pages/s.** À 30 it/s, le p95 passe de 66 ms à 2 s : la file d'attente s'installe d'un coup.
- **Saturation à 40 it/s** : 400 VUs occupés (plafond `maxVUs`), 1 029 itérations non lancées, arrêt du test. Aucune erreur HTTP : le front répond toujours, mais en 8 s.
- **Goulot : le serveur Next.js en mode développement** (CPU du conteneur `front` jusqu'à 266 %, back à moins de 1 % : la fiche événement est servie depuis le cache de données de Next, `revalidate: 300`).

#### Catalogue API (`BREAKPOINT_TARGET=catalogue`, pas de 50 it/s, 2 requêtes par itération)

| Palier (it/s) | 50 à 500 | 550 à 800 | 850 | 900 | 950 |
|---|---|---|---|---|---|
| p95 | 2,0 à 4,7 ms | 4,1 à 7,0 ms | 13,9 ms | **86,5 ms** | **673 ms** ✗ |
| Médiane | 1,3 à 2,4 ms | 1,4 à 1,7 ms | 2,0 ms | 16,5 ms | 294 ms |
| Erreurs | 0 % | 0 % | 0 % | 0 % | 0 % |

- **Capacité sous SLO : 900 it/s, soit environ 1 800 requêtes/s**, 90 fois le nominal supposé. À 950 it/s, la médiane passe de 16 ms à 294 ms : la file s'installe. k6 ne peut plus lancer les itérations prévues (924 VUs occupés, 1 042 itérations non lancées) et arrête le test.
- 557 750 requêtes, **0 erreur**, 100 % des vérifications réussies.
- **Goulot (déduit)** : le back plafonne vers 100 à 114 % de CPU, soit un cœur. C'est le thread unique de la boucle d'événements de Node.js : Express, sérialisation JSON, journal d'une ligne par requête. PostgreSQL monte à 98 %. Le générateur k6 reste à 208 % sur 1 200 % disponibles, ce n'est donc pas lui que l'on mesure.
- **Chiffre très optimiste** : 9 événements en base, caches et index toujours chauds. À refaire avec un volume réaliste avant d'en tirer une capacité.
- Un premier passage, plafonné à 500 it/s, avait été arrêté à 400 it/s par 73 itérations non lancées : k6 créait des VUs à la volée, un artefact du générateur et non une saturation. Corrigé en préallouant 200 VUs, puis relancé avec un plafond de 1 000 it/s.

---

## 4. Constats

Chaque constat précise ce qui est **mesuré**, **vérifié** (dans le code) ou **déduit**. Les pistes sont des hypothèses à décider en équipe puis à valider par une nouvelle campagne, en changeant un seul facteur à la fois.

**1. Le trafic habituel passe avec une large marge côté API (mesuré).** Tous les SLO sont tenus au nominal. Le catalogue ne se dégrade pas avant 900 it/s (environ 1 800 requêtes/s, avec 9 événements en base), et le login tient jusqu'à 16 connexions/s, soit 16 fois le nominal supposé. Aucune erreur 5xx et aucune réponse fausse sur toute la campagne (vérifications à 100 % hors refus `429`).

**2. Un pic de connexions bloque toutes les connexions de l'IP pendant 15 min (mesuré et vérifié).** C'est le constat principal de la campagne.
- *Vérifié dans le code d'`express-rate-limit` 8.7.5* (`back/node_modules/express-rate-limit/dist/index.mjs`) : avec `skipSuccessfulRequests`, une connexion incrémente le compteur de l'IP **dès son arrivée**, et ne le décrémente qu'une fois terminée avec un statut < 400. Les connexions en cours comptent donc, même valides. Au-delà de 10 en cours (`AUTH_RATE_LIMIT_MAX`), la suivante reçoit un `429`. Ce `429` (statut ≥ 400) n'est jamais décrémenté : il reste compté jusqu'à la fin de la fenêtre de 15 min, et chaque nouvel essai ajoute un `429`.
- *Mesuré* : dès que les connexions dépassent la capacité de bcrypt, plus de 10 attendent en même temps. L'IP est alors bloquée en une seconde, puis pendant toute la fenêtre (14 min observées), même revenue à 1 connexion/s.
- *Écart avec l'intention* : l'ADR 0002 prévoit un rate limiting « échecs seulement ». Sous concurrence, des connexions valides sont aussi comptées.
- *Impact réel (déduit)* : k6 n'a qu'une IP, ce qui amplifie l'effet. Mais tous les utilisateurs derrière la même IP publique (réseau d'école, d'entreprise, NAT d'opérateur mobile) seraient bloqués 15 min au moment exact d'une ouverture d'inscriptions. Si `TRUST_PROXY` est mal réglé derrière un proxy, tous les clients partagent le même compteur (ADR 0002) : le blocage toucherait alors **tout le monde**.
- *Pistes* : clé de limitation par compte (email) et par IP plutôt que par IP seule (`keyGenerator`) ; seuil revu pour les connexions valides ; ne compter que les réponses en échec, une fois terminées. À arbitrer avec la sécurité, car ce limiteur protège contre la force brute.
- *Correctif retenu* : ne garder comptées que les réponses `401` (mauvais identifiants). Les connexions valides et les `429` sont libérés à la fin de la requête ; la protection contre la force brute est inchangée. Branche `fix/login-rate-limit-lockout`, vérifiée par un test d'intégration et par le spike rejoué (section 5.2).

**3. La connexion plafonne à 16-18 par seconde et par instance (mesuré, cause déduite).** bcrypt (coût 12) occupe les 4 threads de libuv : CPU du back plafonné à 406 % alors que la VM en offre 1 200 %. *Pistes* : augmenter `UV_THREADPOOL_SIZE`, ou ajouter des instances du back (les compteurs du rate limiting sont alors à partager, ADR 0002). Ne pas baisser le coût de bcrypt, qui est un choix de sécurité.

**4. Les pages du front cèdent les premières, à 6 fois le nominal (mesuré).** p95 de 113 ms à x4, puis 7,1 s à x6. Le serveur Next.js plafonne vers 250 % de CPU, mais il tourne **en mode développement** : ce chiffre ne dit rien d'un `next build`. *Piste* : refaire le breakpoint pages sur un build de production avant toute conclusion.

**5. Les flux sont bien isolés (mesuré).** La saturation du front n'a pas touché l'API, et le pic de connexions n'a pas touché le catalogue ni les pages.

## 5. Recommandations et décision

### 5.1 Recommandations priorisées

P1 conditionne la décision, P2 conditionne une conclusion sur la capacité, P3 améliore la campagne suivante.

| | Recommandation | Constat | Porteur | Critère de validation | État |
|---|---|---|---|---|---|
| **P1** | Merger le correctif du rate limiting du login : seuls les `401` restent comptés | n° 2 | Back | Test d'intégration, et spike rejoué sans refus après le pic | Fait sur `fix/login-rate-limit-lockout`, vérifié en local (5.2), PR à ouvrir |
| **P1** | Chiffrer avec le métier le trafic nominal, le pic attendu à l'ouverture des inscriptions, et valider les SLO | tous | Équipe et métier | Débits nominaux et pic écrits dans le plan de campagne, à la place des hypothèses de `k6/README.md` | À faire |
| **P2** | Refaire le stress et le breakpoint pages sur un build de production du front (`next build` puis `next start`) | n° 4 | Front | p95 des pages sous 1 s au pic attendu | À faire |
| **P2** | Refaire le breakpoint catalogue avec un volume de données réaliste (milliers d'événements, inscriptions) | n° 1 | Back | p95 sous 300 ms au pic attendu | À faire |
| **P2** | Si le pic attendu dépasse 16 connexions/s : augmenter `UV_THREADPOOL_SIZE` ou ajouter des instances du back (compteurs du rate limiting alors à partager, ADR 0002) | n° 3 | Back | Breakpoint login au-dessus du pic attendu, coût de bcrypt inchangé | Selon le pic chiffré |
| **P3** | Ajouter le smoke k6 en CI, bloquant sur chaque pull request | — | Équipe | Étape CI verte sur une PR | À faire |
| **P3** | Créer un jeu de comptes de test dédiés pour mesurer l'inscription à un événement sous charge | hors périmètre | Back | Parcours d'inscription ajouté au load test | À faire |
| **P3** | Une fois P1 mergé, retirer de `k6/README.md` l'attente de 15 min entre les tests | n° 2 | Équipe | — | Après P1 |

**Nouvelle campagne** : une fois les P1 et P2 traités, rejouer load, stress, spike et breakpoints en préproduction, avec le générateur k6 sur une autre machine que le système testé.

### 5.2 Vérification du correctif P1 : spike rejoué

Même jour, même machine, mêmes scripts. Le back tourne avec le correctif (`fix/login-rate-limit-lockout`, base `develop` `21e77fe`). Résumé : [`k6/results/spike-20261218T101543Z.json`](../k6/results/spike-20261218T101543Z.json).

| Login | Avant le pic (1/s) | Pic (20/s) | Récupération (1/s) |
|---|---|---|---|
| Erreurs, avant correctif | 0 % | 97,5 % (`429`) | **100 %** (`429`) |
| Erreurs, après correctif | 0 % ✓ | **10,4 %** ✗ (125 sur 1 200, `429`) | **0 %** ✓ (0 sur 121) |
| p95, avant correctif | 242 ms | 2 ms (refus instantanés) | 2,4 ms (refus instantanés) |
| p95, après correctif | 238 ms ✓ | 560 ms ✓ | 241 ms ✓ |

- **Le blocage a disparu** : d'après les journaux du back, les 127 `429` du test tombent tous pendant le pic (10:17:05 à 10:18:05). Aucun refus ensuite, et la latence revient à son niveau d'avant le pic. Avant le correctif, 1 396 `429` en 3 min, et l'IP restait bloquée.
- **Reste pendant le pic 10 % de refus passagers** : 20 connexions/s dépassent la capacité de bcrypt (16 à 18/s, constat n° 3). Plus de 10 connexions attendent alors en même temps depuis l'unique IP de k6, et les suivantes reçoivent un `429` jusqu'à ce que la file se vide. Des utilisateurs aux IP distinctes ne le verraient pas. Derrière une IP partagée, ils recevraient un `429` passager avec un `Retry-After` surestimé (ADR 0002 révisée).
- Catalogue et pages : inchangés (p95 ≤ 5,5 ms et ≤ 121 ms, 0 % d'erreur sur les trois phases).

### 5.3 Décision proposée (à valider en équipe)

| Question de la campagne | Constat | Décision |
|---|---|---|
| Le trafic habituel passe-t-il ? | Tous les SLO tenus, large marge côté API | **Go** |
| Et en dépassement progressif ? | API stable jusqu'à x8 ; pages hors SLO dès x6, front en mode dev | **Go pour l'API**. Pages : pas de conclusion avant le build de production (P2) |
| Et pendant un pic de connexions ? | Sur `develop` : IP bloquée 15 min. Avec le correctif : récupération immédiate, 10 % de refus passagers au-delà de la capacité de bcrypt | **No-go en l'état**. **Go** une fois le correctif P1 mergé, si le pic attendu reste sous 16 connexions/s par instance |
| Où sont les limites ? | Login 16 à 18/s, pages 50/s (mode dev), catalogue environ 1 800 req/s (base minuscule) | Chiffres de comparaison, pas de capacité de production : **nouvelle campagne** en préproduction avant toute décision de capacité |

## 6. Conditions de mesure et limites

Un résultat ne vaut que par son contexte : ces chiffres comparent des versions entre elles sur le même poste, ils ne prédisent pas la production.

| Paramètre | Valeur | Conséquence |
|---|---|---|
| Machine | Apple M2 Pro, 12 cœurs, 32 Go ; Docker Desktop (VM de 12 CPU, 7,7 Gio) | Générateur et système testé **sur la même machine** : ils se partagent le CPU. Le CPU du conteneur k6 est resté loin de la saturation (relevés `docker stats` toutes les 3 s) |
| Back | Node.js 24.24.0, Express 5, `tsx watch` (mode dev), une instance, journal JSON d'une ligne par requête | Pas de build de production ni de répartition de charge |
| Base | PostgreSQL 18.7, données du seed (9 événements publiés, 6 comptes) | Volume minuscule : index et caches toujours chauds, catalogue très optimiste |
| Front | Next.js 16 en **mode développement** (`target: dev`) | Rendu non représentatif d'un `next build` + `next start` |
| Trafic | Une seule IP source (conteneur k6) | Déclenche le rate limiting par IP plus tôt qu'un public réel aux IP distinctes |
| Isolation | Storybook et Prism tournaient pendant les tests (CPU < 4 %) | Bruit négligeable |
| Hors périmètre | Inscription à un événement (`POST /api/events/{id}/registrations`) | Limitée à 30 mutations par utilisateur et par minute, et 6 comptes seulement : il faut d'abord un jeu de comptes de test dédié |

## 7. Reproduire

```bash
docker compose --profile mock --profile front up -d --build
docker compose exec back npm run db:seed
cd k6 && export USER_PASSWORD='<mot de passe du seed>'
./run.sh smoke && ./run.sh load && ./run.sh stress
BREAKPOINT_TARGET=catalogue ./run.sh breakpoint
BREAKPOINT_TARGET=pages ./run.sh breakpoint
./run.sh spike                                   # puis 15 min d'attente (rate limiting du login)
BREAKPOINT_TARGET=login ./run.sh breakpoint
```

Seuils, paliers et débits nominaux : [`k6/README.md`](../k6/README.md). Les résumés de fin de test de cette campagne sont dans [`k6/results/`](../k6/results/).
