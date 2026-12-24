-- ============================================================
-- M7: Client Workshop Booking
-- Project Unwind
-- ============================================================
-- Migration status:
-- Development branch: book-session-dev
-- Development migration: Applied
-- Production migration: Pending
--
-- The original migration was executed through Neon SQL Editor.
-- This file records the schema changes and verification queries.
-- It is NOT an executable schema migration.
--
-- Modified tables:
--   booking_requests
--   booking_status_events
--
-- New table:
--   booking_request_alternatives
--
-- Major changes:
--   1. Organization and contact information.
--   2. Workshop requirements and venue information.
--   3. Unique booking references.
--   4. Client-scoped idempotency keys.
--   5. Request payload fingerprints.
--   6. Indicative pricing.
--   7. Request expiry and acknowledgement.
--   8. Alternative workshop schedules.
--   9. Status event actor types and reasons.
--  10. One blocking workshop per expert per IST day.
--
-- Existing expert security and approval controls retained.
-- ============================================================

-- Verify table columns.

SELECT
    table_name,
    column_name,
    data_type,
    is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
AND table_name IN (
    'booking_requests',
    'booking_status_events',
    'booking_request_alternatives'
)
ORDER BY table_name, ordinal_position;

-- Verify database constraints.

SELECT
    conrelid::regclass AS table_name,
    conname AS constraint_name,
    pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid IN (
    'public.booking_requests'::regclass,
    'public.booking_status_events'::regclass,
    'public.booking_request_alternatives'::regclass
)
ORDER BY table_name, constraint_name;

-- Verify indexes.

SELECT
    tablename,
    indexname,
    indexdef
FROM pg_indexes
WHERE schemaname = 'public'
AND tablename IN (
    'booking_requests',
    'booking_status_events',
    'booking_request_alternatives'
)
ORDER BY tablename, indexname;

-- TODO:
-- Recover the original executable migration before
-- applying M7 schema changes to production.