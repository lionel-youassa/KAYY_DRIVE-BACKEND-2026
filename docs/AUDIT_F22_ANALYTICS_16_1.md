# Audit F-22 et analytics 16.1 — Communauté

Date : 2026-12-26

## F-22 — Réalisé

- Palette communauté ajustée pour les contrastes WCAG AA (badges, réputation, texte secondaire, chat et hub).
- Libellés sémantiques explicites pour avatars, badges, réputation, titres de section et actions principales ; tooltips ajoutés aux boutons iconiques de la communauté.
- Réactions du chat avec zone tactile agrandie et état sélectionné exposé ; pièces jointes et fermeture plein écran accessibles.
- Test automatisé des contrastes, des libellés uniques et du rendu à 200 % (`test/community_accessibility_test.dart`).
- Validation : 30 tests Flutter ciblés réussis, `flutter analyze lib/features/community_chat` sans erreur.

## F-22 — Écarts restants

- Localisation anglaise V1 non disponible : aucune configuration `l10n` dans Flutter, locale forcée en `fr_FR` dans `main.dart`, sélecteur de langue seulement partiel dans `settings_page.dart`.
- Une localisation complète impose un socle `flutter_localizations`/`gen-l10n`, l’extraction des chaînes de toute l’application, la persistance de la locale et la traduction complète ; une traduction partielle de la communauté serait incohérente.
- Validation manuelle avec TalkBack/VoiceOver sur appareil physique non réalisée ; les tests automatisés ne remplacent pas ce contrôle.
- Les cinq avertissements restants dans `community_chat` concernent `DropdownButtonFormField.value` déprécié ; ils sont laissés pour préserver le comportement de mise à jour des sélecteurs.

## Analytics 16.1 / 16.3 — Écarts restants

- Aucun SDK, stockage ou pipeline d’événements analytics n’existe dans les dépôts.
- Aucun mécanisme de consentement, d’identifiant pseudonyme tournant, d’agrégation par zone ou de politique de rétention n’est disponible.
- Les événements `community_*` de la spécification ne sont donc pas émis ; les simuler ou envoyer les données sans consentement violerait 16.3.
- Prérequis avant implémentation : choix du prestataire/stockage, écran de consentement avec refus, pseudonymisation, agrégats géographiques minimaux, exclusion stricte du contenu des messages et durée de conservation.

## Validation

- `flutter test` ciblé : 30 tests réussis (accessibilité, entités F-19, gouvernance, cache F-24, blocs chat).
- `flutter analyze lib/features/community_chat` : 0 erreur, 5 infos de dépréciation.
- Backend : ESLint ciblé sans erreur ; Jest ciblé `src/chat`, `src/preferences`, `src/incidents/incidents.service.spec.ts` : 82 tests réussis.
