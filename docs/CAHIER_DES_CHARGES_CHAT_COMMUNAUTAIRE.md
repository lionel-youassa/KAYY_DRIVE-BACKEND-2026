# Cahier des charges — Module « Communauté Kayy »

**Version :** 1.0  
**Date :** 7 décembre 2026  
**Statut :** proposition à valider  
**Produit :** KayyDrive — application de navigation et de sécurité routière au Cameroun  
**Périmètre :** chat communautaire contextualisé, intégré à la carte, aux incidents et à la navigation

---

## 1. Résumé exécutif

KayyDrive possède déjà un assistant conversationnel IA, mais pas de véritable espace communautaire. Le module **Communauté Kayy** doit permettre aux usagers de s'entraider autour d'un incident, d'un quartier ou d'un trajet, sans créer un réseau social généraliste difficile à modérer.

La recommandation centrale est un **chat contextuel et éphémère** :

- une conversation rattachée à un **incident** ;
- des salons de **zone** (Douala, Yaoundé, quartier) ;
- un canal d'**entraide routière** ;
- plus tard, des **convois** et des messages privés consentis.

Le module ne remplace pas l'assistant IA. Les deux entrées sont visuellement et fonctionnellement distinctes : l'assistant répond aux questions de navigation ; la communauté relie des personnes dans un contexte routier précis.

Le MVP doit rester volontairement restreint : **pas de chat mondial libre, pas de messages privés, pas de groupes publics créés par les utilisateurs, pas de vocal ni de partage de position en temps réel**. Cette restriction est la condition d'une modération tenable et d'une intégration crédible à la promesse de sécurité routière de KayyDrive.

---

## 2. Contexte

### 2.1 Ce qui existe déjà

- Application Flutter avec carte, itinéraires, guidage vocal, incidents, trafic, récompenses, notifications et profil.
- Assistant IA accessible via `FloatingChatButton` et l'écran `ChatPage` ; il interroge le service IA `/chat`.
- Backend NestJS avec Prisma/PostgreSQL, Socket.IO déjà présent pour les notifications, BullMQ, Redis, stockage S3/MinIO et authentification JWT.
- Aucun modèle ni endpoint de chat communautaire côté backend.
- Aucun espace social entre utilisateurs dans l'application.

### 2.2 Constat

Les incidents et les alertes sont aujourd'hui surtout descendants : KayyDrive informe, mais les usagers ne peuvent pas confirmer un contexte local, demander un itinéraire alternatif à quelqu'un sur place, signaler une difficulté précise ou remercier un contributeur. Le chat communautaire peut combler ce manque, à condition d'être **ancré dans la route** et non de devenir un fil de discussion généraliste.

### 2.3 Différence avec l'assistant IA

| Assistant IA existant | Communauté Kayy |
|---|---|
| Répond à une question | Relie des personnes |
| Réponse générée | Messages humains |
| Usage individuel | Usage collectif contextualisé |
| Aucun risque de modération communautaire | Modération, signalement, blocage nécessaires |
| Bouton flottant rouge avec robot | Entrée distincte avec icône communauté |

Les deux fonctions peuvent se compléter : l'IA peut résumer un fil d'incident ou traduire un message, mais elle ne publie jamais automatiquement à la place d'un utilisateur.

---

## 3. Objectifs

### 3.1 Objectifs produit

1. **Renforcer l'entraide locale** entre conducteurs, passagers et piétons.
2. **Donner du contexte humain aux incidents** : confirmation, précision, conseil d'évitement.
3. **Augmenter la rétention** en créant une raison de revenir au-delà de la navigation.
4. **Valoriser les contributeurs** et leurs signalements vérifiés.
5. **Préparer une communauté de confiance** autour de la sécurité routière, sans dérive vers un réseau social généraliste.

### 3.2 Objectifs business

- Augmenter la fréquence d'usage hebdomadaire de l'application.
- Améliorer la qualité perçue des alertes grâce aux échanges locaux.
- Créer un canal privilégié pour les partenaires locaux, les communes et les campagnes de sécurité routière.
- Renforcer la crédibilité de KayyDrive comme infrastructure locale de confiance.

### 3.3 Objectifs techniques

- Temps réel fiable sur réseau mobile camerounais.
- Fonctionnement dégradé acceptable en 3G et hors-ligne.
- Modération et sécurité intégrées dès le MVP.
- Architecture compatible avec le déploiement Render actuel et une montée en charge progressive.

### 3.4 Indicateurs de succès

| Indicateur | Cible MVP (90 jours) |
|---|---|
| Utilisateurs ayant ouvert la Communauté | ≥ 25 % des utilisateurs actifs mensuels |
| Fils d'incident avec au moins une réponse | ≥ 30 % des incidents confirmés |
| Délai médian de première réponse | < 15 minutes |
| Messages signalés pour 1 000 messages | < 5 |
| Taux de résolution des signalements | > 90 % sous 24 h |
| Rétention J7 des utilisateurs ayant participé | + 10 points vs non-participants |
| Blocages d'envoi en mode conduite | 100 % des tentatives en guidage actif |

---

## 4. Principes d'intégration

### 4.1 Chat contextuel, pas réseau social

Chaque conversation est rattachée à un objet existant :

- un **incident** ;
- une **zone géographique** ;
- une **demande d'entraide** ;
- un **trajet ou convoi** (V1).

Il n'y a pas de salon « discussion générale » au MVP.

### 4.2 Sécurité avant engagement

- Aucun clavier de chat pendant le guidage actif.
- Messages préenregistrés et lecture vocale possibles en mode passager.
- Rappel des numéros d'urgence officiels.
- Signalement et blocage accessibles en deux gestes.
- Localisation approximative, jamais la position exacte.

### 4.3 Local et vérifié

- Les salons de zone sont nommés par quartier ou ville, pas par coordonnées.
- Les informations d'incident sont liées à l'incident KayyDrive, avec statut et horodatage.
- Les contributeurs vérifiés et les modérateurs sont identifiables.
- Les rumeurs et informations non vérifiées sont signalées comme telles.

### 4.4 Éphémère par défaut

- Un fil d'incident se ferme avec l'incident, puis s'archive.
- Les messages de zone ont une durée de conservation limitée.
- Les messages privés, en V2, sont limités aux personnes qui se sont mutuellement autorisées.

### 4.5 Sobriété réseau et appareil

- Texte en priorité.
- Images compressées, une image par message au MVP.
- Pas de vidéo, pas de vocal, pas de partage d'écran au MVP.
- Chargement progressif, pagination par curseur, cache local.

