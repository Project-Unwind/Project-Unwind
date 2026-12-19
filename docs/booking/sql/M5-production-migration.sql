-- M0-M5 additive migration. Run with psql --single-transaction -v ON_ERROR_STOP=1.

-- Validate on a production clone first. No data import.
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
SET LOCAL lock_timeout = '10s';

SET LOCAL search_path = public, pg_catalog;

SET LOCAL check_function_bodies = false;

DO $$ BEGIN IF to_regclass('public.booking_experts') IS NOT NULL THEN RAISE EXCEPTION 'Booking schema already exists'; END IF; END $$;

ALTER TABLE public.users ADD COLUMN email_identity_version bigint DEFAULT 1 NOT NULL;

ALTER TABLE public.users ADD CONSTRAINT users_email_identity_version_check CHECK ((email_identity_version >= 1));

ALTER TABLE public.email_logs DROP CONSTRAINT email_logs_email_type_check;

ALTER TABLE public.email_logs ADD CONSTRAINT email_logs_email_type_check CHECK (((email_type)::text = ANY ((ARRAY['email_verification'::character varying, 'password_reset'::character varying, 'two_factor_otp'::character varying, 'email_change'::character varying, 'security_alert'::character varying, 'welcome'::character varying, 'journal_pin_reset'::character varying, 'account_deletion'::character varying, 'booking_expert_invitation'::character varying, 'booking_expert_account_setup'::character varying, 'booking_expert_password_reset'::character varying, 'booking_expert_confirmation'::character varying, 'booking_expert_welcome'::character varying])::text[])));

ALTER TABLE public.admin_moderation_proposals ADD COLUMN eligible_admin_ids uuid[];

ALTER TABLE public.admin_moderation_proposals ADD COLUMN target_expert_id uuid;

ALTER TABLE public.admin_moderation_proposals DROP CONSTRAINT chk_admin_moderation_duration;

ALTER TABLE public.admin_moderation_proposals DROP CONSTRAINT chk_admin_moderation_proposal_action;

ALTER TABLE public.admin_moderation_proposals ADD CONSTRAINT chk_admin_moderation_duration CHECK (((((action_type)::text = 'long_suspension'::text) AND (requested_duration_minutes IS NOT NULL) AND (requested_duration_minutes > 10080) AND (requested_expires_at IS NOT NULL)) OR (((action_type)::text = 'expert_suspension'::text) AND (requested_duration_minutes IS NOT NULL) AND ((requested_duration_minutes >= 1) AND (requested_duration_minutes <= 525600)) AND (requested_expires_at IS NOT NULL)) OR (((action_type)::text = ANY ((ARRAY['permanent_ban'::character varying, 'expert_ban'::character varying, 'expert_reinstatement'::character varying])::text[])) AND (requested_duration_minutes IS NULL) AND (requested_expires_at IS NULL))));

ALTER TABLE public.admin_moderation_proposals ADD CONSTRAINT chk_admin_moderation_proposal_action CHECK (((action_type)::text = ANY ((ARRAY['long_suspension'::character varying, 'permanent_ban'::character varying, 'expert_suspension'::character varying, 'expert_ban'::character varying, 'expert_reinstatement'::character varying])::text[])));

ALTER TABLE public.admin_moderation_proposals ADD CONSTRAINT chk_expert_moderation_snapshot CHECK ((((action_type)::text <> ALL ((ARRAY['expert_suspension'::character varying, 'expert_ban'::character varying, 'expert_reinstatement'::character varying])::text[])) OR ((target_expert_id IS NOT NULL) AND (eligible_admin_ids IS NOT NULL) AND (cardinality(eligible_admin_ids) = admin_count_snapshot) AND (required_approvals = ((admin_count_snapshot / 2) + 1)))));

-- FUNCTION booking_authorize_access_grant_insert()
CREATE FUNCTION public.booking_authorize_access_grant_insert() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN

    IF session_user NOT IN (
        'neondb_owner',
        'unwind_app'
    )
    OR current_user <> 'neondb_owner' THEN

        RAISE EXCEPTION
            'Unauthorized expert access grant creation'
            USING ERRCODE = '42501';

    END IF;

    IF NEW.granted_by_db_role
        IS DISTINCT FROM session_user THEN

        RAISE EXCEPTION
            'Grant issuer identity mismatch'
            USING ERRCODE = '42501';

    END IF;

    RETURN NEW;

END;
$$;

-- FUNCTION booking_block_premature_expert_listing()
CREATE FUNCTION public.booking_block_premature_expert_listing() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN

    IF NEW.onboarding_status <> 'active' THEN

        NEW.is_listed := FALSE;

    END IF;

    IF NEW.is_listed = TRUE THEN

        IF NOT EXISTS (

            SELECT 1

            FROM public.booking_expert_profiles p

            JOIN public.users u
              ON u.user_id = NEW.user_id

            WHERE p.expert_id = NEW.expert_id
              AND p.publication_status = 'published'
              AND NEW.onboarding_status = 'active'
              AND u.account_status = 'active'
              AND u.email_verified = TRUE
              AND NEW.verified_email_version =
                  u.email_identity_version

              AND public.booking_has_majority_profile_approval(
                  p.profile_id,
                  p.published_revision_id
              )

              AND NOT EXISTS (
                  SELECT 1
                  FROM public.booking_expert_credentials c
                  WHERE c.revision_id = p.published_revision_id
                    AND c.expires_on < CURRENT_DATE
              )

        ) THEN

            RAISE EXCEPTION 'Expert is not eligible for public listing'
                USING ERRCODE = '55000';

        END IF;

    END IF;

    RETURN NEW;

END;
$$;

-- FUNCTION booking_cancel_withdrawn_application_rounds()
CREATE FUNCTION public.booking_cancel_withdrawn_application_rounds() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
BEGIN
    IF NEW.status = 'withdrawn'
    AND OLD.status IS DISTINCT FROM NEW.status THEN

        UPDATE public.booking_expert_application_voting_rounds
        SET
            status = 'cancelled',
            finalized_at = clock_timestamp()
        WHERE application_id = NEW.application_id
          AND status = 'pending';

    END IF;

    RETURN NEW;
END;
$$;

