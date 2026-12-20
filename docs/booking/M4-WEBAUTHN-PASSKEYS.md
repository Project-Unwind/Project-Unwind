
# M4 — Expert WebAuthn and Passkey Authentication

## 1. Milestone Overview

Project: Unwind — Book a Session
Branch: feature/book-a-session
Status: Backend implemented and regression tested
Database environment: book-session-dev

M4 introduces WebAuthn-based passkey authentication for expert
accounts while preserving the existing password authentication
and session management infrastructure implemented in M3.

## 2. Objectives

- Introduce passwordless expert authentication.
- Support platform and external authenticators.
- Prevent credential replay and unauthorized registration.
- Maintain independent expert authentication.
- Support multiple passkeys per expert.
- Provide secure credential management.
- Integrate passkeys with existing JWT sessions.
- Enforce database-level security constraints.
- Preserve existing authentication workflows.

## 3. Technology Stack

- Node.js 22+
- Express.js 5
- PostgreSQL (Neon)
- SimpleWebAuthn Server 14.1.0
- WebAuthn / FIDO2
- JWT
- Bcrypt
- Zod
- Native Node.js test runner
- Node.js cryptographic APIs

## 4. WebAuthn Configuration

| Property | Configuration |
|---|---|
| Relying party name | Unwind |
| Development RP ID | localhost |
| Development origin | http://localhost:5173 |
| Challenge entropy | 256 bits |
| Challenge validity | 5 minutes |
| Challenge storage | SHA-256 hash |
| Authenticator timeout | 120 seconds |
| User verification | Required |
| Resident credentials | Required |
| Attestation | None |
| Maximum active passkeys | 10 per expert |
| Supported algorithms | ES256, RS256, EdDSA |
| Authentication flow | Username-first |
| Password fallback | Supported |

### Environment Variables

- BOOKING_WEBAUTHN_RP_NAME
- BOOKING_WEBAUTHN_RP_ID
- BOOKING_WEBAUTHN_ORIGIN
- FRONTEND_URL

Production requires an explicitly configured HTTPS origin
and compatible relying party ID.

## 5. Architecture

Password authentication and WebAuthn authentication share
the M3 expert session issuance infrastructure.

Authentication methods:

1. Expert username and password.
2. Expert username and registered passkey.

Both methods issue:

- Expert access JWT.
- Rotating refresh token.
- Database-backed authentication session.
- Authentication security event.

Access token lifetime: 15 minutes.
Absolute session lifetime: 30 days.

Passkey-authenticated sessions additionally reference the
credential used during authentication.

## 6. Passkey Registration

Registration requires:

- An authenticated expert session.
- An eligible linked Unwind account.
- Current verified email identity.
- Expert password confirmation.
- Available credential capacity.

Registration challenges are bound to:

- Expert identity.
- Initiating authentication session.
- Current email identity version.
- Challenge purpose.
- Expiration timestamp.

The server verifies the WebAuthn registration response,
expected origin, relying party ID, user presence and
user verification.

Successful registration stores the credential public key,
credential identifier, authenticator counter, backup
metadata, transports and email identity version.

Private keys and biometric information are not collected
or stored by Unwind.

## 7. Passkey Authentication

Authentication follows a username-first workflow.

1. Receive expert username.
2. Validate account eligibility.
3. Generate authentication challenge.
4. Return eligible credential identifiers.
5. Receive authenticator assertion.
6. Validate challenge and credential ownership.
7. Verify cryptographic signature.
8. Validate origin, RP ID and user verification.
9. Validate authenticator counter.
10. Update credential usage metadata.
11. Issue expert authentication session.

Unknown or ineligible accounts receive dummy credential
options to reduce direct account disclosure.

This does not completely eliminate account enumeration
through timing or credential-list differences.

## 8. Credential Management

Experts can:

- Register additional passkeys.
- List active passkeys.
- Rename passkeys.
- Identify the current session's passkey.
- Revoke passkeys.

Credential revocation requires password confirmation.

Revocation automatically invalidates sessions authenticated
using the revoked credential and their refresh token history.

Unrelated password sessions remain unaffected.

Credentials are soft-revoked rather than immediately deleted.

## 9. Password Recovery Policy

Requesting password recovery does not revoke existing
credentials or authentication sessions.

Successful password recovery performs the following
operations within a database transaction:

- Update expert password hash.
- Consume the password recovery challenge.
- Invalidate remaining password recovery challenges.
- Revoke all expert authentication sessions.
- Revoke refresh token history.
- Revoke all registered expert passkeys.
- Invalidate pending WebAuthn challenges.
- Record password recovery completion.

The expert must authenticate using the replacement password
before registering new passkeys.

Recovery affects only the targeted expert account.

## 10. API Endpoints

Base path:

/api/booking/expert/auth/passkeys

| Method | Endpoint | Authentication |
|---|---|---|
| POST | /register/options | Expert JWT and password |
| POST | /register/verify | Expert JWT |
| POST | /authenticate/options | Public |
| POST | /authenticate/verify | Public |
| GET | / | Expert JWT |
| PATCH | /:passkeyId | Expert JWT |
| DELETE | /:passkeyId | Expert JWT and password |

Public endpoints remain subject to origin validation,
request validation and rate limiting.

Successful passkey authentication returns an access token
and sets an HTTP-only refresh cookie.

Refresh tokens are excluded from JSON responses.

## 11. Rate Limiting

| Operation | Limit |
|---|---|
| Authentication options | 15 requests/minute/IP |
| Authentication verification | 20 requests/15 minutes/IP |
| Password-confirmed operations | 20 requests/15 minutes/IP |
| Password-confirmed operations | 10 requests/15 minutes/expert |
| Registration verification | 10 requests/minute/expert |
| Credential management | 30 requests/minute/expert |