### 4.6 Modération tenable

- Périmètre restreint au lancement.
- Règles claires acceptées à la première utilisation.
- Automodération + modérateurs humains + administrateurs.
- Journalisation de toutes les actions de modération.

---

## 5. Périmètre

### 5.1 MVP — « Communauté utile autour de la route »

**Inclus :**

- Hub Communauté avec salons de zone et fils d'incident.
- Salons de zone pour Douala et Yaoundé, puis quartiers prioritaires.
- Fil de discussion rattaché à un incident.
- Canal d'entraide routière dans une zone.
- Messages texte, réponses, mentions simples, réactions légères.
- Une image par message, compressée.
- Notifications et badges de non-lus.
- Signalement, blocage, masquage, mute.
- Console d'administration de modération.
- Mode conduite : chat bloqué en guidage actif.
- File d'attente hors-ligne pour les messages texte.
- Charte communautaire et onboarding.

**Exclu du MVP :**

- Messages privés entre utilisateurs.
- Groupes publics créés librement par les utilisateurs.
- Chat mondial ou salon « tout sujet ».
- Messages vocaux, appels, vidéo.
- Partage de position en temps réel.
- Traduction automatique des messages.
- Monétisation directe du chat.

### 5.2 V1 — « Communauté organisée »

- Convois et groupes de trajet temporaires.
- Réactions étendues, épinglage de message utile.
- Recherche dans les salons rejoints.
- Badges de contribution et réputation visible.
- Résumé IA d'un fil d'incident, avec mention explicite.
- Traduction français/anglais à la demande.
- Partage d'un message vers WhatsApp avec lien profond.
- Salons partenaires (commune, assurance, auto-école) clairement identifiés.

### 5.3 V2 — « Communauté de confiance à l'échelle »

- Messages privés avec consentement mutuel.
- Notes vocales courtes.
- Partage de position temporaire et consenti.
- Événements locaux et campagnes de sécurité routière.
- Modération communautaire avec modérateurs élus ou vérifiés.
- API partenaires pour animations locales.

### 5.4 Hors périmètre produit

- Réseau social généraliste, fil d'actualité public, profils publics riches.
- Rencontres, petites annonces, contenu de divertissement.
- Appels vocaux ou vidéo.
- Diffusion de masse non sollicitée.
- Utilisation du chat comme service d'urgence officiel.

---

## 6. Personas et rôles

### 6.1 Personas

| Persona | Besoin | Usage attendu |
|---|---|---|
| Conducteur quotidien à Douala | Savoir si un axe est bloqué et pourquoi | Consulte un fil d'incident, pose une question rapide |
| Passager | Signaler ou commenter sans conduire | Chat en mode passager |
| Mototaxi / taxi | Partager une info terrain en temps réel | Messages courts, réponses rapides |
| Riverain | Signaler une inondation ou un danger près de chez lui | Salon de quartier, fil d'incident |
| Nouvel utilisateur | Comprendre la communauté et ses règles | Onboarding, charte, salons en lecture |
| Modérateur | Traiter les signalements et apaiser les échanges | Console de modération |
| Partenaire local | Informer la communauté d'un événement | Salon partenaire vérifié (V1) |

### 6.2 Rôles et permissions

| Rôle | Lire | Écrire | Modérer | Créer un salon | Bloquer |
|---|---|---|---|---|---|
| Visiteur non connecté | Non | Non | Non | Non | Non |
| Utilisateur non vérifié | Salons publics | Limité | Non | Non | Oui |
| Utilisateur vérifié | Oui | Oui | Non | Entraide uniquement (V1) | Oui |
| Modérateur | Oui | Oui | Oui | Non | Oui |
| Administrateur | Oui | Oui | Oui | Oui | Oui |

La vérification minimale repose sur un compte authentifié avec email ou téléphone validé. Les nouveaux comptes peuvent lire immédiatement mais leur droit d'écriture est limité pendant 24 heures.

---

## 7. Exigences fonctionnelles

### 7.1 Accès et découverte

**F-01 — Hub Communauté**

- Le hub présente les sections : « Autour de moi », « Mes incidents », « Entraide », « Mes salons ».
- Chaque salon affiche : nom, type, nombre de membres, dernier message, badge de non-lus.
- Un état vide explique comment participer.
- Un accès aux règles de la communauté est toujours visible.

**F-02 — Entrées contextuelles**

- Depuis un incident : bouton « Discuter de cet incident ».
- Depuis la carte : action « Autour de moi » ouvrant les salons proches.
- Depuis une zone hors-ligne ou un itinéraire : lien vers le salon de zone concerné.
- Le bouton flottant de l'assistant IA reste dédié à l'IA et ne doit pas ouvrir la communauté.

**F-03 — Découverte des salons**

- Les salons de zone sont proposés selon la ville et la position approximative.
- L'utilisateur peut parcourir les villes disponibles même sans position GPS.
- Un salon d'incident n'est visible que si l'incident est actif ou récemment clos.
- Les salons privés ou restreints ne sont jamais listés sans autorisation.

### 7.2 Salons de zone

**F-04 — Salon de zone**

- Chaque zone possède un salon public accessible aux utilisateurs authentifiés.
- Le nom du salon utilise un nom lisible (« Douala — Akwa », « Yaoundé — Bastos »), jamais des coordonnées.
- L'utilisateur peut rejoindre un salon pour recevoir les notifications.
- Les messages sont visibles dans un rayon ou une zone définie ; les détails exacts de géofencing sont définis en section 8.
- Un salon peut être verrouillé par un modérateur ; il devient alors en lecture seule.

**F-05 — Salon d'entraide**

- Un utilisateur peut créer une demande d'entraide structurée : panne, pneu, batterie, carburant, blocage, autre.
- La demande contient une zone, un type, un texte court et éventuellement une photo.
- Les réponses sont publiques dans le salon d'entraide de la zone.
- La demande peut être marquée « résolue » par son auteur ou un modérateur.
- Les coordonnées personnelles ne sont pas obligatoires ; un bouton de contact dans l'app est privilégié.

### 7.3 Fils d'incident

**F-06 — Création et liaison**

- Un fil est créé automatiquement au premier message ou à la demande depuis la fiche incident.
- Le fil est lié à `incidentId` et affiche le statut de l'incident.
- Le fil est accessible depuis la fiche incident et depuis le hub.
- Le fil ne peut pas être détaché de l'incident.

**F-07 — Cycle de vie**

