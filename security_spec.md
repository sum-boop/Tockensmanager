# Security Specification — Multi-User Private Vault Isolation

## 1. Data Invariants
1. **Strict Ownership Isolation**: Every `/users/{userId}` profile document and `/users/{userId}/snapshots/{snapshotId}` snapshot document belongs exclusively to `request.auth.uid == userId`. No user can read, list, create, update, or delete another user's data.
2. **Email Verification Gate**: All read/write operations on user PII (`email`, `displayName`, `photoURL`) and snapshot writes require `request.auth != null` and `request.auth.token.email_verified == true`.
3. **Master Gate Sync**: Writing or reading a snapshot at `/users/{userId}/snapshots/{snapshotId}` requires the parent `/users/{userId}` document to exist and have `ownerId == request.auth.uid`.
4. **No Collection Enumeration**: `allow list` is explicitly denied on `/users` and `/users/{userId}/snapshots` (and catch-all `/{document=**}` defaults to `false`).
5. **Strict Schema & Immutability**: Only allowlisted fields are accepted on `create` (`hasAll` + `hasOnly`) and `update` (`affectedKeys().hasOnly`). `ownerId` and `createdAt` are immutable; `createdAt` and `updatedAt` must equal `request.time`.
6. **Bounded Resource Sizes**: Every string, ID, and array has strict `.size()` bounds; IDs must match `^[a-zA-Z0-9_-]+$` (`<= 128` chars).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated read of profile**: `GET /users/alice` with `auth = null` -> `PERMISSION_DENIED`.
2. **Cross-user profile read (PII leak)**: `GET /users/alice` with `auth.uid = 'bob'` -> `PERMISSION_DENIED`.
3. **Cross-user snapshot read**: `GET /users/alice/snapshots/dashboard` with `auth.uid = 'bob'` -> `PERMISSION_DENIED`.
4. **User list enumeration**: `LIST /users` with `auth.uid = 'bob'` -> `PERMISSION_DENIED`.
5. **Unverified email write**: `SET /users/alice` with `email_verified = false` -> `PERMISSION_DENIED`.
6. **Owner spoofing on create**: `CREATE /users/alice` with `auth.uid = 'bob', ownerId = 'alice'` -> `PERMISSION_DENIED`.
7. **Shadow / ghost field injection**: `CREATE /users/alice` with extra `isAdmin: true` -> `PERMISSION_DENIED`.
8. **Owner reassignment on update**: `UPDATE /users/alice` changing `ownerId` -> `PERMISSION_DENIED`.
9. **Immutable timestamp tampering**: `UPDATE /users/alice` changing `createdAt` or passing client timestamp for `updatedAt` -> `PERMISSION_DENIED`.
10. **ID poisoning**: `GET /users/<150-char-invalid-id>` -> `PERMISSION_DENIED`.
11. **Array Denial-of-Wallet**: `CREATE /users/alice/snapshots/dashboard` with `slots.size() = 500` or `slots[0] = "evil"` -> `PERMISSION_DENIED`.
12. **Orphaned snapshot write**: `CREATE /users/alice/snapshots/dashboard` before `/users/alice` exists -> `PERMISSION_DENIED`.

## 3. Rules Enforcement Verification
- Static lint verified via `@firebase/eslint-plugin-security-rules`.
- Server-side vault isolation independently verified in Node.js (RS256 ID token check + per-user `.memora-vault/users/<sha256>/vault.json` + token-hash-only MCP index).
