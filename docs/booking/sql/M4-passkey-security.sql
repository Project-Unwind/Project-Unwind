-- ============================================
-- PROJECT UNWIND
-- M4: WebAuthn Security Infrastructure
-- ============================================
-- Prerequisites:
-- M0-M3 database infrastructure
-- M4-webauthn.sql
--
-- Already applied to book-session-dev.
-- ============================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';


-- ============================================
-- FUNCTION 1
-- INVALIDATE REVOKED PASSKEY SESSIONS
-- ============================================

CREATE OR REPLACE FUNCTION
public.invalidate_revoked_passkey_sessions()

RETURNS trigger

LANGUAGE plpgsql

AS $function$

BEGIN

    WITH revoked_sessions AS (

        UPDATE public.booking_expert_auth_sessions

        SET
            revoked_at = clock_timestamp(),
            revocation_reason = 'passkey_revoked'

        WHERE passkey_id = NEW.passkey_id
          AND expert_id = NEW.expert_id
          AND revoked_at IS NULL

        RETURNING session_id

    )

    UPDATE public.booking_expert_refresh_tokens

    SET revoked_at = clock_timestamp()

    WHERE session_id IN (

        SELECT session_id
        FROM revoked_sessions

    )

    AND revoked_at IS NULL;

    RETURN NEW;

END;

$function$;


-- ============================================
-- FUNCTION 2
-- INVALIDATE EXPERT SECURITY CHALLENGES
-- ============================================

CREATE OR REPLACE FUNCTION
public.invalidate_expert_security_challenges()

RETURNS trigger

LANGUAGE plpgsql

AS $function$

DECLARE

    affected_expert_ids UUID[];

BEGIN

    IF TG_TABLE_NAME = 'users' THEN

        IF
            NEW.email_identity_version
                IS DISTINCT FROM OLD.email_identity_version

            OR (
                OLD.account_status = 'active'
                AND NEW.account_status <> 'active'
            )

            OR (
                OLD.email_verified = TRUE
                AND NEW.email_verified = FALSE
            )

        THEN

            SELECT ARRAY(

                SELECT expert_id

                FROM public.booking_experts

                WHERE user_id = NEW.user_id

            )

            INTO affected_expert_ids;

        ELSE

            RETURN NEW;

        END IF;


    ELSIF TG_TABLE_NAME = 'booking_experts' THEN

        IF
            NEW.verified_email_version
                IS DISTINCT FROM OLD.verified_email_version

            OR (
                OLD.onboarding_status = 'active'
                AND NEW.onboarding_status <> 'active'
            )

            OR (
                NEW.expert_password_hash
                    IS DISTINCT FROM OLD.expert_password_hash
            )

        THEN

            affected_expert_ids :=
                ARRAY[NEW.expert_id];

        ELSE

            RETURN NEW;

        END IF;

    ELSE

        RETURN NEW;

    END IF;


    UPDATE public.booking_expert_auth_challenges

    SET consumed_at = clock_timestamp()

    WHERE expert_id = ANY(affected_expert_ids)

      AND challenge_type IN (
          'passkey_registration',
          'passkey_authentication',
          'password_reset'
      )

      AND consumed_at IS NULL;


    RETURN NEW;

END;

$function$;


-- ============================================
-- TRIGGER 1
-- PASSKEY REVOCATION
-- ============================================

CREATE TRIGGER trg_passkey_session_invalidation

AFTER UPDATE OF revoked_at

ON public.booking_expert_passkeys

FOR EACH ROW

WHEN (
    OLD.revoked_at IS NULL
    AND NEW.revoked_at IS NOT NULL
)

EXECUTE FUNCTION
public.invalidate_revoked_passkey_sessions();


-- ============================================
-- TRIGGER 2
-- EXPERT SECURITY STATE CHANGES
-- ============================================

CREATE TRIGGER trg_expert_challenge_invalidation

AFTER UPDATE

ON public.booking_experts

FOR EACH ROW

WHEN (

    OLD.onboarding_status::text
        IS DISTINCT FROM NEW.onboarding_status::text

    OR OLD.verified_email_version
        IS DISTINCT FROM NEW.verified_email_version

    OR OLD.expert_password_hash
        IS DISTINCT FROM NEW.expert_password_hash

)

EXECUTE FUNCTION
public.invalidate_expert_security_challenges();


-- ============================================
-- TRIGGER 3
-- LINKED USER SECURITY STATE CHANGES
-- ============================================

CREATE TRIGGER trg_users_expert_challenge_invalidation

AFTER UPDATE

ON public.users

FOR EACH ROW

WHEN (

    OLD.account_status::text
        IS DISTINCT FROM NEW.account_status::text

    OR OLD.email_identity_version
        IS DISTINCT FROM NEW.email_identity_version

    OR OLD.email_verified
        IS DISTINCT FROM NEW.email_verified

)

EXECUTE FUNCTION
public.invalidate_expert_security_challenges();


COMMIT;