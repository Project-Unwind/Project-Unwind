# 🗺️ Unwind — Roadmap

> Status: Actively in development / testing. Priorities may shift as the core feature set stabilizes.

## ✅ Shipped
- Mood tracking
- Private journaling
- Habit builder
- Sleep monitoring
- DASS-21 assessment
- AI-powered emotional support (initial version)
- Admin panel & analytics (initial version)
- Live deployment on Vercel

## 🔨 Now (Stabilization)
- [ ] Finish core testing phase across all features
- [ ] Add automated tests (unit + integration)
- [ ] Document and finalize tech stack in README
- [ ] Harden auth & data privacy (JWT, env secrets, encryption at rest)
- [ ] Fix known bugs from active testing

## 🚀 Next
- [ ] Expand AI emotional support (better prompts, context memory, crisis-safe responses)
- [ ] Polish admin analytics dashboard (usage trends, retention, engagement metrics)
- [ ] Add CI/CD pipeline (GitHub Actions → auto deploy)
- [ ] Mobile-responsive / PWA pass on the client
- [ ] Notifications & reminders (habit streaks, sleep logging, journaling nudges)

## 🌱 Later
- [ ] Additional clinical assessments beyond DASS-21
- [ ] Data export (user can download their own mood/journal history)
- [ ] Therapist/coach collaboration mode (optional shared access)
- [ ] Open contribution guidelines once feature set stabilizes
- [ ] Add license (MIT suggested)
- [ ] Public API / integrations (e.g. wearables for sleep data)

## 💡 Ideas / Exploring
- Community or peer support spaces (moderated, privacy-first)
- Personalized insights ("your mood tends to dip on Mondays")
- Localization / multi-language support

### M6 — Public Booking Pages and Expert Discovery

- [x] Public workshop configuration
- [x] Public expert discovery APIs
- [x] Search, filtering and pagination
- [x] Indicative availability engine
- [x] Public workshop landing page
- [x] Expert directory and profiles
- [x] Responsive design and theme integration
- [x] Rate-limit enforcement verification
- [x] Targeted API smoke tests
- [x] Implementation documentation
- [ ] Populated expert integration verification
- [ ] Production security configuration verification

Status: Implementation complete; outstanding verification documented.

Next milestone: M7 — Client Workshop Request System.


## M7 — Client Workshop Booking

Status: Implementation Complete — Integration Testing Pending

### Completed

- [x] Development database migration
- [x] Workshop scheduling configuration
- [x] Client request validation
- [x] Transactional booking service
- [x] Authenticated booking APIs
- [x] Idempotency implementation
- [x] Six-step booking wizard
- [x] Booking confirmation page
- [x] Client booking dashboard
- [x] Booking details and timeline
- [x] Request withdrawal implementation
- [x] Request expiry reconciliation
- [x] Responsive light and dark themes
- [x] Navigation integration
- [x] Frontend production build
- [x] Initial API smoke testing

### Outstanding

- [ ] Full authenticated booking lifecycle testing
- [ ] Cross-client ownership verification
- [ ] Idempotency and concurrency verification
- [ ] Withdrawal and expiry integration testing
- [ ] Production migration and deployment

### Next Milestone

M8 — Expert Booking Dashboard

- Incoming workshop requests
- Expert-scoped booking access
- Request details and alternative schedules
- Expert request review
- Supported request status transitions
- Preparation for M9 quotation and negotiation
---
*Have a feature request or bug? Open an issue on the repo.*