- Le fil est actif tant que l'incident est actif.
- À la résolution de l'incident, le fil reste ouvert 24 heures en lecture/écriture pour les échanges de suivi.
- Ensuite, il passe en lecture seule pendant 7 jours, puis il est archivé.
- Un modérateur peut verrouiller ou rouvrir un fil avec justification.

**F-08 — Pertinence locale**

- Les utilisateurs proches de l'incident reçoivent une notification d'ouverture de fil si leurs préférences le permettent.
- Les utilisateurs peuvent écrire s'ils sont dans le rayon de pertinence ou s'ils ont confirmé l'incident.
- Les autres peuvent lire et réagir, mais pas nécessairement écrire.

### 7.4 Messages

**F-09 — Envoi de message**

- Texte de 1 à 1 000 caractères.
- Envoi optimiste avec identifiant client `clientMessageId` pour éviter les doublons.
- Accusé de réception : envoyé, reçu, lu.
- Édition possible dans les 5 minutes, avec mention « modifié ».
- Suppression logique par l'auteur, avec trace de modération.
- Un message peut répondre à un autre message.
- Les mentions `@pseudo` notifient l'utilisateur concerné.

**F-10 — Contenu enrichi**

- Une image par message au MVP : JPEG/PNG/WebP, 5 Mo maximum avant compression.
- Compression côté client et miniature côté serveur.
- Aucun lien cliquable automatique pour les nouveaux comptes au MVP.
- Les messages système sont distincts : arrivée, verrouillage, résolution d'incident.

**F-11 — Réactions**

- Réactions simples : utile, d'accord, merci, attention.
- Une réaction par utilisateur et par message.
- Les réactions ne déclenchent pas de notification, sauf mention explicite.

### 7.5 Notifications et présence

**F-12 — Non-lus et notifications**

- Badge de non-lus par salon et total.
- Notification push pour les mentions et réponses à ses messages.
- Notification optionnelle pour les nouveaux messages des salons rejoints.
- Mode silencieux par salon et plage horaire de silence.
- Aucune notification de chat pendant le guidage actif ; les messages sont résumés à l'arrêt.

**F-13 — Présence et frappe**

- Indicateur « en ligne » agrégé par salon, pas de statut individuel intrusif.
- Indicateur « en train d'écrire » limité aux salons de moins de 50 membres.
- La présence est éphémère et stockée en Redis, pas en base.

### 7.6 Modération et sécurité communautaire

**F-14 — Signalement**

- Motifs : spam, harcèlement, haine, désinformation, contenu illégal, partage de données personnelles, autre.
- Le message signalé est masqué pour le signaleur, pas nécessairement pour tous.
- Accusé de réception et suivi du statut.
- Limite de signalements par utilisateur pour éviter les abus.

**F-15 — Blocage et mute**

- Blocage d'un utilisateur : ses messages ne sont plus visibles pour l'utilisateur qui bloque.
- Mute d'un salon : aucune notification, mais messages consultables.
- Liste des utilisateurs bloqués accessible dans les réglages.
- Un utilisateur bloqué ne peut pas envoyer de message privé (V2).

**F-16 — Modération**

- Rôles modérateur et administrateur.
- Actions : masquer, supprimer, verrouiller un salon, exclure temporairement, bannir, rouvrir.
- Chaque action est motivée et journalisée.
- Escalade automatique des signalements graves.
- Modération assistée par règles et par IA, avec décision humaine finale.

**F-17 — Charte communautaire**

- Acceptation obligatoire à la première utilisation.
- Rappel des règles : respect, pas de propos haineux, pas de spam, pas de données personnelles, pas de désinformation, pas d'usage en conduisant.
- Sanctions progressives : avertissement, masquage, suspension 24 h, suspension 7 jours, bannissement.

### 7.7 Administration

**F-18 — Console de modération**

- File des signalements avec priorité.
- Recherche par utilisateur, message, salon, incident.
- Aperçu du contexte sans exposer inutilement les données.
- Actions groupées et modèles de réponse.
- Tableau de bord : volume, taux de signalement, délai de traitement, comptes suspendus.
- Export des journaux pour audit.

### 7.8 Contribution et réputation

**F-19 — Badges et réputation**

- Badges : nouveau, contributeur, vérificateur d'incident, modérateur, ambassadeur local.
- Les réactions « utile » et les réponses acceptées peuvent alimenter la réputation.
- Les points de réputation ne doivent pas encourager le spam : plafond quotidien et contrôle anti-abus.
- La réputation est visible dans le profil et à côté du pseudo, avec possibilité de la masquer.
- Aucun classement public fondé sur le nombre de messages.

### 7.9 Modes d'usage et accessibilité

**F-20 — Mode conduite**

- En guidage actif, le chat est en lecture seule.
- Le clavier et l'envoi de messages sont bloqués.
- Les messages urgents peuvent être lus par synthèse vocale si l'utilisateur l'active.
- Des réponses rapides préenregistrées sont disponibles à l'arrêt.
- Un message explique pourquoi l'envoi est bloqué.

**F-21 — Mode passager**

- Un mode passager explicite autorise le chat complet.
- Le passager peut être l'utilisateur connecté ou un profil invité.
- L'activation est volontaire et visible.

**F-22 — Accessibilité et langue**

- Compatible lecteurs d'écran et tailles de texte.
- Contrastes conformes WCAG AA.
- Français par défaut ; anglais en V1.
- Termes locaux camerounais acceptés dans les messages.

### 7.10 Hors-ligne et faible connectivité

**F-23 — File d'attente hors-ligne**

- Les messages texte sont stockés localement et renvoyés à la reconnexion.
- Maximum 20 messages en attente par utilisateur.
- Les images ne sont pas mises en file au MVP.
- L'utilisateur voit clairement l'état « en attente ».
- Les doublons sont évités par `clientMessageId`.

**F-24 — Chargement progressif**

- Les 30 derniers messages sont chargés en premier.
- Pagination par curseur vers l'historique.
- Cache local des messages récents et des salons.
- Aucun téléchargement automatique d'images en réseau mobile limité.

---

## 8. Règles de gestion

### 8.1 Visibilité et géofencing

| Type de salon | Lecture | Écriture | Durée |
|---|---|---|---|
| Incident | Utilisateurs authentifiés de la ville | Utilisateurs à moins de 10 km ou ayant confirmé | Jusqu'à 24 h après résolution, puis archive 7 jours |
| Zone | Utilisateurs authentifiés | Membres du salon | Messages conservés 30 jours |
| Entraide | Utilisateurs authentifiés de la zone | Auteur et membres de la zone | 7 jours après résolution |
| Convoi (V1) | Participants | Participants | Jusqu'à 12 h après le trajet |
| Direct (V2) | Participants | Participants | 90 jours |

