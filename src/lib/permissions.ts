import type { UserRole } from '../types';

export const ROLE_LABEL: Record<UserRole, string> = {
  admin: 'Administrador',
  supervisor: 'Supervisor',
  operator: 'Operador',
};

export const ROLE_DESCRIPTION: Record<UserRole, string> = {
  admin: 'Configuración, catálogo, conteos y cierre.',
  supervisor: 'Catálogo, conteos, movimientos y cierre.',
  operator: 'Conteo, lecturas y sincronización.',
};

export function canPublishCatalog(role: UserRole): boolean {
  return role === 'admin' || role === 'supervisor';
}

export function canManageConnection(role: UserRole): boolean {
  return role === 'admin' || role === 'supervisor';
}

export function canCloseSession(role: UserRole): boolean {
  return role !== 'operator';
}

export function canDeleteSession(role: UserRole): boolean {
  return role === 'admin';
}

export function canEditReconciliation(role: UserRole): boolean {
  return role !== 'operator';
}

export function canEditSession(role: UserRole): boolean {
  return role !== 'operator';
}
