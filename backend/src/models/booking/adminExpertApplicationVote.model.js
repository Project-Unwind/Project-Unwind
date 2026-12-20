import pool from "../../config/database.js";


function requireTransaction(db) {
    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required"
        );
    }
}


export async function lockVotingRound({
    applicationId,
    roundId
}, db) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT
            round_id,
            application_id,
            revision_id,
            round_number,
            status,
            admin_count_snapshot,
            required_approvals,
            revision_hash,
            final_review_id
        FROM public.booking_expert_application_voting_rounds
        WHERE application_id = $1
          AND round_id = $2
        FOR UPDATE
        `,
        [applicationId, roundId]
    );

    return rows[0] ?? null;
}


export async function validateVotingAdminSession({
    adminId,
    adminSessionId
}, db) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT admin_access_session_id
        FROM public.admin_access_sessions
        WHERE admin_access_session_id = $1
          AND admin_id = $2
          AND revoked_at IS NULL
          AND expires_at > clock_timestamp()
        FOR SHARE
        `,
        [adminSessionId, adminId]
    );

    return rows[0] ?? null;
}


export async function findEligibleVoter({
    roundId,
    adminId
}, db) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT v.admin_id
        FROM public.booking_expert_application_voters v
        JOIN public.users u
          ON u.user_id = v.admin_id
        WHERE v.round_id = $1
          AND v.admin_id = $2
          AND u.role = 'admin'
          AND u.account_status = 'active'
          AND u.email_verified = TRUE
        FOR SHARE OF u
        `,
        [roundId, adminId]
    );

    return rows[0] ?? null;
}


export async function findExistingApplicationVote({
    roundId,
    adminId
}, db) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT vote_id, decision, signed_at
        FROM public.booking_expert_application_votes
        WHERE round_id = $1
          AND admin_id = $2
        `,
        [roundId, adminId]
    );

    return rows[0] ?? null;
}


export async function insertApplicationVote({
    roundId,
    adminId,
    adminSessionId,
    revisionHash,
    input
}, db) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        INSERT INTO
            public.booking_expert_application_votes (
                round_id,
                admin_id,
                admin_session_id,
                revision_hash,
                decision,
                identity_verified,
                qualifications_verified,
                credentials_verified,
                experience_verified,
                verification_details,
                internal_notes,
                applicant_feedback
            )
        VALUES (
            $1, $2, $3, $4,
            $5, $6, $7, $8,
            $9, $10::JSONB, $11, $12
        )
        RETURNING
            vote_id,
            round_id,
            admin_id,
            decision,
            signed_at
        `,
        [
            roundId,
            adminId,
            adminSessionId,
            revisionHash,
            input.decision,
            input.identityVerified,
            input.qualificationsVerified,
            input.credentialsVerified,
            input.experienceVerified,
            JSON.stringify(input.verificationDetails),
            input.internalNotes ?? null,
            input.applicantFeedback ?? null
        ]
    );

    return rows[0];
}


export async function getPersistedVotingOutcome(
    roundId,
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT
            public.booking_get_application_voting_outcome(
                $1::UUID
            ) AS outcome
        `,
        [roundId]
    );

    return rows[0].outcome;
}


export async function getApplicationVoteCounts(
    roundId,
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT
            COUNT(*) FILTER (
                WHERE decision = 'approve'
            )::INTEGER AS approvals,

            COUNT(*) FILTER (
                WHERE decision = 'reject'
            )::INTEGER AS rejections,

            COUNT(*) FILTER (
                WHERE decision = 'information_requested'
            )::INTEGER AS information_requests,

            COUNT(*)::INTEGER AS total_votes

        FROM public.booking_expert_application_votes
        WHERE round_id = $1
        `,
        [roundId]
    );

    return rows[0];
}


export async function listMajorityVotes({
    roundId,
    decision
}, db) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT
            vote_id,
            admin_id,
            decision,
            identity_verified,
            qualifications_verified,
            credentials_verified,
            experience_verified,
            verification_details,
            internal_notes,
            applicant_feedback,
            signed_at
        FROM public.booking_expert_application_votes
        WHERE round_id = $1
          AND decision = $2
        ORDER BY signed_at, vote_id
        `,
        [roundId, decision]
    );

    return rows;
}


export async function createFinalApplicationReview({
    applicationId,
    revisionId,
    reviewerId,
    decision,
    verification,
    verificationDetails,
    applicantFeedback
}, db) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        INSERT INTO
            public.booking_expert_application_reviews (
                application_id,
                revision_id,
                reviewer_user_id,
                decision,
                identity_verified,
                qualifications_verified,
                credentials_verified,
                experience_verified,
                verification_details,
                applicant_feedback
            )
        VALUES (
            $1, $2, $3, $4,
            $5, $6, $7, $8,
            $9::JSONB, $10
        )
        RETURNING
            review_id,
            application_id,
            revision_id,
            decision,
            created_at
        `,
        [
            applicationId,
            revisionId,
            reviewerId,
            decision,
            verification.identityVerified,
            verification.qualificationsVerified,
            verification.credentialsVerified,
            verification.experienceVerified,
            JSON.stringify(verificationDetails),
            applicantFeedback
        ]
    );

    return rows[0];
}


export async function resolvePreviousInformationRequests(
    applicationId,
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        UPDATE
            public.booking_expert_application_information_requests
        SET
            status = 'resolved',
            resolved_at = clock_timestamp()
        WHERE application_id = $1
          AND status = 'responded'
        RETURNING request_id
        `,
        [applicationId]
    );

    return rows;
}


export async function createApplicationInformationRequest({
    applicationId,
    revisionId,
    reviewId,
    message
}, db) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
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
            $1, $2, $3,
            'clarification',
            $4,
            '[]'::JSONB,
            'open'
        )
        RETURNING
            request_id,
            request_message,
            status,
            created_at
        `,
        [
            applicationId,
            revisionId,
            reviewId,
            message
        ]
    );

    return rows[0];
}


export async function finalizeApplicationVotingRound({
    roundId,
    status,
    reviewId = null
}, db) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        UPDATE
            public.booking_expert_application_voting_rounds
        SET
            status = $2,
            final_review_id = $3,
            finalized_at = clock_timestamp()
        WHERE round_id = $1
          AND status = 'pending'
        RETURNING
            round_id,
            status,
            final_review_id,
            finalized_at
        `,
        [roundId, status, reviewId]
    );

    return rows[0] ?? null;
}


export async function applyFinalApplicationDecision({
    applicationId,
    decision
}, db) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        UPDATE public.booking_expert_applications
        SET
            status = $2::varchar,

            reviewed_at = clock_timestamp(),

            approved_at = CASE
                WHEN $2::varchar = 'approved'
                THEN clock_timestamp()
                ELSE approved_at
            END,

            rejected_at = CASE
                WHEN $2::varchar = 'rejected'
                THEN clock_timestamp()
                ELSE rejected_at
            END

        WHERE application_id = $1
          AND status = 'under_review'

        RETURNING
            application_id,
            user_id,
            status,
            reviewed_at,
            approved_at,
            rejected_at
        `,
        [applicationId, decision]
    );

    return rows[0] ?? null;
}