-- FUNCTION booking_complete_expert_deletion(uuid, uuid, uuid)
CREATE FUNCTION public.booking_complete_expert_deletion(p_expert_id uuid, p_request_id uuid, p_session_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$

DECLARE

    v_expert public.booking_experts%ROWTYPE;

    v_request
        public.booking_expert_deletion_requests%ROWTYPE;

    v_session
        public.booking_expert_auth_sessions%ROWTYPE;

    v_challenge
        public.booking_expert_auth_challenges%ROWTYPE;

    v_user public.users%ROWTYPE;

    v_blockers JSONB;

    v_now TIMESTAMPTZ;

BEGIN

    -- Lock expert identity.

    SELECT *
    INTO v_expert
    FROM public.booking_experts
    WHERE expert_id = p_expert_id
    FOR UPDATE;

    IF NOT FOUND
       OR v_expert.onboarding_status <> 'active'
       OR v_expert.restriction_type IS NOT NULL
    THEN

        RAISE EXCEPTION 'Expert account unavailable'
        USING ERRCODE = '55000';

    END IF;


    -- Lock linked regular account.

    SELECT *
    INTO v_user
    FROM public.users
    WHERE user_id = v_expert.user_id
    FOR UPDATE;

    IF NOT FOUND
       OR v_user.account_status <> 'active'
       OR v_user.role NOT IN ('user', 'admin')
       OR v_user.email_verified IS NOT TRUE
       OR v_expert.verified_email_version
          IS DISTINCT FROM v_user.email_identity_version
    THEN

        RAISE EXCEPTION 'Invalid expert identity'
        USING ERRCODE = '42501';

    END IF;


    -- Validate current expert session.

    SELECT *
    INTO v_session
    FROM public.booking_expert_auth_sessions
    WHERE session_id = p_session_id
      AND expert_id = p_expert_id
    FOR UPDATE;

    IF NOT FOUND
       OR v_session.revoked_at IS NOT NULL
       OR v_session.expires_at <= clock_timestamp()
       OR v_session.email_identity_version
          IS DISTINCT FROM v_user.email_identity_version
    THEN

        RAISE EXCEPTION 'Invalid expert session'
        USING ERRCODE = '42501';

    END IF;


    -- Lock verified deletion request.

    SELECT *
    INTO v_request
    FROM public.booking_expert_deletion_requests
    WHERE request_id = p_request_id
      AND expert_id = p_expert_id
    FOR UPDATE;

    IF NOT FOUND
       OR v_request.status <> 'verified'
       OR v_request.confirmation_accepted IS NOT TRUE
       OR v_request.verification_session_id
          IS DISTINCT FROM p_session_id
       OR v_request.expires_at <= clock_timestamp()
       OR v_request.verified_at IS NULL
    THEN

        RAISE EXCEPTION 'Invalid deletion request'
        USING ERRCODE = '55000';

    END IF;


    -- Validate dedicated deletion challenge.

    SELECT *
    INTO v_challenge
    FROM public.booking_expert_auth_challenges
    WHERE challenge_id =
        v_request.verification_challenge_id
    FOR UPDATE;

    IF NOT FOUND

       OR v_challenge.challenge_type <>
          'expert_account_deletion'

       OR v_challenge.expert_id
          IS DISTINCT FROM p_expert_id

       OR v_challenge.session_id
          IS DISTINCT FROM p_session_id

       OR v_challenge.email_identity_version
          IS DISTINCT FROM v_user.email_identity_version

       OR v_challenge.consumed_at IS NULL

       OR v_challenge.consumed_at >=
          v_challenge.expires_at

       OR v_challenge.created_at <
          v_request.requested_at

       OR v_challenge.consumed_at >
          v_request.verified_at

       OR v_challenge.expires_at <= clock_timestamp()

    THEN

        RAISE EXCEPTION 'Invalid deletion verification'
        USING ERRCODE = '42501';

    END IF;


    -- Prevent concurrent financial or booking changes
    -- during the final eligibility check.
    -- NOWAIT avoids waiting indefinitely for writers.

    LOCK TABLE

        public.booking_requests,
        public.booking_payments,
        public.booking_refunds,
        public.booking_expert_settlements,
        public.booking_reschedule_requests

    IN SHARE ROW EXCLUSIVE MODE NOWAIT;


    -- Recheck all outstanding obligations.

    v_blockers :=
        public.booking_get_expert_deletion_blockers(
            p_expert_id
        );


    IF jsonb_array_length(v_blockers) > 0 THEN

        UPDATE public.booking_expert_deletion_requests

        SET status = 'blocked',
            blocking_reasons = v_blockers,
            updated_at = clock_timestamp()

        WHERE request_id = p_request_id;

        RETURN jsonb_build_object(

            'completed', FALSE,

            'status', 'blocked',

            'blockers', v_blockers

        );

    END IF;


    v_now := clock_timestamp();

    IF v_now >= v_request.expires_at
       OR v_now >= v_challenge.expires_at
       OR v_now >= v_session.expires_at
    THEN

        RAISE EXCEPTION 'Deletion verification expired'
        USING ERRCODE = '55000';

    END IF;


    -- Begin atomic offboarding.

    UPDATE public.booking_expert_deletion_requests

    SET status = 'processing',
        processing_started_at = v_now,
        blocking_reasons = '[]'::JSONB,
        updated_at = v_now

    WHERE request_id = p_request_id;


    -- Remove expert from public discovery.

    UPDATE public.booking_experts

    SET is_listed = FALSE,
        updated_at = v_now

    WHERE expert_id = p_expert_id;


    -- Archive professional profile.

    UPDATE public.booking_expert_profiles

    SET publication_status = 'archived',
        updated_at = v_now

    WHERE expert_id = p_expert_id;


    -- Revoke expert refresh tokens.

    UPDATE public.booking_expert_refresh_tokens t

    SET revoked_at = v_now

    FROM public.booking_expert_auth_sessions s

    WHERE t.session_id = s.session_id
      AND s.expert_id = p_expert_id
      AND t.revoked_at IS NULL;


    -- Revoke all expert sessions.

    UPDATE public.booking_expert_auth_sessions

    SET revoked_at = v_now,
        revocation_reason = 'expert_account_deleted'

    WHERE expert_id = p_expert_id
      AND revoked_at IS NULL;


    -- Revoke all registered expert passkeys.

    UPDATE public.booking_expert_passkeys

    SET revoked_at = v_now

    WHERE expert_id = p_expert_id
      AND revoked_at IS NULL;


    -- Invalidate outstanding authentication challenges.

    UPDATE public.booking_expert_auth_challenges

    SET consumed_at = v_now

    WHERE expert_id = p_expert_id
      AND consumed_at IS NULL;


    -- Cancel outstanding expert moderation proposals.

    UPDATE public.admin_moderation_proposals

    SET status = 'cancelled',
        updated_at = v_now

    WHERE target_expert_id = p_expert_id
      AND status = 'pending';

    -- Permanently revoke expert authentication.

    UPDATE public.booking_experts

    SET onboarding_status = 'revoked',
        restriction_type = NULL,
        restriction_expires_at = NULL,
        restriction_proposal_id = NULL,
        was_voluntarily_deactivated = FALSE,
        expert_password_hash = NULL,
        verified_email_version = NULL,
        is_listed = FALSE,
        updated_at = v_now

    WHERE expert_id = p_expert_id;


    -- Record permanent expert exit.

    INSERT INTO public.admin_audit_logs (
        action,
        target_type,
        target_id,
        reason,
        old_value,
        new_value,
        metadata
    )
    VALUES (
        'expert_membership_permanently_revoked',
        'expert',
        p_expert_id,
        'Expert voluntarily left the expert program',

        jsonb_build_object(
            'onboarding_status',
            v_expert.onboarding_status,
            'is_listed',
            v_expert.is_listed
        ),

        jsonb_build_object(
            'onboarding_status', 'revoked',
            'is_listed', FALSE
        ),

        jsonb_build_object(
            'requestId', p_request_id,
            'userId', v_expert.user_id,
            'regularAccountPreserved', TRUE,
            'passkeyVerificationRequired', TRUE
        )
    );

    -- Complete deletion request.

    UPDATE public.booking_expert_deletion_requests

    SET status = 'completed',
        completed_at = clock_timestamp(),
        updated_at = clock_timestamp()

    WHERE request_id = p_request_id;


    RETURN jsonb_build_object(

        'completed', TRUE,

        'status', 'completed',

        'expertId', p_expert_id,

        'requestId', p_request_id,

        'regularAccountPreserved', TRUE

    );

END;

$$;

-- FUNCTION booking_enforce_application_document_limit()
CREATE FUNCTION public.booking_enforce_application_document_limit() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
    document_count INTEGER;
BEGIN
    PERFORM 1
    FROM public.booking_expert_application_revisions
    WHERE revision_id = NEW.revision_id
    FOR UPDATE;

    SELECT COUNT(*)
    INTO document_count
    FROM public.booking_expert_application_documents
    WHERE revision_id = NEW.revision_id;

    IF document_count >= 30 THEN
        RAISE EXCEPTION
            'Maximum application document limit reached'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

-- FUNCTION booking_expire_expert_access_grants(uuid)
CREATE FUNCTION public.booking_expire_expert_access_grants(p_application_id uuid) RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE
    v_count INTEGER;
BEGIN

    IF current_user <> 'neondb_owner'
    OR session_user <> 'neondb_owner' THEN

        RAISE EXCEPTION
            'Unauthorized grant expiration operation'
            USING ERRCODE = '42501';

    END IF;


    PERFORM 1
    FROM public.booking_expert_applications
    WHERE application_id = p_application_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Application not found'
            USING ERRCODE = '23503';
    END IF;


    UPDATE public.booking_expert_access_grants
    SET status = 'expired'
    WHERE application_id = p_application_id
      AND status = 'issued'
      AND expires_at <= clock_timestamp();

    GET DIAGNOSTICS v_count = ROW_COUNT;

    RETURN v_count;

END;
$$;

-- FUNCTION booking_get_application_voting_outcome(uuid)
CREATE FUNCTION public.booking_get_application_voting_outcome(p_round_id uuid) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE
    v_round RECORD;

    v_approvals INTEGER;
    v_rejections INTEGER;
    v_information_requests INTEGER;

    v_total INTEGER;
    v_remaining INTEGER;
BEGIN
    SELECT *
    INTO v_round
    FROM public.booking_expert_application_voting_rounds
    WHERE round_id = p_round_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Voting round not found'
            USING ERRCODE = '23503';
    END IF;

    SELECT
        COUNT(*) FILTER (
            WHERE decision = 'approve'
        ),
        COUNT(*) FILTER (
            WHERE decision = 'reject'
        ),
        COUNT(*) FILTER (
            WHERE decision = 'information_requested'
        ),
        COUNT(*)
    INTO
        v_approvals,
        v_rejections,
        v_information_requests,
        v_total
    FROM public.booking_expert_application_votes
    WHERE round_id = p_round_id;

    v_remaining :=
        v_round.admin_count_snapshot - v_total;

    IF v_remaining < 0 THEN
        RAISE EXCEPTION 'Invalid voting totals'
            USING ERRCODE = '23514';
    END IF;

    IF v_approvals >= v_round.required_approvals THEN
        RETURN 'approved';
    END IF;

    IF v_rejections >= v_round.required_approvals THEN
        RETURN 'rejected';
    END IF;

    IF v_information_requests >= v_round.required_approvals THEN
        RETURN 'information_requested';
    END IF;

    IF GREATEST(
        v_approvals,
        v_rejections,
        v_information_requests
    ) + v_remaining < v_round.required_approvals THEN
        RETURN 'inconclusive';
    END IF;

    RETURN 'pending';
END;
$$;

-- FUNCTION booking_get_expert_deletion_blockers(uuid)
CREATE FUNCTION public.booking_get_expert_deletion_blockers(p_expert_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$

DECLARE

    v_blockers JSONB := '[]'::JSONB;

    v_count INTEGER;

BEGIN

    -- 1. Active bookings

    SELECT COUNT(*)::INTEGER
    INTO v_count

    FROM public.booking_requests

    WHERE expert_id = p_expert_id

      AND status NOT IN (
          'completed',
          'rejected',
          'cancelled',
          'expired'
      );

    IF v_count > 0 THEN

        v_blockers := v_blockers ||
            jsonb_build_array(
                jsonb_build_object(
                    'code', 'ACTIVE_BOOKINGS',
                    'count', v_count
                )
            );

    END IF;


    -- 2. Pending payments

    SELECT COUNT(*)::INTEGER
    INTO v_count

    FROM public.booking_payments p

    JOIN public.booking_requests b
      ON b.booking_id = p.booking_id

    WHERE b.expert_id = p_expert_id

      AND p.status IN (
          'pending',
          'submitted'
      );

    IF v_count > 0 THEN

        v_blockers := v_blockers ||
            jsonb_build_array(
                jsonb_build_object(
                    'code', 'PENDING_PAYMENTS',
                    'count', v_count
                )
            );

    END IF;


    -- 3. Unresolved refunds

    SELECT COUNT(*)::INTEGER
    INTO v_count

    FROM public.booking_refunds r

    JOIN public.booking_payments p
      ON p.payment_id = r.payment_id

    JOIN public.booking_requests b
      ON b.booking_id = p.booking_id

    WHERE b.expert_id = p_expert_id

      AND r.status IN (
          'pending',
          'processing',
          'failed'
      );

    IF v_count > 0 THEN

        v_blockers := v_blockers ||
            jsonb_build_array(
                jsonb_build_object(
                    'code', 'UNRESOLVED_REFUNDS',
                    'count', v_count
                )
            );

    END IF;


    -- 4. Outstanding expert settlements

    SELECT COUNT(*)::INTEGER
    INTO v_count

    FROM public.booking_expert_settlements s

    JOIN public.booking_requests b
      ON b.booking_id = s.booking_id

    WHERE b.expert_id = p_expert_id

      AND s.status IN (
          'pending',
          'approved',
          'processing',
          'failed'
      );

    IF v_count > 0 THEN

        v_blockers := v_blockers ||
            jsonb_build_array(
                jsonb_build_object(
                    'code', 'UNRESOLVED_SETTLEMENTS',
                    'count', v_count
                )
            );

    END IF;


    -- 5. Pending reschedule requests

    SELECT COUNT(*)::INTEGER
    INTO v_count

    FROM public.booking_reschedule_requests r

    JOIN public.booking_requests b
      ON b.booking_id = r.booking_id

    WHERE b.expert_id = p_expert_id

      AND r.status = 'pending';

    IF v_count > 0 THEN

        v_blockers := v_blockers ||
            jsonb_build_array(
                jsonb_build_object(
                    'code', 'PENDING_RESCHEDULES',
                    'count', v_count
                )
            );

    END IF;


    RETURN v_blockers;

END;

$$;

-- FUNCTION booking_get_profile_voting_outcome(uuid)
CREATE FUNCTION public.booking_get_profile_voting_outcome(p_round_id uuid) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE

    v_round RECORD;

    v_approvals INTEGER;
    v_rejections INTEGER;
    v_changes INTEGER;
    v_total INTEGER;
    v_remaining INTEGER;

BEGIN

    SELECT *
    INTO STRICT v_round
    FROM public.booking_expert_profile_voting_rounds
    WHERE round_id = p_round_id;

    SELECT
        COUNT(*) FILTER (WHERE decision = 'approve'),
        COUNT(*) FILTER (WHERE decision = 'reject'),
        COUNT(*) FILTER (WHERE decision = 'changes_requested'),
        COUNT(*)
    INTO
        v_approvals,
        v_rejections,
        v_changes,
        v_total
    FROM public.booking_expert_profile_votes
    WHERE round_id = p_round_id;

    v_remaining := v_round.admin_count_snapshot - v_total;

    IF v_remaining < 0 THEN
        RAISE EXCEPTION 'Invalid voting totals'
            USING ERRCODE = '23514';
    END IF;

    IF v_approvals >= v_round.required_approvals THEN
        RETURN 'approved';
    END IF;

    IF v_rejections >= v_round.required_approvals THEN
        RETURN 'rejected';
    END IF;

    IF v_changes >= v_round.required_approvals THEN
        RETURN 'changes_requested';
    END IF;

    IF GREATEST(
        v_approvals,
        v_rejections,
        v_changes
    ) + v_remaining < v_round.required_approvals THEN

        RETURN 'inconclusive';

    END IF;

    RETURN 'pending';

END;
$$;

-- FUNCTION booking_has_initialized_expert_profile(uuid)
CREATE FUNCTION public.booking_has_initialized_expert_profile(p_expert_id uuid) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$

    SELECT EXISTS (

        SELECT 1

        FROM public.booking_experts e

        JOIN public.booking_expert_access_grants g
            ON g.consumed_expert_id = e.expert_id

        JOIN public.booking_expert_applications a
            ON a.application_id = g.application_id
           AND a.user_id = e.user_id

        JOIN public.booking_expert_application_revisions ar
            ON ar.revision_id = g.revision_id
           AND ar.application_id = a.application_id

        JOIN public.booking_expert_profiles p
            ON p.expert_id = e.expert_id
           AND p.source_application_id = a.application_id

        JOIN public.booking_expert_profile_revisions pr
            ON pr.profile_id = p.profile_id
           AND pr.source_application_revision_id =
               g.revision_id

        WHERE e.expert_id = p_expert_id

          AND g.status = 'consumed'

          AND g.consumed_at IS NOT NULL

          AND a.status = 'provisioned'

          AND a.provisioned_at IS NOT NULL

          AND ar.submitted_at IS NOT NULL

          AND p.publication_status = 'unpublished'

          AND p.published_revision_id IS NULL

          AND pr.revision_number = 1

          AND pr.submitted_at IS NULL

          AND e.is_listed = FALSE

    );

$$;

-- FUNCTION booking_has_majority_profile_approval(uuid, uuid)
CREATE FUNCTION public.booking_has_majority_profile_approval(p_profile_id uuid, p_revision_id uuid) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
    SELECT EXISTS (

        SELECT 1

        FROM public.booking_expert_profile_voting_rounds vr

        JOIN public.booking_expert_profile_reviews review
          ON review.review_id = vr.final_review_id
         AND review.profile_id = vr.profile_id
         AND review.revision_id = vr.revision_id

        JOIN public.booking_expert_profile_revisions r
          ON r.revision_id = vr.revision_id
         AND r.profile_id = vr.profile_id

        WHERE vr.profile_id = p_profile_id
          AND vr.revision_id = p_revision_id
          AND vr.status = 'approved'
          AND review.decision = 'approved'
          AND review.qualifications_verified = TRUE
          AND review.credentials_verified = TRUE
          AND review.professional_details_verified = TRUE
          AND r.submitted_at IS NOT NULL

          AND public.booking_get_profile_voting_outcome(
              vr.round_id
          ) = 'approved'

    );
$$;

-- FUNCTION booking_has_valid_expert_authorization(uuid)
CREATE FUNCTION public.booking_has_valid_expert_authorization(p_expert_id uuid) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
    SELECT EXISTS (
        SELECT 1

        FROM public.booking_expert_access_grants g

        JOIN public.booking_experts e
            ON e.expert_id = g.consumed_expert_id

        JOIN public.booking_expert_applications a
            ON a.application_id = g.application_id
            AND a.user_id = e.user_id

        JOIN public.booking_expert_application_revisions r
            ON r.revision_id = g.revision_id
            AND r.application_id = a.application_id

        JOIN public.users u
            ON u.user_id = e.user_id

        WHERE e.expert_id = p_expert_id

          AND g.status = 'consumed'
          AND g.consumed_at IS NOT NULL

          AND a.status = 'provisioned'
          AND a.provisioned_at IS NOT NULL

          AND r.submitted_at IS NOT NULL

          AND u.account_status = 'active'
          AND u.role IN ('user', 'admin')
          AND u.email_verified = TRUE

          AND u.email_identity_version =
              g.email_identity_version

          AND r.email_identity_version =
              g.email_identity_version

          AND LOWER(u.email) =
              LOWER(r.contact_email)

          AND e.onboarding_status IN (
              'invited',
              'otp_verified',
              'active'
          )
    );
$$;

-- FUNCTION booking_invalidate_evidence_declaration()
CREATE FUNCTION public.booking_invalidate_evidence_declaration() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
    target_revision_id UUID;
BEGIN
    IF TG_OP = 'DELETE' THEN
        target_revision_id := OLD.revision_id;
    ELSE
        target_revision_id := NEW.revision_id;
    END IF;

    UPDATE public.booking_expert_application_revisions
    SET
        declaration_accepted = FALSE,
        declaration_version = NULL,
        declaration_accepted_at = NULL
    WHERE revision_id = target_revision_id
      AND submitted_at IS NULL
      AND declaration_accepted = TRUE;

    RETURN NULL;
END;
$$;

-- FUNCTION booking_issue_expert_access_grant(uuid, text, integer)
CREATE FUNCTION public.booking_issue_expert_access_grant(p_application_id uuid, p_reason text, p_validity_hours integer DEFAULT 24) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
    v_application RECORD;
    v_user RECORD;
    v_revision RECORD;
    v_review RECORD;
    v_grant_id UUID;
    v_now TIMESTAMPTZ;
BEGIN

    -- Database administrator authorization.

    IF current_user <> 'neondb_owner'
    OR session_user NOT IN (
        'neondb_owner',
        'unwind_app'
    ) THEN

        RAISE EXCEPTION
            'Unauthorized expert access grant issuance'
            USING ERRCODE = '42501';

    END IF;


    IF p_reason IS NULL
    OR btrim(p_reason) = ''
    OR length(p_reason) > 2000 THEN

        RAISE EXCEPTION 'Invalid grant reason'
            USING ERRCODE = '22023';

    END IF;


    IF p_validity_hours IS NULL
    OR p_validity_hours NOT BETWEEN 1 AND 168 THEN

        RAISE EXCEPTION
            'Grant validity must be between 1 and 168 hours'
            USING ERRCODE = '22023';

    END IF;


    -- Serialize grant operations per application.

    SELECT *
    INTO v_application
    FROM public.booking_expert_applications
    WHERE application_id = p_application_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Application not found'
            USING ERRCODE = '23503';
    END IF;


    IF v_application.status <> 'approved' THEN
        RAISE EXCEPTION
            'Application must be approved'
            USING ERRCODE = '55000';
    END IF;


    -- Revalidate applicant eligibility.

    SELECT *
    INTO v_user
    FROM public.users
    WHERE user_id = v_application.user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Applicant not found'
            USING ERRCODE = '23503';
    END IF;

    IF v_user.role NOT IN ('user', 'admin')
    OR v_user.account_status <> 'active'
    OR v_user.email_verified IS DISTINCT FROM TRUE THEN

        RAISE EXCEPTION
            'Applicant is no longer eligible'
            USING ERRCODE = '55000';

    END IF;


    IF EXISTS (
        SELECT 1
        FROM public.booking_experts
        WHERE user_id = v_user.user_id
    ) THEN

        RAISE EXCEPTION
            'Applicant already has an expert account'
            USING ERRCODE = '55000';

    END IF;


    -- Retrieve the latest submitted revision.

    SELECT *
    INTO v_revision
    FROM public.booking_expert_application_revisions
    WHERE application_id = p_application_id
      AND submitted_at IS NOT NULL
    ORDER BY revision_number DESC
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Submitted revision not found'
            USING ERRCODE = '55000';
    END IF;


    IF v_revision.email_identity_version
        IS DISTINCT FROM v_user.email_identity_version
    OR lower(btrim(v_revision.contact_email))
        IS DISTINCT FROM lower(btrim(v_user.email))
    THEN

        RAISE EXCEPTION
            'Applicant email identity has changed'
            USING ERRCODE = '55000';

    END IF;


    -- Retrieve the latest review of this revision.

    SELECT *
    INTO v_review
    FROM public.booking_expert_application_reviews
    WHERE application_id = p_application_id
      AND revision_id = v_revision.revision_id
    ORDER BY created_at DESC, review_id DESC
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Approval review not found'
            USING ERRCODE = '55000';
    END IF;


    IF v_review.decision <> 'approved'
    OR v_review.identity_verified IS DISTINCT FROM TRUE
    OR v_review.qualifications_verified IS DISTINCT FROM TRUE
    OR v_review.credentials_verified IS DISTINCT FROM TRUE THEN

        RAISE EXCEPTION
            'Latest revision has not been approved'
            USING ERRCODE = '55000';

    END IF;


    -- Prevent provisioning with unresolved corrections.

    IF EXISTS (
        SELECT 1
        FROM public.booking_expert_application_information_requests
        WHERE application_id = p_application_id
          AND status IN ('open', 'responded')
    ) THEN

        RAISE EXCEPTION
            'Application has unresolved information requests'
            USING ERRCODE = '55000';

    END IF;


    -- Expire any stale issued grant.

    v_now := clock_timestamp();

    UPDATE public.booking_expert_access_grants
    SET status = 'expired'
    WHERE application_id = p_application_id
      AND status = 'issued'
      AND expires_at <= v_now;


    -- Prevent multiple active grants.

    IF EXISTS (
        SELECT 1
        FROM public.booking_expert_access_grants
        WHERE application_id = p_application_id
          AND status = 'issued'
    ) THEN

        RAISE EXCEPTION
            'Application already has an issued grant'
            USING ERRCODE = '55000';

    END IF;


    -- Prevent repeated provisioning.

    IF EXISTS (
        SELECT 1
        FROM public.booking_expert_access_grants
        WHERE application_id = p_application_id
          AND status = 'consumed'
    ) THEN

        RAISE EXCEPTION
            'Application already has a consumed grant'
            USING ERRCODE = '55000';

    END IF;


    -- Create the access grant.

    INSERT INTO public.booking_expert_access_grants (
        application_id,
        revision_id,
        approval_review_id,
        email_identity_version,
        granted_by_db_role,
        grant_reason,
        issued_at,
        expires_at
    )
    VALUES (
        p_application_id,
        v_revision.revision_id,
        v_review.review_id,
        v_user.email_identity_version,
        session_user,
        btrim(p_reason),
        v_now,
        v_now + make_interval(hours => p_validity_hours)
    )
    RETURNING grant_id
    INTO v_grant_id;


    -- Record privileged action.

    INSERT INTO public.booking_expert_application_events (
        application_id,
        revision_id,
        actor_type,
        event_type,
        previous_status,
        next_status,
        metadata
    )
    VALUES (
        p_application_id,
        v_revision.revision_id,
        'system',
        'access_granted',
        'approved',
        'approved',
        jsonb_build_object(
            'grant_id', v_grant_id,
            'database_role', session_user,
            'validity_hours', p_validity_hours
        )
    );

    RETURN v_grant_id;

END;
$$;

-- FUNCTION booking_prevent_history_mutation()
CREATE FUNCTION public.booking_prevent_history_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN

    RAISE EXCEPTION
        'Application history records are immutable'
        USING ERRCODE = '55000';

END;
$$;

-- FUNCTION booking_prevent_revoked_expert_reactivation()
CREATE FUNCTION public.booking_prevent_revoked_expert_reactivation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$

BEGIN

    IF OLD.onboarding_status = 'revoked' THEN

        IF NEW.onboarding_status
            IS DISTINCT FROM 'revoked'

            OR NEW.is_listed IS TRUE

            OR NEW.expert_password_hash IS NOT NULL

            OR NEW.verified_email_version IS NOT NULL

        THEN

            RAISE EXCEPTION
                'Revoked expert accounts cannot be reactivated'

            USING ERRCODE = '55000';

        END IF;

    END IF;

    RETURN NEW;

END;

$$;

-- FUNCTION booking_protect_access_grant()
CREATE FUNCTION public.booking_protect_access_grant() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
BEGIN

    IF TG_OP = 'INSERT' THEN

        IF NEW.status <> 'issued' THEN
            RAISE EXCEPTION
                'New grants must have issued status'
                USING ERRCODE = '55000';
        END IF;

        IF NEW.granted_by_db_role <> session_user THEN
            RAISE EXCEPTION
                'Invalid grant issuer'
                USING ERRCODE = '42501';
        END IF;

        RETURN NEW;

    END IF;


    -- Original grant details are immutable.

    IF NEW.grant_id IS DISTINCT FROM OLD.grant_id
    OR NEW.application_id IS DISTINCT FROM OLD.application_id
    OR NEW.revision_id IS DISTINCT FROM OLD.revision_id
    OR NEW.approval_review_id IS DISTINCT FROM OLD.approval_review_id
    OR NEW.email_identity_version IS DISTINCT FROM OLD.email_identity_version
    OR NEW.granted_by_db_role IS DISTINCT FROM OLD.granted_by_db_role
    OR NEW.grant_reason IS DISTINCT FROM OLD.grant_reason
    OR NEW.issued_at IS DISTINCT FROM OLD.issued_at
    OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
    THEN
        RAISE EXCEPTION
            'Original grant details cannot be modified'
            USING ERRCODE = '55000';
    END IF;


    -- Terminal grants cannot be modified.

    IF OLD.status <> 'issued' THEN
        RAISE EXCEPTION
            'Terminal grants cannot be modified'
            USING ERRCODE = '55000';
    END IF;


    IF NEW.status NOT IN (
        'consumed',
        'revoked',
        'expired'
    ) THEN
        RAISE EXCEPTION
            'Invalid access grant transition'
            USING ERRCODE = '55000';
    END IF;


    -- Expiration cannot occur prematurely.

    IF NEW.status = 'expired'
    AND OLD.expires_at > clock_timestamp() THEN

        RAISE EXCEPTION
            'Grant has not expired'
            USING ERRCODE = '55000';

    END IF;


    -- Expired grants cannot be consumed.

    IF NEW.status = 'consumed'
    AND OLD.expires_at <= clock_timestamp() THEN

        RAISE EXCEPTION
            'Expired grants cannot be consumed'
            USING ERRCODE = '55000';

    END IF;


    IF NEW.status = 'revoked'
    AND NEW.revoked_by_db_role IS DISTINCT FROM session_user THEN

        RAISE EXCEPTION
            'Invalid grant revocation actor'
            USING ERRCODE = '42501';

    END IF;

    RETURN NEW;

END;
$$;

-- FUNCTION booking_protect_admin_identity()
CREATE FUNCTION public.booking_protect_admin_identity() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$

BEGIN

    IF session_user = 'unwind_app'
       AND OLD.role = 'admin'
    THEN

        IF TG_OP = 'DELETE' THEN

            RAISE EXCEPTION
                'Unauthorized administrator deletion'

            USING ERRCODE = '42501';

        END IF;

        IF NEW.email
                IS DISTINCT FROM OLD.email

            OR NEW.password_hash
                IS DISTINCT FROM OLD.password_hash

            OR NEW.google_id
                IS DISTINCT FROM OLD.google_id

            OR NEW.auth_provider
                IS DISTINCT FROM OLD.auth_provider

            OR NEW.account_status
                IS DISTINCT FROM OLD.account_status

            OR NEW.email_verified
                IS DISTINCT FROM OLD.email_verified

            OR NEW.two_factor_enabled
                IS DISTINCT FROM OLD.two_factor_enabled

            OR NEW.two_factor_method
                IS DISTINCT FROM OLD.two_factor_method

        THEN

            RAISE EXCEPTION
                'Unauthorized administrator identity modification'

            USING ERRCODE = '42501';

        END IF;

    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    RETURN NEW;

END;

$$;

-- FUNCTION booking_protect_application_voting_round()
CREATE FUNCTION public.booking_protect_application_voting_round() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
BEGIN

    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION
            'Voting rounds cannot be deleted'
            USING ERRCODE = '55000';
    END IF;

    IF TG_OP = 'INSERT' THEN

        IF NEW.status <> 'pending' THEN
            RAISE EXCEPTION
                'Voting rounds must begin in pending state'
                USING ERRCODE = '23514';
        END IF;

        RETURN NEW;

    END IF;

    IF OLD.status <> 'pending' THEN
        RAISE EXCEPTION
            'Finalized voting rounds are immutable'
            USING ERRCODE = '55000';
    END IF;

    IF ROW(
        NEW.round_id,
        NEW.application_id,
        NEW.revision_id,
        NEW.round_number,
        NEW.opened_by,
        NEW.admin_count_snapshot,
        NEW.revision_hash,
        NEW.created_at
    ) IS DISTINCT FROM ROW(
        OLD.round_id,
        OLD.application_id,
        OLD.revision_id,
        OLD.round_number,
        OLD.opened_by,
        OLD.admin_count_snapshot,
        OLD.revision_hash,
        OLD.created_at
    ) THEN

        RAISE EXCEPTION
            'Voting round identity cannot be modified'
            USING ERRCODE = '55000';

    END IF;

    RETURN NEW;

END;
$$;

-- FUNCTION booking_protect_deletion_request()
CREATE FUNCTION public.booking_protect_deletion_request() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN

    IF TG_OP = 'INSERT' THEN

        IF NEW.status <> 'pending_verification' THEN
            RAISE EXCEPTION 'Invalid initial deletion status'
                USING ERRCODE = '55000';
        END IF;

        RETURN NEW;

    END IF;

    IF NEW.request_id IS DISTINCT FROM OLD.request_id
    OR NEW.expert_id IS DISTINCT FROM OLD.expert_id
    OR NEW.requested_at IS DISTINCT FROM OLD.requested_at
    OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN

        RAISE EXCEPTION 'Original deletion request is immutable'
            USING ERRCODE = '55000';

    END IF;

    IF OLD.status IN (
        'completed',
        'cancelled',
        'expired',
        'failed'
    ) THEN

        RAISE EXCEPTION 'Terminal deletion request is immutable'
            USING ERRCODE = '55000';

    END IF;

    IF OLD.verified_at IS NOT NULL AND (
        NEW.verified_at IS DISTINCT FROM OLD.verified_at
        OR NEW.verification_challenge_id
            IS DISTINCT FROM OLD.verification_challenge_id
        OR NEW.verification_session_id
            IS DISTINCT FROM OLD.verification_session_id
        OR NEW.confirmation_accepted
            IS DISTINCT FROM OLD.confirmation_accepted
        OR NEW.confirmation_accepted_at
            IS DISTINCT FROM OLD.confirmation_accepted_at
    ) THEN

        RAISE EXCEPTION 'Deletion verification cannot be replaced'
            USING ERRCODE = '55000';

    END IF;

    IF NOT (
        (
            OLD.status = 'pending_verification'
            AND NEW.status IN (
                'verified', 'cancelled', 'expired'
            )
        )
        OR (
            OLD.status = 'verified'
            AND NEW.status IN (
                'blocked', 'processing', 'cancelled', 'expired'
            )
        )
        OR (
            OLD.status = 'blocked'
            AND NEW.status IN ('cancelled', 'expired')
        )
        OR (
            OLD.status = 'processing'
            AND NEW.status IN ('completed', 'failed')
        )
    ) THEN

        RAISE EXCEPTION 'Invalid deletion status transition'
            USING ERRCODE = '55000';

    END IF;

    IF NEW.status IN ('verified', 'processing')
       AND NEW.expires_at <= clock_timestamp() THEN

        RAISE EXCEPTION 'Deletion authorization has expired'
            USING ERRCODE = '55000';

    END IF;

    IF NEW.status = 'expired'
       AND NEW.expires_at > clock_timestamp() THEN

        RAISE EXCEPTION 'Deletion request has not expired'
            USING ERRCODE = '55000';

    END IF;

    RETURN NEW;
END;
$$;

-- FUNCTION booking_protect_profile_evidence()
CREATE FUNCTION public.booking_protect_profile_evidence() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
    v_revision_id UUID;
    v_submitted_at TIMESTAMPTZ;
BEGIN

    IF TG_OP = 'UPDATE' THEN
        IF NEW.revision_id IS DISTINCT FROM OLD.revision_id THEN
            RAISE EXCEPTION 'Evidence cannot change revision'
                USING ERRCODE = '55000';
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        v_revision_id := OLD.revision_id;
    ELSE
        v_revision_id := NEW.revision_id;
    END IF;

    SELECT submitted_at
    INTO v_submitted_at
    FROM public.booking_expert_profile_revisions
    WHERE revision_id = v_revision_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Profile revision not found'
            USING ERRCODE = '23503';
    END IF;

    IF v_submitted_at IS NOT NULL THEN
        RAISE EXCEPTION 'Submitted profile evidence is immutable'
            USING ERRCODE = '55000';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    RETURN NEW;
END;
$$;

-- FUNCTION booking_protect_profile_revision_identity()
CREATE FUNCTION public.booking_protect_profile_revision_identity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$

BEGIN

    -- Protect existing revision identity.

    IF TG_OP = 'UPDATE' THEN

        IF NEW.revision_id
            IS DISTINCT FROM OLD.revision_id

        OR NEW.profile_id
            IS DISTINCT FROM OLD.profile_id

        OR NEW.revision_number
            IS DISTINCT FROM OLD.revision_number

        OR NEW.source_application_revision_id
            IS DISTINCT FROM
                OLD.source_application_revision_id

        THEN

            RAISE EXCEPTION
                'Professional profile revision identity is immutable'
                USING ERRCODE = '55000';

        END IF;

    END IF;


    -- Revision one must originate from the
    -- application revision authorized by the grant.

    IF NEW.revision_number = 1 THEN

        IF NOT EXISTS (

            SELECT 1

            FROM public.booking_expert_profiles p

            JOIN public.booking_expert_access_grants g
                ON g.consumed_expert_id = p.expert_id

               AND g.application_id =
                   p.source_application_id

            JOIN public.booking_expert_application_revisions ar
                ON ar.revision_id = g.revision_id

               AND ar.application_id =
                   g.application_id

            WHERE p.profile_id = NEW.profile_id

              AND g.status = 'consumed'

              AND ar.submitted_at IS NOT NULL

              AND g.revision_id =
                  NEW.source_application_revision_id

        ) THEN

            RAISE EXCEPTION
                'Initial profile revision must reference the authorized application revision'
                USING ERRCODE = '23514';

        END IF;

    END IF;


    RETURN NEW;

END;

$$;

-- FUNCTION booking_protect_profile_voting_round()
CREATE FUNCTION public.booking_protect_profile_voting_round() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN

    IF TG_OP = 'DELETE' THEN

        RAISE EXCEPTION 'Voting history cannot be deleted'
            USING ERRCODE = '55000';

    END IF;

    IF TG_OP = 'INSERT' THEN

        IF NEW.status <> 'pending' THEN
            RAISE EXCEPTION 'Invalid initial voting status'
                USING ERRCODE = '55000';
        END IF;

        PERFORM 1
        FROM public.booking_expert_profiles p
        JOIN public.booking_expert_profile_revisions r
          ON r.profile_id = p.profile_id
        JOIN public.booking_experts e
          ON e.expert_id = p.expert_id
        JOIN public.users u
          ON u.user_id = e.user_id
        WHERE p.profile_id = NEW.profile_id
          AND r.revision_id = NEW.revision_id
          AND r.submitted_at IS NOT NULL
          AND p.publication_status IN (
              'unpublished', 'published'
          )
          AND e.onboarding_status = 'active'
          AND u.account_status = 'active'
          AND u.email_verified = TRUE
          AND e.verified_email_version =
              u.email_identity_version
          AND NOT EXISTS (
              SELECT 1
              FROM public.booking_expert_profile_revisions newer
              WHERE newer.profile_id = p.profile_id
                AND newer.revision_number > r.revision_number
          )
          AND NOT EXISTS (
              SELECT 1
              FROM public.booking_expert_profile_reviews review
              WHERE review.revision_id = r.revision_id
          )
        FOR UPDATE OF p;

        IF NOT FOUND THEN

            RAISE EXCEPTION 'Profile is not eligible for review'
                USING ERRCODE = '55000';

        END IF;

        RETURN NEW;

    END IF;

    IF OLD.status <> 'pending' THEN

        RAISE EXCEPTION 'Finalized voting round is immutable'
            USING ERRCODE = '55000';

    END IF;

    IF ROW(
        NEW.round_id,
        NEW.profile_id,
        NEW.revision_id,
        NEW.round_number,
        NEW.opened_by,
        NEW.admin_count_snapshot,
        NEW.revision_hash,
        NEW.created_at
    ) IS DISTINCT FROM ROW(
        OLD.round_id,
        OLD.profile_id,
        OLD.revision_id,
        OLD.round_number,
        OLD.opened_by,
        OLD.admin_count_snapshot,
        OLD.revision_hash,
        OLD.created_at
    ) THEN

        RAISE EXCEPTION 'Voting round identity is immutable'
            USING ERRCODE = '55000';

    END IF;

    IF NEW.status <> 'cancelled'
       AND NEW.status IS DISTINCT FROM
           public.booking_get_profile_voting_outcome(
               OLD.round_id
           ) THEN

        RAISE EXCEPTION 'Voting outcome does not support finalization'
            USING ERRCODE = '23514';

    END IF;

    IF NEW.status = 'cancelled'
       AND public.booking_get_profile_voting_outcome(
           OLD.round_id
       ) <> 'pending' THEN

        RAISE EXCEPTION 'A decisive round cannot be cancelled'
            USING ERRCODE = '55000';

    END IF;

    IF NEW.final_review_id IS NOT NULL
       AND NOT EXISTS (
           SELECT 1
           FROM public.booking_expert_profile_reviews review
           WHERE review.review_id = NEW.final_review_id
             AND review.profile_id = NEW.profile_id
             AND review.revision_id = NEW.revision_id
             AND review.decision = NEW.status
       ) THEN

        RAISE EXCEPTION 'Final review does not match voting outcome'
            USING ERRCODE = '23514';

    END IF;

    IF NEW.status <> 'pending' THEN
        NEW.finalized_at := clock_timestamp();
    END IF;

    RETURN NEW;

END;
$$;

-- FUNCTION booking_protect_revision_evidence()
CREATE FUNCTION public.booking_protect_revision_evidence() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    v_revision_id UUID;
    v_submitted_at TIMESTAMPTZ;
BEGIN

    IF TG_OP = 'UPDATE' THEN

        IF NEW.revision_id IS DISTINCT FROM OLD.revision_id THEN
            RAISE EXCEPTION
                'Evidence cannot be moved between revisions'
                USING ERRCODE = '55000';
        END IF;

    END IF;

    IF TG_OP = 'DELETE' THEN
        v_revision_id := OLD.revision_id;
    ELSE
        v_revision_id := NEW.revision_id;
    END IF;

    SELECT submitted_at
    INTO v_submitted_at
    FROM public.booking_expert_application_revisions
    WHERE revision_id = v_revision_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Application revision not found'
            USING ERRCODE = '23503';
    END IF;

    IF v_submitted_at IS NOT NULL THEN
        RAISE EXCEPTION
            'Submitted revision evidence is immutable'
            USING ERRCODE = '55000';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    RETURN NEW;

END;
$$;

-- FUNCTION booking_protect_submitted_revision()
CREATE FUNCTION public.booking_protect_submitted_revision() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN

    IF OLD.submitted_at IS NOT NULL THEN

        RAISE EXCEPTION
            'Submitted application revisions are immutable'
            USING ERRCODE = '55000';

    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    RETURN NEW;

END;
$$;

-- FUNCTION booking_protect_user_privilege_assignment()
CREATE FUNCTION public.booking_protect_user_privilege_assignment() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$

BEGIN

    IF session_user = 'unwind_app' THEN

        IF TG_OP = 'INSERT' THEN

            IF NEW.role IS DISTINCT FROM 'user' THEN

                RAISE EXCEPTION
                    'Unauthorized account role assignment'

                USING ERRCODE = '42501';

            END IF;

        ELSIF TG_OP = 'UPDATE' THEN

            IF NEW.role IS DISTINCT FROM OLD.role THEN

                RAISE EXCEPTION
                    'Unauthorized account role modification'

                USING ERRCODE = '42501';

            END IF;

        END IF;

    END IF;

    RETURN NEW;

END;

$$;

-- FUNCTION booking_provision_expert(uuid)
CREATE FUNCTION public.booking_provision_expert(p_grant_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
    v_application_id UUID;
    v_application RECORD;
    v_grant RECORD;
    v_user RECORD;
    v_revision RECORD;
    v_review RECORD;
    v_expert_id UUID;
    v_now TIMESTAMPTZ;
BEGIN

    -- Restrict execution to authorized database identities.

    IF session_user NOT IN (
        'unwind_app',
        'neondb_owner'
    ) THEN
        RAISE EXCEPTION 'Unauthorized provisioning'
            USING ERRCODE = '42501';
    END IF;

    -- Identify application.

    SELECT application_id
    INTO v_application_id
    FROM public.booking_expert_access_grants
    WHERE grant_id = p_grant_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Access grant not found'
            USING ERRCODE = '55000';
    END IF;

    -- Lock application and applicant.

    SELECT *
    INTO v_application
    FROM public.booking_expert_applications
    WHERE application_id = v_application_id
    FOR UPDATE;

    IF NOT FOUND
    OR v_application.status <> 'approved' THEN
        RAISE EXCEPTION 'Application is not approved'
            USING ERRCODE = '55000';
    END IF;

    SELECT *
    INTO v_user
    FROM public.users
    WHERE user_id = v_application.user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Applicant not found'
            USING ERRCODE = '55000';
    END IF;

    IF v_user.role NOT IN ('user', 'admin')
    OR v_user.account_status <> 'active'
    OR v_user.email_verified IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Applicant is not eligible'
            USING ERRCODE = '55000';
    END IF;

    -- Lock grant and validate its current state.

    SELECT *
    INTO v_grant
    FROM public.booking_expert_access_grants
    WHERE grant_id = p_grant_id
    FOR UPDATE;

    IF NOT FOUND
    OR v_grant.status <> 'issued'
    OR v_grant.expires_at <= clock_timestamp() THEN
        RAISE EXCEPTION 'Access grant is no longer valid'
            USING ERRCODE = '55000';
    END IF;

    IF v_grant.email_identity_version
        IS DISTINCT FROM v_user.email_identity_version THEN
        RAISE EXCEPTION 'Email identity has changed'
            USING ERRCODE = '55000';
    END IF;

    -- Verify approved revision.

    SELECT *
    INTO v_revision
    FROM public.booking_expert_application_revisions
    WHERE application_id = v_application_id
      AND submitted_at IS NOT NULL
    ORDER BY revision_number DESC
    LIMIT 1;

    IF NOT FOUND
    OR v_revision.revision_id
        IS DISTINCT FROM v_grant.revision_id THEN
        RAISE EXCEPTION 'Approved revision is outdated'
            USING ERRCODE = '55000';
    END IF;

    IF v_revision.email_identity_version
        IS DISTINCT FROM v_user.email_identity_version
    OR lower(btrim(v_revision.contact_email))
        IS DISTINCT FROM lower(btrim(v_user.email)) THEN
        RAISE EXCEPTION 'Approved email identity is invalid'
            USING ERRCODE = '55000';
    END IF;

    -- Verify latest approval decision.

    SELECT *
    INTO v_review
    FROM public.booking_expert_application_reviews
    WHERE application_id = v_application_id
      AND revision_id = v_revision.revision_id
    ORDER BY created_at DESC, review_id DESC
    LIMIT 1;

    IF NOT FOUND
    OR v_review.review_id
        IS DISTINCT FROM v_grant.approval_review_id
    OR v_review.decision <> 'approved'
    OR v_review.identity_verified IS DISTINCT FROM TRUE
    OR v_review.qualifications_verified IS DISTINCT FROM TRUE
    OR v_review.credentials_verified IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Approval is no longer valid'
            USING ERRCODE = '55000';
    END IF;

    -- Prevent provisioning with unresolved requests.

    IF EXISTS (
        SELECT 1
        FROM public.booking_expert_application_information_requests
        WHERE application_id = v_application_id
          AND status IN ('open', 'responded')
    ) THEN
        RAISE EXCEPTION 'Unresolved information requests'
            USING ERRCODE = '55000';
    END IF;

    -- Prevent duplicate expert accounts.

    IF EXISTS (
        SELECT 1
        FROM public.booking_experts
        WHERE user_id = v_user.user_id
    ) THEN
        RAISE EXCEPTION 'Expert account already exists'
            USING ERRCODE = '55000';
    END IF;

    -- Create expert identity without activating it.

    INSERT INTO public.booking_experts (
        user_id,
        display_name,
        bio,
        specialization,
        onboarding_status,
        is_listed
    )
    VALUES (
        v_user.user_id,
        v_revision.full_name,
        v_revision.professional_summary,
        v_revision.specialization,
        'invited',
        FALSE
    )
    RETURNING expert_id
    INTO v_expert_id;

    -- Atomically consume grant.

    v_now := clock_timestamp();

    UPDATE public.booking_expert_access_grants
    SET
        status = 'consumed',
        consumed_at = v_now,
        consumed_expert_id = v_expert_id
    WHERE grant_id = p_grant_id
      AND status = 'issued'
      AND expires_at > v_now;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Grant consumption failed'
            USING ERRCODE = '55000';
    END IF;

    -- Update application lifecycle.

    UPDATE public.booking_expert_applications
    SET
        status = 'provisioned',
        provisioned_at = v_now
    WHERE application_id = v_application_id;

    -- Record provisioning event.

    INSERT INTO public.booking_expert_application_events (
        application_id,
        revision_id,
        actor_type,
        event_type,
        previous_status,
        next_status,
        metadata
    )
    VALUES (
        v_application_id,
        v_revision.revision_id,
        'system',
        'access_provisioned',
        'approved',
        'provisioned',
        jsonb_build_object(
            'grant_id', p_grant_id,
            'expert_id', v_expert_id,
            'database_role', session_user
        )
    );

    RETURN v_expert_id;

END;
$$;

-- FUNCTION booking_require_active_booking_expert()
CREATE FUNCTION public.booking_require_active_booking_expert() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$

DECLARE

    v_status TEXT;

BEGIN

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

$$;

-- FUNCTION booking_require_application_decision()
CREATE FUNCTION public.booking_require_application_decision() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE
    v_revision_id UUID;
BEGIN
    IF TG_OP = 'INSERT' THEN

        IF NEW.status <> 'draft' THEN
            RAISE EXCEPTION 'Applications must begin as drafts'
                USING ERRCODE = '23514';
        END IF;

        RETURN NEW;
    END IF;

    IF NEW.status = OLD.status THEN
        RETURN NEW;
    END IF;

    IF NOT (
        (OLD.status = 'draft'
            AND NEW.status IN ('submitted', 'withdrawn'))

        OR (OLD.status = 'submitted'
            AND NEW.status IN ('under_review', 'withdrawn'))

        OR (OLD.status = 'under_review'
            AND NEW.status IN (
                'approved',
                'rejected',
                'information_requested',
                'withdrawn'
            ))

        OR (OLD.status = 'information_requested'
            AND NEW.status IN ('submitted', 'withdrawn'))

        OR (OLD.status = 'approved'
            AND NEW.status = 'provisioned')
    ) THEN
        RAISE EXCEPTION 'Invalid application status transition'
            USING ERRCODE = '55000';
    END IF;

    IF NEW.status NOT IN (
        'approved',
        'rejected',
        'information_requested'
    ) THEN
        RETURN NEW;
    END IF;

    SELECT revision_id
    INTO v_revision_id
    FROM public.booking_expert_application_revisions
    WHERE application_id = NEW.application_id
      AND submitted_at IS NOT NULL
    ORDER BY revision_number DESC
    LIMIT 1;

    IF NOT EXISTS (
        SELECT 1
        FROM public.booking_expert_application_voting_rounds vr
        JOIN public.booking_expert_application_reviews r
          ON r.review_id = vr.final_review_id
        WHERE vr.application_id = NEW.application_id
          AND vr.revision_id = v_revision_id
          AND vr.status = NEW.status
          AND r.decision = NEW.status
          AND public.booking_get_application_voting_outcome(
              vr.round_id
          ) = NEW.status
    ) THEN
        RAISE EXCEPTION 'Application decision requires finalized majority voting'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.status = 'information_requested'
    AND NOT EXISTS (
        SELECT 1
        FROM public.booking_expert_application_information_requests
        WHERE application_id = NEW.application_id
          AND revision_id = v_revision_id
          AND status = 'open'
    ) THEN
        RAISE EXCEPTION 'An open information request is required'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.status = 'approved'
    AND EXISTS (
        SELECT 1
        FROM public.booking_expert_application_information_requests
        WHERE application_id = NEW.application_id
          AND status IN ('open', 'responded')
    ) THEN
        RAISE EXCEPTION 'Unresolved information requests prevent approval'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

-- FUNCTION booking_require_consumed_provisioning_grant()
CREATE FUNCTION public.booking_require_consumed_provisioning_grant() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN

    -- Only inspect transitions into provisioned status.

    IF NEW.status <> 'provisioned'
    OR OLD.status = 'provisioned' THEN

        RETURN NEW;

    END IF;


    IF current_user <> 'neondb_owner'

    OR session_user NOT IN (
        'neondb_owner',
        'unwind_app'
    ) THEN

        RAISE EXCEPTION
            'Unauthorized application provisioning'
            USING ERRCODE = '42501';

    END IF;


    IF OLD.status <> 'approved' THEN

        RAISE EXCEPTION
            'Only approved applications may be provisioned'
            USING ERRCODE = '55000';

    END IF;


    IF NEW.provisioned_at IS NULL THEN

        RAISE EXCEPTION
            'Provisioning timestamp is required'
            USING ERRCODE = '23514';

    END IF;


    -- Require a matching consumed grant and expert.

    IF NOT EXISTS (

        SELECT 1

        FROM public.booking_expert_access_grants g

        JOIN public.booking_experts e

            ON e.expert_id = g.consumed_expert_id

        WHERE g.application_id = NEW.application_id

          AND g.status = 'consumed'

          AND g.consumed_at IS NOT NULL

          AND g.consumed_at >= g.issued_at

          AND g.consumed_at < g.expires_at

          AND g.consumed_at <= NEW.provisioned_at

          AND e.user_id = NEW.user_id

          AND e.onboarding_status = 'invited'

          AND e.is_listed = FALSE

    ) THEN

        RAISE EXCEPTION
            'Application provisioning requires a matching consumed grant'
            USING ERRCODE = '23514';

    END IF;


    RETURN NEW;

END;
$$;

-- FUNCTION booking_require_expert_provisioning_grant()
CREATE FUNCTION public.booking_require_expert_provisioning_grant() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE

    v_application_id UUID;
    v_grant_id UUID;

BEGIN

    -- Expert creation must execute with owner privileges.

    IF current_user <> 'neondb_owner' THEN

        RAISE EXCEPTION
            'Unauthorized expert creation'
            USING ERRCODE = '42501';

    END IF;


    -- Newly provisioned experts must not be active or listed.

    IF NEW.onboarding_status
        IS DISTINCT FROM 'invited'

    OR NEW.is_listed IS DISTINCT FROM FALSE

    OR NEW.expert_password_hash IS NOT NULL

    OR NEW.expert_username IS NOT NULL

    OR NEW.verified_email_version IS NOT NULL THEN

        RAISE EXCEPTION
            'Invalid initial expert account state'
            USING ERRCODE = '23514';

    END IF;


    -- Lock the approved application.

    SELECT a.application_id
    INTO v_application_id

    FROM public.booking_expert_applications a

    WHERE a.user_id = NEW.user_id
      AND a.status = 'approved'

    FOR UPDATE;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Expert creation requires an approved application'
            USING ERRCODE = '55000';

    END IF;


    -- Require an eligible applicant.

    PERFORM 1

    FROM public.users u

    WHERE u.user_id = NEW.user_id
      AND u.role IN ('user', 'admin')
      AND u.account_status = 'active'
      AND u.email_verified = TRUE

    FOR UPDATE;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Applicant is not eligible for expert provisioning'
            USING ERRCODE = '55000';

    END IF;


    -- Independently validate the grant and majority decision.

    SELECT g.grant_id
    INTO v_grant_id

    FROM public.booking_expert_access_grants g

    JOIN public.booking_expert_application_revisions r
        ON r.revision_id = g.revision_id
       AND r.application_id = g.application_id

    JOIN public.booking_expert_application_voting_rounds vr
        ON vr.application_id = g.application_id
       AND vr.revision_id = g.revision_id
       AND vr.final_review_id = g.approval_review_id

    JOIN public.booking_expert_application_reviews ar
        ON ar.review_id = g.approval_review_id

    JOIN public.users u
        ON u.user_id = NEW.user_id

    WHERE g.application_id = v_application_id

      AND g.status = 'issued'

      AND g.expires_at > clock_timestamp()

      AND g.granted_by_db_role IN (
          'neondb_owner',
          'unwind_app'
      )

      AND g.email_identity_version =
          u.email_identity_version

      AND r.email_identity_version =
          u.email_identity_version

      AND lower(btrim(r.contact_email)) =
          lower(btrim(u.email))

      AND r.submitted_at IS NOT NULL

      AND vr.status = 'approved'

      AND ar.decision = 'approved'

      AND ar.identity_verified = TRUE

      AND ar.qualifications_verified = TRUE

      AND ar.credentials_verified = TRUE

      AND public.booking_get_application_voting_outcome(
          vr.round_id
      ) = 'approved'

      AND NOT EXISTS (

          SELECT 1

          FROM public.booking_expert_application_revisions newer

          WHERE newer.application_id = g.application_id

            AND newer.submitted_at IS NOT NULL

            AND newer.revision_number > r.revision_number

      )

      AND NOT EXISTS (

          SELECT 1

          FROM public.booking_expert_application_information_requests ir

          WHERE ir.application_id = g.application_id

            AND ir.status IN ('open', 'responded')

      )

    FOR UPDATE OF g;


    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Expert creation requires a valid majority-backed access grant'
            USING ERRCODE = '55000';

    END IF;


    RETURN NEW;

END;
$$;

-- FUNCTION booking_require_invitation_authorization()
CREATE FUNCTION public.booking_require_invitation_authorization() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$

DECLARE
    v_expert_status TEXT;
    v_email_version BIGINT;
    v_workflow RECORD;

BEGIN

    SELECT
        e.onboarding_status,
        u.email_identity_version
    INTO
        v_expert_status,
        v_email_version
    FROM public.booking_experts e
    JOIN public.users u
        ON u.user_id = e.user_id
    WHERE e.expert_id = NEW.expert_id
    FOR UPDATE OF e, u;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Expert identity does not exist'
            USING ERRCODE = '23503';
    END IF;

    IF v_expert_status <> 'invited' THEN
        RAISE EXCEPTION
            'Expert is not eligible for an invitation'
            USING ERRCODE = '55000';
    END IF;

    IF NOT public.booking_has_valid_expert_authorization(
        NEW.expert_id
    ) THEN
        RAISE EXCEPTION
            'Valid expert provisioning authorization is required'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.email_identity_version
        IS DISTINCT FROM v_email_version
    THEN
        RAISE EXCEPTION
            'Invitation email identity does not match'
            USING ERRCODE = '55000';
    END IF;

    IF NOT public.booking_has_initialized_expert_profile(
        NEW.expert_id
    ) THEN
        RAISE EXCEPTION
            'Expert invitation requires an initialized professional profile'
            USING ERRCODE = '55000';
    END IF;

    SELECT
        status,
        confirmed_at,
        scheduled_at,
        email_identity_version
    INTO v_workflow
    FROM public.booking_expert_onboarding_workflows
    WHERE expert_id = NEW.expert_id
    FOR UPDATE;

    IF FOUND THEN

        IF v_workflow.confirmed_at IS NULL
            OR v_workflow.scheduled_at IS NULL
            OR v_workflow.scheduled_at >
                clock_timestamp()
            OR v_workflow.scheduled_at <
                v_workflow.confirmed_at
            OR v_workflow.status NOT IN (
                'processing',
                'invitation_issued'
            )
            OR v_workflow.email_identity_version
                IS DISTINCT FROM v_email_version
        THEN
            RAISE EXCEPTION
                'Expert participation confirmation is required'
                USING ERRCODE = '55000';
        END IF;

    END IF;

    RETURN NEW;

END;

$$;

-- FUNCTION booking_require_majority_access_grant()
CREATE FUNCTION public.booking_require_majority_access_grant() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
BEGIN
    PERFORM 1
    FROM public.booking_expert_applications
    WHERE application_id = NEW.application_id
      AND status = 'approved'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Approved application required'
            USING ERRCODE = '55000';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.booking_expert_application_voting_rounds vr

        JOIN public.booking_expert_application_reviews r
          ON r.review_id = vr.final_review_id

        WHERE vr.application_id = NEW.application_id
          AND vr.revision_id = NEW.revision_id
          AND vr.final_review_id = NEW.approval_review_id
          AND vr.status = 'approved'
          AND r.decision = 'approved'
          AND r.identity_verified = TRUE
          AND r.qualifications_verified = TRUE
          AND r.credentials_verified = TRUE
          AND public.booking_get_application_voting_outcome(
              vr.round_id
          ) = 'approved'
    ) THEN
        RAISE EXCEPTION 'Access grant requires majority-backed approval'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

-- FUNCTION booking_require_majority_profile_publication()
CREATE FUNCTION public.booking_require_majority_profile_publication() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN

    IF NEW.publication_status = 'published' THEN

        IF NOT public.booking_has_majority_profile_approval(
            NEW.profile_id,
            NEW.published_revision_id
        ) THEN

            RAISE EXCEPTION 'Publication requires majority-backed approval'
                USING ERRCODE = '55000';

        END IF;

    END IF;

    RETURN NEW;

END;
$$;

-- FUNCTION booking_require_majority_review()
CREATE FUNCTION public.booking_require_majority_review() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE
    v_round RECORD;
    v_outcome TEXT;
    v_vote_decision TEXT;
BEGIN
    PERFORM 1
    FROM public.booking_expert_applications
    WHERE application_id = NEW.application_id
    FOR UPDATE;

    SELECT *
    INTO v_round
    FROM public.booking_expert_application_voting_rounds
    WHERE application_id = NEW.application_id
      AND revision_id = NEW.revision_id
      AND status = 'pending'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'A pending voting round is required'
            USING ERRCODE = '55000';
    END IF;

    v_outcome :=
        public.booking_get_application_voting_outcome(
            v_round.round_id
        );

    IF v_outcome IS DISTINCT FROM NEW.decision THEN
        RAISE EXCEPTION 'Review decision lacks majority support'
            USING ERRCODE = '23514';
    END IF;

    v_vote_decision := CASE NEW.decision
        WHEN 'approved' THEN 'approve'
        WHEN 'rejected' THEN 'reject'
        ELSE 'information_requested'
    END;

    IF NOT EXISTS (
        SELECT 1
        FROM public.booking_expert_application_votes
        WHERE round_id = v_round.round_id
          AND admin_id = NEW.reviewer_user_id
          AND decision = v_vote_decision
    ) THEN
        RAISE EXCEPTION 'Final reviewer must support the majority decision'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

-- FUNCTION booking_require_onboarding_authorization()
CREATE FUNCTION public.booking_require_onboarding_authorization() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$

DECLARE

    v_email_version BIGINT;

BEGIN

    -- Expert ownership must remain immutable.

    IF NEW.expert_id IS DISTINCT FROM OLD.expert_id

    OR NEW.user_id IS DISTINCT FROM OLD.user_id

    THEN

        RAISE EXCEPTION
            'Expert identity ownership cannot be modified'
            USING ERRCODE = '55000';

    END IF;


    IF NEW.onboarding_status
        IS NOT DISTINCT FROM OLD.onboarding_status
    THEN

        RETURN NEW;

    END IF;


    -- Prevent bypassing the OTP verification stage.

    IF NEW.onboarding_status = 'otp_verified'
    AND OLD.onboarding_status <> 'invited'
    THEN

        RAISE EXCEPTION
            'Invalid OTP verification transition'
            USING ERRCODE = '55000';

    END IF;


    IF NEW.onboarding_status = 'active'
    AND OLD.onboarding_status NOT IN (
        'otp_verified',
        'suspended'
    )
    THEN

        RAISE EXCEPTION
            'Invalid expert activation transition'
            USING ERRCODE = '55000';

    END IF;


    IF OLD.onboarding_status IN (
        'invited',
        'otp_verified'
    )

    AND NEW.onboarding_status IN (
        'otp_verified',
        'active'
    )

    THEN

        SELECT u.email_identity_version

        INTO v_email_version

        FROM public.users u

        WHERE u.user_id = NEW.user_id

        FOR UPDATE;


        IF NOT FOUND THEN

            RAISE EXCEPTION
                'Linked user identity does not exist'
                USING ERRCODE = '23503';

        END IF;


        IF NOT public.booking_has_valid_expert_authorization(
            NEW.expert_id
        ) THEN

            RAISE EXCEPTION
                'Expert onboarding authorization is invalid'
                USING ERRCODE = '42501';

        END IF;


        IF NEW.verified_email_version
            IS DISTINCT FROM v_email_version
        THEN

            RAISE EXCEPTION
                'Expert email identity verification is invalid'
                USING ERRCODE = '55000';

        END IF;


        -- Require the initialized professional profile.

        IF NOT public.booking_has_initialized_expert_profile(
            NEW.expert_id
        ) THEN

            RAISE EXCEPTION
                'Expert onboarding requires an initialized professional profile'
                USING ERRCODE = '55000';

        END IF;


        -- Onboarding must never publish an expert.

        IF NEW.is_listed IS DISTINCT FROM FALSE THEN

            RAISE EXCEPTION
                'Expert onboarding cannot publish a professional profile'
                USING ERRCODE = '55000';

        END IF;

    END IF;


    RETURN NEW;

END;

$$;

-- FUNCTION booking_require_pending_voting_outcome()
CREATE FUNCTION public.booking_require_pending_voting_outcome() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE
    v_application_id UUID;
BEGIN
    SELECT application_id
    INTO v_application_id
    FROM public.booking_expert_application_voting_rounds
    WHERE round_id = NEW.round_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Voting round not found'
            USING ERRCODE = '23503';
    END IF;

    PERFORM 1
    FROM public.booking_expert_applications
    WHERE application_id = v_application_id
    FOR UPDATE;

    PERFORM 1
    FROM public.booking_expert_application_voting_rounds
    WHERE round_id = NEW.round_id
      AND status = 'pending'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Voting round is closed'
            USING ERRCODE = '55000';
    END IF;

    IF public.booking_get_application_voting_outcome(
        NEW.round_id
    ) <> 'pending' THEN

        RAISE EXCEPTION
            'Voting round already has a final outcome'
            USING ERRCODE = '55000';

    END IF;

    RETURN NEW;
END;
$$;

-- FUNCTION booking_require_profile_majority_review()
CREATE FUNCTION public.booking_require_profile_majority_review() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE

    v_round RECORD;
    v_decision TEXT;

BEGIN

    PERFORM 1
    FROM public.booking_expert_profiles
    WHERE profile_id = NEW.profile_id
    FOR UPDATE;

    IF EXISTS (
        SELECT 1
        FROM public.booking_expert_profile_reviews
        WHERE revision_id = NEW.revision_id
    ) THEN

        RAISE EXCEPTION 'Profile revision has already been reviewed'
            USING ERRCODE = '55000';

    END IF;

    SELECT *
    INTO v_round
    FROM public.booking_expert_profile_voting_rounds
    WHERE profile_id = NEW.profile_id
      AND revision_id = NEW.revision_id
      AND status = 'pending'
    FOR UPDATE;

    IF NOT FOUND THEN

        RAISE EXCEPTION 'Pending profile voting round required'
            USING ERRCODE = '55000';

    END IF;

    IF public.booking_get_profile_voting_outcome(
        v_round.round_id
    ) IS DISTINCT FROM NEW.decision THEN

        RAISE EXCEPTION 'Profile review lacks majority approval'
            USING ERRCODE = '23514';

    END IF;

    v_decision := CASE NEW.decision
        WHEN 'approved' THEN 'approve'
        WHEN 'rejected' THEN 'reject'
        ELSE 'changes_requested'
    END;

    IF NOT EXISTS (
        SELECT 1
        FROM public.booking_expert_profile_votes
        WHERE round_id = v_round.round_id
          AND admin_id = NEW.reviewer_user_id
          AND decision = v_decision
    ) THEN

        RAISE EXCEPTION 'Final reviewer must support majority decision'
            USING ERRCODE = '42501';

    END IF;

    RETURN NEW;

END;
$$;

-- FUNCTION booking_require_profile_review_completion()
CREATE FUNCTION public.booking_require_profile_review_completion() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN

    IF NOT EXISTS (
        SELECT 1
        FROM public.booking_expert_profile_voting_rounds
        WHERE final_review_id = NEW.review_id
          AND profile_id = NEW.profile_id
          AND revision_id = NEW.revision_id
          AND status = NEW.decision
    ) THEN

        RAISE EXCEPTION 'Profile review must finalize its voting round'
            USING ERRCODE = '23514';

    END IF;

    RETURN NULL;

END;
$$;

-- FUNCTION booking_require_profile_vote_finalization()
CREATE FUNCTION public.booking_require_profile_vote_finalization() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE

    v_status TEXT;
    v_outcome TEXT;

BEGIN

    SELECT status
    INTO STRICT v_status
    FROM public.booking_expert_profile_voting_rounds
    WHERE round_id = NEW.round_id;

    v_outcome :=
        public.booking_get_profile_voting_outcome(
            NEW.round_id
        );

    IF v_outcome <> 'pending'
       AND v_status IS DISTINCT FROM v_outcome THEN

        RAISE EXCEPTION 'Decisive vote must be finalized before commit'
            USING ERRCODE = '23514';

    END IF;

    RETURN NULL;

END;
$$;

-- FUNCTION booking_require_vote_finalization()
CREATE FUNCTION public.booking_require_vote_finalization() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE
    v_outcome TEXT;
    v_status TEXT;
BEGIN
    SELECT status
    INTO v_status
    FROM public.booking_expert_application_voting_rounds
    WHERE round_id = NEW.round_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Voting round not found'
            USING ERRCODE = '23503';
    END IF;

    v_outcome :=
        public.booking_get_application_voting_outcome(
            NEW.round_id
        );

    IF v_outcome <> 'pending'
    AND v_status IS DISTINCT FROM v_outcome THEN

        RAISE EXCEPTION
            'Decisive vote must be finalized before commit'
            USING ERRCODE = '23514';

    END IF;

    RETURN NULL;
END;
$$;

-- FUNCTION booking_revoke_expert_access_grant(uuid, text)
CREATE FUNCTION public.booking_revoke_expert_access_grant(p_grant_id uuid, p_reason text) RETURNS uuid
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE
    v_application_id UUID;
    v_grant RECORD;
BEGIN

    IF current_user <> 'neondb_owner'
    OR session_user <> 'neondb_owner' THEN

        RAISE EXCEPTION
            'Only the database administrator may revoke grants'
            USING ERRCODE = '42501';

    END IF;


    IF p_reason IS NULL
    OR btrim(p_reason) = ''
    OR length(p_reason) > 2000 THEN

        RAISE EXCEPTION 'Invalid revocation reason'
            USING ERRCODE = '22023';

    END IF;


    SELECT application_id
    INTO v_application_id
    FROM public.booking_expert_access_grants
    WHERE grant_id = p_grant_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Grant not found'
            USING ERRCODE = '23503';
    END IF;


    -- Follow the same application-first locking order.

    PERFORM 1
    FROM public.booking_expert_applications
    WHERE application_id = v_application_id
    FOR UPDATE;


    SELECT *
    INTO v_grant
    FROM public.booking_expert_access_grants
    WHERE grant_id = p_grant_id
    FOR UPDATE;


    IF v_grant.status <> 'issued' THEN

        RAISE EXCEPTION
            'Only issued grants can be revoked'
            USING ERRCODE = '55000';

    END IF;


    UPDATE public.booking_expert_access_grants
    SET
        status = 'revoked',
        revoked_at = clock_timestamp(),
        revoked_by_db_role = session_user,
        revocation_reason = btrim(p_reason)
    WHERE grant_id = p_grant_id;


    INSERT INTO public.booking_expert_application_events (
        application_id,
        revision_id,
        actor_type,
        event_type,
        metadata
    )
    VALUES (
        v_grant.application_id,
        v_grant.revision_id,
        'database_admin',
        'access_revoked',
        jsonb_build_object(
            'grant_id', p_grant_id,
            'database_role', session_user
        )
    );

    RETURN p_grant_id;

END;
$$;

-- FUNCTION booking_set_application_updated_at()
CREATE FUNCTION public.booking_set_application_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at := clock_timestamp();
    RETURN NEW;
END;
$$;

-- FUNCTION booking_unlist_expert_on_user_change()
CREATE FUNCTION public.booking_unlist_expert_on_user_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$

BEGIN

    IF NEW.account_status <> 'active'

       OR NEW.email_verified IS DISTINCT FROM TRUE

       OR NEW.role NOT IN ('user', 'admin')

       OR NEW.email_identity_version
           IS DISTINCT FROM OLD.email_identity_version

    THEN

        UPDATE public.booking_experts

        SET
            is_listed = FALSE,
            updated_at = clock_timestamp()

        WHERE user_id = NEW.user_id

          AND is_listed = TRUE;

    END IF;

    RETURN NEW;

END;

$$;

-- FUNCTION booking_unlist_ineligible_expert()
CREATE FUNCTION public.booking_unlist_ineligible_expert() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$

BEGIN

    IF NEW.onboarding_status <> 'active'

       OR NEW.verified_email_version IS NULL

       OR NOT EXISTS (

           SELECT 1

           FROM public.users u

           WHERE u.user_id = NEW.user_id

             AND u.role IN ('user', 'admin')

             AND u.account_status = 'active'

             AND u.email_verified = TRUE

             AND u.email_identity_version =
                 NEW.verified_email_version

       )

    THEN

        NEW.is_listed := FALSE;

    END IF;

    RETURN NEW;

END;

$$;

-- FUNCTION booking_unlist_on_profile_change()
CREATE FUNCTION public.booking_unlist_on_profile_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$

BEGIN

    IF NEW.publication_status <> 'published' THEN

        UPDATE public.booking_experts

        SET
            is_listed = FALSE,
            updated_at = clock_timestamp()

        WHERE expert_id = NEW.expert_id

          AND is_listed = TRUE;

    END IF;

    RETURN NEW;

END;

$$;

-- FUNCTION booking_validate_access_grant_transition()
CREATE FUNCTION public.booking_validate_access_grant_transition() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
    v_application RECORD;
    v_expert RECORD;
BEGIN

    -- Revocation and expiration are privileged operations.

    IF NEW.status IN ('revoked', 'expired') THEN

        IF current_user <> 'neondb_owner'
        OR (
            session_user <> 'neondb_owner'
            AND NOT (
                session_user = 'unwind_app'
                AND NEW.status = 'expired'
                AND OLD.status = 'issued'
                AND OLD.expires_at <= clock_timestamp()
            )
        ) THEN

            RAISE EXCEPTION
                'Only the database administrator may revoke or expire grants'
                USING ERRCODE = '42501';

        END IF;

        RETURN NEW;

    END IF;


    -- Consumption must execute with owner privileges.

    IF NEW.status = 'consumed' THEN

        IF current_user <> 'neondb_owner'
        OR session_user NOT IN (
            'neondb_owner',
            'unwind_app'
        ) THEN

            RAISE EXCEPTION
                'Unauthorized grant consumption'
                USING ERRCODE = '42501';

        END IF;


        -- Validate consumption timestamps.

        IF NEW.consumed_at IS NULL

        OR NEW.consumed_at < OLD.issued_at

        OR NEW.consumed_at >= OLD.expires_at

        OR NEW.consumed_at > clock_timestamp()

        OR NEW.consumed_expert_id IS NULL THEN

            RAISE EXCEPTION
                'Invalid grant consumption details'
                USING ERRCODE = '23514';

        END IF;


        -- Validate the associated application.

        SELECT
            application_id,
            user_id,
            status

        INTO v_application

        FROM public.booking_expert_applications

        WHERE application_id = OLD.application_id

        FOR UPDATE;


        IF NOT FOUND
        OR v_application.status <> 'approved' THEN

            RAISE EXCEPTION
                'Grant consumption requires an approved application'
                USING ERRCODE = '55000';

        END IF;


        -- Validate the associated expert identity.

        SELECT
            expert_id,
            user_id,
            onboarding_status,
            is_listed

        INTO v_expert

        FROM public.booking_experts

        WHERE expert_id = NEW.consumed_expert_id

        FOR SHARE;


        IF NOT FOUND THEN

            RAISE EXCEPTION
                'Provisioned expert account not found'
                USING ERRCODE = '23503';

        END IF;


        IF v_expert.user_id
            IS DISTINCT FROM v_application.user_id THEN

            RAISE EXCEPTION
                'Grant and expert account ownership mismatch'
                USING ERRCODE = '23514';

        END IF;


        IF v_expert.onboarding_status <> 'invited'

        OR v_expert.is_listed IS DISTINCT FROM FALSE THEN

            RAISE EXCEPTION
                'Invalid provisioned expert account state'
                USING ERRCODE = '23514';

        END IF;


        -- Prevent reuse of an expert account.

        IF EXISTS (

            SELECT 1

            FROM public.booking_expert_access_grants

            WHERE consumed_expert_id =
                NEW.consumed_expert_id

              AND grant_id <> OLD.grant_id

        ) THEN

            RAISE EXCEPTION
                'Expert account already belongs to a consumed grant'
                USING ERRCODE = '55000';

        END IF;

    END IF;


    RETURN NEW;

END;
$$;

-- FUNCTION booking_validate_application_review()
CREATE FUNCTION public.booking_validate_application_review() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    v_status VARCHAR;
    v_applicant_id UUID;
BEGIN

    SELECT status, user_id
    INTO v_status, v_applicant_id
    FROM public.booking_expert_applications
    WHERE application_id = NEW.application_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Application not found'
            USING ERRCODE = '23503';
    END IF;

    IF v_status <> 'under_review' THEN
        RAISE EXCEPTION
            'Application must be under review'
            USING ERRCODE = '55000';
    END IF;

    IF NEW.reviewer_user_id = v_applicant_id THEN
        RAISE EXCEPTION
            'Self-review is prohibited'
            USING ERRCODE = '55000';
    END IF;

    PERFORM 1
    FROM public.users
    WHERE user_id = NEW.reviewer_user_id
      AND role = 'admin'
      AND account_status = 'active'
      AND email_verified = TRUE
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Reviewer must be an active verified administrator'
            USING ERRCODE = '55000';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.booking_expert_application_revisions
        WHERE application_id = NEW.application_id
          AND revision_id = NEW.revision_id
          AND submitted_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION
            'Only submitted revisions can be reviewed'
            USING ERRCODE = '55000';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.booking_expert_application_revisions r
        WHERE r.application_id = NEW.application_id
          AND r.submitted_at IS NOT NULL
          AND r.revision_number > (
              SELECT revision_number
              FROM public.booking_expert_application_revisions
              WHERE revision_id = NEW.revision_id
          )
    ) THEN
        RAISE EXCEPTION
            'Cannot review an outdated revision'
            USING ERRCODE = '55000';
    END IF;

    RETURN NEW;

END;
$$;

-- FUNCTION booking_validate_application_vote()
CREATE FUNCTION public.booking_validate_application_vote() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE
    v_application_id UUID;
    v_application RECORD;
    v_round RECORD;
    v_count INTEGER;
BEGIN
    SELECT application_id
    INTO v_application_id
    FROM public.booking_expert_application_voting_rounds
    WHERE round_id = NEW.round_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Voting round not found'
            USING ERRCODE = '23503';
    END IF;

    -- Serialize voting against withdrawal and finalization.

    SELECT *
    INTO v_application
    FROM public.booking_expert_applications
    WHERE application_id = v_application_id
    FOR UPDATE;

    IF v_application.status <> 'under_review' THEN
        RAISE EXCEPTION 'Application is not under review'
            USING ERRCODE = '55000';
    END IF;

    SELECT *
    INTO v_round
    FROM public.booking_expert_application_voting_rounds
    WHERE round_id = NEW.round_id
    FOR UPDATE;

    IF v_round.status <> 'pending' THEN
        RAISE EXCEPTION 'Voting round is closed'
            USING ERRCODE = '55000';
    END IF;

    IF NEW.revision_hash IS DISTINCT FROM v_round.revision_hash THEN
        RAISE EXCEPTION 'Revision hash mismatch'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.admin_id = v_application.user_id THEN
        RAISE EXCEPTION 'Self-review is prohibited'
            USING ERRCODE = '42501';
    END IF;

    PERFORM 1
    FROM public.users
    WHERE user_id = NEW.admin_id
      AND role = 'admin'
      AND account_status = 'active'
      AND email_verified = TRUE
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Administrator is no longer eligible'
            USING ERRCODE = '42501';
    END IF;

    PERFORM 1
    FROM public.admin_access_sessions
    WHERE admin_access_session_id = NEW.admin_session_id
      AND admin_id = NEW.admin_id
      AND revoked_at IS NULL
      AND expires_at > clock_timestamp()
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Valid administrator session required'
            USING ERRCODE = '42501';
    END IF;

    SELECT COUNT(*)
    INTO v_count
    FROM public.booking_expert_application_voters
    WHERE round_id = NEW.round_id;

    IF v_count <> v_round.admin_count_snapshot THEN
        RAISE EXCEPTION 'Voter snapshot is incomplete'
            USING ERRCODE = '55000';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.booking_expert_application_votes
        WHERE round_id = NEW.round_id
        GROUP BY decision
        HAVING COUNT(*) >= v_round.required_approvals
    ) THEN
        RAISE EXCEPTION 'A majority decision has already been reached'
            USING ERRCODE = '55000';
    END IF;

    NEW.signed_at := clock_timestamp();

    RETURN NEW;
