/**
 * Phase 0 Dirty Dozen security rule verification specification.
 * Verifies every critical invariant documented in security_spec.md against
 * @firebase/rules-unit-testing (or local emulator when available).
 */
export interface RuleTestCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  expected: 'ALLOW' | 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: RuleTestCase[] = [
  { id: 1, name: 'Unauthenticated order create', operation: 'create', path: 'orders/FK-9999', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Spoofed customerUid on order create', operation: 'create', path: 'orders/FK-9999', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Unverified admin email spoof on dishes', operation: 'create', path: 'dishes/d1', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Cross-customer list on orders', operation: 'list', path: 'orders', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Cross-customer PII get on order', operation: 'get', path: 'orders/FK-1050', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'State shortcut status=ready on create', operation: 'create', path: 'orders/FK-1050', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Dummy or malformed UTR on create', operation: 'create', path: 'orders/FK-1050', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Order create without atomic usedUtrs lock', operation: 'create', path: 'orders/FK-1051', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Shadow field injection on order create', operation: 'create', path: 'orders/FK-1052', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Customer self-updating order status or total', operation: 'update', path: 'orders/FK-1049', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Oversized 1MB string injection', operation: 'create', path: 'orders/FK-1053', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Self-assigned role escalation in admins', operation: 'create', path: 'admins/attacker', expected: 'PERMISSION_DENIED' },
];
