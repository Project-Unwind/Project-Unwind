BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';


-- ============================================
-- 1. TEMPORARY TEST INFRASTRUCTURE
-- ============================================

CREATE TEMP TABLE m5_test_results (
    test_number INTEGER GENERATED ALWAYS AS IDENTITY,
    test_name TEXT NOT NULL,
    passed BOOLEAN NOT NULL,
    details TEXT
) ON COMMIT DROP;


CREATE TEMP TABLE m5_test_admins (
    admin_number INTEGER PRIMARY KEY,
    admin_id UUID NOT NULL,
    session_id UUID NOT NULL
) ON COMMIT DROP;


CREATE FUNCTION pg_temp.assert_test(
    p_name TEXT,
    p_condition BOOLEAN
)
RETURNS VOID
LANGUAGE plpgsql
AS $assert_test$
BEGIN

    INSERT INTO m5_test_results (
        test_name,
        passed,
        details
    )
    VALUES (
        p_name,
        COALESCE(p_condition, FALSE),
        CASE
            WHEN p_condition IS TRUE THEN 'PASS'
            ELSE 'Assertion failed'
        END
    );

END;
$assert_test$;


CREATE FUNCTION pg_temp.expect_error(
    p_name TEXT,
    p_sql TEXT,
    p_expected_state TEXT
)
RETURNS VOID
LANGUAGE plpgsql
AS $expect_error$
DECLARE
    v_state TEXT;
    v_message TEXT;
BEGIN

    BEGIN

        EXECUTE p_sql;

        -- Roll back unexpectedly successful operations
        -- to prevent contamination of later tests.

        RAISE EXCEPTION 'Unexpected success'
            USING ERRCODE = 'ZX001';

    EXCEPTION WHEN OTHERS THEN

        GET STACKED DIAGNOSTICS
            v_state = RETURNED_SQLSTATE,
            v_message = MESSAGE_TEXT;

        INSERT INTO m5_test_results (
            test_name,
            passed,
            details
        )
        VALUES (
            p_name,
            v_state = p_expected_state,
            v_state || ': ' || v_message
        );

    END;

END;
$expect_error$;


-- ============================================
-- 2. SYNTHETIC ADMINISTRATORS
-- ============================================



-- Temporarily isolate the existing electorate.
-- All changes remain inside this transaction.

UPDATE public.users
SET account_status = 'disabled'
WHERE role = 'admin'
  AND account_status = 'active'
  AND email_verified = TRUE;


DO $create_admins$
DECLARE
    v_admin UUID;
    v_session UUID;
    v_suffix TEXT;
BEGIN

    FOR i IN 1..5 LOOP

        v_suffix :=
            replace(gen_random_uuid()::TEXT, '-', '');

        INSERT INTO public.users (
            email,
            username,
            role,
            account_status,
            email_verified
        )
        VALUES (
            'm5test_' || v_suffix || '@example.invalid',
            'm5_' || left(v_suffix, 16),
            'admin',
            'active',
            TRUE
        )
        RETURNING user_id INTO v_admin;


        INSERT INTO public.admin_access_sessions (
            admin_id,
            session_token_hash,
            expires_at
        )
        VALUES (
            v_admin,
            v_suffix || v_suffix,
            clock_timestamp() + INTERVAL '1 hour'
        )
        RETURNING admin_access_session_id
        INTO v_session;


        INSERT INTO m5_test_admins (
            admin_number,
            admin_id,
            session_id
        )
        VALUES (
            i,
            v_admin,
            v_session
        );

    END LOOP;

END;
$create_admins$;


-- ============================================
-- 3. APPLICATION FIXTURE GENERATOR
-- ============================================

CREATE FUNCTION pg_temp.create_application()
RETURNS UUID
LANGUAGE plpgsql
AS $create_application$
DECLARE
    v_user UUID;
    v_application UUID;
    v_revision UUID;
    v_suffix TEXT;
    v_email TEXT;
    v_version BIGINT;