END;
$$;

-- FUNCTION booking_validate_application_voter()
CREATE FUNCTION public.booking_validate_application_voter() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE
    v_round RECORD;
    v_applicant_id UUID;
    v_count INTEGER;
BEGIN
    SELECT *
    INTO v_round
    FROM public.booking_expert_application_voting_rounds
    WHERE round_id = NEW.round_id
    FOR UPDATE;

    IF NOT FOUND OR v_round.status <> 'pending' THEN
        RAISE EXCEPTION 'Voting round is unavailable'
            USING ERRCODE = '55000';
    END IF;

    SELECT user_id
    INTO v_applicant_id
    FROM public.booking_expert_applications
    WHERE application_id = v_round.application_id;

    IF NEW.admin_id = v_applicant_id THEN
        RAISE EXCEPTION 'Applicant cannot join voter snapshot'
            USING ERRCODE = '42501';
    END IF;

    PERFORM 1
    FROM public.users
    WHERE user_id = NEW.admin_id
      AND role = 'admin'
      AND account_status = 'active'
      AND email_verified = TRUE
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Administrator is not eligible'
            USING ERRCODE = '42501';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.booking_expert_application_votes
        WHERE round_id = NEW.round_id
    ) THEN
        RAISE EXCEPTION 'Voting has already started'
            USING ERRCODE = '55000';
    END IF;

    SELECT COUNT(*)
    INTO v_count
    FROM public.booking_expert_application_voters
    WHERE round_id = NEW.round_id;

    IF v_count >= v_round.admin_count_snapshot THEN
        RAISE EXCEPTION 'Voter snapshot is already complete'
            USING ERRCODE = '55000';
    END IF;

    NEW.added_at := clock_timestamp();

    RETURN NEW;
END;
$$;

-- FUNCTION booking_validate_consumed_grant_completion()
CREATE FUNCTION public.booking_validate_consumed_grant_completion() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN

    IF NEW.status <> 'consumed' THEN
        RETURN NEW;
    END IF;

    IF NOT EXISTS (
        SELECT 1

        FROM public.booking_expert_access_grants g

        JOIN public.booking_experts e
            ON e.expert_id = g.consumed_expert_id

        JOIN public.booking_expert_applications a
            ON a.application_id = g.application_id

        WHERE g.grant_id = NEW.grant_id

          AND g.status = 'consumed'

          AND g.consumed_at IS NOT NULL

          AND g.consumed_at >= g.issued_at

          AND g.consumed_at < g.expires_at

          AND a.status = 'provisioned'

          AND a.provisioned_at IS NOT NULL

          AND a.provisioned_at >= g.consumed_at

          AND e.user_id = a.user_id

    ) THEN

        RAISE EXCEPTION
            'Consumed grant requires completed expert provisioning'
            USING ERRCODE = '55000';

    END IF;

    RETURN NEW;

END;
$$;

-- FUNCTION booking_validate_expert_provisioning_completion()
CREATE FUNCTION public.booking_validate_expert_provisioning_completion() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$

BEGIN

    -- Preserve existing access grant enforcement.

    IF NOT EXISTS (

        SELECT 1

        FROM public.booking_expert_access_grants g

        JOIN public.booking_expert_applications a
            ON a.application_id = g.application_id

        WHERE g.consumed_expert_id = NEW.expert_id

          AND g.status = 'consumed'

          AND g.consumed_at IS NOT NULL

          AND g.consumed_at >= g.issued_at

          AND g.consumed_at < g.expires_at

          AND a.user_id = NEW.user_id

          AND a.status = 'provisioned'

          AND a.provisioned_at IS NOT NULL

    ) THEN

        RAISE EXCEPTION
            'Expert creation must consume its access grant before commit'
            USING ERRCODE = '23514';

    END IF;


    -- Require completed professional profile initialization.

    IF NOT public.booking_has_initialized_expert_profile(
        NEW.expert_id
    ) THEN

        RAISE EXCEPTION
            'Expert provisioning requires an initialized professional profile'
            USING ERRCODE = '23514';

    END IF;


    RETURN NULL;

END;

$$;

-- FUNCTION booking_validate_information_request()
CREATE FUNCTION public.booking_validate_information_request() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    v_decision VARCHAR;
    v_original_number INTEGER;
    v_response_number INTEGER;
BEGIN

    SELECT decision
    INTO v_decision
    FROM public.booking_expert_application_reviews
    WHERE review_id = NEW.review_id
      AND application_id = NEW.application_id
      AND revision_id = NEW.revision_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Review not found'
            USING ERRCODE = '23503';
    END IF;

    IF v_decision <> 'information_requested' THEN
        RAISE EXCEPTION
            'Review does not request additional information'
            USING ERRCODE = '55000';
    END IF;

    IF TG_OP = 'INSERT' AND NEW.status <> 'open' THEN
        RAISE EXCEPTION
            'New information requests must be open'
            USING ERRCODE = '55000';
    END IF;

    IF TG_OP = 'UPDATE' THEN

        IF NEW.application_id IS DISTINCT FROM OLD.application_id
        OR NEW.revision_id IS DISTINCT FROM OLD.revision_id
        OR NEW.review_id IS DISTINCT FROM OLD.review_id
        OR NEW.request_type IS DISTINCT FROM OLD.request_type
        OR NEW.request_message IS DISTINCT FROM OLD.request_message
        OR NEW.requested_fields IS DISTINCT FROM OLD.requested_fields
        THEN
            RAISE EXCEPTION
                'Original request details cannot be changed'
                USING ERRCODE = '55000';
        END IF;

        IF OLD.status IN ('resolved', 'cancelled') THEN
            RAISE EXCEPTION
                'Closed information requests cannot be modified'
                USING ERRCODE = '55000';
        END IF;

        IF NOT (
            NEW.status = OLD.status
            OR (
                OLD.status = 'open'
                AND NEW.status IN ('responded', 'cancelled')
            )
            OR (
                OLD.status = 'responded'
                AND NEW.status IN ('resolved', 'cancelled')
            )
        ) THEN
            RAISE EXCEPTION
                'Invalid information request transition'
                USING ERRCODE = '55000';
        END IF;

    END IF;

    IF NEW.response_revision_id IS NOT NULL THEN

        SELECT revision_number
        INTO v_original_number
        FROM public.booking_expert_application_revisions
        WHERE revision_id = NEW.revision_id;

        SELECT revision_number
        INTO v_response_number
        FROM public.booking_expert_application_revisions
        WHERE revision_id = NEW.response_revision_id
          AND application_id = NEW.application_id
          AND submitted_at IS NOT NULL;

        IF v_response_number IS NULL
        OR v_response_number <= v_original_number THEN
            RAISE EXCEPTION
                'Response must reference a newer submitted revision'
                USING ERRCODE = '55000';
        END IF;

    END IF;

    RETURN NEW;

END;
$$;

-- FUNCTION booking_validate_profile_ownership()
CREATE FUNCTION public.booking_validate_profile_ownership() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN

    IF TG_OP = 'UPDATE' THEN
        IF NEW.expert_id IS DISTINCT FROM OLD.expert_id
        OR NEW.source_application_id
            IS DISTINCT FROM OLD.source_application_id THEN

            RAISE EXCEPTION 'Profile ownership is immutable'
                USING ERRCODE = '55000';

        END IF;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.booking_experts e
        JOIN public.booking_expert_applications a
          ON a.user_id = e.user_id
        JOIN public.booking_expert_access_grants g
          ON g.application_id = a.application_id
         AND g.consumed_expert_id = e.expert_id
        WHERE e.expert_id = NEW.expert_id
          AND a.application_id = NEW.source_application_id
          AND a.status = 'provisioned'
          AND g.status = 'consumed'
    ) THEN

        RAISE EXCEPTION 'Invalid profile ownership'
            USING ERRCODE = '55000';

    END IF;

    RETURN NEW;
END;
$$;

-- FUNCTION booking_validate_profile_publication()
CREATE FUNCTION public.booking_validate_profile_publication() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN

    IF NEW.publication_status = 'published' THEN

        PERFORM 1
        FROM public.booking_experts e
        JOIN public.users u
          ON u.user_id = e.user_id
        WHERE e.expert_id = NEW.expert_id
          AND e.onboarding_status = 'active'
          AND u.account_status = 'active'
          AND u.email_verified = TRUE
          AND e.verified_email_version =
              u.email_identity_version
        FOR SHARE OF e, u;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Expert is not eligible for publication'
                USING ERRCODE = '55000';
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM public.booking_expert_profile_reviews
            WHERE profile_id = NEW.profile_id
              AND revision_id = NEW.published_revision_id
              AND decision = 'approved'
              AND qualifications_verified = TRUE
              AND credentials_verified = TRUE
              AND professional_details_verified = TRUE
        ) THEN

            RAISE EXCEPTION 'Profile revision is not approved'
                USING ERRCODE = '55000';

        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.booking_expert_credentials
            WHERE revision_id = NEW.published_revision_id
              AND expires_on < CURRENT_DATE
        ) THEN

            RAISE EXCEPTION 'Professional credentials have expired'
                USING ERRCODE = '55000';

        END IF;

    END IF;

    RETURN NEW;
END;
$$;

-- FUNCTION booking_validate_profile_review()
CREATE FUNCTION public.booking_validate_profile_review() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
    v_expert_user_id UUID;
BEGIN

    SELECT e.user_id
    INTO v_expert_user_id
    FROM public.booking_expert_profiles p
    JOIN public.booking_experts e
      ON e.expert_id = p.expert_id
    WHERE p.profile_id = NEW.profile_id
    FOR UPDATE OF p;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Profile not found'
            USING ERRCODE = '55000';
    END IF;

    IF NEW.reviewer_user_id = v_expert_user_id THEN
        RAISE EXCEPTION 'Self-review is prohibited'
            USING ERRCODE = '42501';
    END IF;

    PERFORM 1
    FROM public.users
    WHERE user_id = NEW.reviewer_user_id
      AND role = 'admin'
      AND account_status = 'active'
      AND email_verified = TRUE
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Reviewer is not eligible'
            USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.booking_expert_profile_revisions
        WHERE revision_id = NEW.revision_id
          AND profile_id = NEW.profile_id
          AND submitted_at IS NOT NULL
    ) THEN

        RAISE EXCEPTION 'Profile revision is not submitted'
            USING ERRCODE = '55000';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.booking_expert_profile_revisions current_revision
        JOIN public.booking_expert_profile_revisions newer_revision
          ON newer_revision.profile_id = current_revision.profile_id
        WHERE current_revision.revision_id = NEW.revision_id
          AND newer_revision.revision_number >
              current_revision.revision_number
          AND newer_revision.submitted_at IS NOT NULL
    ) THEN

        RAISE EXCEPTION 'Cannot review an outdated revision'
            USING ERRCODE = '55000';

    END IF;

    RETURN NEW;
END;
$$;

-- FUNCTION booking_validate_profile_submission()
CREATE FUNCTION public.booking_validate_profile_submission() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN

    IF NEW.submitted_at IS NOT NULL THEN

        IF TG_OP = 'INSERT' THEN

            RAISE EXCEPTION
                'Create a draft before submission'
                USING ERRCODE = '55000';

        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.booking_expert_credential_documents
            WHERE revision_id = NEW.revision_id
              AND (
                  scan_status NOT IN ('pending', 'clean')
                  OR storage_delivery_type <> 'authenticated'
              )
        ) THEN

            RAISE EXCEPTION
                'Profile contains unavailable documents'
                USING ERRCODE = '55000';

        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.booking_expert_credentials
            WHERE revision_id = NEW.revision_id
              AND expires_on < CURRENT_DATE
        ) THEN

            RAISE EXCEPTION
                'Profile contains expired credentials'
                USING ERRCODE = '55000';

        END IF;

    END IF;

    RETURN NEW;

END;
$$;

-- FUNCTION booking_validate_profile_vote()
CREATE FUNCTION public.booking_validate_profile_vote() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE

    v_round RECORD;
    v_profile_id UUID;

BEGIN

    SELECT profile_id
    INTO STRICT v_profile_id
    FROM public.booking_expert_profile_voting_rounds
    WHERE round_id = NEW.round_id;

    PERFORM 1
    FROM public.booking_expert_profiles
    WHERE profile_id = v_profile_id
    FOR UPDATE;

    SELECT *
    INTO STRICT v_round
    FROM public.booking_expert_profile_voting_rounds
    WHERE round_id = NEW.round_id
    FOR UPDATE;

    IF v_round.status <> 'pending'
       OR public.booking_get_profile_voting_outcome(
           NEW.round_id
       ) <> 'pending' THEN

        RAISE EXCEPTION 'Voting round is closed'
            USING ERRCODE = '55000';

    END IF;

    IF NEW.revision_hash IS DISTINCT FROM v_round.revision_hash THEN

        RAISE EXCEPTION 'Profile revision hash mismatch'
            USING ERRCODE = '23514';

    END IF;

    IF (
        SELECT COUNT(*)
        FROM public.booking_expert_profile_voters
        WHERE round_id = NEW.round_id
    ) <> v_round.admin_count_snapshot THEN

        RAISE EXCEPTION 'Incomplete voter snapshot'
            USING ERRCODE = '23514';

    END IF;

    PERFORM 1
    FROM public.booking_expert_profiles p
    JOIN public.booking_experts e
      ON e.expert_id = p.expert_id
    JOIN public.users u
      ON u.user_id = e.user_id
    WHERE p.profile_id = v_profile_id
      AND p.publication_status IN ('unpublished', 'published')
      AND e.onboarding_status = 'active'
      AND u.account_status = 'active'
      AND u.email_verified = TRUE
      AND e.verified_email_version = u.email_identity_version
      AND e.user_id <> NEW.admin_id
    FOR SHARE OF e, u;

    IF NOT FOUND THEN

        RAISE EXCEPTION 'Profile is no longer eligible for voting'
            USING ERRCODE = '55000';

    END IF;

    PERFORM 1
    FROM public.users
    WHERE user_id = NEW.admin_id
      AND role = 'admin'
      AND account_status = 'active'
      AND email_verified = TRUE
    FOR SHARE;

    IF NOT FOUND THEN

        RAISE EXCEPTION 'Administrator is no longer eligible'
            USING ERRCODE = '42501';

    END IF;

    PERFORM 1
    FROM public.admin_access_sessions
    WHERE admin_access_session_id = NEW.admin_session_id
      AND admin_id = NEW.admin_id
      AND revoked_at IS NULL
      AND expires_at > clock_timestamp()
    FOR SHARE;

    IF NOT FOUND THEN

        RAISE EXCEPTION 'Valid administrator session required'
            USING ERRCODE = '42501';

    END IF;

    NEW.signed_at := clock_timestamp();

    RETURN NEW;

