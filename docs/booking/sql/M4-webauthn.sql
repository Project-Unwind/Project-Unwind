-- ============================================
-- PROJECT UNWIND
-- M4: Expert WebAuthn Infrastructure
-- ============================================
-- Prerequisite: M0-M3 database schema.
-- Requires empty legacy passkey storage or an
-- explicitly reviewed identity-version backfill.
-- Already applied to book-session-dev.
-- ============================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ============================================
-- PASSKEY CREDENTIALS
-- ============================================

ALTER TABLE public.booking_expert_passkeys

ADD COLUMN email_identity_version BIGINT NOT NULL,

ADD CONSTRAINT chk_passkey_email_identity_version
CHECK (email_identity_version > 0),

ADD CONSTRAINT chk_passkey_counter_range
CHECK (counter BETWEEN 0 AND 4294967295),

ADD CONSTRAINT chk_passkey_backup_state
CHECK (
    backed_up = FALSE
    OR device_type IS NOT DISTINCT FROM 'multiDevice'
),

ADD CONSTRAINT uq_passkey_expert_ownership
UNIQUE (passkey_id, expert_id);


-- ============================================
-- AUTHENTICATION SESSION CREDENTIAL BINDING
-- ============================================

ALTER TABLE public.booking_expert_auth_sessions

ADD COLUMN passkey_id UUID,

ADD CONSTRAINT uq_expert_session_ownership
UNIQUE (session_id, expert_id),

ADD CONSTRAINT fk_session_passkey_ownership
FOREIGN KEY (passkey_id, expert_id)
REFERENCES public.booking_expert_passkeys (
    passkey_id,
    expert_id
),

ADD CONSTRAINT chk_session_authentication_credential
CHECK (
    (
        authentication_method = 'password'
        AND passkey_id IS NULL
    )
    OR
    (
        authentication_method = 'passkey'
        AND passkey_id IS NOT NULL
    )
);


-- ============================================
-- CHALLENGE SESSION BINDING
-- ============================================

ALTER TABLE public.booking_expert_auth_challenges

ADD COLUMN session_id UUID,

ADD CONSTRAINT fk_challenge_session_ownership
FOREIGN KEY (session_id, expert_id)
REFERENCES public.booking_expert_auth_sessions (
    session_id,
    expert_id
)
ON DELETE CASCADE,

ADD CONSTRAINT chk_passkey_registration_binding
CHECK (
    challenge_type <> 'passkey_registration'
    OR (
        session_id IS NOT NULL
        AND expert_id IS NOT NULL
        AND email_identity_version IS NOT NULL
    )
),

ADD CONSTRAINT chk_passkey_authentication_binding
CHECK (
    challenge_type <> 'passkey_authentication'
    OR (
        session_id IS NULL
        AND (
            (
                expert_id IS NOT NULL
                AND email_identity_version IS NOT NULL
            )
            OR (
                expert_id IS NULL
                AND email_identity_version IS NULL
            )
        )
    )
),

ADD CONSTRAINT chk_challenge_session_purpose
CHECK (
    session_id IS NULL
    OR challenge_type = 'passkey_registration'
);


-- ============================================
-- SECURITY EVENT TYPES
-- ============================================

ALTER TABLE public.booking_expert_security_events
DROP CONSTRAINT chk_expert_security_event_type;

ALTER TABLE public.booking_expert_security_events

ADD CONSTRAINT chk_expert_security_event_type
CHECK (
    event_type IN (
        'login_success',
        'refresh_token_reuse',
        'session_logout',
        'all_sessions_revoked',
        'device_revoked',
        'password_reset_requested',
        'password_reset_completed',
        'email_identity_invalidated',
        'account_ineligible',
        'passkey_registered',
        'passkey_login_success',
        'passkey_renamed',
        'passkey_revoked',
        'passkey_counter_anomaly'
    )
);


-- ============================================
-- INDEXES
-- ============================================

CREATE INDEX idx_expert_sessions_passkey
ON public.booking_expert_auth_sessions (
    passkey_id,
    expert_id
)
WHERE passkey_id IS NOT NULL;

CREATE INDEX idx_expert_challenges_session
ON public.booking_expert_auth_challenges (
    session_id,
    expert_id
)
WHERE session_id IS NOT NULL;


-- ============================================
-- COLUMN DOCUMENTATION
-- ============================================

COMMENT ON COLUMN
public.booking_expert_passkeys.email_identity_version
IS 'Verified email identity version at credential registration.';

COMMENT ON COLUMN
public.booking_expert_auth_sessions.passkey_id
IS 'Passkey credential used to authenticate this session.';

COMMENT ON COLUMN
public.booking_expert_auth_challenges.session_id
IS 'Initiating expert session for passkey registration.';

COMMIT;