BEGIN

    v_suffix :=
        replace(gen_random_uuid()::TEXT, '-', '');

    v_email :=
        'm5app_' || v_suffix || '@example.invalid';


    INSERT INTO public.users (
        email,
        username,
        role,
        account_status,
        email_verified
    )
    VALUES (
        v_email,
        'm5_' || left(v_suffix, 16),
        'user',
        'active',
        TRUE
    )
    RETURNING
        user_id,
        email_identity_version
    INTO
        v_user,
        v_version;


    INSERT INTO public.booking_expert_applications (
        user_id,
        status
    )
    VALUES (
        v_user,
        'draft'
    )
    RETURNING application_id
    INTO v_application;


    INSERT INTO
        public.booking_expert_application_revisions (
            application_id,
            revision_number,
            full_name,
            contact_email,
            professional_category,
            professional_title,
            email_identity_version,
            declaration_accepted,
            declaration_version,
            declaration_accepted_at
        )
    VALUES (
        v_application,
        1,
        'Synthetic Test Applicant',
        v_email,
        'wellness_coach',
        'Test Wellness Coach',
        v_version,
        TRUE,
        '1.0',
        clock_timestamp()
    )
    RETURNING revision_id
    INTO v_revision;


    UPDATE public.booking_expert_application_revisions
    SET submitted_at = clock_timestamp()
    WHERE revision_id = v_revision;


    UPDATE public.booking_expert_applications
    SET
        status = 'submitted',
        submitted_at = clock_timestamp()
    WHERE application_id = v_application;


    RETURN v_application;

END;
$create_application$;


-- ============================================
-- 4. VOTING ROUND GENERATOR
-- ============================================

CREATE FUNCTION pg_temp.create_round(
    p_application UUID
)
RETURNS UUID
LANGUAGE plpgsql
AS $create_round$
DECLARE
    v_round UUID;
    v_revision UUID;
    v_admin UUID;
    v_number INTEGER;
BEGIN

    SELECT revision_id
    INTO v_revision
    FROM public.booking_expert_application_revisions
    WHERE application_id = p_application
    ORDER BY revision_number DESC
    LIMIT 1;


    SELECT admin_id
    INTO v_admin
    FROM m5_test_admins
    WHERE admin_number = 1;


    SELECT COALESCE(MAX(round_number), 0) + 1
    INTO v_number
    FROM public.booking_expert_application_voting_rounds
    WHERE revision_id = v_revision;


    INSERT INTO
        public.booking_expert_application_voting_rounds (
            application_id,
            revision_id,
            round_number,
            opened_by,
            admin_count_snapshot,
            revision_hash
        )
    VALUES (
        p_application,
        v_revision,
        v_number,
        v_admin,
        5,
        repeat('a', 64)
    )
    RETURNING round_id
    INTO v_round;


    INSERT INTO public.booking_expert_application_voters (
        round_id,
        admin_id
    )
    SELECT
        v_round,
        admin_id
    FROM m5_test_admins
    ORDER BY admin_number;


    UPDATE public.booking_expert_applications
    SET status = 'under_review'
    WHERE application_id = p_application
      AND status = 'submitted';


    RETURN v_round;

END;
$create_round$;


-- ============================================
-- 5. VOTE GENERATOR
-- ============================================

CREATE FUNCTION pg_temp.cast_vote(
    p_round UUID,
    p_admin_number INTEGER,
    p_decision TEXT,
    p_hash TEXT DEFAULT repeat('a', 64)
)
RETURNS UUID
LANGUAGE plpgsql
AS $cast_vote$
DECLARE
    v_admin UUID;
    v_session UUID;
    v_vote UUID;
BEGIN

    SELECT
        admin_id,
        session_id
    INTO
        v_admin,
        v_session
    FROM m5_test_admins
    WHERE admin_number = p_admin_number;


    INSERT INTO public.booking_expert_application_votes (
        round_id,
        admin_id,
        admin_session_id,
        revision_hash,
        decision,
        identity_verified,
        qualifications_verified,
        credentials_verified,
        experience_verified,
        applicant_feedback
    )
    VALUES (
        p_round,
        v_admin,
        v_session,
        p_hash,
        p_decision,
        TRUE,
        TRUE,
        TRUE,
        FALSE,
        CASE
            WHEN p_decision = 'approve'
            THEN NULL
            ELSE 'Synthetic verification feedback'
        END
    )
    RETURNING vote_id
    INTO v_vote;


    RETURN v_vote;

END;
$cast_vote$;


-- ============================================
-- 6. MAJORITY FINALIZATION HELPER
-- ============================================

CREATE FUNCTION pg_temp.finalize_round(
    p_round UUID,
    p_decision TEXT,
    p_admin_number INTEGER,
    p_create_request BOOLEAN DEFAULT TRUE
)
RETURNS UUID
LANGUAGE plpgsql
AS $finalize_round$
DECLARE
    v_application UUID;
    v_revision UUID;
    v_admin UUID;
    v_review UUID;
