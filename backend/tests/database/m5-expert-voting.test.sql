\set ON_ERROR_STOP on
\pset pager off
\timing on

\echo '============================================'
\echo 'M5.E5 - EXPERT APPLICATION VOTING TESTS'
\echo 'DEVELOPMENT DATABASE ONLY'
\echo '============================================'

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

\echo 'Preparing synthetic administrator fixtures...'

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
-- 8. FUNCTIONAL TEST EXECUTION
-- ============================================

\echo 'Executing 28 functional voting tests...'

DO $execute_tests$
DECLARE
    v_application UUID;
    v_round UUID;
    v_vote UUID;
    v_admin UUID;
    v_user UUID;
    v_session UUID;
    v_review UUID;
BEGIN

    -- ========================================
    -- TEST 01: ELECTORATE
    -- ========================================

    PERFORM pg_temp.assert_test(
        '01 - Exactly five eligible administrators',
        (
            SELECT COUNT(*) = 5
            FROM public.users
            WHERE role = 'admin'
              AND account_status = 'active'
              AND email_verified = TRUE
        )
    );


    v_application :=
        pg_temp.create_application();

    v_round :=
        pg_temp.create_round(v_application);


    PERFORM pg_temp.check_constraints();


    -- ========================================
    -- TEST 02: VOTER SNAPSHOT
    -- ========================================

    PERFORM pg_temp.assert_test(
        '02 - Complete voter snapshot',
        (
            SELECT COUNT(*) = 5
            FROM public.booking_expert_application_voters
            WHERE round_id = v_round
        )
    );


    -- ========================================
    -- TEST 03: MAJORITY THRESHOLD
    -- ========================================

    PERFORM pg_temp.assert_test(
        '03 - Three votes required',
        (
            SELECT required_approvals = 3
            FROM public.booking_expert_application_voting_rounds
            WHERE round_id = v_round
        )
    );


    -- ========================================
    -- TEST 04: INITIAL PENDING OUTCOME
    -- ========================================

    PERFORM pg_temp.assert_test(
        '04 - Empty voting round remains pending',

        public.booking_get_application_voting_outcome(
            v_round
        ) = 'pending'
    );


    -- ========================================
    -- TEST 05: DIRECT APPROVAL BYPASS
    -- ========================================

    PERFORM pg_temp.expect_error(
        '05 - Direct application approval blocked',

        format(
            'UPDATE public.booking_expert_applications
             SET status = ''approved'',
                 reviewed_at = clock_timestamp(),
                 approved_at = clock_timestamp()
             WHERE application_id = %L',
            v_application
        ),

        '23514'
    );


    -- ========================================
    -- TEST 06: VALID ADMINISTRATOR VOTE
    -- ========================================

    v_vote := pg_temp.cast_vote(
        v_round,
        1,
        'approve'
    );


    PERFORM pg_temp.assert_test(
        '06 - Valid administrator vote',
        v_vote IS NOT NULL
    );


    -- ========================================
    -- TEST 07: DUPLICATE VOTE
    -- ========================================

    PERFORM pg_temp.expect_error(
        '07 - Duplicate vote blocked',

        format(
            'SELECT pg_temp.cast_vote(
                %L, 1, ''approve''
             )',
            v_round
        ),

        '23505'
    );


    -- ========================================
    -- TEST 08: INCORRECT REVISION HASH
    -- ========================================

    PERFORM pg_temp.expect_error(
        '08 - Incorrect revision hash blocked',

        format(
            'SELECT pg_temp.cast_vote(
                %L, 2, ''approve'', %L
             )',
            v_round,
            repeat('b', 64)
        ),

        '23514'
    );


    -- ========================================
    -- TEST 09: EXPIRED ADMIN SESSION
    -- ========================================

    SELECT session_id
    INTO v_session
    FROM m5_test_admins
    WHERE admin_number = 2;


    UPDATE public.admin_access_sessions
    SET expires_at =
        clock_timestamp() - INTERVAL '1 minute'
    WHERE admin_access_session_id = v_session;


    PERFORM pg_temp.expect_error(
        '09 - Expired administrator session blocked',

        format(
            'SELECT pg_temp.cast_vote(
                %L, 2, ''approve''
             )',
            v_round
        ),

        '42501'
    );


    UPDATE public.admin_access_sessions
    SET expires_at =
        clock_timestamp() + INTERVAL '1 hour'
    WHERE admin_access_session_id = v_session;


    -- ========================================
    -- TEST 10: REVOKED ADMIN SESSION
    -- ========================================

    UPDATE public.admin_access_sessions
    SET revoked_at = clock_timestamp()
    WHERE admin_access_session_id = v_session;


    PERFORM pg_temp.expect_error(
        '10 - Revoked administrator session blocked',

        format(
            'SELECT pg_temp.cast_vote(
                %L, 2, ''approve''
             )',
            v_round
        ),

        '42501'
    );


    UPDATE public.admin_access_sessions
    SET revoked_at = NULL
    WHERE admin_access_session_id = v_session;


    -- ========================================
    -- TEST 11: INELIGIBLE ADMINISTRATOR
    -- ========================================

    SELECT admin_id
    INTO v_admin
    FROM m5_test_admins
    WHERE admin_number = 2;


    UPDATE public.users
    SET account_status = 'disabled'
    WHERE user_id = v_admin;


    PERFORM pg_temp.expect_error(
        '11 - Ineligible administrator blocked',

        format(
            'SELECT pg_temp.cast_vote(
                %L, 2, ''approve''
             )',
            v_round
        ),

        '42501'
    );


    UPDATE public.users
    SET account_status = 'active'
    WHERE user_id = v_admin;


    -- ========================================
    -- TEST 12: SELF-REVIEW
    -- ========================================

    SELECT user_id
    INTO v_user
    FROM public.booking_expert_applications
    WHERE application_id = v_application;


    PERFORM pg_temp.expect_error(
        '12 - Applicant self-review blocked',

        format(
            'INSERT INTO public.booking_expert_application_votes (
                round_id,
                admin_id,
                revision_hash,
                decision,
                identity_verified,
                qualifications_verified,
                credentials_verified
             )
             VALUES (
                %L,
                %L,
                %L,
                ''approve'',
                TRUE,
                TRUE,
                TRUE
             )',
            v_round,
            v_user,
            repeat('a', 64)
        ),

        '42501'
    );


    -- ========================================
    -- TEST 13: VOTE MODIFICATION
    -- ========================================

    PERFORM pg_temp.expect_error(
        '13 - Historical vote modification blocked',

        format(
            'UPDATE public.booking_expert_application_votes
             SET decision = ''reject''
             WHERE vote_id = %L',
            v_vote
        ),

        '55000'
    );


    -- ========================================
    -- TEST 14: VOTE DELETION
    -- ========================================

    PERFORM pg_temp.expect_error(
        '14 - Historical vote deletion blocked',

        format(
            'DELETE FROM public.booking_expert_application_votes
             WHERE vote_id = %L',
            v_vote
        ),

        '55000'
    );


    -- ========================================
    -- TEST 15: REVIEW WITHOUT MAJORITY
    -- ========================================

    PERFORM pg_temp.expect_error(
        '15 - Review without majority blocked',

        format(
            'SELECT pg_temp.finalize_round(
                %L, ''approved'', 1
             )',
            v_round
        ),

        '23514'
    );


    -- ========================================
    -- TEST 16: TWO APPROVALS INSUFFICIENT
    -- ========================================

    PERFORM pg_temp.cast_vote(
        v_round,
        2,
        'approve'
    );


    PERFORM pg_temp.assert_test(
        '16 - Two approvals remain pending',

        public.booking_get_application_voting_outcome(
            v_round
        ) = 'pending'
    );


    -- ========================================
    -- TEST 17: MAJORITY REACHED
    -- ========================================

    PERFORM pg_temp.cast_vote(
        v_round,
        3,
        'approve'
    );


    PERFORM pg_temp.assert_test(
        '17 - Three approvals reach majority',

        public.booking_get_application_voting_outcome(
            v_round
        ) = 'approved'
    );


    -- ========================================
    -- TEST 18: VOTE AFTER DECISIVE OUTCOME
    -- ========================================

    PERFORM pg_temp.expect_error(
        '18 - Vote after decisive outcome blocked',

        format(
            'SELECT pg_temp.cast_vote(
                %L, 4, ''approve''
             )',
            v_round
        ),

        '55000'
    );


    -- ========================================
    -- TEST 19: DEFERRED FINALIZATION
    -- ========================================

    PERFORM pg_temp.expect_error(
        '19 - Unfinalized majority fails deferred constraint',

        'SELECT pg_temp.check_constraints()',

        '23514'
    );


    -- ========================================
    -- TEST 20: COMPLETE MAJORITY APPROVAL
    -- ========================================

    v_review := pg_temp.finalize_round(
        v_round,
        'approved',
        3
    );


    PERFORM pg_temp.check_constraints();


    PERFORM pg_temp.assert_test(
        '20 - Majority approval finalized successfully',

        (
            SELECT status = 'approved'
            FROM public.booking_expert_applications
            WHERE application_id = v_application
        )

        AND EXISTS (
            SELECT 1
            FROM public.booking_expert_application_voting_rounds
            WHERE round_id = v_round
              AND status = 'approved'
              AND final_review_id = v_review
        )
    );


    -- ========================================
    -- TEST 21: APPROVAL DOES NOT GRANT ACCESS
    -- ========================================

    PERFORM pg_temp.assert_test(
        '21 - Majority approval does not create expert account',

        NOT EXISTS (
            SELECT 1
            FROM public.booking_experts
            WHERE user_id = v_user
        )

        AND NOT EXISTS (
            SELECT 1
            FROM public.booking_expert_access_grants
            WHERE application_id = v_application
        )
    );


    -- ========================================
    -- TEST 22: MAJORITY REJECTION
    -- ========================================

    v_application :=
        pg_temp.create_application();

    v_round :=
        pg_temp.create_round(v_application);


    PERFORM pg_temp.cast_vote(
        v_round, 1, 'reject'
    );

    PERFORM pg_temp.cast_vote(
        v_round, 2, 'reject'
    );

    PERFORM pg_temp.cast_vote(
        v_round, 3, 'reject'
    );


    PERFORM pg_temp.finalize_round(
        v_round,
        'rejected',
        3
    );


    PERFORM pg_temp.check_constraints();


    PERFORM pg_temp.assert_test(
        '22 - Majority rejection finalized',

        (
            SELECT status = 'rejected'
            FROM public.booking_expert_applications
            WHERE application_id = v_application
        )

        AND EXISTS (
            SELECT 1
            FROM public.booking_expert_application_voting_rounds
            WHERE round_id = v_round
              AND status = 'rejected'
        )
    );


    -- ========================================
    -- TEST 23: CORRECTION WITHOUT REQUEST
    -- ========================================

    v_application :=
        pg_temp.create_application();

    v_round :=
        pg_temp.create_round(v_application);


    PERFORM pg_temp.cast_vote(
        v_round,
        1,
        'information_requested'
    );

    PERFORM pg_temp.cast_vote(
        v_round,
        2,
        'information_requested'
    );

    PERFORM pg_temp.cast_vote(
        v_round,
        3,
        'information_requested'
    );


    PERFORM pg_temp.expect_error(
        '23 - Correction decision requires information request',

        format(
            'SELECT pg_temp.finalize_round(
                %L,
                ''information_requested'',
                3,
                FALSE
             )',
            v_round
        ),

        '23514'
    );


    -- ========================================
    -- TEST 24: MAJORITY CORRECTION REQUEST
    -- ========================================

    PERFORM pg_temp.finalize_round(
        v_round,
        'information_requested',
        3
    );


    PERFORM pg_temp.check_constraints();


    PERFORM pg_temp.assert_test(
        '24 - Majority correction request finalized',

        (
            SELECT status = 'information_requested'
            FROM public.booking_expert_applications
            WHERE application_id = v_application
        )

        AND EXISTS (
            SELECT 1
            FROM public.booking_expert_application_information_requests
            WHERE application_id = v_application
              AND status = 'open'
        )
    );


    -- ========================================
    -- TEST 25: MATHEMATICAL DEADLOCK
    -- ========================================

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
        v_round, 3, 'reject'
    );

    PERFORM pg_temp.cast_vote(
        v_round, 4, 'reject'
    );

    PERFORM pg_temp.cast_vote(
        v_round, 5, 'information_requested'
    );


    PERFORM pg_temp.assert_test(
        '25 - Split electorate produces inconclusive outcome',

        public.booking_get_application_voting_outcome(
            v_round
        ) = 'inconclusive'
    );


    UPDATE public.booking_expert_application_voting_rounds
    SET
        status = 'inconclusive',
        finalized_at = clock_timestamp()
    WHERE round_id = v_round;


    PERFORM pg_temp.check_constraints();


    -- ========================================
    -- TEST 26: INCONCLUSIVE APPLICATION
    -- ========================================

    PERFORM pg_temp.assert_test(
        '26 - Inconclusive round leaves application under review',

        (
            SELECT status = 'under_review'
            FROM public.booking_expert_applications
            WHERE application_id = v_application
        )

        AND EXISTS (
            SELECT 1
            FROM public.booking_expert_application_voting_rounds
            WHERE round_id = v_round
              AND status = 'inconclusive'
              AND final_review_id IS NULL
        )
    );


    -- ========================================
    -- TEST 27: WITHDRAWAL CANCELS ROUND
    -- ========================================

    v_application :=
        pg_temp.create_application();

    v_round :=
        pg_temp.create_round(v_application);


    PERFORM pg_temp.cast_vote(
        v_round,
        1,
        'approve'
    );


    UPDATE public.booking_expert_applications
    SET
        status = 'withdrawn',
        withdrawn_at = clock_timestamp()
    WHERE application_id = v_application;


    PERFORM pg_temp.check_constraints();


    PERFORM pg_temp.assert_test(
        '27 - Withdrawal cancels pending round',

        (
            SELECT status = 'cancelled'
            FROM public.booking_expert_application_voting_rounds
            WHERE round_id = v_round
        )

        AND EXISTS (
            SELECT 1
            FROM public.booking_expert_applications
            WHERE application_id = v_application
              AND status = 'withdrawn'
        )
    );


    -- ========================================
    -- TEST 28: VOTING AFTER WITHDRAWAL
    -- ========================================

    PERFORM pg_temp.expect_error(
        '28 - Voting after withdrawal blocked',

        format(
            'SELECT pg_temp.cast_vote(
                %L, 2, ''approve''
             )',
            v_round
        ),

        '55000'
    );