- La distance est calculée à partir de la dernière position connue, avec une précision affichée approximative.
- Aucune coordonnée exacte n'est exposée dans l'interface.
- Un utilisateur peut masquer sa zone ou utiliser une ville manuelle.

### 8.2 Limites anti-abus

- 10 messages par minute et 100 par jour pour un compte vérifié.
- 3 messages par minute et 20 par jour pour un compte récent.
- 5 signalements par jour.
- 5 images par jour au MVP.
- Taille maximale d'un message : 1 000 caractères.
- Taille maximale d'une image : 5 Mo avant compression.
- Interdiction des liens pour les comptes de moins de 7 jours.
- Détection de messages identiques envoyés dans plusieurs salons.

### 8.3 Contenus interdits

- Propos haineux, harcèlement, menaces.
- Contenus sexuels, violents ou illégaux.
- Diffusion de données personnelles sans consentement.
- Spam, publicité non autorisée, escroquerie.
- Fausses alertes routières volontaires.
- Usurpation d'identité ou de rôle de modérateur.
- Sollicitation commerciale non validée par KayyDrive.

### 8.4 Sanctions

| Niveau | Déclencheur | Effet |
|---|---|---|
| Avertissement | Premier écart mineur | Message pédagogique |
| Masquage | Contenu signalé et confirmé | Message masqué, auteur notifié |
| Suspension 24 h | Récidive ou spam | Écriture bloquée |
| Suspension 7 jours | Harcèlement ou fausse alerte répétée | Écriture et réactions bloquées |
| Bannissement | Contenu grave ou récidive | Compte exclu de la communauté |

Les décisions graves sont prises par un administrateur, avec journal et possibilité de recours.

### 8.5 Conservation des données

| Donnée | Durée |
|---|---|
| Messages de zone | 30 jours |
| Fils d'incident | 7 jours après archivage |
| Demandes d'entraide | 7 jours après résolution |
| Messages privés (V2) | 90 jours |
| Signalements | 12 mois |
| Journaux de modération | 24 mois |
| Présence et frappe | Quelques minutes, en Redis |
| Pièces jointes | Durée du message, puis purge |

Les durées devront être validées juridiquement avant mise en production.

---

## 9. Parcours utilisateurs

### 9.1 Découvrir la communauté

1. L'utilisateur ouvre l'application et voit une icône « Communauté » dans l'en-tête.
2. Il consulte les salons proches : Douala — Akwa, Douala — Bonapriso, etc.
3. Il peut lire sans compte vérifié, mais l'écriture demande une vérification légère.
4. Il accepte la charte et rejoint un salon.

### 9.2 Suivre un incident

1. Un incident « inondation » est signalé sur la carte.
2. La fiche incident affiche « Discuter de cet incident ».
3. L'utilisateur ouvre le fil, lit les messages de personnes sur place.
4. Il pose une question ou confirme l'information.
5. À la résolution, le fil reste ouvert 24 heures puis s'archive.

### 9.3 Demander de l'aide

1. L'utilisateur est bloqué avec un pneu crevé.
2. Il ouvre « Entraide » dans sa zone.
3. Il choisit « Pneu », ajoute une photo et un court message.
4. Les membres proches reçoivent une notification.
5. Un membre propose de l'aider via le chat.
6. L'auteur marque la demande comme résolue.

### 9.4 Signaler un message

1. L'utilisateur appuie longuement sur un message.
2. Il choisit « Signaler » et un motif.
3. Le message est masqué pour lui et transmis à la modération.
4. Il peut aussi bloquer l'auteur.
5. Il reçoit une notification de traitement.

### 9.5 Utiliser le chat en conduisant

1. Le guidage est actif.
2. L'utilisateur tente d'ouvrir le clavier.
3. L'application affiche : « Pour votre sécurité, le chat est en lecture seule pendant la conduite. »
4. Seules les réponses rapides ou la lecture vocale sont disponibles.
5. À l'arrêt, le chat complet est réactivé.

---

## 10. Intégration avec les modules existants

### 10.1 Carte

- Bouton « Autour de moi » dans la barre d'actions de la carte.
- Affichage optionnel d'un calque « Communauté » avec le nombre de messages récents par zone.
- Les salons ne doivent pas masquer les incidents ni les itinéraires.
- Un appui sur un salon ouvre une bottom sheet, pas un écran plein qui perd la carte.

### 10.2 Incidents

- Lien direct `incidentId` vers le fil.
- Statut de l'incident visible dans l'en-tête du fil.
- Les messages ne modifient jamais automatiquement le statut de l'incident.
- Un modérateur peut convertir une information vérifiée en confirmation d'incident, avec traçabilité.

### 10.3 Navigation et guidage

- Mode conduite : chat en lecture seule.
- Mode passager : chat complet.
- Les notifications de chat ne sont pas lues pendant le guidage.
- Les messages urgents peuvent être résumés à l'arrêt ou via synthèse vocale.

### 10.4 Notifications

- Réutilisation du `NotificationsService`, du gateway Socket.IO et du gestionnaire de notifications Flutter.
- Namespace chat séparé du namespace notifications.
- Badges de non-lus synchronisés entre l'en-tête, le hub et le salon.
- Push via le canal existant ; ajout d'une préférence « messages communautaires ».

### 10.5 Profil et réputation

- Pseudo, photo et badges visibles dans les messages.
- Blocage et préférences de chat dans le profil.
- Possibilité de masquer sa réputation.
- La position n'est jamais affichée dans le profil public.

### 10.6 Récompenses

- Les contributions utiles peuvent alimenter la réputation, pas directement des coupons.
- Plafond quotidien et validation anti-abus.
- Aucun reward automatique pour chaque message.
- Les partenaires peuvent animer un salon vérifié en V1.

### 10.7 Assistant IA

- L'IA peut proposer un résumé d'un fil ou une traduction à la demande.
- Le contenu généré est clairement étiqueté « Résumé IA ».
- Aucune publication automatique.
- L'IA ne modère pas seule ; elle peut signaler à un humain.
- Les deux boutons ne doivent jamais être confondus.

### 10.8 Hors-ligne

- Les salons récents et les messages lus sont mis en cache.
- Les messages texte sont mis en file d'attente.
- Les images ne sont pas envoyées hors-ligne au MVP.
- Le retour en ligne synchronise dans l'ordre et déduplique.