BEGIN

    SELECT
        application_id,
        revision_id
    INTO
        v_application,
        v_revision
    FROM public.booking_expert_application_voting_rounds
    WHERE round_id = p_round;


    SELECT admin_id
    INTO v_admin
    FROM m5_test_admins
    WHERE admin_number = p_admin_number;


    INSERT INTO public.booking_expert_application_reviews (
        application_id,
        revision_id,
        reviewer_user_id,
        decision,
        identity_verified,
        qualifications_verified,
        credentials_verified,
        experience_verified,
        applicant_feedback
    )
    VALUES (
        v_application,
        v_revision,
        v_admin,
        p_decision,
        TRUE,
        TRUE,
        TRUE,
        FALSE,
        CASE
            WHEN p_decision = 'approved'
            THEN NULL
            ELSE 'Synthetic majority feedback'
        END
    )
    RETURNING review_id
    INTO v_review;


    IF p_decision = 'information_requested'
       AND p_create_request THEN

        INSERT INTO
            public.booking_expert_application_information_requests (
                application_id,
                revision_id,
                review_id,
                request_type,
                request_message,
                requested_fields,
                status
            )
        VALUES (
            v_application,
            v_revision,
            v_review,
            'clarification',
            'Synthetic correction request',
            '[]'::JSONB,
            'open'
        );

    END IF;


    UPDATE public.booking_expert_application_voting_rounds
    SET
        status = p_decision,
        final_review_id = v_review,
        finalized_at = clock_timestamp()
    WHERE round_id = p_round;


    UPDATE public.booking_expert_applications
    SET
        status = p_decision,
        reviewed_at = clock_timestamp(),

        approved_at = CASE
            WHEN p_decision = 'approved'
            THEN clock_timestamp()
            ELSE approved_at
        END,

        rejected_at = CASE
            WHEN p_decision = 'rejected'
            THEN clock_timestamp()
            ELSE rejected_at
        END

    WHERE application_id = v_application;


    RETURN v_review;

END;
$finalize_round$;


-- ============================================
-- 7. DEFERRED CONSTRAINT VERIFICATION
-- ============================================

CREATE FUNCTION pg_temp.check_constraints()
RETURNS VOID
LANGUAGE plpgsql
AS $check_constraints$
BEGIN

    SET CONSTRAINTS ALL IMMEDIATE;

    SET CONSTRAINTS ALL DEFERRED;

END;
$check_constraints$;

-- ============================================
-- 8. APPROVED APPLICATION FIXTURE
-- ============================================

CREATE FUNCTION pg_temp.create_approved_application()
RETURNS UUID
LANGUAGE plpgsql
AS $$
DECLARE
    v_application UUID;
    v_round UUID;
BEGIN

    v_application :=
        pg_temp.create_application();

    v_round :=
        pg_temp.create_round(v_application);

    PERFORM pg_temp.cast_vote(
        v_round, 1, 'approve'
    );

    PERFORM pg_temp.cast_vote(
        v_round, 2, 'approve'
    );

    PERFORM pg_temp.cast_vote(
        v_round, 3, 'approve'
    );

    PERFORM pg_temp.finalize_round(
        v_round, 'approved', 3
    );

    PERFORM pg_temp.check_constraints();

    RETURN v_application;

END;
$$;

-- ============================================
-- 9. PROVISIONING SECURITY TESTS
-- ============================================

DO $execute_tests$
DECLARE
    v_application UUID;
    v_grant UUID;
    v_expert UUID;
    v_user UUID;
    v_admin UUID;
    v_version BIGINT;
