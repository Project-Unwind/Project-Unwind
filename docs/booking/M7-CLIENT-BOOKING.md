# M7 — Client Workshop Booking

## 1. Milestone Status

- Implementation: Complete
- Development database migration: Applied
- Frontend build: Passed
- Initial API smoke testing: Passed
- Full integration testing: Pending
- Production deployment: Pending

## 2. Objective

Enable authenticated Unwind users to discover approved experts, submit offline wellness workshop requests, track booking progress and withdraw eligible requests.

## 3. Business Rules

| Rule | Configuration |
|---|---|
| Delivery mode | Offline |
| Working days | Monday–Friday |
| Working hours | 11:00 AM–5:00 PM IST |
| Workshop durations | 60, 90 or 180 minutes |
| Minimum advance notice | 72 hours |
| Maximum booking window | 30 days |
| Maximum workshops per expert | One per day |
| Maximum pending requests per client | 5 |
| Alternative dates | Maximum 2 |
| NGO indicative starting price | INR 100 per workshop |
| Other organization starting price | INR 500 per workshop |
| Pending requests reserve availability | No |
| Request editing | Withdraw and resubmit |
| Withdrawal eligibility | Requested status only |

Indicative prices are non-binding. Final quotations will be introduced in M9.

## 4. Backend Architecture

The implementation follows a layered architecture:

Routes → Validation → Service → Model → PostgreSQL

Responsibilities include:

- Strict request validation.
- Authenticated client eligibility verification.
- Expert availability verification.
- Transactional request creation.
- Idempotency protection.
- Booking reference generation.
- Client-scoped queries.
- Status event recording.
- Pending request expiry reconciliation.
- Conditional request withdrawal.

## 5. API Endpoints

Base path: `/api/booking/client/requests`

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/` | Submit workshop request |
| GET | `/` | List client bookings |
| GET | `/:bookingReference` | Retrieve booking details and timeline |
| POST | `/:bookingReference/withdraw` | Withdraw eligible request |

All endpoints require authenticated and eligible client accounts.

Booking reference format: `UW-BK-YYYY-XXXXXXXX`.

## 6. Frontend Routes

- `/book-a-session/request/:expertId`
- `/book-a-session/request/success/:bookingReference`
- `/book-a-session/my-bookings`
- `/book-a-session/my-bookings/:bookingReference`

### Booking Wizard

1. Expert selection
2. Organization and contact information
3. Workshop requirements
4. Venue and logistics
5. Schedule and alternative dates
6. Review and acknowledgement

### Client Dashboard

The dashboard provides booking metrics, status filters, reference search, pagination, booking details, status timelines and eligible withdrawal actions.

The interface supports responsive layouts, light and dark themes, and glassmorphism navigation.

## 7. Database Changes

Modified tables:

- `booking_requests`
- `booking_status_events`

New table:

- `booking_request_alternatives`

Additional database controls include unique booking references, client-scoped idempotency keys, duration constraints, request expiry timestamps and a partial unique index enforcing one blocking workshop per expert per day.

## 8. Security Controls

- JWT authentication.
- Active and verified account eligibility checks.
- Strict Zod validation.
- Parameterized SQL queries.
- Client-scoped ownership enforcement.
- Transactional request creation.
- SHA-256 request payload fingerprints.
- Read and write rate limiting.
- Existing CSRF protection.
- Explicit response field selection.
- No-store response headers.
- Safe external URL validation.
- No persistent browser storage of private booking form data.
- Existing expert provisioning and majority approval controls retained.

No expert approval triggers or database security constraints were disabled during development.

## 9. Request Expiry

Pending requests become eligible for expiration when their latest proposed workshop start time passes.

Expiry is reconciled during client booking operations. A dedicated background expiration worker has not been implemented in M7.

## 10. Verification Results

### Completed

- Development database migration and schema inspection.
- Backend JavaScript syntax checks.
- Public workshop configuration endpoint.
- Public expert directory endpoint.
- Unknown expert availability handling.
- Unauthenticated client endpoint rejection.
- Frontend production build.
- Manual navigation and interface verification.
- Git whitespace validation.

### Outstanding

- Successful authenticated workshop submission.
- Equivalent-payload idempotency replay.
- Modified-payload idempotency conflict.
- Cross-client ownership isolation.
- Maximum pending request enforcement.
- Populated expert availability verification.
- Request withdrawal lifecycle.
- Request expiry lifecycle.
- Google OAuth booking redirect verification.
- Database conflict testing with populated booking records.

Full integration testing remains pending because the development database does not currently contain a publicly approved expert.

## 11. Known Limitations

- Pending requests do not reserve expert availability.
- Availability must be revalidated before future booking confirmation.
- Final quotation and payment functionality are outside M7.
- Expiry reconciliation is operation-driven rather than continuously scheduled.
- Production migration and deployment have not been performed.
- Full integration test coverage has not yet been established.

## 12. Next Milestone

M8 — Expert Booking Dashboard

Experts will be able to receive, inspect and manage incoming workshop requests through an authenticated expert workspace. Quotation and negotiation functionality will follow in M9.