---

## 11. Expérience utilisateur et interface

### 11.1 Positionnement dans l'application

Recommandation : **ne pas ajouter immédiatement un cinquième onglet permanent**. Le MVP doit s'appuyer sur :

1. une icône « Communauté » dans l'en-tête global, à côté des notifications ;
2. des boutons contextuels dans la fiche incident et la carte ;
3. une entrée « Communauté » dans le menu latéral.

Si les métriques montrent un usage quotidien fort, un onglet dédié pourra être ajouté en V1. Cette approche évite de surcharger la barre de navigation et de brouiller la hiérarchie entre navigation, incidents et récompenses.

Le bouton flottant existant reste l'assistant IA. La communauté utilise une icône de personnes et une couleur d'accent différente, par exemple un vert-bleu sobre, tandis que l'IA conserve son identité rouge/robot.

### 11.2 Écrans

- **Hub Communauté** : sections, salons, activité récente, règles.
- **Salon** : en-tête contextuel, messages, composeur, actions.
- **Fiche incident** : bloc « Discussion » avec aperçu des derniers messages.
- **Entraide** : formulaire structuré et liste des demandes de la zone.
- **Profil communauté** : badges, réputation, préférences, blocages.
- **Console de modération** : file de signalements et actions.
- **Onboarding** : 3 écrans + charte.

### 11.3 Principes visuels

- Messages lisibles, bulles sobres, pas de surcharge d'animations.
- Priorité au texte et au contexte, pas aux effets sociaux.
- Badges discrets.
- Aucune couleur rouge pour un simple message ; le rouge reste réservé aux alertes.
- Les messages système sont gris et informatifs.
- Les messages de modérateur sont identifiés.

### 11.4 Accessibilité

- Taille de texte paramétrable.
- Contrastes WCAG AA.
- Zones tactiles de 44 px minimum.
- Libellés explicites pour les lecteurs d'écran.
- Pas d'information critique uniquement par la couleur.
- Mode sombre en V1.

---

## 12. Architecture technique

### 12.1 Vue d'ensemble

```
Flutter
  ├── CommunityBloc / ChatBloc
  ├── REST (historique, actions)
  └── Socket.IO /chat (temps réel)
          │
NestJS
  ├── CommunityModule
  │   ├── ChannelsService
  │   ├── MessagesService
  │   ├── ModerationService
  │   └── ChatGateway (/chat)
  ├── NotificationsModule (réutilisé)
  ├── PrismaService
  ├── Redis (présence, cache, rate limit, adaptateur Socket.IO)
  └── BullMQ (notifications, modération asynchrone)
          │
PostgreSQL + S3/MinIO
```

### 12.2 Backend

- Nouveau module NestJS `community` ou `chat`.
- Gateway Socket.IO namespace `/chat`, authentification JWT identique à `NotificationsGateway`.
- Rooms : `channel:{channelId}`, `user:{userId}`.
- Adaptateur Redis `@socket.io/redis-adapter` pour plusieurs instances.
- REST pour l'historique, la création, les actions de modération et le fallback.
- `@nestjs/throttler` avec stockage Redis pour les limites.
- Prisma pour la persistance.
- BullMQ pour les notifications, l'analyse de médias et les tâches de modération.
- S3/MinIO pour les pièces jointes, via URLs présignées.
- Aucun message en clair dans les logs.

### 12.3 Modèle de données indicatif

```prisma
enum ChatChannelType {
  INCIDENT
  ZONE
  HELP
  CONVOY
  DIRECT
}

enum ChatChannelStatus {
  ACTIVE
  READ_ONLY
  LOCKED
  ARCHIVED
}

enum ChatMemberRole {
  MEMBER
  MODERATOR
  OWNER
}

model ChatChannel {
  id            String             @id @default(uuid())
  type          ChatChannelType
  status        ChatChannelStatus  @default(ACTIVE)
  title         String
  description   String?
  incidentId    String?
  city          String?
  quartier      String?
  centerLat     Float?
  centerLng     Float?
  radiusMeters  Int                @default(10000)
  createdById   String?
  createdAt     DateTime           @default(now())
  updatedAt     DateTime           @updatedAt
  lastMessageAt DateTime?
  expiresAt     DateTime?
  messageCount  Int                @default(0)
  memberCount   Int                @default(0)

  members   ChatMember[]
  messages  ChatMessage[]
  reports   ChatReport[]

  @@index([type, status])
  @@index([city, quartier])
  @@index([incidentId])
  @@index([lastMessageAt])
}

model ChatMember {
  id                  String         @id @default(uuid())
  channelId           String
  userId              String
  role                ChatMemberRole @default(MEMBER)
  joinedAt            DateTime       @default(now())
  lastReadAt          DateTime?
  mutedUntil          DateTime?
  notificationsEnabled Boolean       @default(true)
  channel             ChatChannel    @relation(fields: [channelId], references: [id], onDelete: Cascade)
  user                Utilisateur    @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([channelId, userId])
  @@index([userId])
}

model ChatMessage {
  id              String        @id @default(uuid())
  channelId       String
  authorId        String
  clientMessageId String?
  type            String        @default("TEXT")
  body            String?
  replyToId       String?
  status          String        @default("VISIBLE")
  metadata        Json?
  createdAt       DateTime      @default(now())
  editedAt        DateTime?
  deletedAt       DateTime?
  channel         ChatChannel   @relation(fields: [channelId], references: [id], onDelete: Cascade)
  author          Utilisateur   @relation(fields: [authorId], references: [id], onDelete: Cascade)
  attachments     ChatAttachment[]
  reactions       ChatReaction[]
  reports         ChatReport[]

  @@unique([channelId, clientMessageId])
  @@index([channelId, createdAt])
  @@index([authorId, createdAt])
}

model ChatAttachment {
  id        String      @id @default(uuid())
  messageId String
  type      String
  url       String
  mimeType  String?
  width     Int?
  height    Int?
  size      Int?
  message   ChatMessage @relation(fields: [messageId], references: [id], onDelete: Cascade)
}

model ChatReaction {
  id        String      @id @default(uuid())
  messageId String
  userId    String
  emoji     String
  createdAt DateTime    @default(now())
  message   ChatMessage @relation(fields: [messageId], references: [id], onDelete: Cascade)
  user      Utilisateur @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([messageId, userId, emoji])
}

model ChatReport {
  id          String      @id @default(uuid())
  channelId   String
  messageId   String?
  reporterId  String
  reason      String
  details     String?
  status      String      @default("PENDING")
  reviewedById String?
  reviewedAt  DateTime?
  createdAt   DateTime    @default(now())
  channel     ChatChannel @relation(fields: [channelId], references: [id], onDelete: Cascade)
  message     ChatMessage? @relation(fields: [messageId], references: [id], onDelete: SetNull)
  reporter    Utilisateur @relation(fields: [reporterId], references: [id], onDelete: Cascade)

  @@index([status, createdAt])
  @@index([channelId])
}

model ChatModerationAction {
  id           String      @id @default(uuid())
  channelId    String?
  messageId    String?
  targetUserId String?
  moderatorId  String
  action       String
  reason       String
  expiresAt    DateTime?
  createdAt    DateTime    @default(now())
  moderator    Utilisateur @relation(fields: [moderatorId], references: [id], onDelete: Cascade)
}

model ChatBlock {
  id          String      @id @default(uuid())
  blockerId   String
  blockedId   String
  createdAt   DateTime    @default(now())
  blocker     Utilisateur @relation(fields: [blockerId], references: [id], onDelete: Cascade)
  blocked     Utilisateur @relation(fields: [blockedId], references: [id], onDelete: Cascade)

  @@unique([blockerId, blockedId])
  @@index([blockedId])
}
```