BEGIN

    SELECT admin_id
    INTO v_admin
    FROM m5_test_admins
    WHERE admin_number = 1;


    -- ========================================
    -- TEST 01: UNAPPROVED APPLICATION
    -- ========================================

    v_application :=
        pg_temp.create_application();

    PERFORM pg_temp.expect_error(
        '01 - Unapproved application cannot receive grant',

        format(
            'SELECT public.booking_issue_expert_access_grant(
                %L, %L, 24
            )',
            v_application,
            'Synthetic provisioning test'
        ),

        '55000'
    );


    -- ========================================
    -- TEST 02: VALID GRANT ISSUANCE
    -- ========================================

    v_application :=
        pg_temp.create_approved_application();

    v_grant :=
        public.booking_issue_expert_access_grant(
            v_application,
            'Synthetic approved provisioning test',
            24
        );

    PERFORM pg_temp.assert_test(
        '02 - Majority-approved application receives grant',

        EXISTS (
            SELECT 1
            FROM public.booking_expert_access_grants
            WHERE grant_id = v_grant
              AND application_id = v_application
              AND status = 'issued'
              AND granted_by_db_role = session_user
        )
    );


    -- ========================================
    -- TEST 03: DUPLICATE GRANT
    -- ========================================

    PERFORM pg_temp.expect_error(
        '03 - Duplicate active grant rejected',

        format(
            'SELECT public.booking_issue_expert_access_grant(
                %L, %L, 24
            )',
            v_application,
            'Duplicate grant attempt'
        ),

        '55000'
    );


    -- ========================================
    -- TEST 04: GRANT DOES NOT CREATE EXPERT
    -- ========================================

    SELECT user_id
    INTO v_user
    FROM public.booking_expert_applications
    WHERE application_id = v_application;

    PERFORM pg_temp.assert_test(
        '04 - Issued grant does not automatically create expert',

        NOT EXISTS (
            SELECT 1
            FROM public.booking_experts
            WHERE user_id = v_user
        )
    );


    -- ========================================
    -- TEST 05: SUCCESSFUL PROVISIONING
    -- ========================================

    v_expert :=
        public.booking_provision_expert(v_grant);

    PERFORM pg_temp.check_constraints();

    PERFORM pg_temp.assert_test(
        '05 - Authorized expert provisioning succeeds',

        EXISTS (
            SELECT 1
            FROM public.booking_experts
            WHERE expert_id = v_expert
              AND user_id = v_user
              AND onboarding_status = 'invited'
              AND is_listed = FALSE
              AND expert_username IS NULL
              AND expert_password_hash IS NULL
              AND verified_email_version IS NULL
        )
    );


    -- ========================================
    -- TEST 06: GRANT CONSUMPTION
    -- ========================================

    PERFORM pg_temp.assert_test(
        '06 - Grant consumed exactly once',

        EXISTS (
            SELECT 1
            FROM public.booking_expert_access_grants
            WHERE grant_id = v_grant
              AND status = 'consumed'
              AND consumed_expert_id = v_expert
              AND consumed_at IS NOT NULL
        )
    );


    -- ========================================
    -- TEST 07: APPLICATION LIFECYCLE
    -- ========================================

    PERFORM pg_temp.assert_test(
        '07 - Application marked provisioned',

        EXISTS (
            SELECT 1
            FROM public.booking_expert_applications
            WHERE application_id = v_application
              AND status = 'provisioned'
              AND provisioned_at IS NOT NULL
        )
    );


    -- ========================================
    -- TEST 08: TIMESTAMP CONSISTENCY
    -- ========================================

    PERFORM pg_temp.assert_test(
        '08 - Provisioning timestamps remain consistent',

        EXISTS (
            SELECT 1

            FROM public.booking_expert_access_grants g

            JOIN public.booking_expert_applications a
                ON a.application_id = g.application_id

            WHERE g.grant_id = v_grant

              AND g.consumed_at = a.provisioned_at

              AND g.consumed_at >= g.issued_at

              AND g.consumed_at < g.expires_at
        )
    );


    -- ========================================
    -- TEST 09: AUTHORIZATION VALIDITY
    -- ========================================

    PERFORM pg_temp.assert_test(
        '09 - Provisioned expert authorization is valid',

        public.booking_has_valid_expert_authorization(
            v_expert
        )
    );


    -- ========================================
    -- TEST 10: GRANT REPLAY
    -- ========================================

    PERFORM pg_temp.expect_error(
        '10 - Consumed grant replay rejected',

        format(
            'SELECT public.booking_provision_expert(%L)',
            v_grant
        ),

        '55000'
    );


    -- ========================================
    -- TEST 11: REGULAR ACCOUNT PRESERVED
    -- ========================================

    PERFORM pg_temp.assert_test(
        '11 - Regular Unwind account remains unchanged',

        EXISTS (
            SELECT 1
            FROM public.users
            WHERE user_id = v_user
              AND role = 'user'
              AND account_status = 'active'
              AND email_verified = TRUE
        )
    );


    -- ========================================
    -- TEST 12: PROVISIONING AUDIT EVENT
    -- ========================================

    PERFORM pg_temp.assert_test(
        '12 - Provisioning event recorded',

        EXISTS (
            SELECT 1
            FROM public.booking_expert_application_events
            WHERE application_id = v_application
              AND event_type = 'access_provisioned'
              AND previous_status = 'approved'
              AND next_status = 'provisioned'
              AND metadata ->> 'grant_id' = v_grant::TEXT
              AND metadata ->> 'expert_id' = v_expert::TEXT
        )
    );


    -- ========================================
    -- TEST 13: VALID INVITATION
    -- ========================================

    SELECT email_identity_version
    INTO v_version
    FROM public.users
    WHERE user_id = v_user;

    INSERT INTO public.booking_expert_invitations (
        expert_id,
        invited_by,
        otp_hash,
        email_identity_version,
        expires_at,
        max_attempts
    )
    VALUES (
        v_expert,
        v_admin,
        repeat('a', 64),
        v_version,
        clock_timestamp() + INTERVAL '10 minutes',
        5
    );

    PERFORM pg_temp.assert_test(
        '13 - Authorized expert can receive invitation',

        EXISTS (
            SELECT 1
            FROM public.booking_expert_invitations
            WHERE expert_id = v_expert
              AND status = 'pending'
        )
    );


    -- ========================================
    -- TEST 14: DIRECT ACTIVATION BYPASS
    -- ========================================

    PERFORM pg_temp.expect_error(
        '14 - Direct activation without OTP rejected',

        format(
            'UPDATE public.booking_experts
             SET onboarding_status = ''active'',
                 expert_username = %L,
                 expert_password_hash = %L,
                 verified_email_version = %L
             WHERE expert_id = %L',

            'm5_' || left(
                replace(gen_random_uuid()::TEXT, '-', ''),
                16
            ),

            repeat('a', 60),

            v_version,

            v_expert
        ),

        '55000'
    );


    -- ========================================
    -- TEST 15: CHANGED EMAIL AUTHORIZATION
    -- ========================================

    UPDATE public.users
    SET email =
        'changed_' ||
        replace(gen_random_uuid()::TEXT, '-', '') ||
        '@example.invalid'
    WHERE user_id = v_user;

    PERFORM pg_temp.assert_test(
        '15 - Changed email invalidates authorization',

        NOT public.booking_has_valid_expert_authorization(
            v_expert
        )
    );


    -- ========================================
    -- TEST 16: UNAUTHORIZED INVITATION
    -- ========================================

    SELECT email_identity_version
    INTO v_version
    FROM public.users
    WHERE user_id = v_user;

    PERFORM pg_temp.expect_error(
        '16 - Invitation after identity change rejected',

        format(
            'INSERT INTO public.booking_expert_invitations (
                expert_id,
                invited_by,
                otp_hash,
                email_identity_version,
                expires_at,
                max_attempts
             )
             VALUES (
                %L, %L, %L, %L,
                clock_timestamp() + INTERVAL ''10 minutes'',
                5
             )',

            v_expert,
            v_admin,
                     repeat('b', 64),
            v_version
        ),

        '42501'
    );


    -- ========================================
    -- TEST 17: REVOKED GRANT
    -- ========================================

    v_application :=
        pg_temp.create_approved_application();

    v_grant :=
        public.booking_issue_expert_access_grant(
            v_application,
            'Synthetic revocation test',
            24
        );

    PERFORM public.booking_revoke_expert_access_grant(
        v_grant,
        'Synthetic grant revocation'
    );

    PERFORM pg_temp.expect_error(
        '17 - Revoked grant cannot be consumed',

        format(
            'SELECT public.booking_provision_expert(%L)',
            v_grant
        ),

        '55000'
    );


    -- ========================================
    -- TEST 18: IDENTITY CHANGE BEFORE PROVISIONING
    -- ========================================

    v_application :=
        pg_temp.create_approved_application();

    v_grant :=
        public.booking_issue_expert_access_grant(
            v_application,
            'Synthetic identity binding test',
            24
        );

    SELECT user_id
    INTO v_user
    FROM public.booking_expert_applications
    WHERE application_id = v_application;

    UPDATE public.users
    SET email =
        'changed_' ||
        replace(gen_random_uuid()::TEXT, '-', '') ||
        '@example.invalid'
    WHERE user_id = v_user;

    PERFORM pg_temp.expect_error(
        '18 - Stale email identity blocks provisioning',

        format(
            'SELECT public.booking_provision_expert(%L)',
            v_grant
        ),

        '55000'
    );


    -- ========================================
    -- TEST 19: FAILED PROVISIONING ATOMICITY
    -- ========================================

    PERFORM pg_temp.assert_test(
        '19 - Failed provisioning leaves no partial expert',

        NOT EXISTS (
            SELECT 1
            FROM public.booking_experts
            WHERE user_id = v_user
        )

        AND EXISTS (
            SELECT 1
            FROM public.booking_expert_access_grants
            WHERE grant_id = v_grant
              AND status = 'issued'
              AND consumed_expert_id IS NULL
        )

        AND EXISTS (
            SELECT 1
            FROM public.booking_expert_applications
            WHERE application_id = v_application
              AND status = 'approved'
        )
    );


    -- ========================================
    -- TEST 20: DIRECT EXPERT CREATION
    -- ========================================

    v_application :=
        pg_temp.create_application();

    SELECT user_id
    INTO v_user
    FROM public.booking_expert_applications
    WHERE application_id = v_application;

    PERFORM pg_temp.expect_error(
        '20 - Direct expert creation without grant blocked',

        format(
            'INSERT INTO public.booking_experts (
                user_id,
                display_name,
                onboarding_status,
                is_listed
             )
             VALUES (
                %L,
                        ''Unauthorized Synthetic Expert'',
                ''invited'',
                FALSE
             )',
            v_user
        ),

        '55000'
    );


    -- ========================================
    -- TEST 21: FINAL CONSISTENCY
    -- ========================================

    PERFORM pg_temp.check_constraints();

    PERFORM pg_temp.assert_test(
        '21 - Every consumed grant has provisioned expert',

        NOT EXISTS (
            SELECT 1

            FROM public.booking_expert_access_grants g

            WHERE g.status = 'consumed'

              AND NOT EXISTS (
                  SELECT 1

                  FROM public.booking_experts e

                  JOIN public.booking_expert_applications a
                      ON a.user_id = e.user_id

                  WHERE e.expert_id = g.consumed_expert_id

                    AND a.application_id = g.application_id

                    AND a.status = 'provisioned'
              )
        )
    );

