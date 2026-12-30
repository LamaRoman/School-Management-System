/** Navigation only; each workspace and API retains its own authorization checks. */
export function workspacePathForRole(role: string): string | null {
  switch (role) {
    case "SUPER_ADMIN": return "/super-admin/schools";
    case "ADMIN": return "/admin";
    case "ACCOUNTANT": return "/accountant";
    case "PARENT": return "/parent";
    case "TEACHER": return "/teacher/dashboard";
    default: return null;
  }
}