Remarques :

- Les relations vers `Utilisateur` devront être ajoutées dans le modèle existant.
- Le géofencing peut être calculé en SQL avec une formule Haversine ou en filtrant par boîte englobante avant calcul exact.
- Les compteurs `messageCount` et `memberCount` peuvent être dénormalisés puis recalculés périodiquement.
- Les messages système ne doivent pas être supprimés par les utilisateurs.

### 12.4 API REST indicative

| Méthode | Endpoint | Description |
|---|---|---|
| GET | `/chat/channels` | Salons visibles, filtres type/ville/position |
| GET | `/chat/channels/:id` | Détail et droits de l'utilisateur |
| POST | `/chat/channels/:id/join` | Rejoindre un salon |
| POST | `/chat/channels/:id/leave` | Quitter un salon |
| GET | `/chat/channels/:id/messages` | Historique paginé par curseur |
| POST | `/chat/channels/:id/messages` | Envoyer un message, fallback REST |
| PATCH | `/chat/messages/:id` | Éditer dans les 5 minutes |
| DELETE | `/chat/messages/:id` | Suppression logique |
| POST | `/chat/messages/:id/reactions` | Ajouter une réaction |
| DELETE | `/chat/messages/:id/reactions/:emoji` | Retirer une réaction |
| POST | `/chat/messages/:id/report` | Signaler un message |
| POST | `/chat/users/:id/block` | Bloquer un utilisateur |
| DELETE | `/chat/users/:id/block` | Débloquer |
| POST | `/chat/channels/:id/read` | Marquer comme lu |
| GET | `/chat/unread` | Compteurs de non-lus |
| POST | `/chat/attachments/presign` | URL présignée pour une image |
| GET | `/chat/incidents/:incidentId/channel` | Fil lié à un incident |
| GET | `/admin/chat/reports` | File de modération |
| POST | `/admin/chat/reports/:id/resolve` | Résoudre un signalement |
| POST | `/admin/chat/channels/:id/lock` | Verrouiller un salon |
| POST | `/admin/chat/messages/:id/hide` | Masquer un message |

Toutes les routes sont authentifiées, sauf mention contraire. Les routes admin exigent le rôle `admin` ou `moderator`.

### 12.5 WebSocket

Namespace : `/chat`  
Authentification : `auth.token` ou header `Authorization: Bearer`.

**Client vers serveur :**

| Événement | Charge utile | Description |
|---|---|---|
| `channel:join` | `{ channelId }` | Rejoindre la room |
| `channel:leave` | `{ channelId }` | Quitter la room |
| `message:send` | `{ channelId, clientMessageId, body, replyToId?, attachmentId? }` | Envoyer |
| `message:typing` | `{ channelId, isTyping }` | Frappe |
| `message:read` | `{ channelId, messageId }` | Accusé de lecture |
| `reaction:toggle` | `{ messageId, emoji }` | Réaction |

**Serveur vers client :**

| Événement | Charge utile | Description |
|---|---|---|
| `message:new` | Message complet | Nouveau message |
| `message:updated` | Message | Édition ou modération |
| `message:deleted` | `{ messageId }` | Suppression |
| `channel:updated` | Salon | Statut, compteurs |
| `typing` | `{ channelId, userId, isTyping }` | Frappe |
| `presence` | `{ channelId, onlineCount }` | Présence agrégée |
| `moderation:action` | Action | Notification de modération |
| `unread:count` | `{ total, channels }` | Badges |

Chaque envoi reçoit un accusé avec `clientMessageId` pour gérer les doublons et les reprises hors-ligne.

### 12.6 Médias

- Compression côté Flutter avant envoi.
- URL présignée S3/MinIO, expiration courte.
- Analyse antivirus et type MIME réel côté serveur.
- Miniature générée côté serveur.
- Suppression des pièces jointes avec le message.
- Pas de lien direct permanent public.

### 12.7 Modération technique

- Filtre de mots et expressions interdits.
- Détection de spam : fréquence, répétition, liens, nouveaux comptes.
- Détection de données personnelles : téléphone, email, adresse.
- File BullMQ pour l'analyse d'images.
- Signalement automatique des messages à risque.
- Décision humaine finale pour les cas graves.
- Journal immuable des actions.

### 12.8 Hors-ligne et synchronisation

- Base locale légère pour les salons récents et messages lus.
- File d'attente d'envoi avec `clientMessageId`.
- Synchronisation par curseur au retour en ligne.
- Résolution des conflits : le serveur fait foi, les messages en attente sont renvoyés dans l'ordre.
- Indicateur visuel d'état : en attente, envoyé, échec.

### 12.9 Notifications

- Réutiliser `NotificationsService` et le gateway existant.
- Ajouter un type `chat` et des préférences dédiées.
- Ne pas envoyer de push pour chaque message de zone.
- Push pour mention, réponse directe, message d'un fil d'incident suivi.
- Regrouper les notifications de zone en résumé.
- Respecter les heures de silence et le mode conduite.

---

## 13. Exigences non fonctionnelles

### 13.1 Performance

- Livraison d'un message en temps réel : p95 < 500 ms sur réseau 4G, < 2 s en 3G.
- API REST : p95 < 300 ms pour l'historique.
- Ouverture du hub : < 2 s sur 3G avec cache.
- Chargement initial d'un salon : 30 messages maximum.
- Taille d'un message texte : < 2 Ko.
- Mémoire de l'écran chat : < 80 Mo sur appareil Android bas de gamme.

