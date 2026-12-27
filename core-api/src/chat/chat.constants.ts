export const CHAT_REACTIONS = ['👍', '✅', '🙏', '⚠️'] as const;
export type ChatReactionEmoji = (typeof CHAT_REACTIONS)[number];
export const CHAT_USEFUL_REACTION: ChatReactionEmoji = '👍';
export const CHAT_VERIFIER_CONFIRMATIONS_THRESHOLD = 3;

export const CHAT_REPORT_REASONS = [
  'spam',
  'harcelement',
  'haine',
  'desinformation',
  'illegal',
  'donnees_personnelles',
  'autre',
] as const;
export type ChatReportReason = (typeof CHAT_REPORT_REASONS)[number];

export const CHAT_HELP_TYPES = [
  'panne',
  'pneu',
  'batterie',
  'carburant',
  'blocage',
  'autre',
] as const;
export type ChatHelpType = (typeof CHAT_HELP_TYPES)[number];

export const CHAT_MODERATION_DECISIONS = [
  'dismiss',
  'hide',
  'delete',
  'warn',
  'suspend_24h',
  'suspend_7d',
  'ban',
  'lock_channel',
  'unlock_channel',
] as const;
export type ChatModerationDecision = (typeof CHAT_MODERATION_DECISIONS)[number];

export const CHAT_CHARTER_VERSION = '1.0';
export const CHAT_CHARTER_TITLE = 'Ici, on s’entraide sur la route.';
export const CHAT_CHARTER_RULES = [
  'Respecter les autres, même en désaccord.',
  'Ne pas publier de propos haineux, menaçants ou discriminatoires.',
  'Ne pas partager de données personnelles sans accord.',
  'Ne pas diffuser de fausses alertes.',
  'Ne pas faire de publicité non autorisée.',
  'Ne pas utiliser le chat en conduisant.',
  'Signaler les contenus problématiques.',
  'Accepter la modération et les décisions de recours.',
];

export const CHAT_URGENT_REPORT_REASONS = [
  'harcelement',
  'haine',
  'illegal',
  'donnees_personnelles',
] as const;

export const CHAT_MESSAGE_MAX_LENGTH = 1000;
export const CHAT_EDIT_WINDOW_MINUTES = 5;
export const CHAT_INCIDENT_WRITE_RADIUS_METERS = 10000;
export const CHAT_HELP_ARCHIVE_DELAY_DAYS = 7;
export const CHAT_HELP_READ_ONLY_DELAY_DAYS = 7;
export const CHAT_INCIDENT_CLOSE_WRITE_HOURS = 24;
export const CHAT_INCIDENT_ARCHIVE_DAYS = 7;
export const CHAT_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
export const CHAT_ATTACHMENT_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
];

export const CHAT_VERIFIED_RATE_LIMITS = {
  perMinute: 10,
  perDay: 100,
  newAccountPerMinute: 3,
  newAccountPerDay: 20,
};

export const CHAT_REPORT_DAILY_LIMIT = 5;
export const CHAT_IMAGE_DAILY_LIMIT = 5;
export const CHAT_ATTACHMENT_PRESIGN_EXPIRES_SECONDS = 300;
export const CHAT_TYPING_MAX_CHANNEL_MEMBERS = 50;

export const CHAT_HELP_LABELS: Record<ChatHelpType, string> = {
  panne: 'Panne',
  pneu: 'Pneu crevé',
  batterie: 'Batterie',
  carburant: 'Carburant',
  blocage: 'Blocage',
  autre: 'Entraide',
};