END;
$$;

-- FUNCTION booking_validate_profile_voter()
CREATE FUNCTION public.booking_validate_profile_voter() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE

    v_round RECORD;

BEGIN

    SELECT *
    INTO STRICT v_round
    FROM public.booking_expert_profile_voting_rounds
    WHERE round_id = NEW.round_id
    FOR UPDATE;

    IF v_round.status <> 'pending'
       OR EXISTS (
           SELECT 1
           FROM public.booking_expert_profile_votes
           WHERE round_id = NEW.round_id
       ) THEN

        RAISE EXCEPTION 'Voter snapshot is closed'
            USING ERRCODE = '55000';

    END IF;

    IF (
        SELECT COUNT(*)
        FROM public.booking_expert_profile_voters
        WHERE round_id = NEW.round_id
    ) >= v_round.admin_count_snapshot THEN

        RAISE EXCEPTION 'Voter snapshot is complete'
            USING ERRCODE = '55000';

    END IF;

    PERFORM 1
    FROM public.users u
    WHERE u.user_id = NEW.admin_id
      AND u.role = 'admin'
      AND u.account_status = 'active'
      AND u.email_verified = TRUE
      AND NOT EXISTS (
          SELECT 1
          FROM public.booking_expert_profiles p
          JOIN public.booking_experts e
            ON e.expert_id = p.expert_id
          WHERE p.profile_id = v_round.profile_id
            AND e.user_id = u.user_id
      )
    FOR SHARE OF u;

    IF NOT FOUND THEN

        RAISE EXCEPTION 'Administrator is not eligible'
            USING ERRCODE = '42501';

    END IF;

    NEW.added_at := clock_timestamp();

    RETURN NEW;

END;
$$;

-- FUNCTION booking_validate_profile_voter_snapshot()
CREATE FUNCTION public.booking_validate_profile_voter_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE

    v_owner_id UUID;

BEGIN

    SELECT e.user_id
    INTO STRICT v_owner_id
    FROM public.booking_expert_profiles p
    JOIN public.booking_experts e
      ON e.expert_id = p.expert_id
    WHERE p.profile_id = NEW.profile_id;

    IF (
        SELECT COUNT(*)
        FROM public.booking_expert_profile_voters
        WHERE round_id = NEW.round_id
    ) <> NEW.admin_count_snapshot THEN

        RAISE EXCEPTION 'Incomplete administrator snapshot'
            USING ERRCODE = '23514';

    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.booking_expert_profile_voters
        WHERE round_id = NEW.round_id
          AND admin_id = NEW.opened_by
    ) THEN

        RAISE EXCEPTION 'Round creator must be an eligible voter'
            USING ERRCODE = '23514';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.role = 'admin'
          AND u.account_status = 'active'
          AND u.email_verified = TRUE
          AND u.user_id <> v_owner_id
          AND NOT EXISTS (
              SELECT 1
              FROM public.booking_expert_profile_voters v
              WHERE v.round_id = NEW.round_id
                AND v.admin_id = u.user_id
          )
    ) THEN

        RAISE EXCEPTION 'Eligible administrator omitted'
            USING ERRCODE = '23514';

    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.booking_expert_profile_voters v
        JOIN public.users u
          ON u.user_id = v.admin_id
        WHERE v.round_id = NEW.round_id
          AND (
              u.role <> 'admin'
              OR u.account_status <> 'active'
              OR u.email_verified IS DISTINCT FROM TRUE
              OR u.user_id = v_owner_id
          )
    ) THEN

        RAISE EXCEPTION 'Snapshot contains an ineligible administrator'
            USING ERRCODE = '23514';

    END IF;

    RETURN NULL;

END;
$$;

-- FUNCTION booking_validate_review_completion()
CREATE FUNCTION public.booking_validate_review_completion() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.booking_expert_application_voting_rounds vr
        JOIN public.booking_expert_applications a
          ON a.application_id = vr.application_id
        WHERE vr.final_review_id = NEW.review_id
          AND vr.application_id = NEW.application_id
          AND vr.revision_id = NEW.revision_id
          AND vr.status = NEW.decision
          AND (
              a.status = NEW.decision
              OR (
                  NEW.decision = 'approved'
                  AND a.status = 'provisioned'
                  AND EXISTS (
                      SELECT 1
                      FROM public.booking_expert_access_grants g
                      JOIN public.booking_experts e
                        ON e.expert_id = g.consumed_expert_id
                      WHERE g.application_id = NEW.application_id
                        AND g.revision_id = NEW.revision_id
                        AND g.approval_review_id = NEW.review_id
                        AND g.status = 'consumed'
                        AND e.user_id = a.user_id
                  )
              )
          )
    ) THEN
        RAISE EXCEPTION
            'Review finalization transaction is incomplete'
            USING ERRCODE = '23514';
    END IF;

    RETURN NULL;
END;
$$;

-- FUNCTION booking_validate_revision_documents()
CREATE FUNCTION public.booking_validate_revision_documents() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN

    IF NEW.submitted_at IS NOT NULL THEN

        IF EXISTS (
            SELECT 1
            FROM public.booking_expert_application_documents
            WHERE revision_id = NEW.revision_id
              AND (
                  scan_status NOT IN ('pending', 'clean')
                  OR storage_delivery_type <> 'authenticated'
              )
        ) THEN

            RAISE EXCEPTION
                'Application contains unavailable documents'
                USING ERRCODE = '55000';

        END IF;

    END IF;

    RETURN NEW;

END;
$$;

-- FUNCTION booking_validate_round_finalization()
CREATE FUNCTION public.booking_validate_round_finalization() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE
    v_outcome TEXT;
    v_application_status TEXT;
BEGIN
    IF NEW.status = OLD.status THEN
        RETURN NEW;
    END IF;

    SELECT status
    INTO v_application_status
    FROM public.booking_expert_applications
    WHERE application_id = NEW.application_id;

    IF NEW.status = 'cancelled' THEN

        IF v_application_status <> 'withdrawn' THEN
            RAISE EXCEPTION 'Round cancellation requires application withdrawal'
                USING ERRCODE = '55000';
        END IF;

        RETURN NEW;
    END IF;

    IF v_application_status <> 'under_review' THEN
        RAISE EXCEPTION 'Application must be under review'
            USING ERRCODE = '55000';
    END IF;

    v_outcome :=
        public.booking_get_application_voting_outcome(
            NEW.round_id
        );

    IF NEW.status IS DISTINCT FROM v_outcome THEN
        RAISE EXCEPTION 'Invalid voting outcome'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.status IN (
        'approved',
        'rejected',
        'information_requested'
    ) THEN

        IF NOT EXISTS (
            SELECT 1
            FROM public.booking_expert_application_reviews
            WHERE review_id = NEW.final_review_id
              AND application_id = NEW.application_id
              AND revision_id = NEW.revision_id
              AND decision = NEW.status
        ) THEN
            RAISE EXCEPTION 'Matching final review is required'
                USING ERRCODE = '23514';
        END IF;

    END IF;

    RETURN NEW;
END;
$$;

-- FUNCTION booking_validate_voter_snapshot()
CREATE FUNCTION public.booking_validate_voter_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE
    v_count INTEGER;
    v_applicant_id UUID;
BEGIN
    SELECT user_id
    INTO v_applicant_id
    FROM public.booking_expert_applications
    WHERE application_id = NEW.application_id;

    SELECT COUNT(*)
    INTO v_count
    FROM public.booking_expert_application_voters
    WHERE round_id = NEW.round_id;

    IF v_count <> NEW.admin_count_snapshot THEN
        RAISE EXCEPTION 'Incomplete voter snapshot'
            USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.booking_expert_application_voters
        WHERE round_id = NEW.round_id
          AND admin_id = NEW.opened_by
    ) THEN
        RAISE EXCEPTION 'Round creator is missing from voter snapshot'
            USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.role = 'admin'
          AND u.account_status = 'active'
          AND u.email_verified = TRUE
          AND u.user_id <> v_applicant_id
          AND NOT EXISTS (
              SELECT 1
              FROM public.booking_expert_application_voters v
              WHERE v.round_id = NEW.round_id
                AND v.admin_id = u.user_id
          )
    ) THEN
        RAISE EXCEPTION 'Eligible administrator omitted from snapshot'
            USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.booking_expert_application_voters v
        JOIN public.users u
          ON u.user_id = v.admin_id
        WHERE v.round_id = NEW.round_id
          AND (
              u.role <> 'admin'
              OR u.account_status <> 'active'
              OR u.email_verified IS DISTINCT FROM TRUE
              OR u.user_id = v_applicant_id
          )
    ) THEN
        RAISE EXCEPTION 'Snapshot contains an ineligible administrator'
            USING ERRCODE = '23514';
    END IF;

    RETURN NULL;
END;
$$;

-- FUNCTION invalidate_expert_security_challenges()
CREATE FUNCTION public.invalidate_expert_security_challenges() RETURNS trigger
    LANGUAGE plpgsql
    AS $$

DECLARE
    affected_expert_ids UUID[];