### 13.2 Scalabilité

- MVP : 5 000 utilisateurs simultanés, 50 messages/seconde.
- Architecture horizontale avec Redis.
- Files BullMQ pour les tâches lourdes.
- Index de base de données adaptés.
- Purge automatique des messages expirés.

### 13.3 Disponibilité

- MVP : 99,5 % de disponibilité.
- V1 : 99,9 %.
- Dégradation gracieuse si Socket.IO indisponible : fallback REST.
- Aucun blocage de la navigation si le chat est indisponible.

### 13.4 Sécurité

- TLS obligatoire.
- JWT court et refresh token existant.
- Contrôle d'accès par salon et par message.
- Protection contre les injections, XSS, IDOR.
- Validation stricte des entrées.
- Limitation de débit.
- URLs médias présignées expirantes.
- Journal d'audit.
- Aucun message dans les logs.

### 13.5 Vie privée

- Localisation approximative, jamais exacte.
- Consentement explicite pour le partage de position (V2).
- Pseudonymat possible.
- Droit d'accès, d'export et de suppression.
- Pas de revente de données.
- Pas de publicité ciblée à partir des messages.
- Politique de conservation claire.
- Conformité à la loi camerounaise et aux principes RGPD-like.

### 13.6 Accessibilité

- WCAG AA.
- Support TalkBack/VoiceOver.
- Textes redimensionnables.
- Navigation clavier sur tablette.
- Contrastes suffisants.

### 13.7 Observabilité

- Métriques : messages/s, latence, erreurs, connexions, signalements.
- Traces distribuées pour les envois.
- Alertes sur pics de signalements ou d'erreurs.
- Tableau de bord admin.
- Journalisation sans contenu sensible.

---

## 14. Sécurité, vie privée et conformité

### 14.1 Principes

- Minimisation des données : pas de date de naissance, pas d'adresse exacte dans le chat.
- Le pseudo suffit pour participer.
- La position est utilisée pour la pertinence, pas pour le profilage publicitaire.
- Les messages sont privés au sens de la plateforme, mais modérables.
- Les utilisateurs sont informés que les messages peuvent être examinés en cas de signalement.

### 14.2 Points juridiques à valider

- Âge minimum et consentement parental.
- Statut des messages signalés et obligation de conservation.
- Responsabilité de la plateforme sur les contenus publiés.
- Procédure de réquisition judiciaire.
- Politique de suppression et d'export.
- Conditions d'utilisation communautaire.
- Modération des contenus en français, anglais et langues locales.

### 14.3 Lutte contre les abus

- Vérification légère du compte.
- Limitation des nouveaux comptes.
- Détection de comptes multiples.
- Signalement et blocage.
- Modérateurs formés.
- Recours après sanction.
- Coordination avec les autorités en cas de contenu grave.

---

## 15. Modération et charte

### 15.1 Charte communautaire

Titre proposé : **« Ici, on s'entraide sur la route. »**

Règles :

1. Respecter les autres, même en désaccord.
2. Ne pas publier de propos haineux, menaçants ou discriminatoires.
3. Ne pas partager de données personnelles sans accord.
4. Ne pas diffuser de fausses alertes.
5. Ne pas faire de publicité non autorisée.
6. Ne pas utiliser le chat en conduisant.
7. Signaler les contenus problématiques.
8. Accepter la modération et les décisions de recours.

### 15.2 Organisation de la modération

- Un responsable modération.
- Des modérateurs humains formés.
- Une astreinte aux heures de pointe.
- Des modèles de réponse et une FAQ.
- Un bulletin mensuel des décisions.
- Un comité de recours pour les bannissements.

### 15.3 Niveaux de service

- Signalement grave : prise en charge < 2 h.
- Signalement standard : < 24 h.
- Recours : < 72 h.
- Notification à l'auteur : dans les 24 h.

---

## 16. Analytics et pilotage

### 16.1 Événements à instrumenter

- `community_hub_opened`
- `community_channel_viewed`
- `community_channel_joined`
- `community_message_sent`
- `community_message_reported`
- `community_user_blocked`
- `community_help_requested`
- `community_help_resolved`
- `community_driving_mode_blocked`
- `community_notification_opened`
- `community_moderation_action`

### 16.2 Tableaux de bord

- Adoption : ouverture du hub, salons rejoints, participants.
- Engagement : messages, réponses, réactions, rétention.
- Qualité : taux de réponse, délai de première réponse, signalements.
- Sécurité : blocages, sanctions, incidents.
- Technique : latence, erreurs, connexions, charge.

### 16.3 Vie privée analytics

- Aucun contenu de message dans les événements.
- Identifiants pseudonymisés.
- Agrégation par zone, pas par personne.
- Consentement analytics existant.

---

## 17. Planning et ressources

### 17.1 Phasage

| Phase | Durée | Contenu |
|---|---|---|
| Cadrage | 2 semaines | Charte, parcours, maquettes, choix de modération, spike Socket.IO/Redis |
| MVP | 6 semaines | Salons de zone, fils d'incident, entraide, texte, signalement, admin, notifications |
| Pilote | 4 semaines | Douala uniquement, 500 utilisateurs, modération renforcée, mesures |
| V1 | 4 semaines | Réactions, badges, recherche, convois, traduction, résumé IA |
| V2 | 6 semaines | Messages privés, vocal, position temporaire, partenaires |

### 17.2 Équipe minimale

- 1 product manager.
- 1 designer produit.
- 2 développeurs Flutter.
- 1 développeur backend NestJS.
- 1 QA.
- 0,5 DevOps.
- 1 responsable modération.
- 1 conseil juridique externe.

### 17.3 Dépendances

- Migration Prisma et validation DB.
- Adaptateur Redis Socket.IO.
- Intégration push existante.
- Console admin.
- Charte et procédures de modération.
- Validation juridique.
- Accès aux numéros d'urgence officiels.

---

## 18. Critères d'acceptation

### 18.1 Fonctionnels

- Un utilisateur proche de Douala voit les salons de zone et peut en rejoindre un.
- Un fil d'incident est créé depuis une fiche incident et reste lié à l'incident.
- Un message envoyé est reçu en temps réel par les autres membres du salon.
- Un message hors-ligne est envoyé à la reconnexion sans doublon.
- Un message signalé est masqué pour le signaleur et visible dans la file de modération.
- Un utilisateur bloqué ne voit plus les messages de l'auteur bloqué.
- Le chat est en lecture seule pendant le guidage actif.
- Un modérateur peut masquer un message, verrouiller un salon et suspendre un compte.
- Les badges de non-lus se mettent à jour dans l'en-tête et le hub.

