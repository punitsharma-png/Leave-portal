/**
 * Who hears a company-wide announcement: every active account except the requester and the
 * requester's linked account (the same person). Email addresses are de-duplicated (an HR person
 * may have two accounts) and split into BCC batches.
 */
export interface AudienceUser {
  id: string;
  email: string;
  isActive: boolean;
}

export interface Audience {
  /** in-app recipients (accounts) */
  userIds: string[];
  /** unique, lower-cased addresses */
  emails: string[];
}

export function announcementAudience(
  users: readonly AudienceUser[],
  samePersonIds: readonly string[],
): Audience {
  const excluded = new Set(samePersonIds);
  const excludedEmails = new Set(
    users.filter((u) => excluded.has(u.id)).map((u) => u.email.trim().toLowerCase()),
  );
  const userIds: string[] = [];
  const emails = new Set<string>();
  for (const u of users) {
    if (!u.isActive || excluded.has(u.id)) continue;
    userIds.push(u.id);
    const email = u.email.trim().toLowerCase();
    if (email.includes('@') && !excludedEmails.has(email)) emails.add(email);
  }
  return { userIds, emails: [...emails].sort() };
}

export function batches<T>(items: readonly T[], size: number): T[][] {
  const n = Math.max(1, Math.floor(size));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
  return out;
}
