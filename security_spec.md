# Security Specification — Flourish Kitchen Firestore Rules

## 1. Data Invariants
1. **Menu Integrity**: Only verified admins (`isAdmin()`) may create, update, or delete `/dishes/{dishId}` or modify `/kitchen/config`. Customers may read them publicly with zero PII exposure.
2. **Verified Order Creation & Ownership**: Every `/orders/{orderId}` document MUST be created by a verified signed-in user (`request.auth.token.email_verified == true`) with `customerUid == request.auth.uid`, `status == 'preparing'`, `paymentStatus == 'received'`, valid UTR/Razorpay format (`^[1-9][0-9]{11}$` or `^pay_[A-Za-z0-9]+$`), and server timestamps `createdAt == request.time && updatedAt == request.time`.
3. **Atomic Payment Uniqueness**: Creating an order MUST atomically create `/usedUtrs/{utr}` in the same write batch (`existsAfter`), and `/usedUtrs/{utr}` cannot be created without an accompanying order (`existsAfter`). `usedUtrs` cannot be listed, updated, or deleted.
4. **PII Isolation**: Customer names, phone numbers, and addresses in `/orders/{orderId}` are ONLY readable (`get` and `list`) by the owning customer (`resource.data.customerUid == request.auth.uid`) or verified admin/staff (`isAdmin()`).
5. **Kitchen Status Transition Integrity**: Customers CANNOT mark their own order `'ready'` or tamper with totals/items/UTR after creation. Only `isAdmin()` may transition an order to `'ready'` or update `smsNotification` metadata.

## 2. The "Dirty Dozen" Payloads (Expected `PERMISSION_DENIED`)
1. Unauthenticated user attempts to create `/orders/FK-9999`.
2. Signed-in user attempts to create an order with `customerUid` set to another user's UID (identity spoofing).
3. Signed-in user with `email_verified: false` (spoofed admin email) attempts to list `/orders` or edit `/dishes/d1`.
4. Signed-in customer attempts to list `/orders` without filtering to `customerUid == request.auth.uid` (query trust attack).
5. Signed-in customer attempts `get` on another customer's order `/orders/FK-1050` (PII leak).
6. Customer attempts to create an order with `status: 'ready'` on creation (state shortcutting).
7. Customer attempts to create an order with an invalid dummy UTR `'000000000000'` or empty UTR.
8. Customer attempts to create `/orders/FK-1051` without atomically creating `/usedUtrs/{utr}` (unpaid/bypass attack).
9. Customer attempts to send a shadow field `isFreeOrder: true` on `/orders/FK-1052` (shadow update / schema poisoning).
10. Customer attempts to update their own order's `status` from `'preparing'` to `'ready'` or mutate `total` from `250` to `1`.
11. Signed-in user attempts to inject a 1MB string into `orderId` or `customerName` (resource exhaustion / denial of wallet).
12. Signed-in non-admin attempts to write to `/admins/{uid}` to grant themselves admin role (privilege escalation).
