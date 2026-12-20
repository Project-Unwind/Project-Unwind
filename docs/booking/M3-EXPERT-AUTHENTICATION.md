# Project Unwind — Book a Session
## M3: Expert Authentication and Session Security

- **Completion date:** 8 December 2026
- **Branch:** feature/book-a-session
- **Status:** Development implementation and testing complete
- **Production deployment:** Pending

## 1. Objective

Implement an independent, secure authentication system for onboarded Unwind experts without compromising existing member and administrator authentication systems.

## 2. Implemented capabilities

- Case-insensitive expert username and password authentication.
- Dedicated expert access and refresh JWTs.
- Independent authentication secrets, audiences and token purposes.
- Refresh token rotation and replay detection.
- Multiple device sessions.
- Individual device revocation.
- Current-device logout and logout across all devices.
- Expert password recovery through verified email.
- Single-use, time-limited password reset tokens.
- Automatic session invalidation following account suspension, expert suspension or email identity changes.
- Transactional security event logging.
- Request validation, origin protection and rate limiting.
- Sensitive transactional email error sanitization.

## 3. Authentication configuration

| Parameter | Configuration |
|---|---|
| JWT algorithm | HS256 |
| Access token lifetime | 15 minutes |
| Absolute session lifetime | 30 days |
| Password reset lifetime | 15 minutes |
| Password reset cooldown | 60 seconds |
| Minimum password length | 12 characters |
| Maximum password size | 72 UTF-8 bytes |
| Password hashing | bcrypt |
| Refresh token hashing | SHA-256 |
| Reset token entropy | 256 bits |
| JWT issuer | unwind-expert-auth |
| Access audience | unwind-expert-api |
| Refresh audience | unwind-expert-refresh |

Required environment variables:

- BOOKING_EXPERT_ACCESS_SECRET
- BOOKING_EXPERT_REFRESH_SECRET

Both secrets must contain 128 hexadecimal characters generated from 64 cryptographically random bytes. They must be different from each other and must not reuse existing member JWT or booking OTP secrets.

Secret values must never be committed.

## 4. API endpoints

Base path: `/api/booking/expert/auth`

| Method | Endpoint | Expert access token required |
|---|---|---|
| POST | /login | No |
| POST | /refresh | No — refresh cookie required |
| GET | /me | Yes |
| GET | /sessions | Yes |
| POST | /logout | Yes |
| POST | /logout-all | Yes |
| DELETE | /sessions/:sessionId | Yes |
| POST | /forgot-password | No |
| POST | /reset-password | No |

State-changing requests require an approved frontend origin.

Refresh tokens are transported through the HttpOnly `unwind_expert_refresh` cookie and are excluded from HTTP authentication response bodies.

## 5. Database changes

Development database branch: `book-session-dev`

### New tables

**booking_expert_refresh_tokens**

Stores hashed refresh token history, generation numbers, issuance timestamps, expiry timestamps, consumption timestamps and revocation timestamps.

Enforces unique token hashes, unique session-generation combinations and a maximum of one unconsumed, unrevoked refresh token per session.

**booking_expert_security_events**

Stores expert authentication and security events with expert identifiers, optional session identifiers, event types, restricted JSON metadata and creation timestamps.

Credentials and plaintext tokens must not be included in security event metadata.

### Modified table

**booking_expert_auth_sessions**

Added columns:

- email_identity_version — BIGINT
- revocation_reason — TEXT
- replay_detected_at — TIMESTAMPTZ

Added constraints for positive email identity versions and replay-related revocation consistency.

Added an index supporting active expert session queries.

### Database triggers

New function:

- invalidate_expert_sessions()

New triggers:

- trg_users_expert_session_invalidation
- trg_expert_session_invalidation

These triggers revoke affected expert sessions and refresh tokens when account eligibility or verified email identity changes.

The existing trg_users_email_identity_version trigger remains operational.

### Email infrastructure

Extended email_logs_email_type_check to support:

- booking_expert_password_reset

### Current booking database inventory

- 18 base tables
- 2 financial views

Production database synchronization remains pending.

## 6. Security architecture

Expert authentication is isolated from ordinary member authentication and administrator authorization.

Protected expert requests verify the JWT and current database session eligibility.

Refresh rotation uses database transactions and row-level locking. Reuse of a consumed refresh token revokes the associated session and token family.

Password reset challenges are hashed, time-limited, single-use and bound to the verified email identity version.

Successful password resets revoke all existing expert sessions.

Account reactivation does not restore previously revoked sessions.

Email changes do not automatically transfer expert authorization to the newly verified email identity.

## 7. Testing results

Final consolidated regression executed on 8 December 2026.

| Test group | Passed |
|---|---:|
| Authentication token regression | 31 |
| Authentication workflow regression | 25 |
| M3 expert authentication | 66 |
| Booking HTTP integration | 25 |
| Expert onboarding and administrative security | 106 |
| Total | 253 |

Results:

- Passed: 253
- Failed: 0
- Skipped: 0
- Cancelled: 0
- Duration: 209.38 seconds

Counts include parent tests reported by the Node.js test runner.

M3 contains 65 individual test cases covering authentication, token security, concurrency, password recovery, session management, HTTP integration, rate limiting and security event integrity.

Tests use the development database, synthetic accounts and mocked email delivery.

## 8. Known limitations and release considerations

- Production browser compatibility with cross-site refresh cookies requires verification.
- Actual Brevo email delivery and sensitive link-tracking behavior require verification.
- Secure expert reverification after an active expert changes email remains unimplemented.
- Rate limiting currently uses process-local storage.
- Password recovery response timing may reveal account eligibility.
- Outstanding reset challenges across suspension and reactivation require further lifecycle review.
- Automatic database-trigger revocations persist revocation reasons but do not independently create security event records.
- Startup-level expert authentication configuration validation remains a hardening opportunity.
- Production database schema synchronization remains pending.
- Expert authentication frontend integration remains pending.
- Account deletion compatibility with expert foreign-key restrictions requires review.

## 9. Next milestone

M4 — WebAuthn and Passkey Authentication.

M4 must reuse the existing expert identity, session infrastructure, token isolation, account eligibility checks and security principles established in M3.

Passkey authentication must not bypass existing expert authorization or email identity restrictions.