### 18.2 Sécurité

- Un utilisateur non authentifié ne peut pas lire un salon privé.
- Un utilisateur ne peut pas écrire dans un salon dont il est exclu.
- Un utilisateur ne peut pas modifier le message d'un autre.
- Les tentatives d'injection et de XSS sont neutralisées.
- Les URLs de médias expirent et ne sont pas devinables.
- Les limites de débit sont appliquées.

### 18.3 Performance et charge

- 5 000 connexions simultanées supportées.
- 50 messages/seconde supportés.
- p95 de livraison < 2 s en 3G.
- Aucune fuite mémoire détectée sur 24 h de test.

### 18.4 Modération

- 100 % des signalements graves traités sous 2 h en pilote.
- 90 % des signalements standard traités sous 24 h.
- Journal complet des actions.
- Aucune sanction sans motif.

### 18.5 Accessibilité et UX

- Parcours réalisable avec TalkBack.
- Contrastes WCAG AA.
- Textes lisibles en 200 %.
- Aucun blocage de l'application si le chat échoue.

---

## 19. Risques et mitigations

| Risque | Impact | Mitigation |
|---|---|---|
| Surcharge de modération | Élevé | Périmètre restreint, automodération, modérateurs, pilote limité |
| Faible adoption | Élevé | Entrées contextuelles, contenu local, ambassadeurs, notifications pertinentes |
| Dérive en réseau social | Moyen | Pas de salon général, charte, limitation des groupes |
| Spam et escroqueries | Élevé | Vérification, limites, pas de liens au début, signalement |
| Diffusion de fausses alertes | Élevé | Liaison aux incidents, modération, statut non vérifié |
| Atteinte à la vie privée | Élevé | Localisation approximative, consentement, minimisation |
| Distraction au volant | Critique | Mode conduite bloquant, communication dédiée |
| Complexité temps réel | Moyen | Socket.IO + Redis, fallback REST, tests de charge |
| Coût d'infrastructure | Moyen | Cache, purge, files, montée progressive |
| Dépendance à un seul modérateur | Élevé | Équipe, astreinte, procédures, recours |

---

## 20. Décisions ouvertes

1. Nom définitif : « Communauté Kayy », « Le Fil de la Route » ou autre.
2. Âge minimum et politique de vérification.
3. Ouverture du pilote : Douala seule ou Douala + Yaoundé.
4. Niveau de pseudonymat autorisé.
5. Durée exacte de conservation des messages.
6. Faut-il autoriser les liens au MVP pour les comptes anciens ?
7. Faut-il un onglet dédié ou conserver l'accès par en-tête et contexte ?
8. Qui assure la modération de nuit et le week-end ?
9. Intégration d'un fournisseur de modération IA et budget associé.
10. Partenariat avec les communes pour les salons officiels.
11. Faut-il permettre le partage vers WhatsApp dès le MVP ?
12. Politique de sanctions et procédure de recours.
13. Stockage des médias : S3 existant ou MinIO dédié.
14. Besoin d'une application admin web séparée ou extension du dashboard existant.

---

## 21. Livrables

- Ce cahier des charges validé.
- Charte communautaire.
- Maquettes Flutter des écrans hub, salon, incident, entraide, modération.
- Modèle Prisma et migration.
- Module NestJS `community`.
- Gateway Socket.IO `/chat`.
- Endpoints REST et tests.
- Console de modération.
- Préférences de notifications.
- Jeu de tests fonctionnels, sécurité et charge.
- Plan de pilote et tableau de bord.
- Procédure de modération et de recours.

---

## Annexe A — Exemple de parcours API

### Créer ou récupérer un fil d'incident

```http
GET /chat/incidents/inc-123/channel
Authorization: Bearer <token>
```

```json
{
  "id": "chan-456",
  "type": "INCIDENT",
  "title": "Inondation — Bonapriso",
  "incidentId": "inc-123",
  "status": "ACTIVE",
  "memberCount": 42,
  "messageCount": 18,
  "lastMessageAt": "2026-12-07T18:42:00.000Z"
}
```

### Envoyer un message

```http
POST /chat/channels/chan-456/messages
Authorization: Bearer <token>
Content-Type: application/json
```

```json
{
  "clientMessageId": "c7d1e4a2-1f0b-4b7e-9d5a-2f8c1a6b3e90",
  "body": "L'eau monte côté marché ; évitez l'axe central.",
  "replyToId": null
}
```

### Événement temps réel

```json
{
  "event": "message:new",
  "data": {
    "id": "msg-789",
    "channelId": "chan-456",
    "clientMessageId": "c7d1e4a2-1f0b-4b7e-9d5a-2f8c1a6b3e90",
    "author": {
      "id": "user-1",
      "pseudo": "RouteurDouala",
      "photoUrl": null,
      "badges": ["contributeur"]
    },
    "body": "L'eau monte côté marché ; évitez l'axe central.",
    "createdAt": "2026-12-07T18:43:12.000Z"
  }
}
```

---

## Annexe B — Matrice de notifications

| Événement | Push | In-app | Par défaut |
|---|---|---|---|
| Mention dans un salon | Oui | Oui | Activé |
| Réponse à mon message | Oui | Oui | Activé |
| Nouveau message dans un fil d'incident suivi | Oui | Oui | Activé |
| Nouveau message dans un salon de zone rejoint | Résumé | Oui | Désactivé |
| Demande d'entraide proche | Oui | Oui | Activé |
| Action de modération me concernant | Oui | Oui | Toujours |
| Message pendant le guidage | Non | Différé | Toujours |
| Message d'un utilisateur bloqué | Non | Non | Toujours |

---

## Annexe C — Checklist MVP

- [ ] Charte validée juridiquement.
- [ ] Modèle Prisma et migration.
- [ ] Module NestJS et gateway `/chat`.
- [ ] Authentification JWT du socket.
- [ ] Salons de zone Douala.
- [ ] Fils d'incident.
- [ ] Entraide.
- [ ] Messages texte et images.
- [ ] Signalement, blocage, mute.
- [ ] Console de modération.
- [ ] Notifications et badges.
- [ ] Mode conduite.
- [ ] File hors-ligne.
- [ ] Tests de charge.
- [ ] Pilote limité et mesure des KPI.

---

**Fin du document.**