BEGIN

    IF TG_TABLE_NAME = 'users' THEN

        IF
            NEW.email_identity_version
                IS DISTINCT FROM
            OLD.email_identity_version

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
                IS DISTINCT FROM
            OLD.verified_email_version

            OR (
                OLD.onboarding_status = 'active'
                AND NEW.onboarding_status <> 'active'
            )

            OR (
                NEW.expert_password_hash
                    IS DISTINCT FROM
                OLD.expert_password_hash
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
$$;

-- FUNCTION invalidate_expert_sessions()
CREATE FUNCTION public.invalidate_expert_sessions() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    affected_expert_ids UUID[];
    invalidation_reason TEXT;
BEGIN

    IF TG_TABLE_NAME = 'users' THEN

        IF NEW.email_identity_version
            IS DISTINCT FROM OLD.email_identity_version
        THEN
            invalidation_reason := 'email_identity_changed';

        ELSIF OLD.account_status = 'active'
            AND NEW.account_status <> 'active'
        THEN
            invalidation_reason := 'account_ineligible';

        ELSIF OLD.email_verified = TRUE
            AND NEW.email_verified = FALSE
        THEN
            invalidation_reason := 'email_unverified';

        ELSE
            RETURN NEW;
        END IF;

        SELECT ARRAY(
            SELECT expert_id
            FROM public.booking_experts
            WHERE user_id = NEW.user_id
        )
        INTO affected_expert_ids;

    ELSIF TG_TABLE_NAME = 'booking_experts' THEN

        IF OLD.onboarding_status = 'active'
            AND NEW.onboarding_status <> 'active'
        THEN
            invalidation_reason := 'expert_ineligible';

        ELSIF NEW.verified_email_version
            IS DISTINCT FROM OLD.verified_email_version
        THEN
            invalidation_reason := 'email_identity_changed';

        ELSE
            RETURN NEW;
        END IF;

        affected_expert_ids := ARRAY[NEW.expert_id];

    ELSE
        RETURN NEW;
    END IF;

    -- Revoke sessions first, then their refresh tokens.

    WITH revoked_sessions AS (
        UPDATE public.booking_expert_auth_sessions
        SET
            revoked_at = clock_timestamp(),
            revocation_reason = invalidation_reason
        WHERE expert_id = ANY(affected_expert_ids)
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
$$;

-- FUNCTION invalidate_revoked_passkey_sessions()
CREATE FUNCTION public.invalidate_revoked_passkey_sessions() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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
$$;

-- FUNCTION manage_email_identity_version()
CREATE FUNCTION public.manage_email_identity_version() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN

    IF NEW.email IS DISTINCT FROM OLD.email THEN

        NEW.email_identity_version :=
            OLD.email_identity_version + 1;

        NEW.email_verified := FALSE;

    ELSE

        NEW.email_identity_version :=
            OLD.email_identity_version;

    END IF;

    RETURN NEW;

END;
$$;

-- TABLE booking_cancellations
CREATE TABLE public.booking_cancellations (
    cancellation_id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    cancelled_by_user_id uuid,
    cancelled_by_role character varying(20) NOT NULL,
    reason_code character varying(50),
    policy_version character varying(40) NOT NULL,
    days_before_session integer,
    advance_paid_paise bigint NOT NULL,
    refund_percent smallint NOT NULL,
    refund_amount_paise bigint NOT NULL,
    retained_amount_paise bigint NOT NULL,
    expert_share_paise bigint NOT NULL,
    unwind_share_paise bigint NOT NULL,
    cancelled_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_cancellations_advance_paid_paise_check CHECK ((advance_paid_paise >= 0)),
    CONSTRAINT booking_cancellations_cancelled_by_role_check CHECK (((cancelled_by_role)::text = ANY ((ARRAY['client'::character varying, 'expert'::character varying, 'admin'::character varying])::text[]))),
    CONSTRAINT booking_cancellations_check CHECK (((refund_amount_paise + retained_amount_paise) = advance_paid_paise)),
    CONSTRAINT booking_cancellations_check1 CHECK (((expert_share_paise + unwind_share_paise) = retained_amount_paise)),
    CONSTRAINT booking_cancellations_check2 CHECK (((refund_amount_paise)::numeric = round((((advance_paid_paise)::numeric * (refund_percent)::numeric) / (100)::numeric)))),
    CONSTRAINT booking_cancellations_check3 CHECK (((expert_share_paise)::numeric = round((((retained_amount_paise)::numeric * (80)::numeric) / (100)::numeric)))),
    CONSTRAINT booking_cancellations_check4 CHECK ((((cancelled_by_role)::text <> 'expert'::text) OR (refund_percent = 100))),
    CONSTRAINT booking_cancellations_days_before_session_check CHECK ((days_before_session >= 0)),
    CONSTRAINT booking_cancellations_expert_share_paise_check CHECK ((expert_share_paise >= 0)),
    CONSTRAINT booking_cancellations_refund_amount_paise_check CHECK ((refund_amount_paise >= 0)),
    CONSTRAINT booking_cancellations_refund_percent_check CHECK ((refund_percent = ANY (ARRAY[20, 50, 75, 100]))),
    CONSTRAINT booking_cancellations_retained_amount_paise_check CHECK ((retained_amount_paise >= 0)),
    CONSTRAINT booking_cancellations_unwind_share_paise_check CHECK ((unwind_share_paise >= 0))
);

-- TABLE booking_expert_access_grants
CREATE TABLE public.booking_expert_access_grants (
    grant_id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    revision_id uuid NOT NULL,
    approval_review_id uuid NOT NULL,
    email_identity_version bigint NOT NULL,
    status character varying(20) DEFAULT 'issued'::character varying NOT NULL,
    granted_by_db_role text DEFAULT SESSION_USER NOT NULL,
    grant_reason text NOT NULL,
    issued_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    consumed_expert_id uuid,
    revoked_at timestamp with time zone,
    revoked_by_db_role text,
    revocation_reason text,
    CONSTRAINT chk_access_grant_consumption CHECK (((((status)::text = 'consumed'::text) AND (consumed_at IS NOT NULL) AND (consumed_expert_id IS NOT NULL) AND (consumed_at >= issued_at) AND (consumed_at < expires_at)) OR (((status)::text <> 'consumed'::text) AND (consumed_at IS NULL) AND (consumed_expert_id IS NULL)))),
    CONSTRAINT chk_access_grant_email_version CHECK ((email_identity_version >= 1)),
    CONSTRAINT chk_access_grant_expiry CHECK ((expires_at > issued_at)),
    CONSTRAINT chk_access_grant_reason CHECK ((btrim(grant_reason) <> ''::text)),
    CONSTRAINT chk_access_grant_revocation CHECK (((((status)::text = 'revoked'::text) AND (revoked_at IS NOT NULL) AND (revoked_at >= issued_at) AND (revoked_by_db_role IS NOT NULL) AND (revocation_reason IS NOT NULL) AND (btrim(revocation_reason) <> ''::text)) OR (((status)::text <> 'revoked'::text) AND (revoked_at IS NULL) AND (revoked_by_db_role IS NULL) AND (revocation_reason IS NULL)))),
    CONSTRAINT chk_access_grant_status CHECK (((status)::text = ANY ((ARRAY['issued'::character varying, 'consumed'::character varying, 'revoked'::character varying, 'expired'::character varying])::text[])))
);

-- TABLE booking_expert_application_documents
CREATE TABLE public.booking_expert_application_documents (
    document_id uuid DEFAULT gen_random_uuid() NOT NULL,
    revision_id uuid NOT NULL,
    qualification_id uuid,
    document_type character varying(50) NOT NULL,
    original_filename character varying(255) NOT NULL,
    mime_type character varying(100) NOT NULL,
    file_size_bytes bigint NOT NULL,
    sha256_checksum character varying(64) NOT NULL,
    storage_provider character varying(30) DEFAULT 'cloudinary'::character varying NOT NULL,
    storage_asset_id text NOT NULL,
    storage_public_id text NOT NULL,
    storage_resource_type character varying(20) CONSTRAINT booking_expert_application_docum_storage_resource_type_not_null NOT NULL,
    storage_delivery_type character varying(20) DEFAULT 'authenticated'::character varying CONSTRAINT booking_expert_application_docum_storage_delivery_type_not_null NOT NULL,
    scan_status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    scanned_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_application_document_type CHECK (((document_type)::text = ANY ((ARRAY['identity_proof'::character varying, 'degree_certificate'::character varying, 'diploma_certificate'::character varying, 'professional_license'::character varying, 'registration_certificate'::character varying, 'experience_certificate'::character varying, 'training_certificate'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT chk_document_checksum CHECK (((sha256_checksum)::text ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT chk_document_file_size CHECK (((file_size_bytes > 0) AND (file_size_bytes <= 10485760))),
    CONSTRAINT chk_document_mime_type CHECK (((mime_type)::text = ANY ((ARRAY['application/pdf'::character varying, 'image/jpeg'::character varying, 'image/png'::character varying])::text[]))),
    CONSTRAINT chk_document_private_delivery CHECK (((storage_delivery_type)::text = 'authenticated'::text)),
    CONSTRAINT chk_document_resource_type CHECK (((storage_resource_type)::text = ANY ((ARRAY['image'::character varying, 'raw'::character varying])::text[]))),
    CONSTRAINT chk_document_scan_status CHECK (((scan_status)::text = ANY ((ARRAY['pending'::character varying, 'clean'::character varying, 'infected'::character varying, 'failed'::character varying])::text[]))),
    CONSTRAINT chk_document_scan_timestamp CHECK ((((scan_status)::text = 'pending'::text) OR (scanned_at IS NOT NULL))),
    CONSTRAINT chk_document_storage_identifiers CHECK (((btrim(storage_asset_id) <> ''::text) AND (btrim(storage_public_id) <> ''::text) AND (btrim((original_filename)::text) <> ''::text))),
    CONSTRAINT chk_document_storage_provider CHECK (((storage_provider)::text = 'cloudinary'::text))
);

-- TABLE booking_expert_application_events
CREATE TABLE public.booking_expert_application_events (
    event_id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    revision_id uuid,
    actor_user_id uuid,
    actor_type character varying(20) NOT NULL,
    event_type character varying(50) NOT NULL,
    previous_status character varying(30),
    next_status character varying(30),
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT chk_application_event_actor CHECK (((((actor_type)::text = ANY ((ARRAY['applicant'::character varying, 'admin'::character varying])::text[])) AND (actor_user_id IS NOT NULL)) OR (((actor_type)::text = ANY ((ARRAY['database_admin'::character varying, 'system'::character varying])::text[])) AND (actor_user_id IS NULL)))),
    CONSTRAINT chk_application_event_actor_type CHECK (((actor_type)::text = ANY ((ARRAY['applicant'::character varying, 'admin'::character varying, 'database_admin'::character varying, 'system'::character varying])::text[]))),
    CONSTRAINT chk_application_event_metadata CHECK ((jsonb_typeof(metadata) = 'object'::text)),
    CONSTRAINT chk_application_event_type CHECK (((event_type)::text = ANY ((ARRAY['application_created'::character varying, 'application_submitted'::character varying, 'review_started'::character varying, 'information_requested'::character varying, 'information_responded'::character varying, 'information_resolved'::character varying, 'information_cancelled'::character varying, 'application_resubmitted'::character varying, 'application_approved'::character varying, 'application_rejected'::character varying, 'application_withdrawn'::character varying, 'access_granted'::character varying, 'access_revoked'::character varying, 'access_provisioned'::character varying])::text[])))
);

-- TABLE booking_expert_application_information_requests
CREATE TABLE public.booking_expert_application_information_requests (
    request_id uuid DEFAULT gen_random_uuid() CONSTRAINT booking_expert_application_information_requ_request_id_not_null NOT NULL,
    application_id uuid CONSTRAINT booking_expert_application_information__application_id_not_null NOT NULL,
    revision_id uuid CONSTRAINT booking_expert_application_information_req_revision_id_not_null NOT NULL,
    review_id uuid CONSTRAINT booking_expert_application_information_reque_review_id_not_null NOT NULL,
    request_type character varying(40) CONSTRAINT booking_expert_application_information_re_request_type_not_null NOT NULL,
    request_message text CONSTRAINT booking_expert_application_information_request_message_not_null NOT NULL,
    requested_fields jsonb DEFAULT '[]'::jsonb CONSTRAINT booking_expert_application_informatio_requested_fields_not_null NOT NULL,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    applicant_response text,
    response_revision_id uuid,
    created_at timestamp with time zone DEFAULT clock_timestamp() CONSTRAINT booking_expert_application_information_requ_created_at_not_null NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() CONSTRAINT booking_expert_application_information_requ_updated_at_not_null NOT NULL,
    responded_at timestamp with time zone,
    resolved_at timestamp with time zone,
    CONSTRAINT chk_information_request_message CHECK ((btrim(request_message) <> ''::text)),
    CONSTRAINT chk_information_request_status CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'responded'::character varying, 'resolved'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT chk_information_request_type CHECK (((request_type)::text = ANY ((ARRAY['personal_information'::character varying, 'professional_information'::character varying, 'qualification'::character varying, 'credential'::character varying, 'document'::character varying, 'clarification'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT chk_information_requested_fields CHECK ((jsonb_typeof(requested_fields) = 'array'::text)),
    CONSTRAINT chk_information_resolution CHECK ((((status)::text <> 'resolved'::text) OR (resolved_at IS NOT NULL))),
    CONSTRAINT chk_information_response CHECK ((((status)::text <> ALL ((ARRAY['responded'::character varying, 'resolved'::character varying])::text[])) OR ((responded_at IS NOT NULL) AND (response_revision_id IS NOT NULL)))),
    CONSTRAINT chk_information_response_revision CHECK (((response_revision_id IS NULL) OR (response_revision_id <> revision_id)))
);

-- TABLE booking_expert_application_qualifications
CREATE TABLE public.booking_expert_application_qualifications (
    qualification_id uuid DEFAULT gen_random_uuid() CONSTRAINT booking_expert_application_qualificat_qualification_id_not_null NOT NULL,
    revision_id uuid NOT NULL,
    qualification_type character varying(40) CONSTRAINT booking_expert_application_qualific_qualification_type_not_null NOT NULL,
    qualification_name character varying(200) CONSTRAINT booking_expert_application_qualific_qualification_name_not_null NOT NULL,
    institution_name character varying(250) CONSTRAINT booking_expert_application_qualificat_institution_name_not_null NOT NULL,
    specialization character varying(200),
    completion_year integer,
    registration_number character varying(150),
    issuing_authority character varying(250),
    issued_on date,
    expires_on date,
    additional_details jsonb DEFAULT '{}'::jsonb CONSTRAINT booking_expert_application_qualific_additional_details_not_null NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_qualification_dates CHECK (((expires_on IS NULL) OR (issued_on IS NULL) OR (expires_on >= issued_on))),
    CONSTRAINT chk_qualification_details CHECK ((jsonb_typeof(additional_details) = 'object'::text)),
    CONSTRAINT chk_qualification_institution CHECK ((btrim((institution_name)::text) <> ''::text)),
    CONSTRAINT chk_qualification_name CHECK ((btrim((qualification_name)::text) <> ''::text)),
    CONSTRAINT chk_qualification_type CHECK (((qualification_type)::text = ANY ((ARRAY['degree'::character varying, 'diploma'::character varying, 'certification'::character varying, 'professional_registration'::character varying, 'professional_license'::character varying, 'training'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT chk_qualification_year CHECK (((completion_year IS NULL) OR ((completion_year >= 1900) AND (completion_year <= 2100))))
);

-- TABLE booking_expert_application_reviews
CREATE TABLE public.booking_expert_application_reviews (
    review_id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    revision_id uuid NOT NULL,
    reviewer_user_id uuid NOT NULL,
    decision character varying(30) NOT NULL,
    identity_verified boolean DEFAULT false NOT NULL,
    qualifications_verified boolean DEFAULT false CONSTRAINT booking_expert_application_rev_qualifications_verified_not_null NOT NULL,
    credentials_verified boolean DEFAULT false CONSTRAINT booking_expert_application_review_credentials_verified_not_null NOT NULL,
    experience_verified boolean DEFAULT false NOT NULL,
    verification_details jsonb DEFAULT '{}'::jsonb CONSTRAINT booking_expert_application_review_verification_details_not_null NOT NULL,
    internal_notes text,
    applicant_feedback text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT chk_application_review_decision CHECK (((decision)::text = ANY ((ARRAY['approved'::character varying, 'rejected'::character varying, 'information_requested'::character varying])::text[]))),
    CONSTRAINT chk_review_applicant_feedback CHECK ((((decision)::text = 'approved'::text) OR ((applicant_feedback IS NOT NULL) AND (btrim(applicant_feedback) <> ''::text)))),
    CONSTRAINT chk_review_approval_requirements CHECK ((((decision)::text <> 'approved'::text) OR ((identity_verified = true) AND (qualifications_verified = true) AND (credentials_verified = true)))),
    CONSTRAINT chk_review_verification_details CHECK ((jsonb_typeof(verification_details) = 'object'::text))
);

-- TABLE booking_expert_application_revisions
CREATE TABLE public.booking_expert_application_revisions (
    revision_id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    revision_number integer NOT NULL,
    full_name character varying(150),
    contact_email character varying(254),
    contact_phone character varying(30),
    professional_category character varying(80),
    professional_title character varying(150),
    specialization text,
    years_of_experience integer,
    professional_summary text,
    motivation text,
    country character varying(100),
    state character varying(100),
    city character varying(100),
    languages jsonb DEFAULT '[]'::jsonb NOT NULL,
    professional_details jsonb DEFAULT '{}'::jsonb CONSTRAINT booking_expert_application_revisi_professional_details_not_null NOT NULL,
    email_identity_version bigint,
    declaration_accepted boolean DEFAULT false CONSTRAINT booking_expert_application_revisi_declaration_accepted_not_null NOT NULL,
    declaration_version character varying(30),
    declaration_accepted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    submitted_at timestamp with time zone,
    CONSTRAINT chk_application_languages CHECK ((jsonb_typeof(languages) = 'array'::text)),
    CONSTRAINT chk_professional_details CHECK ((jsonb_typeof(professional_details) = 'object'::text)),
    CONSTRAINT chk_professional_experience CHECK (((years_of_experience IS NULL) OR ((years_of_experience >= 0) AND (years_of_experience <= 80)))),
    CONSTRAINT chk_revision_declaration CHECK (((NOT declaration_accepted) OR ((declaration_version IS NOT NULL) AND (declaration_accepted_at IS NOT NULL)))),
    CONSTRAINT chk_revision_email_version CHECK (((email_identity_version IS NULL) OR (email_identity_version >= 1))),
    CONSTRAINT chk_revision_number CHECK ((revision_number >= 1)),
    CONSTRAINT chk_submitted_revision CHECK (((submitted_at IS NULL) OR ((full_name IS NOT NULL) AND (btrim((full_name)::text) <> ''::text) AND (contact_email IS NOT NULL) AND (btrim((contact_email)::text) <> ''::text) AND (professional_category IS NOT NULL) AND (btrim((professional_category)::text) <> ''::text) AND (professional_title IS NOT NULL) AND (btrim((professional_title)::text) <> ''::text) AND (email_identity_version IS NOT NULL) AND (declaration_accepted = true))))
);

-- TABLE booking_expert_application_voters
CREATE TABLE public.booking_expert_application_voters (
    round_id uuid NOT NULL,
    admin_id uuid NOT NULL,
    added_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

-- TABLE booking_expert_application_votes
CREATE TABLE public.booking_expert_application_votes (
    vote_id uuid DEFAULT gen_random_uuid() NOT NULL,
    round_id uuid NOT NULL,
    admin_id uuid NOT NULL,
    decision character varying(30) NOT NULL,
    revision_hash character varying(64) NOT NULL,
    identity_verified boolean DEFAULT false NOT NULL,
    qualifications_verified boolean DEFAULT false CONSTRAINT booking_expert_application_vot_qualifications_verified_not_null NOT NULL,
    credentials_verified boolean DEFAULT false NOT NULL,
    experience_verified boolean DEFAULT false NOT NULL,
    verification_details jsonb DEFAULT '{}'::jsonb NOT NULL,
    internal_notes text,
    applicant_feedback text,
    admin_session_id uuid,
    ip_address inet,
    user_agent text,
    signed_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT booking_expert_application_votes_decision_check CHECK (((decision)::text = ANY ((ARRAY['approve'::character varying, 'reject'::character varying, 'information_requested'::character varying])::text[]))),
    CONSTRAINT booking_expert_application_votes_revision_hash_check CHECK (((revision_hash)::text ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT booking_expert_application_votes_verification_details_check CHECK ((jsonb_typeof(verification_details) = 'object'::text)),
    CONSTRAINT chk_application_approval_verification CHECK ((((decision)::text <> 'approve'::text) OR (identity_verified AND qualifications_verified AND credentials_verified))),
    CONSTRAINT chk_application_vote_feedback CHECK ((((decision)::text = 'approve'::text) OR ((applicant_feedback IS NOT NULL) AND (length(btrim(applicant_feedback)) > 0)))),
    CONSTRAINT chk_application_vote_feedback_length CHECK (((applicant_feedback IS NULL) OR (length(applicant_feedback) <= 5000))),
    CONSTRAINT chk_application_vote_notes_length CHECK (((internal_notes IS NULL) OR (length(internal_notes) <= 5000))),
    CONSTRAINT chk_application_vote_user_agent_length CHECK (((user_agent IS NULL) OR (length(user_agent) <= 1000)))
);

-- TABLE booking_expert_application_voting_rounds
CREATE TABLE public.booking_expert_application_voting_rounds (
    round_id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid CONSTRAINT booking_expert_application_voting_round_application_id_not_null NOT NULL,
    revision_id uuid NOT NULL,
    round_number integer NOT NULL,
    opened_by uuid NOT NULL,
    status character varying(30) DEFAULT 'pending'::character varying NOT NULL,
    admin_count_snapshot integer CONSTRAINT booking_expert_application_voting_admin_count_snapshot_not_null NOT NULL,
    required_approvals integer GENERATED ALWAYS AS (((admin_count_snapshot / 2) + 1)) STORED,
    revision_hash character varying(64) NOT NULL,
    final_review_id uuid,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    finalized_at timestamp with time zone,
    CONSTRAINT booking_expert_application_voting_ro_admin_count_snapshot_check CHECK ((admin_count_snapshot >= 1)),
    CONSTRAINT booking_expert_application_voting_rounds_revision_hash_check CHECK (((revision_hash)::text ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT booking_expert_application_voting_rounds_round_number_check CHECK ((round_number >= 1)),
    CONSTRAINT booking_expert_application_voting_rounds_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying, 'information_requested'::character varying, 'inconclusive'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT chk_application_round_finalization CHECK (((((status)::text = 'pending'::text) AND (finalized_at IS NULL) AND (final_review_id IS NULL)) OR (((status)::text = ANY ((ARRAY['approved'::character varying, 'rejected'::character varying, 'information_requested'::character varying])::text[])) AND (finalized_at IS NOT NULL) AND (final_review_id IS NOT NULL)) OR (((status)::text = ANY ((ARRAY['inconclusive'::character varying, 'cancelled'::character varying])::text[])) AND (finalized_at IS NOT NULL) AND (final_review_id IS NULL))))
);

-- TABLE booking_expert_applications
CREATE TABLE public.booking_expert_applications (
    application_id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    status character varying(30) DEFAULT 'draft'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    submitted_at timestamp with time zone,
    reviewed_at timestamp with time zone,
    approved_at timestamp with time zone,
    rejected_at timestamp with time zone,
    withdrawn_at timestamp with time zone,
    provisioned_at timestamp with time zone,
    CONSTRAINT chk_application_approval CHECK ((((status)::text <> ALL ((ARRAY['approved'::character varying, 'provisioned'::character varying])::text[])) OR (approved_at IS NOT NULL))),
    CONSTRAINT chk_application_provisioning CHECK ((((status)::text <> 'provisioned'::text) OR (provisioned_at IS NOT NULL))),
    CONSTRAINT chk_application_rejection CHECK ((((status)::text <> 'rejected'::text) OR (rejected_at IS NOT NULL))),
    CONSTRAINT chk_application_submission CHECK ((((status)::text = ANY ((ARRAY['draft'::character varying, 'withdrawn'::character varying])::text[])) OR (submitted_at IS NOT NULL))),
    CONSTRAINT chk_application_withdrawal CHECK ((((status)::text <> 'withdrawn'::text) OR (withdrawn_at IS NOT NULL))),
    CONSTRAINT chk_expert_application_status CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'submitted'::character varying, 'under_review'::character varying, 'information_requested'::character varying, 'approved'::character varying, 'rejected'::character varying, 'withdrawn'::character varying, 'provisioned'::character varying])::text[])))
);

-- TABLE booking_expert_auth_challenges
CREATE TABLE public.booking_expert_auth_challenges (
    challenge_id uuid DEFAULT gen_random_uuid() NOT NULL,
    expert_id uuid,
    challenge_hash text NOT NULL,
    challenge_type character varying(40) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    email_identity_version bigint,
    session_id uuid,
    CONSTRAINT booking_challenges_email_identity_version_check CHECK ((email_identity_version >= 1)),
    CONSTRAINT booking_expert_auth_challenges_challenge_type_check CHECK (((challenge_type)::text = ANY ((ARRAY['passkey_registration'::character varying, 'passkey_authentication'::character varying, 'password_setup'::character varying, 'password_reset'::character varying, 'expert_account_deletion'::character varying, 'expert_username_change'::character varying, 'expert_password_change'::character varying])::text[]))),
    CONSTRAINT booking_expert_auth_challenges_check CHECK ((expires_at > created_at)),
    CONSTRAINT booking_expert_auth_challenges_check1 CHECK (((expert_id IS NOT NULL) OR ((challenge_type)::text = 'passkey_authentication'::text))),
    CONSTRAINT chk_challenge_session_purpose CHECK (((session_id IS NULL) OR ((challenge_type)::text = ANY ((ARRAY['passkey_registration'::character varying, 'expert_account_deletion'::character varying, 'expert_username_change'::character varying, 'expert_password_change'::character varying])::text[])))),
    CONSTRAINT chk_expert_credential_change_binding CHECK ((((challenge_type)::text <> ALL ((ARRAY['expert_username_change'::character varying, 'expert_password_change'::character varying])::text[])) OR ((expert_id IS NOT NULL) AND (session_id IS NOT NULL) AND (email_identity_version IS NOT NULL) AND (expires_at <= (created_at + '00:05:00'::interval))))),
    CONSTRAINT chk_expert_deletion_challenge_binding CHECK ((((challenge_type)::text <> 'expert_account_deletion'::text) OR ((expert_id IS NOT NULL) AND (session_id IS NOT NULL) AND (email_identity_version IS NOT NULL)))),
    CONSTRAINT chk_passkey_authentication_binding CHECK ((((challenge_type)::text <> 'passkey_authentication'::text) OR ((session_id IS NULL) AND (((expert_id IS NOT NULL) AND (email_identity_version IS NOT NULL)) OR ((expert_id IS NULL) AND (email_identity_version IS NULL)))))),
    CONSTRAINT chk_passkey_registration_binding CHECK ((((challenge_type)::text <> 'passkey_registration'::text) OR ((session_id IS NOT NULL) AND (expert_id IS NOT NULL) AND (email_identity_version IS NOT NULL))))
);

-- COMMENT COLUMN booking_expert_auth_challenges.session_id
COMMENT ON COLUMN public.booking_expert_auth_challenges.session_id IS 'Initiating expert session for passkey registration.';

-- TABLE booking_expert_auth_sessions
CREATE TABLE public.booking_expert_auth_sessions (
    session_id uuid DEFAULT gen_random_uuid() NOT NULL,
    expert_id uuid NOT NULL,
    refresh_token_hash text NOT NULL,
    device_name character varying(150),
    browser character varying(100),
    operating_system character varying(100),
    ip_address inet,
    user_agent text,
    authentication_method character varying(20) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    last_used_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    email_identity_version bigint,
    revocation_reason text,
    replay_detected_at timestamp with time zone,
    passkey_id uuid,
    CONSTRAINT booking_expert_auth_sessions_authentication_method_check CHECK (((authentication_method)::text = ANY ((ARRAY['password'::character varying, 'passkey'::character varying])::text[]))),
    CONSTRAINT booking_expert_auth_sessions_check CHECK ((expires_at > created_at)),
    CONSTRAINT chk_expert_session_email_version CHECK (((email_identity_version IS NULL) OR (email_identity_version > 0))),
    CONSTRAINT chk_expert_session_replay_revoked CHECK (((replay_detected_at IS NULL) OR (revoked_at IS NOT NULL))),
    CONSTRAINT chk_session_authentication_credential CHECK (((((authentication_method)::text = 'password'::text) AND (passkey_id IS NULL)) OR (((authentication_method)::text = 'passkey'::text) AND (passkey_id IS NOT NULL))))
);

-- COMMENT COLUMN booking_expert_auth_sessions.email_identity_version
COMMENT ON COLUMN public.booking_expert_auth_sessions.email_identity_version IS 'Verified email identity version at session creation.';

-- COMMENT COLUMN booking_expert_auth_sessions.replay_detected_at
COMMENT ON COLUMN public.booking_expert_auth_sessions.replay_detected_at IS 'Timestamp when refresh token reuse was detected.';

-- COMMENT COLUMN booking_expert_auth_sessions.passkey_id
COMMENT ON COLUMN public.booking_expert_auth_sessions.passkey_id IS 'Passkey credential used to authenticate this session.';

-- TABLE booking_expert_availability
CREATE TABLE public.booking_expert_availability (
    availability_id uuid DEFAULT gen_random_uuid() NOT NULL,
    expert_id uuid NOT NULL,
    day_of_week smallint NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    timezone character varying(60) DEFAULT 'Asia/Kolkata'::character varying NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_expert_availability_check CHECK ((end_time > start_time)),
    CONSTRAINT booking_expert_availability_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6))),
    CONSTRAINT booking_expert_availability_timezone_check CHECK (((timezone)::text = 'Asia/Kolkata'::text))
);

-- TABLE booking_expert_credential_documents
CREATE TABLE public.booking_expert_credential_documents (
    document_id uuid DEFAULT gen_random_uuid() NOT NULL,
    revision_id uuid NOT NULL,
    credential_id uuid,
    qualification_id uuid,
    source_application_document_id uuid,
    document_type character varying(50) NOT NULL,
    original_filename character varying(255) NOT NULL,
    mime_type character varying(100) NOT NULL,
    file_size_bytes bigint NOT NULL,
    sha256_checksum character varying(64) NOT NULL,
    storage_provider character varying(30) DEFAULT 'cloudinary'::character varying NOT NULL,
    storage_asset_id text NOT NULL,
    storage_public_id text NOT NULL,
    storage_resource_type character varying(20) CONSTRAINT booking_expert_credential_docume_storage_resource_type_not_null NOT NULL,
    storage_delivery_type character varying(20) DEFAULT 'authenticated'::character varying CONSTRAINT booking_expert_credential_docume_storage_delivery_type_not_null NOT NULL,
    scan_status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    scanned_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_expert_credential_documents_check CHECK ((num_nonnulls(credential_id, qualification_id) = 1)),
    CONSTRAINT booking_expert_credential_documents_check1 CHECK ((((scan_status)::text = 'pending'::text) OR (scanned_at IS NOT NULL))),
    CONSTRAINT booking_expert_credential_documents_file_size_bytes_check CHECK (((file_size_bytes >= 1) AND (file_size_bytes <= 10485760))),
    CONSTRAINT booking_expert_credential_documents_mime_type_check CHECK (((mime_type)::text = ANY ((ARRAY['application/pdf'::character varying, 'image/jpeg'::character varying, 'image/png'::character varying])::text[]))),
    CONSTRAINT booking_expert_credential_documents_scan_status_check CHECK (((scan_status)::text = ANY ((ARRAY['pending'::character varying, 'clean'::character varying, 'infected'::character varying, 'failed'::character varying])::text[]))),
    CONSTRAINT booking_expert_credential_documents_sha256_checksum_check CHECK (((sha256_checksum)::text ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT booking_expert_credential_documents_storage_delivery_type_check CHECK (((storage_delivery_type)::text = 'authenticated'::text)),
    CONSTRAINT booking_expert_credential_documents_storage_provider_check CHECK (((storage_provider)::text = 'cloudinary'::text)),
    CONSTRAINT booking_expert_credential_documents_storage_resource_type_check CHECK (((storage_resource_type)::text = ANY ((ARRAY['image'::character varying, 'raw'::character varying])::text[])))
);

-- TABLE booking_expert_credentials
CREATE TABLE public.booking_expert_credentials (
    credential_id uuid DEFAULT gen_random_uuid() NOT NULL,
    revision_id uuid NOT NULL,
    source_qualification_id uuid,
    credential_type character varying(40) NOT NULL,
    credential_name character varying(200) NOT NULL,
    registration_number character varying(150),
    issuing_authority character varying(250) NOT NULL,
    issued_on date,
    expires_on date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_expert_credentials_check CHECK (((expires_on IS NULL) OR (issued_on IS NULL) OR (expires_on >= issued_on))),
    CONSTRAINT booking_expert_credentials_check1 CHECK (((btrim((credential_name)::text) <> ''::text) AND (btrim((issuing_authority)::text) <> ''::text))),
    CONSTRAINT booking_expert_credentials_credential_type_check CHECK (((credential_type)::text = ANY ((ARRAY['professional_registration'::character varying, 'professional_license'::character varying, 'certification'::character varying, 'other'::character varying])::text[])))
);

-- TABLE booking_expert_deletion_requests
CREATE TABLE public.booking_expert_deletion_requests (
    request_id uuid DEFAULT gen_random_uuid() NOT NULL,
    expert_id uuid NOT NULL,
    status character varying(30) DEFAULT 'pending_verification'::character varying NOT NULL,
    reason text,
    verification_challenge_id uuid,
    verification_session_id uuid,
    verified_at timestamp with time zone,
    confirmation_accepted boolean DEFAULT false NOT NULL,
    confirmation_accepted_at timestamp with time zone,
    blocking_reasons jsonb DEFAULT '[]'::jsonb NOT NULL,
    requested_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    processing_started_at timestamp with time zone,
    completed_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    failure_code character varying(100),
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT booking_expert_deletion_requests_blocking_reasons_check CHECK ((jsonb_typeof(blocking_reasons) = 'array'::text)),
    CONSTRAINT booking_expert_deletion_requests_check CHECK ((expires_at > requested_at)),
    CONSTRAINT booking_expert_deletion_requests_check1 CHECK (((confirmation_accepted = false) OR (confirmation_accepted_at IS NOT NULL))),
    CONSTRAINT booking_expert_deletion_requests_check2 CHECK ((((status)::text <> ALL ((ARRAY['verified'::character varying, 'blocked'::character varying, 'processing'::character varying, 'completed'::character varying])::text[])) OR ((verified_at IS NOT NULL) AND (verified_at >= requested_at) AND (verified_at < expires_at) AND (verification_challenge_id IS NOT NULL) AND (verification_session_id IS NOT NULL) AND (confirmation_accepted = true)))),
    CONSTRAINT booking_expert_deletion_requests_check3 CHECK ((((status)::text <> 'completed'::text) OR ((completed_at IS NOT NULL) AND (processing_started_at IS NOT NULL) AND (completed_at >= processing_started_at)))),
    CONSTRAINT booking_expert_deletion_requests_check4 CHECK ((((status)::text <> 'cancelled'::text) OR (cancelled_at IS NOT NULL))),
    CONSTRAINT booking_expert_deletion_requests_check5 CHECK ((((status)::text <> 'processing'::text) OR (processing_started_at IS NOT NULL))),
    CONSTRAINT booking_expert_deletion_requests_check6 CHECK ((((status)::text <> 'failed'::text) OR (failure_code IS NOT NULL))),
    CONSTRAINT booking_expert_deletion_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending_verification'::character varying, 'verified'::character varying, 'blocked'::character varying, 'processing'::character varying, 'completed'::character varying, 'cancelled'::character varying, 'expired'::character varying, 'failed'::character varying])::text[])))
);

-- TABLE booking_expert_invitations
CREATE TABLE public.booking_expert_invitations (
    invitation_id uuid DEFAULT gen_random_uuid() NOT NULL,
    expert_id uuid NOT NULL,
    invited_by uuid,
    otp_hash text NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL,
    max_attempts integer DEFAULT 5 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    email_identity_version bigint NOT NULL,
    CONSTRAINT booking_expert_invitations_check CHECK (((attempt_count >= 0) AND (attempt_count <= max_attempts))),
    CONSTRAINT booking_expert_invitations_check1 CHECK ((expires_at > created_at)),
    CONSTRAINT booking_expert_invitations_max_attempts_check CHECK ((max_attempts > 0)),
    CONSTRAINT booking_expert_invitations_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'verified'::character varying, 'expired'::character varying, 'revoked'::character varying])::text[]))),
    CONSTRAINT booking_invitations_email_identity_version_check CHECK ((email_identity_version >= 1))
);

-- TABLE booking_expert_onboarding_workflows
CREATE TABLE public.booking_expert_onboarding_workflows (
    workflow_id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    expert_id uuid NOT NULL,
    user_id uuid NOT NULL,
    approved_by uuid NOT NULL,
    email_identity_version bigint CONSTRAINT booking_expert_onboarding_workf_email_identity_version_not_null NOT NULL,
    confirmation_token_hash character varying(64) CONSTRAINT booking_expert_onboarding_work_confirmation_token_hash_not_null NOT NULL,
    status character varying(30) DEFAULT 'awaiting_confirmation'::character varying NOT NULL,
    confirmation_expires_at timestamp with time zone DEFAULT (clock_timestamp() + '7 days'::interval) CONSTRAINT booking_expert_onboarding_work_confirmation_expires_at_not_null NOT NULL,
    confirmed_at timestamp with time zone,
    scheduled_at timestamp with time zone,
    processing_started_at timestamp with time zone,
    invitation_id uuid,
    confirmation_email_status character varying(20) DEFAULT 'pending'::character varying CONSTRAINT booking_expert_onboarding_wo_confirmation_email_status_not_null NOT NULL,
    invitation_email_status character varying(20) DEFAULT 'pending'::character varying CONSTRAINT booking_expert_onboarding_work_invitation_email_status_not_null NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone,
    failure_code character varying(100),
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT booking_expert_onboarding_workflo_confirmation_token_hash_check CHECK (((confirmation_token_hash)::text ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT booking_expert_onboarding_workflow_email_identity_version_check CHECK ((email_identity_version >= 1)),
    CONSTRAINT booking_expert_onboarding_workflows_attempt_count_check CHECK ((attempt_count >= 0)),
    CONSTRAINT booking_onboarding_completed_state_check CHECK ((((status)::text <> 'completed'::text) OR (completed_at IS NOT NULL))),
    CONSTRAINT booking_onboarding_confirmation_email_check CHECK (((confirmation_email_status)::text = ANY ((ARRAY['pending'::character varying, 'sent'::character varying, 'failed'::character varying, 'unknown'::character varying])::text[]))),
    CONSTRAINT booking_onboarding_confirmed_state_check CHECK ((((status)::text <> ALL ((ARRAY['scheduled'::character varying, 'processing'::character varying, 'invitation_issued'::character varying, 'completed'::character varying])::text[])) OR (confirmed_at IS NOT NULL))),
    CONSTRAINT booking_onboarding_invitation_email_check CHECK (((invitation_email_status)::text = ANY ((ARRAY['pending'::character varying, 'sent'::character varying, 'failed'::character varying, 'unknown'::character varying])::text[]))),
    CONSTRAINT booking_onboarding_invitation_state_check CHECK ((((status)::text <> ALL ((ARRAY['invitation_issued'::character varying, 'completed'::character varying])::text[])) OR (invitation_id IS NOT NULL))),
    CONSTRAINT booking_onboarding_schedule_check CHECK ((((confirmed_at IS NULL) AND (scheduled_at IS NULL)) OR ((confirmed_at IS NOT NULL) AND (scheduled_at IS NOT NULL) AND (scheduled_at >= confirmed_at)))),
    CONSTRAINT booking_onboarding_workflow_status_check CHECK (((status)::text = ANY ((ARRAY['awaiting_confirmation'::character varying, 'scheduled'::character varying, 'processing'::character varying, 'invitation_issued'::character varying, 'completed'::character varying, 'expired'::character varying, 'cancelled'::character varying, 'failed'::character varying])::text[])))
);

-- TABLE booking_expert_passkeys
CREATE TABLE public.booking_expert_passkeys (
    passkey_id uuid DEFAULT gen_random_uuid() NOT NULL,
    expert_id uuid NOT NULL,
    credential_id text NOT NULL,
    public_key bytea NOT NULL,
    counter bigint DEFAULT 0 NOT NULL,
    device_type character varying(20),
    backed_up boolean DEFAULT false NOT NULL,
    transports text[] DEFAULT '{}'::text[] NOT NULL,
    device_name character varying(150),
    last_used_at timestamp with time zone,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    email_identity_version bigint NOT NULL,
    CONSTRAINT booking_expert_passkeys_counter_check CHECK ((counter >= 0)),
    CONSTRAINT booking_expert_passkeys_device_type_check CHECK (((device_type)::text = ANY ((ARRAY['singleDevice'::character varying, 'multiDevice'::character varying])::text[]))),
    CONSTRAINT chk_passkey_backup_state CHECK (((backed_up = false) OR (NOT ((device_type)::text IS DISTINCT FROM 'multiDevice'::text)))),
    CONSTRAINT chk_passkey_counter_range CHECK (((counter >= 0) AND (counter <= '4294967295'::bigint))),
    CONSTRAINT chk_passkey_email_identity_version CHECK ((email_identity_version > 0))
);

-- COMMENT COLUMN booking_expert_passkeys.email_identity_version
COMMENT ON COLUMN public.booking_expert_passkeys.email_identity_version IS 'Verified email identity version at credential registration.';

-- TABLE booking_expert_profile_reviews
CREATE TABLE public.booking_expert_profile_reviews (
    review_id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    revision_id uuid NOT NULL,
    reviewer_user_id uuid NOT NULL,
    decision character varying(30) NOT NULL,
    qualifications_verified boolean DEFAULT false NOT NULL,
    credentials_verified boolean DEFAULT false NOT NULL,
    professional_details_verified boolean DEFAULT false CONSTRAINT booking_expert_profile_revi_professional_details_verif_not_null NOT NULL,
    internal_notes text,
    expert_feedback text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT booking_expert_profile_reviews_check CHECK ((((decision)::text <> 'approved'::text) OR (qualifications_verified AND credentials_verified AND professional_details_verified))),
    CONSTRAINT booking_expert_profile_reviews_check1 CHECK ((((decision)::text = 'approved'::text) OR ((expert_feedback IS NOT NULL) AND (btrim(expert_feedback) <> ''::text)))),
    CONSTRAINT booking_expert_profile_reviews_decision_check CHECK (((decision)::text = ANY ((ARRAY['approved'::character varying, 'rejected'::character varying, 'changes_requested'::character varying])::text[])))
);

-- TABLE booking_expert_profile_revisions
CREATE TABLE public.booking_expert_profile_revisions (
    revision_id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    revision_number integer NOT NULL,
    source_application_revision_id uuid,
    display_name character varying(150) NOT NULL,
    professional_category character varying(80) NOT NULL,
    professional_title character varying(150) NOT NULL,
    specialization text,
    professional_summary text,
    biography text,
    years_of_experience integer,
    country character varying(100),
    state character varying(100),
    city character varying(100),
    languages jsonb DEFAULT '[]'::jsonb NOT NULL,
    professional_details jsonb DEFAULT '{}'::jsonb NOT NULL,
    profile_image_asset_id text,
    profile_image_public_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    submitted_at timestamp with time zone,
    CONSTRAINT booking_expert_profile_revisions_check CHECK (((btrim((display_name)::text) <> ''::text) AND (btrim((professional_category)::text) <> ''::text) AND (btrim((professional_title)::text) <> ''::text))),
    CONSTRAINT booking_expert_profile_revisions_languages_check CHECK ((jsonb_typeof(languages) = 'array'::text)),
    CONSTRAINT booking_expert_profile_revisions_professional_details_check CHECK ((jsonb_typeof(professional_details) = 'object'::text)),
    CONSTRAINT booking_expert_profile_revisions_revision_number_check CHECK ((revision_number >= 1)),
    CONSTRAINT booking_expert_profile_revisions_years_of_experience_check CHECK (((years_of_experience >= 0) AND (years_of_experience <= 80)))
);

-- TABLE booking_expert_profile_voters
CREATE TABLE public.booking_expert_profile_voters (
    round_id uuid NOT NULL,
    admin_id uuid NOT NULL,
    added_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

-- TABLE booking_expert_profile_votes
CREATE TABLE public.booking_expert_profile_votes (
    vote_id uuid DEFAULT gen_random_uuid() NOT NULL,
    round_id uuid NOT NULL,
    admin_id uuid NOT NULL,
    revision_hash text NOT NULL,
    decision text NOT NULL,
    qualifications_verified boolean DEFAULT false NOT NULL,
    credentials_verified boolean DEFAULT false NOT NULL,
    professional_details_verified boolean DEFAULT false CONSTRAINT booking_expert_profile_vote_professional_details_verif_not_null NOT NULL,
    internal_notes text,
    expert_feedback text,
    admin_session_id uuid NOT NULL,
    ip_address inet,
    user_agent text,
    signed_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT booking_expert_profile_votes_check CHECK (((decision <> 'approve'::text) OR (qualifications_verified AND credentials_verified AND professional_details_verified))),
    CONSTRAINT booking_expert_profile_votes_check1 CHECK (((decision = 'approve'::text) OR (NULLIF(btrim(expert_feedback), ''::text) IS NOT NULL))),
    CONSTRAINT booking_expert_profile_votes_decision_check CHECK ((decision = ANY (ARRAY['approve'::text, 'reject'::text, 'changes_requested'::text]))),
    CONSTRAINT booking_expert_profile_votes_expert_feedback_check CHECK ((length(expert_feedback) <= 5000)),
    CONSTRAINT booking_expert_profile_votes_internal_notes_check CHECK ((length(internal_notes) <= 5000)),
    CONSTRAINT booking_expert_profile_votes_user_agent_check CHECK ((length(user_agent) <= 1000))
);

-- TABLE booking_expert_profile_voting_rounds
CREATE TABLE public.booking_expert_profile_voting_rounds (
    round_id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    revision_id uuid NOT NULL,
    round_number integer NOT NULL,
    opened_by uuid NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    admin_count_snapshot integer CONSTRAINT booking_expert_profile_voting_rou_admin_count_snapshot_not_null NOT NULL,
    required_approvals integer GENERATED ALWAYS AS (((admin_count_snapshot / 2) + 1)) STORED,
    revision_hash text NOT NULL,
    final_review_id uuid,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    finalized_at timestamp with time zone,
    CONSTRAINT booking_expert_profile_voting_rounds_admin_count_snapshot_check CHECK ((admin_count_snapshot > 0)),
    CONSTRAINT booking_expert_profile_voting_rounds_check CHECK ((((status = 'pending'::text) AND (finalized_at IS NULL)) OR ((status <> 'pending'::text) AND (finalized_at IS NOT NULL)))),
    CONSTRAINT booking_expert_profile_voting_rounds_check1 CHECK ((((status = ANY (ARRAY['approved'::text, 'rejected'::text, 'changes_requested'::text])) AND (final_review_id IS NOT NULL)) OR ((status = ANY (ARRAY['pending'::text, 'inconclusive'::text, 'cancelled'::text])) AND (final_review_id IS NULL)))),
    CONSTRAINT booking_expert_profile_voting_rounds_revision_hash_check CHECK ((revision_hash ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT booking_expert_profile_voting_rounds_round_number_check CHECK ((round_number > 0)),
    CONSTRAINT booking_expert_profile_voting_rounds_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'changes_requested'::text, 'inconclusive'::text, 'cancelled'::text])))
);

-- TABLE booking_expert_profiles
CREATE TABLE public.booking_expert_profiles (
    profile_id uuid DEFAULT gen_random_uuid() NOT NULL,
    expert_id uuid NOT NULL,
    source_application_id uuid NOT NULL,
    publication_status character varying(20) DEFAULT 'unpublished'::character varying NOT NULL,
    published_revision_id uuid,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_expert_profiles_check CHECK ((((publication_status)::text <> 'published'::text) OR ((published_revision_id IS NOT NULL) AND (published_at IS NOT NULL)))),
    CONSTRAINT booking_expert_profiles_publication_status_check CHECK (((publication_status)::text = ANY ((ARRAY['unpublished'::character varying, 'published'::character varying, 'suspended'::character varying, 'archived'::character varying])::text[])))
);

-- TABLE booking_expert_qualifications
CREATE TABLE public.booking_expert_qualifications (
    qualification_id uuid DEFAULT gen_random_uuid() NOT NULL,
    revision_id uuid NOT NULL,
    source_qualification_id uuid,
    qualification_type character varying(40) NOT NULL,
    qualification_name character varying(200) NOT NULL,
    institution_name character varying(250) NOT NULL,
    specialization character varying(200),
    completion_year integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_expert_qualifications_check CHECK (((btrim((qualification_name)::text) <> ''::text) AND (btrim((institution_name)::text) <> ''::text))),
    CONSTRAINT booking_expert_qualifications_completion_year_check CHECK (((completion_year >= 1900) AND (completion_year <= 2100))),
    CONSTRAINT booking_expert_qualifications_qualification_type_check CHECK (((qualification_type)::text = ANY ((ARRAY['degree'::character varying, 'diploma'::character varying, 'certification'::character varying, 'training'::character varying, 'other'::character varying])::text[])))
);

-- TABLE booking_expert_refresh_tokens
CREATE TABLE public.booking_expert_refresh_tokens (
    token_id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    token_hash text NOT NULL,
    generation integer DEFAULT 0 NOT NULL,
    issued_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    revoked_at timestamp with time zone,
    CONSTRAINT chk_expert_refresh_consumed CHECK (((consumed_at IS NULL) OR (consumed_at >= issued_at))),
    CONSTRAINT chk_expert_refresh_expiry CHECK ((expires_at > issued_at)),
    CONSTRAINT chk_expert_refresh_generation CHECK ((generation >= 0)),
    CONSTRAINT chk_expert_refresh_hash CHECK ((token_hash ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT chk_expert_refresh_revoked CHECK (((revoked_at IS NULL) OR (revoked_at >= issued_at)))
);

-- COMMENT TABLE booking_expert_refresh_tokens
COMMENT ON TABLE public.booking_expert_refresh_tokens IS 'Refresh token rotation history for expert authentication and replay detection.';

-- COMMENT COLUMN booking_expert_refresh_tokens.token_hash
COMMENT ON COLUMN public.booking_expert_refresh_tokens.token_hash IS 'SHA-256 hash of the complete refresh token. Never store plaintext tokens.';

-- TABLE booking_expert_security_events
CREATE TABLE public.booking_expert_security_events (
    event_id uuid DEFAULT gen_random_uuid() NOT NULL,
    expert_id uuid NOT NULL,
    session_id uuid,
    event_type character varying(50) NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT chk_expert_security_event_type CHECK (((event_type)::text = ANY ((ARRAY['login_success'::character varying, 'refresh_token_reuse'::character varying, 'session_logout'::character varying, 'all_sessions_revoked'::character varying, 'device_revoked'::character varying, 'password_reset_requested'::character varying, 'password_reset_completed'::character varying, 'email_identity_invalidated'::character varying, 'account_ineligible'::character varying, 'passkey_registered'::character varying, 'passkey_login_success'::character varying, 'passkey_renamed'::character varying, 'passkey_revoked'::character varying, 'passkey_counter_anomaly'::character varying, 'username_changed'::character varying, 'password_changed'::character varying])::text[]))),
    CONSTRAINT chk_expert_security_metadata CHECK ((jsonb_typeof(metadata) = 'object'::text))
);

-- TABLE booking_expert_settlements
CREATE TABLE public.booking_expert_settlements (
    settlement_id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    settlement_type character varying(24) NOT NULL,
    amount_paise bigint NOT NULL,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    settlement_reference character varying(255),
    approved_by uuid,
    approved_at timestamp with time zone,
    paid_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_expert_settlements_amount_paise_check CHECK ((amount_paise > 0)),
    CONSTRAINT booking_expert_settlements_check CHECK ((((status)::text <> 'paid'::text) OR (paid_at IS NOT NULL))),
    CONSTRAINT booking_expert_settlements_settlement_type_check CHECK (((settlement_type)::text = ANY ((ARRAY['completed_session'::character varying, 'cancellation_charge'::character varying])::text[]))),
    CONSTRAINT booking_expert_settlements_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'processing'::character varying, 'paid'::character varying, 'failed'::character varying, 'cancelled'::character varying])::text[])))
);

-- TABLE booking_expert_unavailability
CREATE TABLE public.booking_expert_unavailability (
    unavailability_id uuid DEFAULT gen_random_uuid() NOT NULL,
    expert_id uuid NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    reason_code character varying(30),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_expert_unavailability_check CHECK ((ends_at > starts_at)),
    CONSTRAINT booking_expert_unavailability_reason_code_check CHECK (((reason_code)::text = ANY ((ARRAY['leave'::character varying, 'holiday'::character varying, 'personal'::character varying, 'professional'::character varying, 'other'::character varying])::text[])))
);

-- TABLE booking_experts
CREATE TABLE public.booking_experts (
    expert_id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    expert_username character varying(80),
    expert_password_hash text,
    onboarding_status character varying(24) DEFAULT 'invited'::character varying NOT NULL,
    display_name character varying(100) NOT NULL,
    bio text,
    specialization text,
    is_listed boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    verified_email_version bigint,
    restriction_type character varying(30),
    restriction_expires_at timestamp with time zone,
    restriction_proposal_id uuid,
    was_voluntarily_deactivated boolean DEFAULT false NOT NULL,
    CONSTRAINT booking_expert_active_requires_credentials CHECK ((((onboarding_status)::text <> 'active'::text) OR ((expert_username IS NOT NULL) AND (expert_password_hash IS NOT NULL)))),
    CONSTRAINT booking_expert_restriction_expiry_check CHECK ((((NOT ((restriction_type)::text IS DISTINCT FROM 'admin_suspension'::text)) AND (restriction_expires_at IS NOT NULL)) OR (((restriction_type)::text IS DISTINCT FROM 'admin_suspension'::text) AND (restriction_expires_at IS NULL)))),
    CONSTRAINT booking_expert_restriction_type_check CHECK (((restriction_type IS NULL) OR (((onboarding_status)::text = 'suspended'::text) AND ((restriction_type)::text = ANY ((ARRAY['voluntary'::character varying, 'admin_suspension'::character varying, 'admin_ban'::character varying])::text[]))))),
    CONSTRAINT booking_expert_username_format CHECK (((expert_username IS NULL) OR ((expert_username)::text ~ '^[A-Za-z][A-Za-z0-9_]{2,79}$'::text))),
    CONSTRAINT booking_experts_onboarding_status_check CHECK (((onboarding_status)::text = ANY ((ARRAY['invited'::character varying, 'otp_verified'::character varying, 'active'::character varying, 'suspended'::character varying, 'revoked'::character varying])::text[]))),
    CONSTRAINT booking_experts_verified_email_version_check CHECK ((verified_email_version >= 1))
);

-- TABLE booking_payments
CREATE TABLE public.booking_payments (
    payment_id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    payment_type character varying(20) NOT NULL,
    amount_paise bigint NOT NULL,
    currency character(3) DEFAULT 'INR'::bpchar NOT NULL,
    payment_method character varying(40),
    payment_reference character varying(255),
    idempotency_key uuid DEFAULT gen_random_uuid() NOT NULL,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    due_at timestamp with time zone,
    paid_at timestamp with time zone,
    verified_at timestamp with time zone,
    verified_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_payments_amount_paise_check CHECK ((amount_paise > 0)),
    CONSTRAINT booking_payments_check CHECK ((((status)::text <> 'verified'::text) OR ((paid_at IS NOT NULL) AND (verified_at IS NOT NULL)))),
    CONSTRAINT booking_payments_currency_check CHECK ((currency = 'INR'::bpchar)),
    CONSTRAINT booking_payments_payment_type_check CHECK (((payment_type)::text = ANY ((ARRAY['advance'::character varying, 'balance'::character varying])::text[]))),
    CONSTRAINT booking_payments_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'submitted'::character varying, 'verified'::character varying, 'failed'::character varying, 'rejected'::character varying, 'cancelled'::character varying])::text[])))
);

-- TABLE booking_quotations
CREATE TABLE public.booking_quotations (
    quotation_id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    version_number integer NOT NULL,
    original_price_paise bigint NOT NULL,
    quoted_price_paise bigint NOT NULL,
    currency character(3) DEFAULT 'INR'::bpchar NOT NULL,
    status character varying(24) DEFAULT 'draft'::character varying NOT NULL,
    created_by uuid,
    offered_at timestamp with time zone,
    accepted_at timestamp with time zone,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_quotations_check CHECK ((((status)::text <> 'accepted'::text) OR (accepted_at IS NOT NULL))),
    CONSTRAINT booking_quotations_check1 CHECK (((expires_at IS NULL) OR (expires_at > created_at))),
    CONSTRAINT booking_quotations_currency_check CHECK ((currency = 'INR'::bpchar)),
    CONSTRAINT booking_quotations_original_price_paise_check CHECK ((original_price_paise >= 0)),
    CONSTRAINT booking_quotations_quoted_price_paise_check CHECK ((quoted_price_paise >= 0)),
    CONSTRAINT booking_quotations_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'offered'::character varying, 'accepted'::character varying, 'rejected'::character varying, 'superseded'::character varying, 'expired'::character varying])::text[]))),
    CONSTRAINT booking_quotations_version_number_check CHECK ((version_number > 0))
);

-- TABLE booking_refunds
CREATE TABLE public.booking_refunds (
    refund_id uuid DEFAULT gen_random_uuid() NOT NULL,
    cancellation_id uuid NOT NULL,
    payment_id uuid NOT NULL,
    amount_paise bigint NOT NULL,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    idempotency_key uuid DEFAULT gen_random_uuid() NOT NULL,
    refund_reference character varying(255),
    due_at timestamp with time zone NOT NULL,
    processed_at timestamp with time zone,
    processed_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_refunds_amount_paise_check CHECK ((amount_paise > 0)),
    CONSTRAINT booking_refunds_check CHECK ((((status)::text <> 'completed'::text) OR (processed_at IS NOT NULL))),
    CONSTRAINT booking_refunds_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'processing'::character varying, 'completed'::character varying, 'failed'::character varying])::text[])))
);