Current rate limiting is application-instance based.
Distributed enforcement requires future infrastructure.

## 12. Database Infrastructure

Modified tables:

- booking_expert_passkeys
- booking_expert_auth_sessions
- booking_expert_auth_challenges
- booking_expert_security_events

New credential fields:

- email_identity_version

New session fields:

- passkey_id

New challenge fields:

- session_id

Database constraints enforce:

- Credential ownership.
- Session and credential association.
- Challenge and session association.
- Positive email identity versions.
- Valid unsigned 32-bit authenticator counters.
- Consistent credential backup state.
- Correct authentication method binding.
- Registration and authentication challenge purpose.

Database SQL documentation:

- sql/M4-webauthn.sql
- sql/M4-passkey-security.sql

These scripts depend on the M0-M3 database schema and
must not be reapplied to the existing development database.

## 13. Database Security Functions

### invalidate_revoked_passkey_sessions()

Automatically revokes authentication sessions associated
with a revoked passkey and their refresh token history.

### invalidate_expert_security_challenges()

Invalidates pending security challenges when:

- Linked user email identity changes.
- Linked user account becomes ineligible.
- Linked user loses verified email status.
- Expert account becomes ineligible.
- Expert verified email identity changes.
- Expert password hash changes.

### Security Triggers

- trg_passkey_session_invalidation
- trg_expert_challenge_invalidation
- trg_users_expert_challenge_invalidation

Both functions and all three triggers were verified
against the development database definitions.

## 14. Security Events

Implemented WebAuthn security events:

- passkey_registered
- passkey_login_success
- passkey_renamed
- passkey_revoked

Reserved event:

- passkey_counter_anomaly

Counter rollback rejection is implemented and tested.

Dedicated counter-anomaly event recording is deferred
until cryptographically verified anomalies can be
distinguished from unauthenticated forged requests.

## 15. Challenge Retention Policy

Current challenge lifetime: 5 minutes.

Proposed operational retention:

- Expired WebAuthn challenges: 7 days.
- Consumed WebAuthn challenges: 7 days.
- Anonymous WebAuthn challenges: 7 days after expiry.
- Cleanup frequency: Daily.
- Cleanup batch size: 1,000 records.
- Active challenges must not be deleted.

Automated cleanup is not implemented.

Cleanup should be integrated into a centralized
maintenance workflow with explicit challenge-type
filtering and safe expiration checks.

Final development challenge inventory: 0 records.

## 16. Testing Infrastructure

Test files:

- tests/booking/expertPasskey.integration.test.js
- tests/helpers/virtualAuthenticator.js

The virtual authenticator uses Node.js cryptographic
APIs to generate actual EC key pairs and signed
WebAuthn authentication assertions.

Tests use synthetic expert accounts and the isolated
Neon development database.

HTTP tests mount the actual expert authentication
router on an isolated Express server.

Production databases are not used for integration tests.

## 17. Dedicated M4 Test Results

| Testing phase | Passed | Failed |
|---|---:|---:|
| Initial lifecycle tests | 31 | 0 |
| Adversarial security tests | 65 | 0 |
| Final integration tests | 76 | 0 |

The final suite contains 75 individual subtests
and one parent test.

These are successive expansions of the same suite,
not independent additive test counts.

Final standalone execution time: 97.59 seconds.

## 18. Consolidated Regression Results

Command:

node --test --test-concurrency=1 tests/booking/*.test.js

| Test suite | Passed |
|---|---:|
| Authentication token regression | 31 |
| Authentication workflow regression | 25 |
| M3 expert authentication | 66 |
| M4 WebAuthn authentication | 76 |
| Booking HTTP integration | 25 |
| Onboarding and administration | 106 |
| Total | 329 |

Final results:

- Tests passed: 329
- Tests failed: 0
- Tests skipped: 0
- Tests cancelled: 0
- Tests marked TODO: 0
- Execution time: 321.43 seconds
- Success rate: 100%

Dependency audits:

- npm audit: 0 reported vulnerabilities
- npm audit --omit=dev: 0 reported vulnerabilities

Git whitespace validation passed.

## 19. Verified Security Scenarios

- Incorrect origin rejection.
- Incorrect relying party ID rejection.
- Missing user presence rejection.
- Missing user verification rejection.
- Forged signature rejection.
- Registration challenge replay rejection.
- Authentication challenge replay rejection.
- Expired challenge rejection.
- Authenticator counter rollback rejection.
- Cross-expert credential manipulation rejection.
- Cross-session registration challenge rejection.
- Concurrent duplicate registration rejection.
- Concurrent duplicate authentication rejection.
- Concurrent duplicate counter rejection.
- Password recovery credential invalidation.
- Account suspension challenge invalidation.
- Email identity change invalidation.
- Refresh cookie rotation.
- Current credential revocation and cookie clearing.
- Database-level credential ownership enforcement.

## 20. Outstanding Production Requirements

- Frontend WebAuthn integration.
- Real browser and physical authenticator testing.
- Synced and multi-device passkey compatibility testing.
- Browser extension-result compatibility review.
- Production RP ID and HTTPS origin configuration.
- Cross-site refresh cookie compatibility.
- Distributed rate limiting.
- Automated challenge cleanup.
- Dedicated counter-anomaly auditing.
- Complete M0-M3 SQL versioning.
- Production database schema synchronization.
- Active expert email identity recovery workflow.
- Complete production security assessment.

Passing integration tests do not establish complete
production readiness or eliminate all security risks.

## 21. Milestone Conclusion

M4 backend functionality is implemented and verified
within the defined integration testing scope.

Password and passkey authentication share a unified
expert session infrastructure.

The next planned milestone is M5:
Expert Profile Management.