END;
$execute_tests$;


-- ============================================
-- 9. FINAL CONSTRAINT VERIFICATION
-- ============================================

SET CONSTRAINTS ALL IMMEDIATE;


-- ============================================
-- 10. INDIVIDUAL TEST RESULTS
-- ============================================

\echo ''
\echo '============================================'
\echo 'INDIVIDUAL TEST RESULTS'
\echo '============================================'

SELECT
    test_number,
    test_name,

    CASE
        WHEN passed THEN 'PASS'
        ELSE 'FAIL'
    END AS result,

    details

FROM m5_test_results
ORDER BY test_number;


-- ============================================
-- 11. FAILED TESTS ONLY
-- ============================================

\echo ''
\echo '============================================'
\echo 'FAILED TESTS'
\echo '============================================'

SELECT
    test_number,
    test_name,
    details
FROM m5_test_results
WHERE passed = FALSE
ORDER BY test_number;


-- ============================================
-- 12. TEST SUMMARY
-- ============================================

\echo ''
\echo '============================================'
\echo 'M5.E5 - FINAL TEST SUMMARY'
\echo '============================================'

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
    ) AS success_percentage

FROM m5_test_results;


-- Save the overall outcome in a psql variable
-- before the temporary results table disappears.

SELECT
    (
        COUNT(*) = 28
        AND COUNT(*) FILTER (WHERE NOT passed) = 0
    ) AS all_tests_passed
