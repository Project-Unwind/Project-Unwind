BEGIN;

-- ============================================
-- M8: EXPERT BOOKING MANAGEMENT
-- ============================================


-- ============================================
-- 1. REJECTION INFORMATION
-- ============================================

ALTER TABLE public.booking_requests

ADD COLUMN rejection_reason_code VARCHAR(40),

ADD COLUMN rejection_explanation VARCHAR(1000),

ADD COLUMN rejected_at TIMESTAMPTZ;


ALTER TABLE public.booking_requests

ADD CONSTRAINT booking_rejection_reason_check

CHECK (
    rejection_reason_code IS NULL
    OR rejection_reason_code IN (
        'schedule_unavailable',
        'outside_expertise',
        'venue_unavailable',
        'logistical_constraints',
        'requirements_mismatch',
        'other'
    )
);


ALTER TABLE public.booking_requests

ADD CONSTRAINT booking_rejection_details_check

CHECK (
    (
        rejection_reason_code IS NULL
        AND rejection_explanation IS NULL
        AND rejected_at IS NULL
    )
    OR
    (
        status = 'rejected'
        AND rejection_reason_code IS NOT NULL
        AND rejection_explanation IS NOT NULL
        AND LENGTH(TRIM(rejection_explanation))
            BETWEEN 1 AND 1000
        AND rejected_at IS NOT NULL
    )
);


-- ============================================
-- 2. EXPERT DASHBOARD INDEXES
-- ============================================

CREATE INDEX idx_booking_expert_created

ON public.booking_requests (
    expert_id,
    created_at DESC
);


CREATE INDEX idx_booking_expert_status_created

ON public.booking_requests (
    expert_id,
    status,
    created_at DESC
);


-- ============================================
-- 3. TRANSACTIONAL EMAIL OUTBOX
-- ============================================

CREATE TABLE public.booking_email_outbox (

    outbox_id UUID PRIMARY KEY
        DEFAULT gen_random_uuid(),

    booking_id UUID NOT NULL

        REFERENCES public.booking_requests(booking_id)
        ON DELETE RESTRICT,

    event_type VARCHAR(50) NOT NULL,

    status VARCHAR(20) NOT NULL
        DEFAULT 'pending',

    attempt_count SMALLINT NOT NULL
        DEFAULT 0,

    next_attempt_at TIMESTAMPTZ
        DEFAULT clock_timestamp(),

    claimed_at TIMESTAMPTZ,

    claim_token UUID,

    sent_at TIMESTAMPTZ,

    provider_message_id TEXT,

    last_error_code VARCHAR(100),

    created_at TIMESTAMPTZ NOT NULL
        DEFAULT clock_timestamp(),

    updated_at TIMESTAMPTZ NOT NULL
        DEFAULT clock_timestamp(),

    CONSTRAINT booking_email_event_check

        CHECK (
            event_type IN (
                'expert_new_request'
            )
        ),

    CONSTRAINT booking_email_status_check

        CHECK (
            status IN (
                'pending',
                'processing',
                'sent',
                'failed',
                'unknown',
                'cancelled'
            )
        ),

    CONSTRAINT booking_email_attempt_check

        CHECK (
            attempt_count BETWEEN 0 AND 5
        ),

    CONSTRAINT booking_email_event_unique

        UNIQUE (
            booking_id,
            event_type
        ),

    CONSTRAINT booking_email_claim_check

        CHECK (
            (
                status = 'processing'
                AND claimed_at IS NOT NULL
                AND claim_token IS NOT NULL
            )
            OR
            (
                status <> 'processing'
                AND claimed_at IS NULL
                AND claim_token IS NULL
            )
        ),

    CONSTRAINT booking_email_sent_check

        CHECK (
            (status = 'sent') =
            (sent_at IS NOT NULL)
        ),

    CONSTRAINT booking_email_retry_check

        CHECK (
            status <> 'pending'
            OR (
                next_attempt_at IS NOT NULL
                AND attempt_count < 5
            )
        )

);


CREATE INDEX idx_booking_email_outbox_due

ON public.booking_email_outbox (
    next_attempt_at,
    created_at
)

WHERE status = 'pending';


CREATE INDEX idx_booking_email_outbox_processing

ON public.booking_email_outbox (
    claimed_at
)

WHERE status = 'processing';


-- ============================================
-- 4. CORRECT ACTIVE EXPERT TRIGGER
-- ============================================

CREATE OR REPLACE FUNCTION
    public.booking_require_active_booking_expert()

RETURNS trigger

LANGUAGE plpgsql

SECURITY DEFINER

SET search_path TO 'pg_catalog', 'pg_temp'

AS $function$

DECLARE

    v_status TEXT;

BEGIN

    -- Permit narrowly scoped terminal transitions
    -- even when an expert is no longer active.

    IF TG_OP = 'UPDATE' THEN

        IF NEW.expert_id = OLD.expert_id

           AND OLD.status IN (
               'requested',
               'under_review',
               'negotiating',
               'awaiting_confirmation',
               'awaiting_payment'
           )

           AND NEW.status IN (
               'cancelled',
               'expired',
               'rejected'
           )

           AND (
               to_jsonb(NEW) - ARRAY[
                   'status',
                   'updated_at',
                   'cancelled_at',
                   'rejected_at',
                   'rejection_reason_code',
                   'rejection_explanation'
               ]
           ) = (
               to_jsonb(OLD) - ARRAY[
                   'status',
                   'updated_at',
                   'cancelled_at',
                   'rejected_at',
                   'rejection_reason_code',
                   'rejection_explanation'
               ]
           )

        THEN

            RETURN NEW;

        END IF;

    END IF;


    IF NEW.expert_id IS NULL THEN

        RETURN NEW;

    END IF;


    SELECT onboarding_status

    INTO v_status

    FROM public.booking_experts

    WHERE expert_id = NEW.expert_id

    FOR SHARE;


    IF NOT FOUND
       OR v_status <> 'active'

    THEN

        RAISE EXCEPTION
            'Booking expert is unavailable'

        USING ERRCODE = '55000';

    END IF;


    RETURN NEW;

END;

$function$;


COMMIT;