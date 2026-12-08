export function workspaceAdmin(role: string) {
  return role === 'admin' || role === 'pseudo_admin';
}

export function roleLabel(role: string) {
  if (role === 'pseudo_admin') return 'Pseudo Admin';
  return role === 'admin' ? 'Admin' : 'User';
}
