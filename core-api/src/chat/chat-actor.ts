import type { UserProfile } from '../auth/auth.service';

export interface ChatActor {
  id: string;
  role: string;
  pseudo: string;
  photoUrl: string | null;
  emailVerified: boolean;
  dateCreation: Date;
}

export function actorFromProfile(user: UserProfile): ChatActor {
  return {
    id: user.uid,
    role: user.role || 'user',
    pseudo: user.nom || user.email,
    photoUrl: user.photoUrl ?? null,
    emailVerified: user.emailVerified,
    dateCreation: new Date(user.dateCreation),
  };
}
