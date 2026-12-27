export type RoleLabel = 'DEV' | 'FND';

/**
 * Client-side presentation mapping only. Roles never grant server permissions
 * and are intentionally not stored in the database.
 */
const ROLE_BY_USERNAME: Record<string, RoleLabel[]> = {
  akimxree: ['DEV'],
  renelwerfer: ['FND'],
};

export function rolesForUsername(username?: string | null): RoleLabel[] {
  if (!username) return [];
  return ROLE_BY_USERNAME[username.trim().toLowerCase()] ?? [];
}

export function DevBadge({ username }: { username?: string | null }) {
  const roles = rolesForUsername(username);
  if (!roles.length) return null;
  return <>{roles.map((role) => <span key={role} className={`oc-dev-badge oc-role-badge--${role.toLowerCase()}`}>{role}</span>)}</>;
}