-- TABLE booking_requests
CREATE TABLE public.booking_requests (
    booking_id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_user_id uuid NOT NULL,
    expert_id uuid NOT NULL,
    session_kind character varying(24) NOT NULL,
    delivery_mode character varying(12) DEFAULT 'offline'::character varying NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    venue_name character varying(200),
    participant_count integer DEFAULT 1 NOT NULL,
    status character varying(32) DEFAULT 'requested'::character varying NOT NULL,
    final_price_paise bigint,
    quoted_at timestamp with time zone,
    currency character(3) DEFAULT 'INR'::bpchar NOT NULL,
    advance_percent smallint DEFAULT 30 NOT NULL,
    expert_share_percent smallint DEFAULT 80 NOT NULL,
    unwind_share_percent smallint DEFAULT 20 NOT NULL,
    confirmed_at timestamp with time zone,
    completed_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_dates_valid CHECK ((ends_at > starts_at)),
    CONSTRAINT booking_requests_advance_percent_check CHECK ((advance_percent = 30)),
    CONSTRAINT booking_requests_currency_check CHECK ((currency = 'INR'::bpchar)),
    CONSTRAINT booking_requests_delivery_mode_check CHECK (((delivery_mode)::text = 'offline'::text)),
    CONSTRAINT booking_requests_expert_share_percent_check CHECK ((expert_share_percent = 80)),
    CONSTRAINT booking_requests_final_price_paise_check CHECK (((final_price_paise IS NULL) OR (final_price_paise >= 0))),
    CONSTRAINT booking_requests_participant_count_check CHECK ((participant_count >= 1)),
    CONSTRAINT booking_requests_session_kind_check CHECK (((session_kind)::text = ANY ((ARRAY['individual'::character varying, 'group'::character varying, 'college'::character varying, 'institutional'::character varying])::text[]))),
    CONSTRAINT booking_requests_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'under_review'::character varying, 'negotiating'::character varying, 'awaiting_confirmation'::character varying, 'awaiting_payment'::character varying, 'confirmed'::character varying, 'in_progress'::character varying, 'completed'::character varying, 'rejected'::character varying, 'cancelled'::character varying, 'expired'::character varying, 'reschedule_requested'::character varying])::text[]))),
    CONSTRAINT booking_requests_unwind_share_percent_check CHECK ((unwind_share_percent = 20)),
    CONSTRAINT booking_share_total CHECK (((expert_share_percent + unwind_share_percent) = 100))
);

-- VIEW booking_financial_summary
CREATE VIEW public.booking_financial_summary AS
 WITH payment_totals AS (
         SELECT booking_payments.booking_id,
            sum(booking_payments.amount_paise) FILTER (WHERE ((booking_payments.status)::text = 'verified'::text)) AS collected_paise,
            sum(booking_payments.amount_paise) FILTER (WHERE (((booking_payments.status)::text = 'verified'::text) AND ((booking_payments.payment_type)::text = 'advance'::text))) AS advance_collected_paise
           FROM public.booking_payments
          GROUP BY booking_payments.booking_id
        ), refund_totals AS (
         SELECT c_1.booking_id,
            sum(r_1.amount_paise) FILTER (WHERE ((r_1.status)::text = 'completed'::text)) AS refunded_paise
           FROM (public.booking_refunds r_1
             JOIN public.booking_cancellations c_1 ON ((c_1.cancellation_id = r_1.cancellation_id)))
          GROUP BY c_1.booking_id
        ), settlement_totals AS (
         SELECT booking_expert_settlements.booking_id,
            sum(booking_expert_settlements.amount_paise) FILTER (WHERE ((booking_expert_settlements.status)::text = 'paid'::text)) AS expert_paid_paise
           FROM public.booking_expert_settlements
          GROUP BY booking_expert_settlements.booking_id
        )
 SELECT b.booking_id,
    b.expert_id,
    e.display_name AS expert_name,
    b.session_kind,
    b.status,
    b.starts_at,
    b.ends_at,
    b.participant_count,
    b.currency,
    q.original_price_paise,
    b.final_price_paise,
        CASE
            WHEN ((q.original_price_paise IS NOT NULL) AND (b.final_price_paise IS NOT NULL)) THEN (q.original_price_paise - b.final_price_paise)
            ELSE NULL::bigint
        END AS negotiated_discount_paise,
    round((((b.final_price_paise)::numeric * (b.advance_percent)::numeric) / (100)::numeric)) AS required_advance_paise,
    ((b.final_price_paise)::numeric - round((((b.final_price_paise)::numeric * (b.advance_percent)::numeric) / (100)::numeric))) AS required_balance_paise,
    COALESCE(p.advance_collected_paise, (0)::numeric) AS advance_collected_paise,
    COALESCE(p.collected_paise, (0)::numeric) AS collected_paise,
    COALESCE(r.refunded_paise, (0)::numeric) AS refunded_paise,
    (COALESCE(p.collected_paise, (0)::numeric) - COALESCE(r.refunded_paise, (0)::numeric)) AS net_collected_paise,
        CASE
            WHEN (((b.status)::text = ANY ((ARRAY['confirmed'::character varying, 'in_progress'::character varying, 'completed'::character varying])::text[])) AND (b.final_price_paise IS NOT NULL)) THEN GREATEST((((b.final_price_paise)::numeric - COALESCE(p.collected_paise, (0)::numeric)) + COALESCE(r.refunded_paise, (0)::numeric)), (0)::numeric)
            ELSE (0)::numeric
        END AS outstanding_paise,
        CASE
            WHEN ((b.status)::text = ANY ((ARRAY['confirmed'::character varying, 'in_progress'::character varying])::text[])) THEN b.final_price_paise
            ELSE (0)::bigint
        END AS projected_revenue_paise,
        CASE
            WHEN ((b.status)::text = ANY ((ARRAY['confirmed'::character varying, 'in_progress'::character varying])::text[])) THEN round((((b.final_price_paise)::numeric * (b.expert_share_percent)::numeric) / (100)::numeric))
            ELSE (0)::numeric
        END AS projected_expert_earnings_paise,
        CASE
            WHEN ((b.status)::text = ANY ((ARRAY['confirmed'::character varying, 'in_progress'::character varying])::text[])) THEN ((b.final_price_paise)::numeric - round((((b.final_price_paise)::numeric * (b.expert_share_percent)::numeric) / (100)::numeric)))
            ELSE (0)::numeric
        END AS projected_unwind_earnings_paise,
        CASE
            WHEN ((b.status)::text = 'completed'::text) THEN b.final_price_paise
            WHEN ((b.status)::text = 'cancelled'::text) THEN COALESCE(c.retained_amount_paise, (0)::bigint)
            ELSE (0)::bigint
        END AS earned_revenue_paise,
        CASE
            WHEN ((b.status)::text = 'completed'::text) THEN round((((b.final_price_paise)::numeric * (b.expert_share_percent)::numeric) / (100)::numeric))
            WHEN ((b.status)::text = 'cancelled'::text) THEN (COALESCE(c.expert_share_paise, (0)::bigint))::numeric
            ELSE (0)::numeric
        END AS earned_expert_share_paise,
        CASE
            WHEN ((b.status)::text = 'completed'::text) THEN ((b.final_price_paise)::numeric - round((((b.final_price_paise)::numeric * (b.expert_share_percent)::numeric) / (100)::numeric)))
            WHEN ((b.status)::text = 'cancelled'::text) THEN (COALESCE(c.unwind_share_paise, (0)::bigint))::numeric
            ELSE (0)::numeric
        END AS earned_unwind_share_paise,
    COALESCE(s.expert_paid_paise, (0)::numeric) AS expert_paid_paise,
    COALESCE(c.retained_amount_paise, (0)::bigint) AS cancellation_revenue_paise,
    b.completed_at,
    b.cancelled_at
   FROM ((((((public.booking_requests b
     JOIN public.booking_experts e ON ((e.expert_id = b.expert_id)))
     LEFT JOIN public.booking_quotations q ON (((q.booking_id = b.booking_id) AND ((q.status)::text = 'accepted'::text))))
     LEFT JOIN payment_totals p ON ((p.booking_id = b.booking_id)))
     LEFT JOIN refund_totals r ON ((r.booking_id = b.booking_id)))
     LEFT JOIN settlement_totals s ON ((s.booking_id = b.booking_id)))
     LEFT JOIN public.booking_cancellations c ON ((c.booking_id = b.booking_id)));

-- VIEW booking_monthly_revenue
CREATE VIEW public.booking_monthly_revenue AS
 WITH monthly_events AS (
         SELECT (date_trunc('month'::text, (booking_financial_summary.starts_at AT TIME ZONE 'Asia/Kolkata'::text)))::date AS revenue_month,
            booking_financial_summary.expert_id,
            booking_financial_summary.expert_name,
            1 AS scheduled_sessions,
            0 AS completed_sessions,
            0 AS cancelled_sessions,
            booking_financial_summary.projected_revenue_paise,
            booking_financial_summary.projected_expert_earnings_paise,
            booking_financial_summary.projected_unwind_earnings_paise,
            (0)::numeric AS earned_revenue_paise,
            (0)::numeric AS earned_expert_share_paise,
            (0)::numeric AS earned_unwind_share_paise
           FROM public.booking_financial_summary
          WHERE ((booking_financial_summary.status)::text = ANY ((ARRAY['confirmed'::character varying, 'in_progress'::character varying])::text[]))
        UNION ALL
         SELECT (date_trunc('month'::text, (booking_financial_summary.completed_at AT TIME ZONE 'Asia/Kolkata'::text)))::date AS date_trunc,
            booking_financial_summary.expert_id,
            booking_financial_summary.expert_name,
            0,
            1,
            0,
            0,
            0,
            0,
            booking_financial_summary.earned_revenue_paise,
            booking_financial_summary.earned_expert_share_paise,
            booking_financial_summary.earned_unwind_share_paise
           FROM public.booking_financial_summary
          WHERE (((booking_financial_summary.status)::text = 'completed'::text) AND (booking_financial_summary.completed_at IS NOT NULL))
        UNION ALL
         SELECT (date_trunc('month'::text, (booking_financial_summary.cancelled_at AT TIME ZONE 'Asia/Kolkata'::text)))::date AS date_trunc,
            booking_financial_summary.expert_id,
            booking_financial_summary.expert_name,
            0,
            0,
            1,
            0,
            0,
            0,
            booking_financial_summary.earned_revenue_paise,
            booking_financial_summary.earned_expert_share_paise,
            booking_financial_summary.earned_unwind_share_paise
           FROM public.booking_financial_summary
          WHERE (((booking_financial_summary.status)::text = 'cancelled'::text) AND (booking_financial_summary.cancelled_at IS NOT NULL))
        )
 SELECT revenue_month,
    expert_id,
    expert_name,
    sum(scheduled_sessions) AS upcoming_sessions,
    sum(completed_sessions) AS completed_sessions,
    sum(cancelled_sessions) AS cancelled_sessions,
    sum(projected_revenue_paise) AS projected_revenue_paise,
    sum(projected_expert_earnings_paise) AS projected_expert_earnings_paise,
    sum(projected_unwind_earnings_paise) AS projected_unwind_earnings_paise,
    sum(earned_revenue_paise) AS earned_revenue_paise,
    sum(earned_expert_share_paise) AS earned_expert_share_paise,
    sum(earned_unwind_share_paise) AS earned_unwind_share_paise,
    sum((earned_unwind_share_paise + projected_unwind_earnings_paise)) AS estimated_monthly_unwind_earnings_paise,
    sum((earned_expert_share_paise + projected_expert_earnings_paise)) AS estimated_monthly_expert_earnings_paise
   FROM monthly_events
  GROUP BY revenue_month, expert_id, expert_name;

-- TABLE booking_policy_acceptances
CREATE TABLE public.booking_policy_acceptances (
    acceptance_id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    user_id uuid NOT NULL,
    policy_key character varying(50) NOT NULL,
    policy_version character varying(40) NOT NULL,
    accepted_at timestamp with time zone DEFAULT now() NOT NULL
);

-- VIEW booking_public_expert_profiles
CREATE VIEW public.booking_public_expert_profiles WITH (security_barrier='true') AS
 SELECT e.expert_id,
    p.profile_id,
    r.display_name,
    r.professional_category,
    r.professional_title,
    r.specialization,
    r.professional_summary,
    r.biography,
    r.years_of_experience,
    r.country,
    r.state,
    r.city,
    r.languages,
    p.published_at,
    COALESCE(( SELECT jsonb_agg(jsonb_build_object('qualificationType', q.qualification_type, 'qualificationName', q.qualification_name, 'institutionName', q.institution_name, 'specialization', q.specialization, 'completionYear', q.completion_year) ORDER BY q.created_at, q.qualification_id) AS jsonb_agg
           FROM public.booking_expert_qualifications q
          WHERE (q.revision_id = r.revision_id)), '[]'::jsonb) AS qualifications,
    COALESCE(( SELECT jsonb_agg(jsonb_build_object('credentialType', c.credential_type, 'credentialName', c.credential_name, 'issuingAuthority', c.issuing_authority) ORDER BY c.created_at, c.credential_id) AS jsonb_agg
           FROM public.booking_expert_credentials c
          WHERE (c.revision_id = r.revision_id)), '[]'::jsonb) AS credentials
   FROM (((public.booking_experts e
     JOIN public.users u ON ((u.user_id = e.user_id)))
     JOIN public.booking_expert_profiles p ON ((p.expert_id = e.expert_id)))
     JOIN public.booking_expert_profile_revisions r ON (((r.revision_id = p.published_revision_id) AND (r.profile_id = p.profile_id))))
  WHERE (((e.onboarding_status)::text = 'active'::text) AND (e.is_listed = true) AND ((u.role)::text = ANY (ARRAY['user'::text, 'admin'::text])) AND ((u.account_status)::text = 'active'::text) AND (u.email_verified = true) AND (e.verified_email_version = u.email_identity_version) AND ((p.publication_status)::text = 'published'::text) AND (r.submitted_at IS NOT NULL) AND public.booking_has_majority_profile_approval(p.profile_id, r.revision_id) AND public.booking_has_valid_expert_authorization(e.expert_id) AND (NOT (EXISTS ( SELECT 1
           FROM public.booking_expert_credentials c
          WHERE ((c.revision_id = r.revision_id) AND (c.expires_on < CURRENT_DATE))))) AND (NOT (EXISTS ( SELECT 1
           FROM public.booking_expert_credential_documents d
          WHERE ((d.revision_id = r.revision_id) AND (((d.scan_status)::text <> ALL (ARRAY[('pending'::character varying)::text, ('clean'::character varying)::text])) OR ((d.storage_delivery_type)::text <> 'authenticated'::text)))))));

-- TABLE booking_reschedule_requests
CREATE TABLE public.booking_reschedule_requests (
    reschedule_id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    requested_by uuid,
    requested_by_role character varying(20) NOT NULL,
    original_starts_at timestamp with time zone NOT NULL,
    original_ends_at timestamp with time zone NOT NULL,
    proposed_starts_at timestamp with time zone NOT NULL,
    proposed_ends_at timestamp with time zone NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_reschedule_requests_check CHECK ((original_ends_at > original_starts_at)),
    CONSTRAINT booking_reschedule_requests_check1 CHECK ((proposed_ends_at > proposed_starts_at)),
    CONSTRAINT booking_reschedule_requests_check2 CHECK (((original_starts_at <> proposed_starts_at) OR (original_ends_at <> proposed_ends_at))),
    CONSTRAINT booking_reschedule_requests_requested_by_role_check CHECK (((requested_by_role)::text = ANY ((ARRAY['client'::character varying, 'expert'::character varying, 'admin'::character varying])::text[]))),
    CONSTRAINT booking_reschedule_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'accepted'::character varying, 'rejected'::character varying, 'withdrawn'::character varying, 'expired'::character varying])::text[])))
);