END;
$execute_tests$;

-- ============================================
-- 10. FINAL CONSTRAINT VERIFICATION
-- ============================================

SET CONSTRAINTS ALL IMMEDIATE;


-- ============================================
-- 11. CONSOLIDATED TEST RESULTS
-- ============================================

SELECT
    COUNT(*) AS total_tests,

    COUNT(*) FILTER (
        WHERE passed
    ) AS passed,

    COUNT(*) FILTER (
        WHERE NOT passed
    ) AS failed,

    ROUND(
        100.0 * COUNT(*) FILTER (WHERE passed)
        / NULLIF(COUNT(*), 0),
        2
    ) AS success_percentage,

    (
        COUNT(*) = 21
        AND COUNT(*) FILTER (WHERE NOT passed) = 0
    ) AS all_tests_passed,

    jsonb_agg(
        jsonb_build_object(
            'test_number', test_number,
            'test_name', test_name,
            'result',
                CASE
                    WHEN passed THEN 'PASS'
                    ELSE 'FAIL'
                END,
            'details', details
        )
        ORDER BY test_number
    ) AS individual_results

FROM m5_test_results;


-- ============================================
-- 12. MANDATORY ROLLBACK
-- ============================================

ROLLBACK;


-- ============================================
-- 13. POST-ROLLBACK VERIFICATION
-- ============================================

SELECT

    (
        SELECT COUNT(*)
        FROM public.booking_expert_access_grants
    ) AS remaining_grants,

    (
        SELECT COUNT(*)
        FROM public.booking_experts
    ) AS remaining_experts,

    (
        SELECT COUNT(*)
        FROM public.users
        WHERE email LIKE 'm5test_%@example.invalid'
           OR email LIKE 'm5app_%@example.invalid'
           OR email LIKE 'changed_%@example.invalid'
    ) AS remaining_test_users,

    (
        SELECT COUNT(*)
        FROM public.users
        WHERE role = 'admin'
          AND account_status = 'active'
          AND email_verified = TRUE
    ) AS eligible_administrators;