FROM m5_test_results
\gset


-- ============================================
-- 13. MANDATORY ROLLBACK
-- ============================================

ROLLBACK;

\echo ''
\echo '============================================'
\echo 'TRANSACTION ROLLED BACK'
\echo '============================================'


-- ============================================
-- 14. POST-ROLLBACK VERIFICATION
-- ============================================

SELECT
    COUNT(*) FILTER (
        WHERE role = 'admin'
          AND account_status = 'active'
          AND email_verified = TRUE
    ) AS eligible_admin_count,

    COUNT(*) FILTER (
        WHERE role = 'user'
          AND account_status = 'active'
          AND email_verified = TRUE
    ) AS eligible_applicant_count,

    COUNT(*) FILTER (
        WHERE email LIKE 'm5test_%@example.invalid'
           OR email LIKE 'm5app_%@example.invalid'
    ) AS remaining_test_users

FROM public.users;


SELECT
    COUNT(*) AS booking_table_count
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_type = 'BASE TABLE'
  AND table_name LIKE 'booking_%';


-- ============================================
-- 15. FINAL EXECUTION STATUS
-- ============================================

\echo ''

\if :all_tests_passed

    \echo 'SUCCESS: All 28 functional voting tests passed.'

\else

    \echo 'FAILURE: One or more functional voting tests failed.'

\endif

\echo '============================================'
\echo 'M5.E5 TEST EXECUTION FINISHED'
\echo '============================================'