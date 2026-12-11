export interface PermissionDefinition {
  code: string;
  description: string;
}

// The fixed permission catalog (M02 spec: "كتالوج ثابت يصدر مع كل موديول").
// Each module that ships real write/read actions adds its codes here as it's
// built. gl.* and inventory.move.post are placeholders for M18/M16, which
// don't exist yet — they let the seed set up believable default grants
// (e.g. "a cashier must never get gl.journal.post") ahead of those modules
// landing, so the authorization model doesn't have to be redesigned later.
export const PERMISSION_CATALOG: PermissionDefinition[] = [
  { code: 'org.read', description: 'قراءة بيانات الفروع والمخازن (M01)' },
  { code: 'gl.journal.post', description: 'ترحيل قيد محاسبي (M18)' },
  { code: 'gl.journal.manual', description: 'إنشاء قيد محاسبي يدوي (M18)' },
  { code: 'inventory.move.post', description: 'ترحيل حركة مخزون (M16)' },
];

// Default grants per role code, applied by the seed loader for the roles
// that appear in seed/fake_company.yaml. A real deployment will let the
// tenant's security admin customize this per M02's role-matrix screens —
// these are just sensible starting defaults.
export const DEFAULT_ROLE_PERMISSIONS: Record<string, string[]> = {
  system_admin: ['org.read', 'gl.journal.post', 'gl.journal.manual', 'inventory.move.post'],
  accountant: ['org.read', 'gl.journal.post', 'gl.journal.manual'],
  storekeeper: ['org.read', 'inventory.move.post'],
  sales_rep: ['org.read'],
  branch_manager: ['org.read'],
  cashier: ['org.read'],
};
