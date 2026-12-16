// Pure presentational rules for the «حسابي» account page.
// No runtime imports — runs under node --test.

/** Returns the single character to show inside the avatar circle. */
export function avatarInitial(name: string | null, email: string | null): string {
  const trimName = name?.trim();
  if (trimName) return trimName[0];
  const trimEmail = email?.trim();
  if (trimEmail) return trimEmail[0].toUpperCase();
  return "؟";
}

/** Returns the display name, falling back to «زبون» for blank or missing values. */
export function displayName(name: string | null | undefined): string {
  const t = name?.trim();
  return t ? t : "زبون";
}
