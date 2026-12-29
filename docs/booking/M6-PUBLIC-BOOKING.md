# M6 — Public Booking Pages and Expert Discovery

**Project:** Project Unwind — Book a Session  
**Date:** December 24, 2026  
**Branch:** `feature/book-a-session`  
**Status:** Implementation complete; targeted smoke tests passed.

---

## 1. Objective

Introduce a secure, responsive public workshop discovery experience that allows institutions and organizations to explore eligible mental wellness experts and indicative workshop availability without authentication.

Actual booking submission is reserved for M7.

## 2. Workshop configuration

| Parameter | Configuration |
|---|---|
| Service | Mental wellness workshops |
| Delivery mode | Offline |
| Timezone | Asia/Kolkata |
| Operating days | Monday–Friday |
| Operating hours | 11:00–17:00 IST |
| Supported durations | 60, 90 and 180 minutes |
| Maximum workshops | One per expert per day |
| Availability horizon | 30 days |
| Slot generation interval | 30 minutes |
| Currency | INR |
| Pricing | Customized quotation |
| Booking submission | Disabled |
| Authentication for browsing | Not required |

Supported client categories include institutions, colleges, organizations, NGOs and other groups.

Workshops are educational and wellness-oriented. Clinical consultations, individual therapy and online sessions are outside the initial release scope.

## 3. Backend architecture

### Configuration

- `backend/src/config/booking/workshop.config.js`

Defines workshop configuration and booking statuses that block availability.

### Models

- `backend/src/models/booking/publicExpertProfile.model.js`
- `backend/src/models/booking/publicExpertAvailability.model.js`

Responsible for public profile retrieval, search, filtering, pagination and indicative availability calculation.

### Routes

- `backend/src/routes/booking/publicExpertProfile.routes.js`

Provides public endpoints, request validation, rate limiting and consistent response structures.

## 4. Public API contracts

Base path:

`/api/booking/public/experts`

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/config` | Workshop configuration |
| GET | `/` | Public expert directory |
| GET | `/:expertId` | Individual public expert profile |
| GET | `/:expertId/availability` | Indicative expert availability |

### Directory query parameters

| Parameter | Default | Restrictions |
|---|---|---|
| page | 1 | Integer, 1–10000 |
| limit | 20 | Integer, 1–50 |
| search | Optional | Maximum 100 characters |
| category | Optional | Maximum 100 characters |
| city | Optional | Maximum 100 characters |
| language | Optional | Maximum 50 characters |

Unknown query parameters are rejected.

Expert identifiers must be valid UUIDs.

### Response structure

Successful responses use the following envelope:

```json
{
  "status": "success",
  "data": {}
}
```

Directory responses contain an `experts` array and a `pagination` object containing `page`, `limit`, `total` and `totalPages`.

Availability responses contain:

- expertId
- timezone
- indicative
- windowDays
- days

Each available day contains its date and available slots. Each slot contains duration, startTime and endTime.

### HTTP status codes

| Code | Meaning |
|---|---|
| 200 | Successful retrieval |
| 400 | Invalid request parameters |
| 404 | Expert not publicly available |
| 429 | Rate limit exceeded |
| 500 | Unexpected server error |

## 5. Public expert visibility

Public expert discovery, profile retrieval and availability use the existing `booking_public_expert_profiles` database view.

The architecture centralizes public listing eligibility rather than relying on frontend visibility controls.

Public responses use explicit field allowlists.

Private authentication information, contact details, identity documents, internal moderation information and private booking information are excluded from the selected response fields.

Populated profile and nested credential privacy verification remains pending.

## 6. Availability engine

The availability engine accounts for:

- Public expert eligibility.
- Monday–Friday operating restrictions.
- Operating hours and supported durations.
- Expert-specific weekly availability.
- Expert-specific unavailability periods.
- Existing bookings.
- Past date and time exclusion.
- One-workshop-per-day availability restriction.

Where no weekly availability records exist, the standard workshop operating schedule is used as an indicative fallback.

The following booking statuses block availability:

- confirmed
- in_progress
- completed
- reschedule_requested

A blocking booking excludes the corresponding day from public availability.

Availability responses do not disclose client identities or private booking details.

Public availability is informational and does not reserve a workshop.

## 7. Database integrity

M6 introduces no database schema changes.

Existing database constraints include:

- Valid booking date ranges.
- GiST exclusion constraint preventing overlapping blocking bookings for the same expert.
- Offline delivery restriction.
- Positive participant counts.
- Nonnegative final pricing.
- INR currency restriction.
- 30% advance payment configuration.
- 80% expert and 20% Unwind revenue distribution.

The existing overlap constraint does not independently enforce one workshop per expert per calendar day.

Concurrency-safe daily booking enforcement must be implemented before actual booking confirmation becomes operational.

## 8. Security controls

| Control | Implementation |
|---|---|
| Rate limiting | 90 requests per 60 seconds |
| Rate-limit scope | Shared public expert router |
| Input validation | Strict Zod schemas |
| Identifier validation | UUID validation |
| SQL injection mitigation | Parameterized SQL queries |
| Response privacy | Explicit field allowlists |
| Cache protection | Cache-Control: no-store |
| MIME protection | X-Content-Type-Options: nosniff |
| Pagination protection | Maximum 50 results per request |
| Expert visibility | Database-backed public eligibility |
| Security middleware | Existing application security headers |

Local rate-limit enforcement has been verified.

Production reverse-proxy configuration and distributed rate-limit behavior require deployment verification.

## 9. Frontend architecture

### Public routes

- `/book-a-session`
- `/book-a-session/experts`
- `/book-a-session/experts/:expertId`

### Pages and shared components

- `client/src/pages/Booking/Public/BookingLandingPage.jsx`
- `client/src/pages/Booking/Public/ExpertDirectoryPage.jsx`
- `client/src/pages/Booking/Public/PublicExpertProfilePage.jsx`
- `client/src/pages/Booking/Public/PublicBookingShared.jsx`
- `client/src/pages/Booking/Public/PublicBooking.css`

### API integration

- `client/src/services/booking/publicBooking.service.js`
- `client/src/hooks/booking/usePublicBooking.js`

### Application integration

- `client/src/App.jsx`
- `client/src/components/landing/Navbar.jsx`

### User experience

The implementation includes:

- Responsive workshop landing page.
- Expert search, filters and pagination.
- Public expert profiles.
- Indicative availability calendar.
- Loading, error and empty states.
- Request cancellation and retry handling.
- Existing Unwind branding.
- Persistent light and dark themes.
- Desktop and mobile navigation.
- Page titles and meta descriptions.
- Controlled coming-soon workshop request action.

## 10. Testing results

### Public API smoke tests

| Test | Expected | Actual | Result |
|---|---|---|---|
| Workshop configuration | 200 | 200 | PASS |
| Public expert directory | 200 | 200 | PASS |
| Valid pagination | 200 | 200 | PASS |
| Excessive page size | 400 | 400 | PASS |
| Invalid page | 400 | 400 | PASS |
| Unknown parameter | 400 | 400 | PASS |
| Invalid expert UUID | 400 | 400 | PASS |
| Unknown expert | 404 | 404 | PASS |
| Unknown expert availability | 404 | 404 | PASS |
| SQL injection-style search | 200 | 200 | PASS |
| Unexpected config parameter | 400 | 400 | PASS |

**Result: 11/11 passed.**

The SQL injection-style input test verifies request handling but is not a comprehensive SQL injection assessment.

### Rate-limit enforcement

| Metric | Result |
|---|---|
| Successful requests | 90 |
| First blocked request | 91 |
| Blocked response | HTTP 429 |
| Result | PASS |

### Additional verification

- Security headers verified.
- Database overlap constraint verified.
- Frontend production build passed.
- Git working tree clean after implementation commits.

Full regression testing was not performed as part of this targeted M6 verification.

## 11. Known limitations

- Populated expert availability and privacy integration tests remain pending.
- Hidden, suspended and revoked expert scenarios require populated test fixtures.
- Production proxy and rate-limit behavior require deployment verification.
- Pricing units remain unresolved; quotation-based pricing is used instead.
- Availability defaults to the standard operating schedule when no expert-specific records exist.
- Availability is not a reservation or booking guarantee.
- Authentication-aware workshop submission is deferred to M7.
- Transactional daily booking enforcement is not yet implemented.
- Query performance under large expert datasets remains unverified.
- Client-rendered metadata provides limited search-engine discoverability compared with server-rendered pages.

## 12. Implementation commits

| Commit | Description |
|---|---|
| 372412d | Align profile readiness with available document counts |
| 01ba9a8 | Define public workshop configuration |
| 8842ea2 | Implement public expert discovery and indicative availability APIs |
| f25e31b | Add public booking API service and resource hooks |
| d5e1f67 | Build public workshop pages and expert profiles with theme support |
| ebeac7c | Integrate Book a Session into landing navbar |

## 13. M7 handover

M7 introduces the authenticated client workshop request system.

Required integration work:

- Client authentication and authorization.
- Organization and workshop requirement collection.
- Venue and participant information.
- Expert eligibility revalidation.
- Server-side date and duration validation.
- Approved workshop category enforcement.
- Duplicate request prevention.
- Request-specific rate limiting.
- Transactional conflict protection.
- Concurrency-safe one-workshop-per-day enforcement at the appropriate booking lifecycle transition.
- Secure request persistence and status management.

Pending requests must not be treated as confirmed reservations unless an explicit reservation policy is introduced.

Quotation negotiation, consent, payments and settlement remain within their respective future milestones.

## 14. Conclusion

M6 establishes the public discovery foundation for Project Unwind's Book a Session module.

Implementation and targeted smoke testing are complete. Outstanding integration and deployment verification requirements are documented and must be addressed before production booking operations.