-- TABLE booking_status_events
CREATE TABLE public.booking_status_events (
    event_id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    actor_user_id uuid,
    previous_status character varying(32),
    next_status character varying(32) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- CONSTRAINT booking_cancellations booking_cancellations_booking_id_key
ALTER TABLE ONLY public.booking_cancellations
    ADD CONSTRAINT booking_cancellations_booking_id_key UNIQUE (booking_id);

-- CONSTRAINT booking_cancellations booking_cancellations_pkey
ALTER TABLE ONLY public.booking_cancellations
    ADD CONSTRAINT booking_cancellations_pkey PRIMARY KEY (cancellation_id);

-- CONSTRAINT booking_expert_access_grants booking_expert_access_grants_pkey
ALTER TABLE ONLY public.booking_expert_access_grants
    ADD CONSTRAINT booking_expert_access_grants_pkey PRIMARY KEY (grant_id);

-- CONSTRAINT booking_expert_application_documents booking_expert_application_documents_pkey
ALTER TABLE ONLY public.booking_expert_application_documents
    ADD CONSTRAINT booking_expert_application_documents_pkey PRIMARY KEY (document_id);

-- CONSTRAINT booking_expert_application_events booking_expert_application_events_pkey
ALTER TABLE ONLY public.booking_expert_application_events
    ADD CONSTRAINT booking_expert_application_events_pkey PRIMARY KEY (event_id);

-- CONSTRAINT booking_expert_application_information_requests booking_expert_application_information_requests_pkey
ALTER TABLE ONLY public.booking_expert_application_information_requests
    ADD CONSTRAINT booking_expert_application_information_requests_pkey PRIMARY KEY (request_id);

-- CONSTRAINT booking_expert_application_qualifications booking_expert_application_qualifications_pkey
ALTER TABLE ONLY public.booking_expert_application_qualifications
    ADD CONSTRAINT booking_expert_application_qualifications_pkey PRIMARY KEY (qualification_id);

-- CONSTRAINT booking_expert_application_reviews booking_expert_application_reviews_pkey
ALTER TABLE ONLY public.booking_expert_application_reviews
    ADD CONSTRAINT booking_expert_application_reviews_pkey PRIMARY KEY (review_id);

-- CONSTRAINT booking_expert_application_revisions booking_expert_application_revisions_pkey
ALTER TABLE ONLY public.booking_expert_application_revisions
    ADD CONSTRAINT booking_expert_application_revisions_pkey PRIMARY KEY (revision_id);

-- CONSTRAINT booking_expert_application_voters booking_expert_application_voters_pkey
ALTER TABLE ONLY public.booking_expert_application_voters
    ADD CONSTRAINT booking_expert_application_voters_pkey PRIMARY KEY (round_id, admin_id);

-- CONSTRAINT booking_expert_application_votes booking_expert_application_votes_pkey
ALTER TABLE ONLY public.booking_expert_application_votes
    ADD CONSTRAINT booking_expert_application_votes_pkey PRIMARY KEY (vote_id);

-- CONSTRAINT booking_expert_application_voting_rounds booking_expert_application_voting_rounds_pkey
ALTER TABLE ONLY public.booking_expert_application_voting_rounds
    ADD CONSTRAINT booking_expert_application_voting_rounds_pkey PRIMARY KEY (round_id);

-- CONSTRAINT booking_expert_applications booking_expert_applications_pkey
ALTER TABLE ONLY public.booking_expert_applications
    ADD CONSTRAINT booking_expert_applications_pkey PRIMARY KEY (application_id);

-- CONSTRAINT booking_expert_auth_challenges booking_expert_auth_challenges_challenge_hash_key
ALTER TABLE ONLY public.booking_expert_auth_challenges
    ADD CONSTRAINT booking_expert_auth_challenges_challenge_hash_key UNIQUE (challenge_hash);

-- CONSTRAINT booking_expert_auth_challenges booking_expert_auth_challenges_pkey
ALTER TABLE ONLY public.booking_expert_auth_challenges
    ADD CONSTRAINT booking_expert_auth_challenges_pkey PRIMARY KEY (challenge_id);

-- CONSTRAINT booking_expert_auth_sessions booking_expert_auth_sessions_pkey
ALTER TABLE ONLY public.booking_expert_auth_sessions
    ADD CONSTRAINT booking_expert_auth_sessions_pkey PRIMARY KEY (session_id);

-- CONSTRAINT booking_expert_auth_sessions booking_expert_auth_sessions_refresh_token_hash_key
ALTER TABLE ONLY public.booking_expert_auth_sessions
    ADD CONSTRAINT booking_expert_auth_sessions_refresh_token_hash_key UNIQUE (refresh_token_hash);

-- CONSTRAINT booking_expert_availability booking_expert_availability_expert_id_day_of_week_start_tim_key
ALTER TABLE ONLY public.booking_expert_availability
    ADD CONSTRAINT booking_expert_availability_expert_id_day_of_week_start_tim_key UNIQUE (expert_id, day_of_week, start_time, end_time);

-- CONSTRAINT booking_expert_availability booking_expert_availability_pkey
ALTER TABLE ONLY public.booking_expert_availability
    ADD CONSTRAINT booking_expert_availability_pkey PRIMARY KEY (availability_id);

-- CONSTRAINT booking_expert_credential_documents booking_expert_credential_docu_revision_id_storage_asset_id_key
ALTER TABLE ONLY public.booking_expert_credential_documents
    ADD CONSTRAINT booking_expert_credential_docu_revision_id_storage_asset_id_key UNIQUE (revision_id, storage_asset_id);

-- CONSTRAINT booking_expert_credential_documents booking_expert_credential_documents_pkey
ALTER TABLE ONLY public.booking_expert_credential_documents
    ADD CONSTRAINT booking_expert_credential_documents_pkey PRIMARY KEY (document_id);

-- CONSTRAINT booking_expert_credentials booking_expert_credentials_pkey
ALTER TABLE ONLY public.booking_expert_credentials
    ADD CONSTRAINT booking_expert_credentials_pkey PRIMARY KEY (credential_id);

-- CONSTRAINT booking_expert_credentials booking_expert_credentials_revision_id_credential_id_key
ALTER TABLE ONLY public.booking_expert_credentials
    ADD CONSTRAINT booking_expert_credentials_revision_id_credential_id_key UNIQUE (revision_id, credential_id);

-- CONSTRAINT booking_expert_deletion_requests booking_expert_deletion_requests_pkey
ALTER TABLE ONLY public.booking_expert_deletion_requests
    ADD CONSTRAINT booking_expert_deletion_requests_pkey PRIMARY KEY (request_id);

-- CONSTRAINT booking_expert_invitations booking_expert_invitations_pkey
ALTER TABLE ONLY public.booking_expert_invitations
    ADD CONSTRAINT booking_expert_invitations_pkey PRIMARY KEY (invitation_id);

-- CONSTRAINT booking_requests booking_expert_no_overlap
ALTER TABLE ONLY public.booking_requests
    ADD CONSTRAINT booking_expert_no_overlap EXCLUDE USING gist (expert_id WITH =, tstzrange(starts_at, ends_at, '[)'::text) WITH &&) WHERE (((status)::text = ANY ((ARRAY['confirmed'::character varying, 'in_progress'::character varying, 'completed'::character varying, 'reschedule_requested'::character varying])::text[])));

-- CONSTRAINT booking_expert_onboarding_workflows booking_expert_onboarding_workflows_application_id_key
ALTER TABLE ONLY public.booking_expert_onboarding_workflows
    ADD CONSTRAINT booking_expert_onboarding_workflows_application_id_key UNIQUE (application_id);

-- CONSTRAINT booking_expert_onboarding_workflows booking_expert_onboarding_workflows_confirmation_token_hash_key
ALTER TABLE ONLY public.booking_expert_onboarding_workflows
    ADD CONSTRAINT booking_expert_onboarding_workflows_confirmation_token_hash_key UNIQUE (confirmation_token_hash);

-- CONSTRAINT booking_expert_onboarding_workflows booking_expert_onboarding_workflows_expert_id_key
ALTER TABLE ONLY public.booking_expert_onboarding_workflows
    ADD CONSTRAINT booking_expert_onboarding_workflows_expert_id_key UNIQUE (expert_id);

-- CONSTRAINT booking_expert_onboarding_workflows booking_expert_onboarding_workflows_pkey
ALTER TABLE ONLY public.booking_expert_onboarding_workflows
    ADD CONSTRAINT booking_expert_onboarding_workflows_pkey PRIMARY KEY (workflow_id);

-- CONSTRAINT booking_expert_passkeys booking_expert_passkeys_credential_id_key
ALTER TABLE ONLY public.booking_expert_passkeys
    ADD CONSTRAINT booking_expert_passkeys_credential_id_key UNIQUE (credential_id);

-- CONSTRAINT booking_expert_passkeys booking_expert_passkeys_pkey
ALTER TABLE ONLY public.booking_expert_passkeys
    ADD CONSTRAINT booking_expert_passkeys_pkey PRIMARY KEY (passkey_id);

-- CONSTRAINT booking_expert_profile_reviews booking_expert_profile_reviews_pkey
ALTER TABLE ONLY public.booking_expert_profile_reviews
    ADD CONSTRAINT booking_expert_profile_reviews_pkey PRIMARY KEY (review_id);

-- CONSTRAINT booking_expert_profile_revisions booking_expert_profile_revisions_pkey
ALTER TABLE ONLY public.booking_expert_profile_revisions
    ADD CONSTRAINT booking_expert_profile_revisions_pkey PRIMARY KEY (revision_id);

-- CONSTRAINT booking_expert_profile_revisions booking_expert_profile_revisions_profile_id_revision_id_key
ALTER TABLE ONLY public.booking_expert_profile_revisions
    ADD CONSTRAINT booking_expert_profile_revisions_profile_id_revision_id_key UNIQUE (profile_id, revision_id);

-- CONSTRAINT booking_expert_profile_revisions booking_expert_profile_revisions_profile_id_revision_number_key
ALTER TABLE ONLY public.booking_expert_profile_revisions
    ADD CONSTRAINT booking_expert_profile_revisions_profile_id_revision_number_key UNIQUE (profile_id, revision_number);

-- CONSTRAINT booking_expert_profile_voters booking_expert_profile_voters_pkey
ALTER TABLE ONLY public.booking_expert_profile_voters
    ADD CONSTRAINT booking_expert_profile_voters_pkey PRIMARY KEY (round_id, admin_id);

-- CONSTRAINT booking_expert_profile_votes booking_expert_profile_votes_pkey
ALTER TABLE ONLY public.booking_expert_profile_votes
    ADD CONSTRAINT booking_expert_profile_votes_pkey PRIMARY KEY (vote_id);

-- CONSTRAINT booking_expert_profile_votes booking_expert_profile_votes_round_id_admin_id_key
ALTER TABLE ONLY public.booking_expert_profile_votes
    ADD CONSTRAINT booking_expert_profile_votes_round_id_admin_id_key UNIQUE (round_id, admin_id);

-- CONSTRAINT booking_expert_profile_voting_rounds booking_expert_profile_voting_roun_revision_id_round_number_key
ALTER TABLE ONLY public.booking_expert_profile_voting_rounds
    ADD CONSTRAINT booking_expert_profile_voting_roun_revision_id_round_number_key UNIQUE (revision_id, round_number);

-- CONSTRAINT booking_expert_profile_voting_rounds booking_expert_profile_voting_rounds_final_review_id_key
ALTER TABLE ONLY public.booking_expert_profile_voting_rounds
    ADD CONSTRAINT booking_expert_profile_voting_rounds_final_review_id_key UNIQUE (final_review_id);

-- CONSTRAINT booking_expert_profile_voting_rounds booking_expert_profile_voting_rounds_pkey
ALTER TABLE ONLY public.booking_expert_profile_voting_rounds
    ADD CONSTRAINT booking_expert_profile_voting_rounds_pkey PRIMARY KEY (round_id);

-- CONSTRAINT booking_expert_profile_voting_rounds booking_expert_profile_voting_rounds_round_id_revision_hash_key
ALTER TABLE ONLY public.booking_expert_profile_voting_rounds
    ADD CONSTRAINT booking_expert_profile_voting_rounds_round_id_revision_hash_key UNIQUE (round_id, revision_hash);

-- CONSTRAINT booking_expert_profiles booking_expert_profiles_expert_id_key
ALTER TABLE ONLY public.booking_expert_profiles
    ADD CONSTRAINT booking_expert_profiles_expert_id_key UNIQUE (expert_id);

-- CONSTRAINT booking_expert_profiles booking_expert_profiles_pkey
ALTER TABLE ONLY public.booking_expert_profiles
    ADD CONSTRAINT booking_expert_profiles_pkey PRIMARY KEY (profile_id);

-- CONSTRAINT booking_expert_profiles booking_expert_profiles_source_application_id_key
ALTER TABLE ONLY public.booking_expert_profiles
    ADD CONSTRAINT booking_expert_profiles_source_application_id_key UNIQUE (source_application_id);

-- CONSTRAINT booking_expert_qualifications booking_expert_qualifications_pkey
ALTER TABLE ONLY public.booking_expert_qualifications
    ADD CONSTRAINT booking_expert_qualifications_pkey PRIMARY KEY (qualification_id);

-- CONSTRAINT booking_expert_qualifications booking_expert_qualifications_revision_id_qualification_id_key
ALTER TABLE ONLY public.booking_expert_qualifications
    ADD CONSTRAINT booking_expert_qualifications_revision_id_qualification_id_key UNIQUE (revision_id, qualification_id);

-- CONSTRAINT booking_expert_refresh_tokens booking_expert_refresh_tokens_pkey
ALTER TABLE ONLY public.booking_expert_refresh_tokens
    ADD CONSTRAINT booking_expert_refresh_tokens_pkey PRIMARY KEY (token_id);

-- CONSTRAINT booking_expert_refresh_tokens booking_expert_refresh_tokens_token_hash_key
ALTER TABLE ONLY public.booking_expert_refresh_tokens
    ADD CONSTRAINT booking_expert_refresh_tokens_token_hash_key UNIQUE (token_hash);

-- CONSTRAINT booking_expert_security_events booking_expert_security_events_pkey
ALTER TABLE ONLY public.booking_expert_security_events
    ADD CONSTRAINT booking_expert_security_events_pkey PRIMARY KEY (event_id);

-- CONSTRAINT booking_expert_settlements booking_expert_settlements_pkey
ALTER TABLE ONLY public.booking_expert_settlements
    ADD CONSTRAINT booking_expert_settlements_pkey PRIMARY KEY (settlement_id);

-- CONSTRAINT booking_expert_unavailability booking_expert_unavailability_pkey
ALTER TABLE ONLY public.booking_expert_unavailability
    ADD CONSTRAINT booking_expert_unavailability_pkey PRIMARY KEY (unavailability_id);

-- CONSTRAINT booking_experts booking_experts_expert_username_key
ALTER TABLE ONLY public.booking_experts
    ADD CONSTRAINT booking_experts_expert_username_key UNIQUE (expert_username);

-- CONSTRAINT booking_experts booking_experts_pkey
ALTER TABLE ONLY public.booking_experts
    ADD CONSTRAINT booking_experts_pkey PRIMARY KEY (expert_id);

-- CONSTRAINT booking_experts booking_experts_user_id_key
ALTER TABLE ONLY public.booking_experts
    ADD CONSTRAINT booking_experts_user_id_key UNIQUE (user_id);

-- CONSTRAINT booking_payments booking_payments_idempotency_key_key
ALTER TABLE ONLY public.booking_payments
    ADD CONSTRAINT booking_payments_idempotency_key_key UNIQUE (idempotency_key);

-- CONSTRAINT booking_payments booking_payments_pkey
ALTER TABLE ONLY public.booking_payments
    ADD CONSTRAINT booking_payments_pkey PRIMARY KEY (payment_id);

-- CONSTRAINT booking_policy_acceptances booking_policy_acceptances_booking_id_user_id_policy_key_po_key
ALTER TABLE ONLY public.booking_policy_acceptances
    ADD CONSTRAINT booking_policy_acceptances_booking_id_user_id_policy_key_po_key UNIQUE (booking_id, user_id, policy_key, policy_version);

-- CONSTRAINT booking_policy_acceptances booking_policy_acceptances_pkey
ALTER TABLE ONLY public.booking_policy_acceptances
    ADD CONSTRAINT booking_policy_acceptances_pkey PRIMARY KEY (acceptance_id);

-- CONSTRAINT booking_quotations booking_quotations_booking_id_version_number_key
ALTER TABLE ONLY public.booking_quotations
    ADD CONSTRAINT booking_quotations_booking_id_version_number_key UNIQUE (booking_id, version_number);

-- CONSTRAINT booking_quotations booking_quotations_pkey
ALTER TABLE ONLY public.booking_quotations
    ADD CONSTRAINT booking_quotations_pkey PRIMARY KEY (quotation_id);

-- CONSTRAINT booking_refunds booking_refunds_idempotency_key_key
ALTER TABLE ONLY public.booking_refunds
    ADD CONSTRAINT booking_refunds_idempotency_key_key UNIQUE (idempotency_key);

-- CONSTRAINT booking_refunds booking_refunds_pkey
ALTER TABLE ONLY public.booking_refunds
    ADD CONSTRAINT booking_refunds_pkey PRIMARY KEY (refund_id);

-- CONSTRAINT booking_requests booking_requests_pkey
ALTER TABLE ONLY public.booking_requests
    ADD CONSTRAINT booking_requests_pkey PRIMARY KEY (booking_id);

-- CONSTRAINT booking_reschedule_requests booking_reschedule_requests_pkey
ALTER TABLE ONLY public.booking_reschedule_requests
    ADD CONSTRAINT booking_reschedule_requests_pkey PRIMARY KEY (reschedule_id);

-- CONSTRAINT booking_status_events booking_status_events_pkey
ALTER TABLE ONLY public.booking_status_events
    ADD CONSTRAINT booking_status_events_pkey PRIMARY KEY (event_id);

-- CONSTRAINT booking_expert_access_grants uq_access_grant_consumed_expert
ALTER TABLE ONLY public.booking_expert_access_grants
    ADD CONSTRAINT uq_access_grant_consumed_expert UNIQUE (consumed_expert_id);

-- CONSTRAINT booking_expert_application_votes uq_application_admin_vote
ALTER TABLE ONLY public.booking_expert_application_votes
    ADD CONSTRAINT uq_application_admin_vote UNIQUE (round_id, admin_id);

-- CONSTRAINT booking_expert_application_voting_rounds uq_application_final_review
ALTER TABLE ONLY public.booking_expert_application_voting_rounds
    ADD CONSTRAINT uq_application_final_review UNIQUE (final_review_id);

-- CONSTRAINT booking_expert_application_reviews uq_application_review_identity
ALTER TABLE ONLY public.booking_expert_application_reviews
    ADD CONSTRAINT uq_application_review_identity UNIQUE (application_id, revision_id, review_id);

-- CONSTRAINT booking_expert_application_revisions uq_application_revision_identity
ALTER TABLE ONLY public.booking_expert_application_revisions
    ADD CONSTRAINT uq_application_revision_identity UNIQUE (application_id, revision_id);

-- CONSTRAINT booking_expert_application_revisions uq_application_revision_number
ALTER TABLE ONLY public.booking_expert_application_revisions
    ADD CONSTRAINT uq_application_revision_number UNIQUE (application_id, revision_number);

-- CONSTRAINT booking_expert_application_documents uq_application_revision_storage_asset
ALTER TABLE ONLY public.booking_expert_application_documents
    ADD CONSTRAINT uq_application_revision_storage_asset UNIQUE (revision_id, storage_provider, storage_asset_id);

-- CONSTRAINT booking_expert_application_voting_rounds uq_application_voting_hash
ALTER TABLE ONLY public.booking_expert_application_voting_rounds
    ADD CONSTRAINT uq_application_voting_hash UNIQUE (round_id, revision_hash);

-- CONSTRAINT booking_expert_application_voting_rounds uq_application_voting_round
ALTER TABLE ONLY public.booking_expert_application_voting_rounds
    ADD CONSTRAINT uq_application_voting_round UNIQUE (revision_id, round_number);

-- CONSTRAINT booking_expert_refresh_tokens uq_expert_refresh_generation
ALTER TABLE ONLY public.booking_expert_refresh_tokens
    ADD CONSTRAINT uq_expert_refresh_generation UNIQUE (session_id, generation);

-- CONSTRAINT booking_expert_auth_sessions uq_expert_session_ownership
ALTER TABLE ONLY public.booking_expert_auth_sessions
    ADD CONSTRAINT uq_expert_session_ownership UNIQUE (session_id, expert_id);

-- CONSTRAINT booking_expert_passkeys uq_passkey_expert_ownership
ALTER TABLE ONLY public.booking_expert_passkeys
    ADD CONSTRAINT uq_passkey_expert_ownership UNIQUE (passkey_id, expert_id);

-- CONSTRAINT booking_expert_application_qualifications uq_qualification_revision
ALTER TABLE ONLY public.booking_expert_application_qualifications
    ADD CONSTRAINT uq_qualification_revision UNIQUE (revision_id, qualification_id);

-- INDEX booking_profile_one_pending_round
CREATE UNIQUE INDEX booking_profile_one_pending_round ON public.booking_expert_profile_voting_rounds USING btree (profile_id) WHERE (status = 'pending'::text);

-- INDEX idx_application_document_storage_asset
CREATE INDEX idx_application_document_storage_asset ON public.booking_expert_application_documents USING btree (storage_asset_id);

-- INDEX idx_application_documents_pending_scan
CREATE INDEX idx_application_documents_pending_scan ON public.booking_expert_application_documents USING btree (created_at) WHERE ((scan_status)::text = 'pending'::text);

-- INDEX idx_application_documents_qualification
CREATE INDEX idx_application_documents_qualification ON public.booking_expert_application_documents USING btree (qualification_id) WHERE (qualification_id IS NOT NULL);

-- INDEX idx_application_documents_revision
CREATE INDEX idx_application_documents_revision ON public.booking_expert_application_documents USING btree (revision_id);

-- INDEX idx_application_events_history
CREATE INDEX idx_application_events_history ON public.booking_expert_application_events USING btree (application_id, created_at DESC);

-- INDEX idx_application_information_requests
CREATE INDEX idx_application_information_requests ON public.booking_expert_application_information_requests USING btree (application_id, status);

-- INDEX idx_application_information_review
CREATE INDEX idx_application_information_review ON public.booking_expert_application_information_requests USING btree (review_id);

-- INDEX idx_application_qualifications_revision
CREATE INDEX idx_application_qualifications_revision ON public.booking_expert_application_qualifications USING btree (revision_id);

-- INDEX idx_application_reviews_history
CREATE INDEX idx_application_reviews_history ON public.booking_expert_application_reviews USING btree (application_id, created_at DESC);

-- INDEX idx_application_reviews_reviewer
CREATE INDEX idx_application_reviews_reviewer ON public.booking_expert_application_reviews USING btree (reviewer_user_id);

-- INDEX idx_application_reviews_revision
CREATE INDEX idx_application_reviews_revision ON public.booking_expert_application_reviews USING btree (revision_id);

-- INDEX idx_application_vote_decision
CREATE INDEX idx_application_vote_decision ON public.booking_expert_application_votes USING btree (round_id, decision);

-- INDEX idx_application_voter_admin
CREATE INDEX idx_application_voter_admin ON public.booking_expert_application_voters USING btree (admin_id, round_id);

-- INDEX idx_application_voting_round_status
CREATE INDEX idx_application_voting_round_status ON public.booking_expert_application_voting_rounds USING btree (status, created_at DESC);

-- INDEX idx_booking_accepted_quotation
CREATE UNIQUE INDEX idx_booking_accepted_quotation ON public.booking_quotations USING btree (booking_id) WHERE ((status)::text = 'accepted'::text);

-- INDEX idx_booking_active_quotation
CREATE UNIQUE INDEX idx_booking_active_quotation ON public.booking_quotations USING btree (booking_id) WHERE ((status)::text = 'offered'::text);

-- INDEX idx_booking_active_settlement
CREATE UNIQUE INDEX idx_booking_active_settlement ON public.booking_expert_settlements USING btree (booking_id, settlement_type) WHERE ((status)::text <> 'cancelled'::text);

-- INDEX idx_booking_events_booking_time
CREATE INDEX idx_booking_events_booking_time ON public.booking_status_events USING btree (booking_id, created_at DESC);

-- INDEX idx_booking_expert_active_sessions
CREATE INDEX idx_booking_expert_active_sessions ON public.booking_expert_auth_sessions USING btree (expert_id) WHERE (revoked_at IS NULL);

-- INDEX idx_booking_expert_availability
CREATE INDEX idx_booking_expert_availability ON public.booking_expert_availability USING btree (expert_id, day_of_week) WHERE (is_active = true);

-- INDEX idx_booking_expert_challenge_expiry
CREATE INDEX idx_booking_expert_challenge_expiry ON public.booking_expert_auth_challenges USING btree (expires_at);

-- INDEX idx_booking_expert_challenges
CREATE INDEX idx_booking_expert_challenges ON public.booking_expert_auth_challenges USING btree (expert_id, challenge_type) WHERE (consumed_at IS NULL);

-- INDEX idx_booking_expert_passkeys
CREATE INDEX idx_booking_expert_passkeys ON public.booking_expert_passkeys USING btree (expert_id) WHERE (revoked_at IS NULL);

-- INDEX idx_booking_expert_pending_invitation
CREATE UNIQUE INDEX idx_booking_expert_pending_invitation ON public.booking_expert_invitations USING btree (expert_id) WHERE ((status)::text = 'pending'::text);

-- INDEX idx_booking_expert_session_expiry
CREATE INDEX idx_booking_expert_session_expiry ON public.booking_expert_auth_sessions USING btree (expires_at);

-- INDEX idx_booking_expert_unavailability
CREATE INDEX idx_booking_expert_unavailability ON public.booking_expert_unavailability USING btree (expert_id, starts_at, ends_at);

-- INDEX idx_booking_expert_username_lower
CREATE UNIQUE INDEX idx_booking_expert_username_lower ON public.booking_experts USING btree (lower((expert_username)::text)) WHERE (expert_username IS NOT NULL);

-- INDEX idx_booking_experts_status
CREATE INDEX idx_booking_experts_status ON public.booking_experts USING btree (onboarding_status);

-- INDEX idx_booking_onboarding_processing
CREATE INDEX idx_booking_onboarding_processing ON public.booking_expert_onboarding_workflows USING btree (processing_started_at) WHERE ((status)::text = 'processing'::text);

-- INDEX idx_booking_onboarding_scheduled
CREATE INDEX idx_booking_onboarding_scheduled ON public.booking_expert_onboarding_workflows USING btree (scheduled_at, next_attempt_at) WHERE ((status)::text = 'scheduled'::text);

-- INDEX idx_booking_onboarding_user
CREATE INDEX idx_booking_onboarding_user ON public.booking_expert_onboarding_workflows USING btree (user_id);

-- INDEX idx_booking_payments_booking
CREATE INDEX idx_booking_payments_booking ON public.booking_payments USING btree (booking_id);

-- INDEX idx_booking_payments_due
CREATE INDEX idx_booking_payments_due ON public.booking_payments USING btree (due_at) WHERE ((status)::text = ANY ((ARRAY['pending'::character varying, 'submitted'::character varying])::text[]));

-- INDEX idx_booking_payments_status
CREATE INDEX idx_booking_payments_status ON public.booking_payments USING btree (status);

-- INDEX idx_booking_pending_reschedule
CREATE UNIQUE INDEX idx_booking_pending_reschedule ON public.booking_reschedule_requests USING btree (booking_id) WHERE ((status)::text = 'pending'::text);

-- INDEX idx_booking_quotation_history
CREATE INDEX idx_booking_quotation_history ON public.booking_quotations USING btree (booking_id, version_number DESC);

-- INDEX idx_booking_refunds_cancellation
CREATE INDEX idx_booking_refunds_cancellation ON public.booking_refunds USING btree (cancellation_id);

-- INDEX idx_booking_refunds_payment
CREATE INDEX idx_booking_refunds_payment ON public.booking_refunds USING btree (payment_id);

-- INDEX idx_booking_refunds_pending
CREATE INDEX idx_booking_refunds_pending ON public.booking_refunds USING btree (due_at) WHERE ((status)::text = ANY ((ARRAY['pending'::character varying, 'processing'::character varying])::text[]));

-- INDEX idx_booking_requests_client_created
CREATE INDEX idx_booking_requests_client_created ON public.booking_requests USING btree (client_user_id, created_at DESC);

-- INDEX idx_booking_requests_expert_start
CREATE INDEX idx_booking_requests_expert_start ON public.booking_requests USING btree (expert_id, starts_at);

-- INDEX idx_booking_requests_status_start
CREATE INDEX idx_booking_requests_status_start ON public.booking_requests USING btree (status, starts_at);

-- INDEX idx_booking_reschedule_history
CREATE INDEX idx_booking_reschedule_history ON public.booking_reschedule_requests USING btree (booking_id, created_at DESC);

-- INDEX idx_booking_settlement_status
CREATE INDEX idx_booking_settlement_status ON public.booking_expert_settlements USING btree (status);

-- INDEX idx_expert_access_grant_expiry
CREATE INDEX idx_expert_access_grant_expiry ON public.booking_expert_access_grants USING btree (expires_at) WHERE ((status)::text = 'issued'::text);

-- INDEX idx_expert_access_grant_history
CREATE INDEX idx_expert_access_grant_history ON public.booking_expert_access_grants USING btree (application_id, issued_at DESC);

-- INDEX idx_expert_access_grant_review
CREATE INDEX idx_expert_access_grant_review ON public.booking_expert_access_grants USING btree (approval_review_id);

-- INDEX idx_expert_application_status
CREATE INDEX idx_expert_application_status ON public.booking_expert_applications USING btree (status, created_at DESC);

-- INDEX idx_expert_application_user
CREATE INDEX idx_expert_application_user ON public.booking_expert_applications USING btree (user_id);

-- INDEX idx_expert_auth_active_sessions_m3
CREATE INDEX idx_expert_auth_active_sessions_m3 ON public.booking_expert_auth_sessions USING btree (expert_id, expires_at) WHERE (revoked_at IS NULL);

-- INDEX idx_expert_challenges_session
CREATE INDEX idx_expert_challenges_session ON public.booking_expert_auth_challenges USING btree (session_id, expert_id) WHERE (session_id IS NOT NULL);

-- INDEX idx_expert_credential_documents_revision
CREATE INDEX idx_expert_credential_documents_revision ON public.booking_expert_credential_documents USING btree (revision_id);

-- INDEX idx_expert_credentials_expiry
CREATE INDEX idx_expert_credentials_expiry ON public.booking_expert_credentials USING btree (expires_on) WHERE (expires_on IS NOT NULL);

-- INDEX idx_expert_credentials_revision
CREATE INDEX idx_expert_credentials_revision ON public.booking_expert_credentials USING btree (revision_id);

-- INDEX idx_expert_deletion_expiry
CREATE INDEX idx_expert_deletion_expiry ON public.booking_expert_deletion_requests USING btree (expires_at) WHERE ((status)::text = 'pending_verification'::text);

-- INDEX idx_expert_deletion_history
CREATE INDEX idx_expert_deletion_history ON public.booking_expert_deletion_requests USING btree (expert_id, requested_at DESC);

-- INDEX idx_expert_profile_publication
CREATE INDEX idx_expert_profile_publication ON public.booking_expert_profiles USING btree (publication_status);

-- INDEX idx_expert_profile_review_history
CREATE INDEX idx_expert_profile_review_history ON public.booking_expert_profile_reviews USING btree (profile_id, created_at DESC);

-- INDEX idx_expert_profile_revision_history
CREATE INDEX idx_expert_profile_revision_history ON public.booking_expert_profile_revisions USING btree (profile_id, revision_number DESC);

-- INDEX idx_expert_qualifications_revision
CREATE INDEX idx_expert_qualifications_revision ON public.booking_expert_qualifications USING btree (revision_id);

-- INDEX idx_expert_refresh_expiry
CREATE INDEX idx_expert_refresh_expiry ON public.booking_expert_refresh_tokens USING btree (expires_at);

-- INDEX idx_expert_security_events_history
CREATE INDEX idx_expert_security_events_history ON public.booking_expert_security_events USING btree (expert_id, created_at DESC);

-- INDEX idx_expert_security_events_type
CREATE INDEX idx_expert_security_events_type ON public.booking_expert_security_events USING btree (event_type, created_at DESC);

-- INDEX idx_expert_sessions_passkey
CREATE INDEX idx_expert_sessions_passkey ON public.booking_expert_auth_sessions USING btree (passkey_id, expert_id) WHERE (passkey_id IS NOT NULL);

-- INDEX uq_expert_active_application
CREATE UNIQUE INDEX uq_expert_active_application ON public.booking_expert_applications USING btree (user_id) WHERE ((status)::text = ANY ((ARRAY['draft'::character varying, 'submitted'::character varying, 'under_review'::character varying, 'information_requested'::character varying, 'approved'::character varying, 'provisioned'::character varying])::text[]));

-- INDEX uq_expert_active_deletion_request
CREATE UNIQUE INDEX uq_expert_active_deletion_request ON public.booking_expert_deletion_requests USING btree (expert_id) WHERE ((status)::text = ANY ((ARRAY['pending_verification'::character varying, 'verified'::character varying, 'blocked'::character varying, 'processing'::character varying])::text[]));

-- INDEX uq_expert_application_draft_revision
CREATE UNIQUE INDEX uq_expert_application_draft_revision ON public.booking_expert_application_revisions USING btree (application_id) WHERE (submitted_at IS NULL);

-- INDEX uq_expert_application_issued_grant
CREATE UNIQUE INDEX uq_expert_application_issued_grant ON public.booking_expert_access_grants USING btree (application_id) WHERE ((status)::text = 'issued'::text);

-- INDEX uq_expert_deletion_challenge
CREATE UNIQUE INDEX uq_expert_deletion_challenge ON public.booking_expert_deletion_requests USING btree (verification_challenge_id) WHERE (verification_challenge_id IS NOT NULL);

-- INDEX uq_expert_profile_draft
CREATE UNIQUE INDEX uq_expert_profile_draft ON public.booking_expert_profile_revisions USING btree (profile_id) WHERE (submitted_at IS NULL);

-- INDEX uq_expert_profile_revision_review
CREATE UNIQUE INDEX uq_expert_profile_revision_review ON public.booking_expert_profile_reviews USING btree (revision_id);

-- INDEX uq_expert_refresh_active_token
CREATE UNIQUE INDEX uq_expert_refresh_active_token ON public.booking_expert_refresh_tokens USING btree (session_id) WHERE ((consumed_at IS NULL) AND (revoked_at IS NULL));

-- INDEX uq_pending_application_voting_round
CREATE UNIQUE INDEX uq_pending_application_voting_round ON public.booking_expert_application_voting_rounds USING btree (application_id) WHERE ((status)::text = 'pending'::text);

-- INDEX uq_pending_expert_moderation
CREATE UNIQUE INDEX uq_pending_expert_moderation ON public.admin_moderation_proposals USING btree (target_expert_id) WHERE (((status)::text = 'pending'::text) AND (target_expert_id IS NOT NULL));

-- TRIGGER booking_experts booking_prevent_revoked_expert_reactivation_trigger
CREATE TRIGGER booking_prevent_revoked_expert_reactivation_trigger BEFORE UPDATE ON public.booking_experts FOR EACH ROW EXECUTE FUNCTION public.booking_prevent_revoked_expert_reactivation();

-- TRIGGER booking_expert_profile_reviews booking_profile_review_completion_trigger
CREATE CONSTRAINT TRIGGER booking_profile_review_completion_trigger AFTER INSERT ON public.booking_expert_profile_reviews DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.booking_require_profile_review_completion();

-- TRIGGER booking_expert_profile_votes booking_profile_vote_finalization_trigger
CREATE CONSTRAINT TRIGGER booking_profile_vote_finalization_trigger AFTER INSERT ON public.booking_expert_profile_votes DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.booking_require_profile_vote_finalization();

-- TRIGGER booking_expert_profile_voters booking_profile_voters_immutable
CREATE TRIGGER booking_profile_voters_immutable BEFORE DELETE OR UPDATE ON public.booking_expert_profile_voters FOR EACH ROW EXECUTE FUNCTION public.booking_prevent_history_mutation();

-- TRIGGER booking_expert_profile_votes booking_profile_votes_immutable
CREATE TRIGGER booking_profile_votes_immutable BEFORE DELETE OR UPDATE ON public.booking_expert_profile_votes FOR EACH ROW EXECUTE FUNCTION public.booking_prevent_history_mutation();

-- TRIGGER users booking_protect_admin_identity_trigger
CREATE TRIGGER booking_protect_admin_identity_trigger BEFORE DELETE OR UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.booking_protect_admin_identity();

-- TRIGGER booking_expert_profile_voting_rounds booking_protect_profile_voting_round_trigger
CREATE TRIGGER booking_protect_profile_voting_round_trigger BEFORE INSERT OR DELETE OR UPDATE ON public.booking_expert_profile_voting_rounds FOR EACH ROW EXECUTE FUNCTION public.booking_protect_profile_voting_round();

-- TRIGGER users booking_protect_user_privilege_assignment_trigger
CREATE TRIGGER booking_protect_user_privilege_assignment_trigger BEFORE INSERT OR UPDATE OF role ON public.users FOR EACH ROW EXECUTE FUNCTION public.booking_protect_user_privilege_assignment();

-- TRIGGER booking_requests booking_require_active_booking_expert_trigger
CREATE TRIGGER booking_require_active_booking_expert_trigger BEFORE INSERT OR UPDATE OF expert_id ON public.booking_requests FOR EACH ROW EXECUTE FUNCTION public.booking_require_active_booking_expert();

-- TRIGGER booking_expert_profiles booking_require_majority_profile_publication_trigger
CREATE TRIGGER booking_require_majority_profile_publication_trigger BEFORE INSERT OR UPDATE ON public.booking_expert_profiles FOR EACH ROW EXECUTE FUNCTION public.booking_require_majority_profile_publication();

-- TRIGGER booking_expert_profile_reviews booking_require_profile_majority_review_trigger
CREATE TRIGGER booking_require_profile_majority_review_trigger BEFORE INSERT ON public.booking_expert_profile_reviews FOR EACH ROW EXECUTE FUNCTION public.booking_require_profile_majority_review();

-- TRIGGER users booking_unlist_expert_on_user_change_trigger
CREATE TRIGGER booking_unlist_expert_on_user_change_trigger AFTER UPDATE OF account_status, email_verified, email_identity_version, role ON public.users FOR EACH ROW EXECUTE FUNCTION public.booking_unlist_expert_on_user_change();

-- TRIGGER booking_experts booking_unlist_ineligible_expert_trigger
CREATE TRIGGER booking_unlist_ineligible_expert_trigger BEFORE UPDATE OF onboarding_status, verified_email_version, is_listed ON public.booking_experts FOR EACH ROW EXECUTE FUNCTION public.booking_unlist_ineligible_expert();

-- TRIGGER booking_expert_profiles booking_unlist_on_profile_change_trigger
CREATE TRIGGER booking_unlist_on_profile_change_trigger AFTER UPDATE OF publication_status ON public.booking_expert_profiles FOR EACH ROW EXECUTE FUNCTION public.booking_unlist_on_profile_change();

-- TRIGGER booking_expert_profile_voting_rounds booking_validate_profile_snapshot_trigger
CREATE CONSTRAINT TRIGGER booking_validate_profile_snapshot_trigger AFTER INSERT ON public.booking_expert_profile_voting_rounds DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.booking_validate_profile_voter_snapshot();

-- TRIGGER booking_expert_profile_votes booking_validate_profile_vote_trigger
CREATE TRIGGER booking_validate_profile_vote_trigger BEFORE INSERT ON public.booking_expert_profile_votes FOR EACH ROW EXECUTE FUNCTION public.booking_validate_profile_vote();

-- TRIGGER booking_expert_profile_voters booking_validate_profile_voter_trigger
CREATE TRIGGER booking_validate_profile_voter_trigger BEFORE INSERT ON public.booking_expert_profile_voters FOR EACH ROW EXECUTE FUNCTION public.booking_validate_profile_voter();

-- TRIGGER booking_expert_application_documents trg_application_document_declaration
CREATE TRIGGER trg_application_document_declaration AFTER INSERT OR DELETE OR UPDATE ON public.booking_expert_application_documents FOR EACH ROW EXECUTE FUNCTION public.booking_invalidate_evidence_declaration();

-- TRIGGER booking_expert_application_documents trg_application_document_limit
CREATE TRIGGER trg_application_document_limit BEFORE INSERT ON public.booking_expert_application_documents FOR EACH ROW EXECUTE FUNCTION public.booking_enforce_application_document_limit();

-- TRIGGER booking_expert_application_qualifications trg_application_qualification_declaration
CREATE TRIGGER trg_application_qualification_declaration AFTER INSERT OR DELETE OR UPDATE ON public.booking_expert_application_qualifications FOR EACH ROW EXECUTE FUNCTION public.booking_invalidate_evidence_declaration();

-- TRIGGER booking_expert_application_qualifications trg_application_qualification_updated_at
CREATE TRIGGER trg_application_qualification_updated_at BEFORE UPDATE ON public.booking_expert_application_qualifications FOR EACH ROW EXECUTE FUNCTION public.booking_set_application_updated_at();

-- TRIGGER booking_expert_access_grants trg_authorize_access_grant_insert
CREATE TRIGGER trg_authorize_access_grant_insert BEFORE INSERT ON public.booking_expert_access_grants FOR EACH ROW EXECUTE FUNCTION public.booking_authorize_access_grant_insert();

-- TRIGGER booking_experts trg_booking_block_premature_expert_listing
CREATE TRIGGER trg_booking_block_premature_expert_listing BEFORE INSERT OR UPDATE OF is_listed ON public.booking_experts FOR EACH ROW EXECUTE FUNCTION public.booking_block_premature_expert_listing();

-- TRIGGER booking_expert_profile_revisions trg_booking_protect_profile_revision_identity
CREATE TRIGGER trg_booking_protect_profile_revision_identity BEFORE INSERT OR UPDATE ON public.booking_expert_profile_revisions FOR EACH ROW EXECUTE FUNCTION public.booking_protect_profile_revision_identity();

-- TRIGGER booking_expert_invitations trg_booking_require_invitation_authorization
CREATE TRIGGER trg_booking_require_invitation_authorization BEFORE INSERT ON public.booking_expert_invitations FOR EACH ROW EXECUTE FUNCTION public.booking_require_invitation_authorization();

-- TRIGGER booking_experts trg_booking_require_onboarding_authorization
CREATE TRIGGER trg_booking_require_onboarding_authorization BEFORE UPDATE ON public.booking_experts FOR EACH ROW EXECUTE FUNCTION public.booking_require_onboarding_authorization();

-- TRIGGER booking_expert_access_grants trg_booking_validate_consumed_grant_completion
CREATE CONSTRAINT TRIGGER trg_booking_validate_consumed_grant_completion AFTER UPDATE OF status ON public.booking_expert_access_grants DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (((new.status)::text = 'consumed'::text)) EXECUTE FUNCTION public.booking_validate_consumed_grant_completion();

-- TRIGGER booking_expert_applications trg_cancel_withdrawn_application_rounds
CREATE TRIGGER trg_cancel_withdrawn_application_rounds AFTER UPDATE OF status ON public.booking_expert_applications FOR EACH ROW EXECUTE FUNCTION public.booking_cancel_withdrawn_application_rounds();

-- TRIGGER booking_expert_applications trg_expert_application_updated_at
CREATE TRIGGER trg_expert_application_updated_at BEFORE UPDATE ON public.booking_expert_applications FOR EACH ROW EXECUTE FUNCTION public.booking_set_application_updated_at();

-- TRIGGER booking_experts trg_expert_challenge_invalidation
CREATE TRIGGER trg_expert_challenge_invalidation AFTER UPDATE ON public.booking_experts FOR EACH ROW WHEN ((((old.onboarding_status)::text IS DISTINCT FROM (new.onboarding_status)::text) OR (old.verified_email_version IS DISTINCT FROM new.verified_email_version) OR (old.expert_password_hash IS DISTINCT FROM new.expert_password_hash))) EXECUTE FUNCTION public.invalidate_expert_security_challenges();

-- TRIGGER booking_expert_deletion_requests trg_expert_deletion_updated_at
CREATE TRIGGER trg_expert_deletion_updated_at BEFORE UPDATE ON public.booking_expert_deletion_requests FOR EACH ROW EXECUTE FUNCTION public.booking_set_application_updated_at();

-- TRIGGER booking_expert_profile_revisions trg_expert_profile_revision_updated_at
CREATE TRIGGER trg_expert_profile_revision_updated_at BEFORE UPDATE ON public.booking_expert_profile_revisions FOR EACH ROW EXECUTE FUNCTION public.booking_set_application_updated_at();

-- TRIGGER booking_expert_profiles trg_expert_profile_updated_at
CREATE TRIGGER trg_expert_profile_updated_at BEFORE UPDATE ON public.booking_expert_profiles FOR EACH ROW EXECUTE FUNCTION public.booking_set_application_updated_at();

-- TRIGGER booking_expert_application_revisions trg_expert_revision_updated_at
CREATE TRIGGER trg_expert_revision_updated_at BEFORE UPDATE ON public.booking_expert_application_revisions FOR EACH ROW EXECUTE FUNCTION public.booking_set_application_updated_at();

-- TRIGGER booking_experts trg_expert_session_invalidation
CREATE TRIGGER trg_expert_session_invalidation AFTER UPDATE ON public.booking_experts FOR EACH ROW WHEN ((((old.onboarding_status)::text IS DISTINCT FROM (new.onboarding_status)::text) OR (old.verified_email_version IS DISTINCT FROM new.verified_email_version))) EXECUTE FUNCTION public.invalidate_expert_sessions();

-- TRIGGER booking_expert_application_information_requests trg_information_request_updated_at
CREATE TRIGGER trg_information_request_updated_at BEFORE UPDATE ON public.booking_expert_application_information_requests FOR EACH ROW EXECUTE FUNCTION public.booking_set_application_updated_at();

-- TRIGGER booking_expert_passkeys trg_passkey_session_invalidation
CREATE TRIGGER trg_passkey_session_invalidation AFTER UPDATE OF revoked_at ON public.booking_expert_passkeys FOR EACH ROW WHEN (((old.revoked_at IS NULL) AND (new.revoked_at IS NOT NULL))) EXECUTE FUNCTION public.invalidate_revoked_passkey_sessions();

-- TRIGGER booking_expert_access_grants trg_protect_access_grant_deletion
CREATE TRIGGER trg_protect_access_grant_deletion BEFORE DELETE ON public.booking_expert_access_grants FOR EACH ROW EXECUTE FUNCTION public.booking_prevent_history_mutation();

-- TRIGGER booking_expert_access_grants trg_protect_access_grant_lifecycle
CREATE TRIGGER trg_protect_access_grant_lifecycle BEFORE INSERT OR UPDATE ON public.booking_expert_access_grants FOR EACH ROW EXECUTE FUNCTION public.booking_protect_access_grant();

-- TRIGGER booking_expert_application_documents trg_protect_application_documents
CREATE TRIGGER trg_protect_application_documents BEFORE INSERT OR DELETE OR UPDATE ON public.booking_expert_application_documents FOR EACH ROW EXECUTE FUNCTION public.booking_protect_revision_evidence();

-- TRIGGER booking_expert_application_events trg_protect_application_events
CREATE TRIGGER trg_protect_application_events BEFORE DELETE OR UPDATE ON public.booking_expert_application_events FOR EACH ROW EXECUTE FUNCTION public.booking_prevent_history_mutation();

-- TRIGGER booking_expert_application_qualifications trg_protect_application_qualifications
CREATE TRIGGER trg_protect_application_qualifications BEFORE INSERT OR DELETE OR UPDATE ON public.booking_expert_application_qualifications FOR EACH ROW EXECUTE FUNCTION public.booking_protect_revision_evidence();

-- TRIGGER booking_expert_application_reviews trg_protect_application_reviews
CREATE TRIGGER trg_protect_application_reviews BEFORE DELETE OR UPDATE ON public.booking_expert_application_reviews FOR EACH ROW EXECUTE FUNCTION public.booking_prevent_history_mutation();

-- TRIGGER booking_expert_application_votes trg_protect_application_vote_history
CREATE TRIGGER trg_protect_application_vote_history BEFORE DELETE OR UPDATE ON public.booking_expert_application_votes FOR EACH ROW EXECUTE FUNCTION public.booking_prevent_history_mutation();

-- TRIGGER booking_expert_application_voters trg_protect_application_voter_history
CREATE TRIGGER trg_protect_application_voter_history BEFORE DELETE OR UPDATE ON public.booking_expert_application_voters FOR EACH ROW EXECUTE FUNCTION public.booking_prevent_history_mutation();

-- TRIGGER booking_expert_application_voting_rounds trg_protect_application_voting_round
CREATE TRIGGER trg_protect_application_voting_round BEFORE INSERT OR DELETE OR UPDATE ON public.booking_expert_application_voting_rounds FOR EACH ROW EXECUTE FUNCTION public.booking_protect_application_voting_round();

-- TRIGGER booking_expert_credential_documents trg_protect_expert_credential_documents
CREATE TRIGGER trg_protect_expert_credential_documents BEFORE INSERT OR DELETE OR UPDATE ON public.booking_expert_credential_documents FOR EACH ROW EXECUTE FUNCTION public.booking_protect_profile_evidence();

-- TRIGGER booking_expert_credentials trg_protect_expert_credentials
CREATE TRIGGER trg_protect_expert_credentials BEFORE INSERT OR DELETE OR UPDATE ON public.booking_expert_credentials FOR EACH ROW EXECUTE FUNCTION public.booking_protect_profile_evidence();

-- TRIGGER booking_expert_deletion_requests trg_protect_expert_deletion_history
CREATE TRIGGER trg_protect_expert_deletion_history BEFORE DELETE ON public.booking_expert_deletion_requests FOR EACH ROW EXECUTE FUNCTION public.booking_prevent_history_mutation();

-- TRIGGER booking_expert_deletion_requests trg_protect_expert_deletion_lifecycle
CREATE TRIGGER trg_protect_expert_deletion_lifecycle BEFORE INSERT OR UPDATE ON public.booking_expert_deletion_requests FOR EACH ROW EXECUTE FUNCTION public.booking_protect_deletion_request();

-- TRIGGER booking_expert_profile_reviews trg_protect_expert_profile_reviews
CREATE TRIGGER trg_protect_expert_profile_reviews BEFORE DELETE OR UPDATE ON public.booking_expert_profile_reviews FOR EACH ROW EXECUTE FUNCTION public.booking_prevent_history_mutation();

-- TRIGGER booking_expert_profile_revisions trg_protect_expert_profile_revision
CREATE TRIGGER trg_protect_expert_profile_revision BEFORE DELETE OR UPDATE ON public.booking_expert_profile_revisions FOR EACH ROW EXECUTE FUNCTION public.booking_protect_submitted_revision();

-- TRIGGER booking_expert_qualifications trg_protect_expert_qualifications
CREATE TRIGGER trg_protect_expert_qualifications BEFORE INSERT OR DELETE OR UPDATE ON public.booking_expert_qualifications FOR EACH ROW EXECUTE FUNCTION public.booking_protect_profile_evidence();

-- TRIGGER booking_expert_application_information_requests trg_protect_information_request_deletion
CREATE TRIGGER trg_protect_information_request_deletion BEFORE DELETE ON public.booking_expert_application_information_requests FOR EACH ROW EXECUTE FUNCTION public.booking_prevent_history_mutation();

-- TRIGGER booking_expert_application_revisions trg_protect_submitted_revision
CREATE TRIGGER trg_protect_submitted_revision BEFORE DELETE OR UPDATE ON public.booking_expert_application_revisions FOR EACH ROW EXECUTE FUNCTION public.booking_protect_submitted_revision();

-- TRIGGER booking_expert_applications trg_require_application_decision
CREATE TRIGGER trg_require_application_decision BEFORE INSERT OR UPDATE OF status ON public.booking_expert_applications FOR EACH ROW EXECUTE FUNCTION public.booking_require_application_decision();

-- TRIGGER booking_expert_applications trg_require_consumed_provisioning_grant
CREATE TRIGGER trg_require_consumed_provisioning_grant BEFORE UPDATE OF status ON public.booking_expert_applications FOR EACH ROW EXECUTE FUNCTION public.booking_require_consumed_provisioning_grant();

-- TRIGGER booking_experts trg_require_expert_provisioning_grant
CREATE TRIGGER trg_require_expert_provisioning_grant BEFORE INSERT ON public.booking_experts FOR EACH ROW EXECUTE FUNCTION public.booking_require_expert_provisioning_grant();

-- TRIGGER booking_expert_access_grants trg_require_majority_access_grant
CREATE TRIGGER trg_require_majority_access_grant BEFORE INSERT ON public.booking_expert_access_grants FOR EACH ROW EXECUTE FUNCTION public.booking_require_majority_access_grant();

-- TRIGGER booking_expert_application_reviews trg_require_majority_review
CREATE TRIGGER trg_require_majority_review BEFORE INSERT ON public.booking_expert_application_reviews FOR EACH ROW EXECUTE FUNCTION public.booking_require_majority_review();

-- TRIGGER booking_expert_application_votes trg_require_pending_voting_outcome
CREATE TRIGGER trg_require_pending_voting_outcome BEFORE INSERT ON public.booking_expert_application_votes FOR EACH ROW EXECUTE FUNCTION public.booking_require_pending_voting_outcome();

-- TRIGGER booking_expert_application_votes trg_require_vote_finalization
CREATE CONSTRAINT TRIGGER trg_require_vote_finalization AFTER INSERT ON public.booking_expert_application_votes DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.booking_require_vote_finalization();

-- TRIGGER users trg_users_email_identity_version
CREATE TRIGGER trg_users_email_identity_version BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.manage_email_identity_version();

-- TRIGGER users trg_users_expert_challenge_invalidation
CREATE TRIGGER trg_users_expert_challenge_invalidation AFTER UPDATE ON public.users FOR EACH ROW WHEN ((((old.account_status)::text IS DISTINCT FROM (new.account_status)::text) OR (old.email_identity_version IS DISTINCT FROM new.email_identity_version) OR (old.email_verified IS DISTINCT FROM new.email_verified))) EXECUTE FUNCTION public.invalidate_expert_security_challenges();

-- TRIGGER users trg_users_expert_session_invalidation
CREATE TRIGGER trg_users_expert_session_invalidation AFTER UPDATE ON public.users FOR EACH ROW WHEN ((((old.account_status)::text IS DISTINCT FROM (new.account_status)::text) OR (old.email_identity_version IS DISTINCT FROM new.email_identity_version) OR (old.email_verified IS DISTINCT FROM new.email_verified))) EXECUTE FUNCTION public.invalidate_expert_sessions();

-- TRIGGER booking_expert_access_grants trg_validate_access_grant_transition
CREATE TRIGGER trg_validate_access_grant_transition BEFORE UPDATE ON public.booking_expert_access_grants FOR EACH ROW EXECUTE FUNCTION public.booking_validate_access_grant_transition();

-- TRIGGER booking_expert_application_reviews trg_validate_application_review
CREATE TRIGGER trg_validate_application_review BEFORE INSERT ON public.booking_expert_application_reviews FOR EACH ROW EXECUTE FUNCTION public.booking_validate_application_review();

-- TRIGGER booking_expert_application_votes trg_validate_application_vote
CREATE TRIGGER trg_validate_application_vote BEFORE INSERT ON public.booking_expert_application_votes FOR EACH ROW EXECUTE FUNCTION public.booking_validate_application_vote();

-- TRIGGER booking_expert_application_voters trg_validate_application_voter
CREATE TRIGGER trg_validate_application_voter BEFORE INSERT ON public.booking_expert_application_voters FOR EACH ROW EXECUTE FUNCTION public.booking_validate_application_voter();

-- TRIGGER booking_expert_profiles trg_validate_expert_profile_ownership
CREATE TRIGGER trg_validate_expert_profile_ownership BEFORE INSERT OR UPDATE OF expert_id, source_application_id ON public.booking_expert_profiles FOR EACH ROW EXECUTE FUNCTION public.booking_validate_profile_ownership();

-- TRIGGER booking_expert_profiles trg_validate_expert_profile_publication
CREATE TRIGGER trg_validate_expert_profile_publication BEFORE INSERT OR UPDATE OF publication_status, published_revision_id ON public.booking_expert_profiles FOR EACH ROW EXECUTE FUNCTION public.booking_validate_profile_publication();

-- TRIGGER booking_expert_profile_reviews trg_validate_expert_profile_review
CREATE TRIGGER trg_validate_expert_profile_review BEFORE INSERT ON public.booking_expert_profile_reviews FOR EACH ROW EXECUTE FUNCTION public.booking_validate_profile_review();

-- TRIGGER booking_expert_profile_revisions trg_validate_expert_profile_submission
CREATE TRIGGER trg_validate_expert_profile_submission BEFORE INSERT OR UPDATE OF submitted_at ON public.booking_expert_profile_revisions FOR EACH ROW EXECUTE FUNCTION public.booking_validate_profile_submission();

-- TRIGGER booking_experts trg_validate_expert_provisioning_completion
CREATE CONSTRAINT TRIGGER trg_validate_expert_provisioning_completion AFTER INSERT ON public.booking_experts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.booking_validate_expert_provisioning_completion();

-- TRIGGER booking_expert_application_information_requests trg_validate_information_request
CREATE TRIGGER trg_validate_information_request BEFORE INSERT OR UPDATE ON public.booking_expert_application_information_requests FOR EACH ROW EXECUTE FUNCTION public.booking_validate_information_request();

-- TRIGGER booking_expert_application_reviews trg_validate_review_completion
CREATE CONSTRAINT TRIGGER trg_validate_review_completion AFTER INSERT ON public.booking_expert_application_reviews DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.booking_validate_review_completion();

-- TRIGGER booking_expert_application_revisions trg_validate_revision_documents
CREATE TRIGGER trg_validate_revision_documents BEFORE INSERT OR UPDATE OF submitted_at ON public.booking_expert_application_revisions FOR EACH ROW EXECUTE FUNCTION public.booking_validate_revision_documents();

-- TRIGGER booking_expert_application_voting_rounds trg_validate_round_finalization
CREATE TRIGGER trg_validate_round_finalization BEFORE UPDATE ON public.booking_expert_application_voting_rounds FOR EACH ROW EXECUTE FUNCTION public.booking_validate_round_finalization();

-- TRIGGER booking_expert_application_voting_rounds trg_validate_voter_snapshot
CREATE CONSTRAINT TRIGGER trg_validate_voter_snapshot AFTER INSERT ON public.booking_expert_application_voting_rounds DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.booking_validate_voter_snapshot();

-- FK CONSTRAINT admin_moderation_proposals admin_moderation_proposals_target_expert_id_fkey
ALTER TABLE ONLY public.admin_moderation_proposals
    ADD CONSTRAINT admin_moderation_proposals_target_expert_id_fkey FOREIGN KEY (target_expert_id) REFERENCES public.booking_experts(expert_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_cancellations booking_cancellations_booking_id_fkey
ALTER TABLE ONLY public.booking_cancellations
    ADD CONSTRAINT booking_cancellations_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(booking_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_cancellations booking_cancellations_cancelled_by_user_id_fkey
ALTER TABLE ONLY public.booking_cancellations
    ADD CONSTRAINT booking_cancellations_cancelled_by_user_id_fkey FOREIGN KEY (cancelled_by_user_id) REFERENCES public.users(user_id) ON DELETE SET NULL;

-- FK CONSTRAINT booking_expert_deletion_requests booking_deletion_challenge_fk
ALTER TABLE ONLY public.booking_expert_deletion_requests
    ADD CONSTRAINT booking_deletion_challenge_fk FOREIGN KEY (verification_challenge_id) REFERENCES public.booking_expert_auth_challenges(challenge_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_deletion_requests booking_deletion_session_fk
ALTER TABLE ONLY public.booking_expert_deletion_requests
    ADD CONSTRAINT booking_deletion_session_fk FOREIGN KEY (verification_session_id) REFERENCES public.booking_expert_auth_sessions(session_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_voters booking_expert_application_voters_admin_id_fkey
ALTER TABLE ONLY public.booking_expert_application_voters
    ADD CONSTRAINT booking_expert_application_voters_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_voters booking_expert_application_voters_round_id_fkey
ALTER TABLE ONLY public.booking_expert_application_voters
    ADD CONSTRAINT booking_expert_application_voters_round_id_fkey FOREIGN KEY (round_id) REFERENCES public.booking_expert_application_voting_rounds(round_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_voting_rounds booking_expert_application_voting_rounds_opened_by_fkey
ALTER TABLE ONLY public.booking_expert_application_voting_rounds
    ADD CONSTRAINT booking_expert_application_voting_rounds_opened_by_fkey FOREIGN KEY (opened_by) REFERENCES public.users(user_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_auth_challenges booking_expert_auth_challenges_expert_id_fkey
ALTER TABLE ONLY public.booking_expert_auth_challenges
    ADD CONSTRAINT booking_expert_auth_challenges_expert_id_fkey FOREIGN KEY (expert_id) REFERENCES public.booking_experts(expert_id) ON DELETE CASCADE;

-- FK CONSTRAINT booking_expert_auth_sessions booking_expert_auth_sessions_expert_id_fkey
ALTER TABLE ONLY public.booking_expert_auth_sessions
    ADD CONSTRAINT booking_expert_auth_sessions_expert_id_fkey FOREIGN KEY (expert_id) REFERENCES public.booking_experts(expert_id) ON DELETE CASCADE;

-- FK CONSTRAINT booking_expert_availability booking_expert_availability_expert_id_fkey
ALTER TABLE ONLY public.booking_expert_availability
    ADD CONSTRAINT booking_expert_availability_expert_id_fkey FOREIGN KEY (expert_id) REFERENCES public.booking_experts(expert_id) ON DELETE CASCADE;

-- FK CONSTRAINT booking_expert_credential_documents booking_expert_credential_doc_revision_id_qualification_id_fkey
ALTER TABLE ONLY public.booking_expert_credential_documents
    ADD CONSTRAINT booking_expert_credential_doc_revision_id_qualification_id_fkey FOREIGN KEY (revision_id, qualification_id) REFERENCES public.booking_expert_qualifications(revision_id, qualification_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_credential_documents booking_expert_credential_doc_source_application_document__fkey
ALTER TABLE ONLY public.booking_expert_credential_documents
    ADD CONSTRAINT booking_expert_credential_doc_source_application_document__fkey FOREIGN KEY (source_application_document_id) REFERENCES public.booking_expert_application_documents(document_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_credential_documents booking_expert_credential_docume_revision_id_credential_id_fkey
ALTER TABLE ONLY public.booking_expert_credential_documents
    ADD CONSTRAINT booking_expert_credential_docume_revision_id_credential_id_fkey FOREIGN KEY (revision_id, credential_id) REFERENCES public.booking_expert_credentials(revision_id, credential_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_credential_documents booking_expert_credential_documents_revision_id_fkey
ALTER TABLE ONLY public.booking_expert_credential_documents
    ADD CONSTRAINT booking_expert_credential_documents_revision_id_fkey FOREIGN KEY (revision_id) REFERENCES public.booking_expert_profile_revisions(revision_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_credentials booking_expert_credentials_revision_id_fkey
ALTER TABLE ONLY public.booking_expert_credentials
    ADD CONSTRAINT booking_expert_credentials_revision_id_fkey FOREIGN KEY (revision_id) REFERENCES public.booking_expert_profile_revisions(revision_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_credentials booking_expert_credentials_source_qualification_id_fkey
ALTER TABLE ONLY public.booking_expert_credentials
    ADD CONSTRAINT booking_expert_credentials_source_qualification_id_fkey FOREIGN KEY (source_qualification_id) REFERENCES public.booking_expert_application_qualifications(qualification_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_deletion_requests booking_expert_deletion_requests_expert_id_fkey
ALTER TABLE ONLY public.booking_expert_deletion_requests
    ADD CONSTRAINT booking_expert_deletion_requests_expert_id_fkey FOREIGN KEY (expert_id) REFERENCES public.booking_experts(expert_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_invitations booking_expert_invitations_expert_id_fkey
ALTER TABLE ONLY public.booking_expert_invitations
    ADD CONSTRAINT booking_expert_invitations_expert_id_fkey FOREIGN KEY (expert_id) REFERENCES public.booking_experts(expert_id) ON DELETE CASCADE;

-- FK CONSTRAINT booking_expert_invitations booking_expert_invitations_invited_by_fkey
ALTER TABLE ONLY public.booking_expert_invitations
    ADD CONSTRAINT booking_expert_invitations_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES public.users(user_id) ON DELETE SET NULL;

-- FK CONSTRAINT booking_expert_onboarding_workflows booking_expert_onboarding_workflows_application_id_fkey
ALTER TABLE ONLY public.booking_expert_onboarding_workflows
    ADD CONSTRAINT booking_expert_onboarding_workflows_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.booking_expert_applications(application_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_onboarding_workflows booking_expert_onboarding_workflows_approved_by_fkey
ALTER TABLE ONLY public.booking_expert_onboarding_workflows
    ADD CONSTRAINT booking_expert_onboarding_workflows_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(user_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_onboarding_workflows booking_expert_onboarding_workflows_expert_id_fkey
ALTER TABLE ONLY public.booking_expert_onboarding_workflows
    ADD CONSTRAINT booking_expert_onboarding_workflows_expert_id_fkey FOREIGN KEY (expert_id) REFERENCES public.booking_experts(expert_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_onboarding_workflows booking_expert_onboarding_workflows_user_id_fkey
ALTER TABLE ONLY public.booking_expert_onboarding_workflows
    ADD CONSTRAINT booking_expert_onboarding_workflows_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_passkeys booking_expert_passkeys_expert_id_fkey
ALTER TABLE ONLY public.booking_expert_passkeys
    ADD CONSTRAINT booking_expert_passkeys_expert_id_fkey FOREIGN KEY (expert_id) REFERENCES public.booking_experts(expert_id) ON DELETE CASCADE;

-- FK CONSTRAINT booking_expert_profile_reviews booking_expert_profile_reviews_profile_id_revision_id_fkey
ALTER TABLE ONLY public.booking_expert_profile_reviews
    ADD CONSTRAINT booking_expert_profile_reviews_profile_id_revision_id_fkey FOREIGN KEY (profile_id, revision_id) REFERENCES public.booking_expert_profile_revisions(profile_id, revision_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_profile_reviews booking_expert_profile_reviews_reviewer_user_id_fkey
ALTER TABLE ONLY public.booking_expert_profile_reviews
    ADD CONSTRAINT booking_expert_profile_reviews_reviewer_user_id_fkey FOREIGN KEY (reviewer_user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_profile_revisions booking_expert_profile_revisi_source_application_revision__fkey
ALTER TABLE ONLY public.booking_expert_profile_revisions
    ADD CONSTRAINT booking_expert_profile_revisi_source_application_revision__fkey FOREIGN KEY (source_application_revision_id) REFERENCES public.booking_expert_application_revisions(revision_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_profile_revisions booking_expert_profile_revisions_profile_id_fkey
ALTER TABLE ONLY public.booking_expert_profile_revisions
    ADD CONSTRAINT booking_expert_profile_revisions_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.booking_expert_profiles(profile_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_profile_voters booking_expert_profile_voters_admin_id_fkey
ALTER TABLE ONLY public.booking_expert_profile_voters
    ADD CONSTRAINT booking_expert_profile_voters_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_profile_voters booking_expert_profile_voters_round_id_fkey
ALTER TABLE ONLY public.booking_expert_profile_voters
    ADD CONSTRAINT booking_expert_profile_voters_round_id_fkey FOREIGN KEY (round_id) REFERENCES public.booking_expert_profile_voting_rounds(round_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_profile_votes booking_expert_profile_votes_round_id_admin_id_fkey
ALTER TABLE ONLY public.booking_expert_profile_votes
    ADD CONSTRAINT booking_expert_profile_votes_round_id_admin_id_fkey FOREIGN KEY (round_id, admin_id) REFERENCES public.booking_expert_profile_voters(round_id, admin_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_profile_votes booking_expert_profile_votes_round_id_revision_hash_fkey
ALTER TABLE ONLY public.booking_expert_profile_votes
    ADD CONSTRAINT booking_expert_profile_votes_round_id_revision_hash_fkey FOREIGN KEY (round_id, revision_hash) REFERENCES public.booking_expert_profile_voting_rounds(round_id, revision_hash) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_profile_voting_rounds booking_expert_profile_voting_round_profile_id_revision_id_fkey
ALTER TABLE ONLY public.booking_expert_profile_voting_rounds
    ADD CONSTRAINT booking_expert_profile_voting_round_profile_id_revision_id_fkey FOREIGN KEY (profile_id, revision_id) REFERENCES public.booking_expert_profile_revisions(profile_id, revision_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_profile_voting_rounds booking_expert_profile_voting_rounds_final_review_id_fkey
ALTER TABLE ONLY public.booking_expert_profile_voting_rounds
    ADD CONSTRAINT booking_expert_profile_voting_rounds_final_review_id_fkey FOREIGN KEY (final_review_id) REFERENCES public.booking_expert_profile_reviews(review_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_profile_voting_rounds booking_expert_profile_voting_rounds_opened_by_fkey
ALTER TABLE ONLY public.booking_expert_profile_voting_rounds
    ADD CONSTRAINT booking_expert_profile_voting_rounds_opened_by_fkey FOREIGN KEY (opened_by) REFERENCES public.users(user_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_profiles booking_expert_profiles_expert_id_fkey
ALTER TABLE ONLY public.booking_expert_profiles
    ADD CONSTRAINT booking_expert_profiles_expert_id_fkey FOREIGN KEY (expert_id) REFERENCES public.booking_experts(expert_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_profiles booking_expert_profiles_source_application_id_fkey
ALTER TABLE ONLY public.booking_expert_profiles
    ADD CONSTRAINT booking_expert_profiles_source_application_id_fkey FOREIGN KEY (source_application_id) REFERENCES public.booking_expert_applications(application_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_qualifications booking_expert_qualifications_revision_id_fkey
ALTER TABLE ONLY public.booking_expert_qualifications
    ADD CONSTRAINT booking_expert_qualifications_revision_id_fkey FOREIGN KEY (revision_id) REFERENCES public.booking_expert_profile_revisions(revision_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_qualifications booking_expert_qualifications_source_qualification_id_fkey
ALTER TABLE ONLY public.booking_expert_qualifications
    ADD CONSTRAINT booking_expert_qualifications_source_qualification_id_fkey FOREIGN KEY (source_qualification_id) REFERENCES public.booking_expert_application_qualifications(qualification_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_refresh_tokens booking_expert_refresh_tokens_session_id_fkey
ALTER TABLE ONLY public.booking_expert_refresh_tokens
    ADD CONSTRAINT booking_expert_refresh_tokens_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.booking_expert_auth_sessions(session_id) ON DELETE CASCADE;

-- FK CONSTRAINT booking_expert_security_events booking_expert_security_events_expert_id_fkey
ALTER TABLE ONLY public.booking_expert_security_events
    ADD CONSTRAINT booking_expert_security_events_expert_id_fkey FOREIGN KEY (expert_id) REFERENCES public.booking_experts(expert_id) ON DELETE CASCADE;

-- FK CONSTRAINT booking_expert_settlements booking_expert_settlements_approved_by_fkey
ALTER TABLE ONLY public.booking_expert_settlements
    ADD CONSTRAINT booking_expert_settlements_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(user_id) ON DELETE SET NULL;

-- FK CONSTRAINT booking_expert_settlements booking_expert_settlements_booking_id_fkey
ALTER TABLE ONLY public.booking_expert_settlements
    ADD CONSTRAINT booking_expert_settlements_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(booking_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_unavailability booking_expert_unavailability_expert_id_fkey
ALTER TABLE ONLY public.booking_expert_unavailability
    ADD CONSTRAINT booking_expert_unavailability_expert_id_fkey FOREIGN KEY (expert_id) REFERENCES public.booking_experts(expert_id) ON DELETE CASCADE;

-- FK CONSTRAINT booking_experts booking_experts_restriction_proposal_id_fkey
ALTER TABLE ONLY public.booking_experts
    ADD CONSTRAINT booking_experts_restriction_proposal_id_fkey FOREIGN KEY (restriction_proposal_id) REFERENCES public.admin_moderation_proposals(proposal_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_experts booking_experts_user_id_fkey
ALTER TABLE ONLY public.booking_experts
    ADD CONSTRAINT booking_experts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_payments booking_payments_booking_id_fkey
ALTER TABLE ONLY public.booking_payments
    ADD CONSTRAINT booking_payments_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(booking_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_payments booking_payments_verified_by_fkey
ALTER TABLE ONLY public.booking_payments
    ADD CONSTRAINT booking_payments_verified_by_fkey FOREIGN KEY (verified_by) REFERENCES public.users(user_id) ON DELETE SET NULL;

-- FK CONSTRAINT booking_policy_acceptances booking_policy_acceptances_booking_id_fkey
ALTER TABLE ONLY public.booking_policy_acceptances
    ADD CONSTRAINT booking_policy_acceptances_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(booking_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_policy_acceptances booking_policy_acceptances_user_id_fkey
ALTER TABLE ONLY public.booking_policy_acceptances
    ADD CONSTRAINT booking_policy_acceptances_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_quotations booking_quotations_booking_id_fkey
ALTER TABLE ONLY public.booking_quotations
    ADD CONSTRAINT booking_quotations_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(booking_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_quotations booking_quotations_created_by_fkey
ALTER TABLE ONLY public.booking_quotations
    ADD CONSTRAINT booking_quotations_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(user_id) ON DELETE SET NULL;

-- FK CONSTRAINT booking_refunds booking_refunds_cancellation_id_fkey
ALTER TABLE ONLY public.booking_refunds
    ADD CONSTRAINT booking_refunds_cancellation_id_fkey FOREIGN KEY (cancellation_id) REFERENCES public.booking_cancellations(cancellation_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_refunds booking_refunds_payment_id_fkey
ALTER TABLE ONLY public.booking_refunds
    ADD CONSTRAINT booking_refunds_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.booking_payments(payment_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_refunds booking_refunds_processed_by_fkey
ALTER TABLE ONLY public.booking_refunds
    ADD CONSTRAINT booking_refunds_processed_by_fkey FOREIGN KEY (processed_by) REFERENCES public.users(user_id) ON DELETE SET NULL;

-- FK CONSTRAINT booking_requests booking_requests_client_user_id_fkey
ALTER TABLE ONLY public.booking_requests
    ADD CONSTRAINT booking_requests_client_user_id_fkey FOREIGN KEY (client_user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_requests booking_requests_expert_id_fkey
ALTER TABLE ONLY public.booking_requests
    ADD CONSTRAINT booking_requests_expert_id_fkey FOREIGN KEY (expert_id) REFERENCES public.booking_experts(expert_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_reschedule_requests booking_reschedule_requests_booking_id_fkey
ALTER TABLE ONLY public.booking_reschedule_requests
    ADD CONSTRAINT booking_reschedule_requests_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(booking_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_reschedule_requests booking_reschedule_requests_requested_by_fkey
ALTER TABLE ONLY public.booking_reschedule_requests
    ADD CONSTRAINT booking_reschedule_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(user_id) ON DELETE SET NULL;

-- FK CONSTRAINT booking_reschedule_requests booking_reschedule_requests_resolved_by_fkey
ALTER TABLE ONLY public.booking_reschedule_requests
    ADD CONSTRAINT booking_reschedule_requests_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(user_id) ON DELETE SET NULL;

-- FK CONSTRAINT booking_status_events booking_status_events_actor_user_id_fkey
ALTER TABLE ONLY public.booking_status_events
    ADD CONSTRAINT booking_status_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(user_id) ON DELETE SET NULL;

-- FK CONSTRAINT booking_status_events booking_status_events_booking_id_fkey
ALTER TABLE ONLY public.booking_status_events
    ADD CONSTRAINT booking_status_events_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(booking_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_access_grants fk_access_grant_approval
ALTER TABLE ONLY public.booking_expert_access_grants
    ADD CONSTRAINT fk_access_grant_approval FOREIGN KEY (application_id, revision_id, approval_review_id) REFERENCES public.booking_expert_application_reviews(application_id, revision_id, review_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_access_grants fk_access_grant_expert
ALTER TABLE ONLY public.booking_expert_access_grants
    ADD CONSTRAINT fk_access_grant_expert FOREIGN KEY (consumed_expert_id) REFERENCES public.booking_experts(expert_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_documents fk_application_document_revision
ALTER TABLE ONLY public.booking_expert_application_documents
    ADD CONSTRAINT fk_application_document_revision FOREIGN KEY (revision_id) REFERENCES public.booking_expert_application_revisions(revision_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_events fk_application_event
ALTER TABLE ONLY public.booking_expert_application_events
    ADD CONSTRAINT fk_application_event FOREIGN KEY (application_id) REFERENCES public.booking_expert_applications(application_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_events fk_application_event_actor
ALTER TABLE ONLY public.booking_expert_application_events
    ADD CONSTRAINT fk_application_event_actor FOREIGN KEY (actor_user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_events fk_application_event_revision
ALTER TABLE ONLY public.booking_expert_application_events
    ADD CONSTRAINT fk_application_event_revision FOREIGN KEY (application_id, revision_id) REFERENCES public.booking_expert_application_revisions(application_id, revision_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_qualifications fk_application_qualification_revision
ALTER TABLE ONLY public.booking_expert_application_qualifications
    ADD CONSTRAINT fk_application_qualification_revision FOREIGN KEY (revision_id) REFERENCES public.booking_expert_application_revisions(revision_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_reviews fk_application_review_revision
ALTER TABLE ONLY public.booking_expert_application_reviews
    ADD CONSTRAINT fk_application_review_revision FOREIGN KEY (application_id, revision_id) REFERENCES public.booking_expert_application_revisions(application_id, revision_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_reviews fk_application_reviewer
ALTER TABLE ONLY public.booking_expert_application_reviews
    ADD CONSTRAINT fk_application_reviewer FOREIGN KEY (reviewer_user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_revisions fk_application_revision
ALTER TABLE ONLY public.booking_expert_application_revisions
    ADD CONSTRAINT fk_application_revision FOREIGN KEY (application_id) REFERENCES public.booking_expert_applications(application_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_votes fk_application_vote_eligible_admin
ALTER TABLE ONLY public.booking_expert_application_votes
    ADD CONSTRAINT fk_application_vote_eligible_admin FOREIGN KEY (round_id, admin_id) REFERENCES public.booking_expert_application_voters(round_id, admin_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_votes fk_application_vote_revision_hash
ALTER TABLE ONLY public.booking_expert_application_votes
    ADD CONSTRAINT fk_application_vote_revision_hash FOREIGN KEY (round_id, revision_hash) REFERENCES public.booking_expert_application_voting_rounds(round_id, revision_hash) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_voting_rounds fk_application_voting_review
ALTER TABLE ONLY public.booking_expert_application_voting_rounds
    ADD CONSTRAINT fk_application_voting_review FOREIGN KEY (application_id, revision_id, final_review_id) REFERENCES public.booking_expert_application_reviews(application_id, revision_id, review_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_voting_rounds fk_application_voting_revision
ALTER TABLE ONLY public.booking_expert_application_voting_rounds
    ADD CONSTRAINT fk_application_voting_revision FOREIGN KEY (application_id, revision_id) REFERENCES public.booking_expert_application_revisions(application_id, revision_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_auth_challenges fk_challenge_session_ownership
ALTER TABLE ONLY public.booking_expert_auth_challenges
    ADD CONSTRAINT fk_challenge_session_ownership FOREIGN KEY (session_id, expert_id) REFERENCES public.booking_expert_auth_sessions(session_id, expert_id) ON DELETE CASCADE;

-- FK CONSTRAINT booking_expert_application_documents fk_document_qualification_revision
ALTER TABLE ONLY public.booking_expert_application_documents
    ADD CONSTRAINT fk_document_qualification_revision FOREIGN KEY (revision_id, qualification_id) REFERENCES public.booking_expert_application_qualifications(revision_id, qualification_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_applications fk_expert_application_user
ALTER TABLE ONLY public.booking_expert_applications
    ADD CONSTRAINT fk_expert_application_user FOREIGN KEY (user_id) REFERENCES public.users(user_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_profiles fk_expert_published_revision
ALTER TABLE ONLY public.booking_expert_profiles
    ADD CONSTRAINT fk_expert_published_revision FOREIGN KEY (profile_id, published_revision_id) REFERENCES public.booking_expert_profile_revisions(profile_id, revision_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_information_requests fk_information_request_review
ALTER TABLE ONLY public.booking_expert_application_information_requests
    ADD CONSTRAINT fk_information_request_review FOREIGN KEY (application_id, revision_id, review_id) REFERENCES public.booking_expert_application_reviews(application_id, revision_id, review_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_application_information_requests fk_information_response_revision
ALTER TABLE ONLY public.booking_expert_application_information_requests
    ADD CONSTRAINT fk_information_response_revision FOREIGN KEY (application_id, response_revision_id) REFERENCES public.booking_expert_application_revisions(application_id, revision_id) ON DELETE RESTRICT;

-- FK CONSTRAINT booking_expert_auth_sessions fk_session_passkey_ownership
ALTER TABLE ONLY public.booking_expert_auth_sessions
    ADD CONSTRAINT fk_session_passkey_ownership FOREIGN KEY (passkey_id, expert_id) REFERENCES public.booking_expert_passkeys(passkey_id, expert_id);

REVOKE ALL ON FUNCTION public.booking_authorize_access_grant_insert() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_block_premature_expert_listing() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_cancel_withdrawn_application_rounds() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_complete_expert_deletion(uuid, uuid, uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_enforce_application_document_limit() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_expire_expert_access_grants(uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_get_application_voting_outcome(uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_get_expert_deletion_blockers(uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_get_profile_voting_outcome(uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_has_initialized_expert_profile(uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_has_majority_profile_approval(uuid, uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_has_valid_expert_authorization(uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_invalidate_evidence_declaration() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_issue_expert_access_grant(uuid, text, integer) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_prevent_history_mutation() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_prevent_revoked_expert_reactivation() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_protect_access_grant() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_protect_admin_identity() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_protect_application_voting_round() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_protect_deletion_request() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_protect_profile_evidence() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_protect_profile_revision_identity() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_protect_profile_voting_round() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_protect_revision_evidence() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_protect_submitted_revision() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_protect_user_privilege_assignment() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_provision_expert(uuid) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_require_active_booking_expert() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_require_application_decision() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_require_consumed_provisioning_grant() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_require_expert_provisioning_grant() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_require_invitation_authorization() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_require_majority_access_grant() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_require_majority_profile_publication() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_require_majority_review() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_require_onboarding_authorization() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_require_pending_voting_outcome() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_require_profile_majority_review() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_require_profile_review_completion() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_require_profile_vote_finalization() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_require_vote_finalization() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_revoke_expert_access_grant(uuid, text) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_set_application_updated_at() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_unlist_expert_on_user_change() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_unlist_ineligible_expert() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_unlist_on_profile_change() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_access_grant_transition() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_application_review() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_application_vote() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_application_voter() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_consumed_grant_completion() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_expert_provisioning_completion() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_information_request() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_profile_ownership() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_profile_publication() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_profile_review() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_profile_submission() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_profile_vote() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_profile_voter() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_profile_voter_snapshot() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_review_completion() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_revision_documents() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_round_finalization() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.booking_validate_voter_snapshot() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.invalidate_expert_security_challenges() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.invalidate_expert_sessions() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.invalidate_revoked_passkey_sessions() FROM PUBLIC;

REVOKE ALL ON FUNCTION public.manage_email_identity_version() FROM PUBLIC;

DO $$ BEGIN IF (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE 'booking_%' AND table_type='BASE TABLE') <> 40 THEN RAISE EXCEPTION 'Unexpected booking table count'; END IF; END $$;
