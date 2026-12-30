/** Hide the exact inactive-account storage marker; never rewrite active addresses. */
export function loginEmailOf(user?: { id: string; email: string; isActive: boolean } | null): string | null {
  if (!user) return null;
  if (user.isActive) return user.email;
  const marker = `deleted_${user.id}_`;
  let email = user.email;
  while (email.startsWith(marker)) email = email.slice(marker.length);
  // A malformed marker may not contain a recoverable email. Do not display it.
  return /^[^\s@]+@[^\s@]+$/.test(email) ? email : null;
}

export function staffDisplayEmail(user?: { id: string; email: string; isActive: boolean } | null, contactEmail?: string): string {
  return user ? loginEmailOf(user) ?? "Inactive account" : contactEmail || "—";
}