export const DEFAULT_CHAT_ZONES = [
  {
    city: 'Douala',
    quartier: 'Akwa',
    latitude: 4.0483,
    longitude: 9.7043,
  },
  {
    city: 'Douala',
    quartier: 'Bonapriso',
    latitude: 4.0319,
    longitude: 9.7072,
  },
  {
    city: 'Douala',
    quartier: 'Bonabéri',
    latitude: 4.0811,
    longitude: 9.6705,
  },
  {
    city: 'Douala',
    quartier: 'Deïdo',
    latitude: 4.0625,
    longitude: 9.7059,
  },
  {
    city: 'Douala',
    quartier: 'Makepe',
    latitude: 4.0653,
    longitude: 9.7526,
  },
  {
    city: 'Yaoundé',
    quartier: 'Bastos',
    latitude: 3.8845,
    longitude: 11.5143,
  },
  {
    city: 'Yaoundé',
    quartier: 'Mvan',
    latitude: 3.8377,
    longitude: 11.4999,
  },
  {
    city: 'Yaoundé',
    quartier: 'Nlongkak',
    latitude: 3.8792,
    longitude: 11.5277,
  },
  {
    city: 'Yaoundé',
    quartier: 'Mvog-Mbi',
    latitude: 3.8689,
    longitude: 11.5286,
  },
  {
    city: 'Yaoundé',
    quartier: 'Centre',
    latitude: 3.8667,
    longitude: 11.5167,
  },
] as const;

export const CHAT_ZONE_RETENTION_DAYS = 30;
export const CHAT_INCIDENT_RETENTION_DAYS = 7;
export const CHAT_HELP_RETENTION_DAYS = 7;
export const CHAT_REPORT_RETENTION_DAYS = 365;
export const CHAT_ACTION_RETENTION_DAYS = 730;
export const CHAT_DIGEST_RETENTION_DAYS = 7;
export const CHAT_APPEAL_SLA_HOURS = 72;
export const CHAT_QUIET_TIMEZONE_OFFSET_MINUTES = 60;

export const CHAT_MODERATION_TEMPLATES = [
  {
    id: 'spam_delete',
    title: 'Spam ou publicité',
    action: 'delete',
    body: 'Votre message a été supprimé car il constitue du spam ou de la publicité non autorisée.',
  },
  {
    id: 'harassment_warn',
    title: 'Harcèlement — avertissement',
    action: 'warn',
    body: 'Merci de respecter la charte : les propos intimidants ou harcelants ne sont pas tolérés.',
  },
  {
    id: 'hate_delete',
    title: 'Propos haineux',
    action: 'delete',
    body: 'Votre message a été supprimé en raison de propos haineux ou discriminatoires.',
  },
  {
    id: 'false_alert_suspend',
    title: 'Fausse alerte',
    action: 'suspend_24h',
    body: 'Votre compte est suspendu 24 heures pour diffusion d’une fausse alerte routière.',
  },
  {
    id: 'report_dismissed',
    title: 'Signalement non retenu',
    action: 'dismiss',
    body: 'Après examen, aucune infraction à la charte n’a été retenue pour ce contenu.',
  },
] as const;

export const CHAT_FAQ = [
  {
    id: 'report',
    question: 'Comment signaler un message ?',
    answer:
      'Utilisez le menu du message puis « Signaler ». Le message est masqué pour vous et l’équipe de modération reçoit votre signalement.',
  },
  {
    id: 'status',
    question: 'Comment suivre mon signalement ?',
    answer:
      'Le statut du signalement est consultable dans l’application. Les signalements graves sont traités sous 2 heures et les autres sous 24 heures.',
  },
  {
    id: 'privacy',
    question: 'Mes messages sont-ils privés ?',
    answer:
      'Les échanges sont visibles des membres autorisés du salon et peuvent être examinés par la modération uniquement dans le cadre d’un signalement.',
  },
  {
    id: 'driving',
    question: 'Pourquoi le chat est-il bloqué en conduite ?',
    answer:
      'Pendant un guidage actif, la sécurité prime : le chat passe en lecture seule. Un passager peut activer explicitement le mode passager.',
  },
  {
    id: 'mute',
    question: 'Comment couper les notifications d’un salon ?',
    answer:
      'Chaque salon peut être mis en sourdine. Vous pouvez aussi définir une plage horaire de silence dans les préférences.',
  },
  {
    id: 'appeal',
    question: 'Comment contester une sanction ?',
    answer:
      'Vous pouvez déposer un recours depuis l’application. Une décision est rendue sous 72 heures pour les sanctions temporaires et les bannissements.',
  },
] as const;
