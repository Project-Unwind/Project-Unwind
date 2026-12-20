import pool from "../../config/database.js";

const requireTransaction = (db) => {
    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required"
        );
    }
};


// ============================================
// GET DELETION BLOCKERS
// ============================================

export const getExpertDeletionBlockers = async (
    expertId,
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT public.booking_get_expert_deletion_blockers(
            $1::uuid
        ) AS blockers
        `,
        [expertId]
    );

    return rows[0].blockers;
};


// ============================================
// EXPIRE OLD DELETION REQUESTS
// ============================================

export const expireExpertDeletionRequests = async (
    expertId,
    db
) => {

    requireTransaction(db);

    const { rowCount } = await db.query(
        `
        UPDATE booking_expert_deletion_requests

        SET status = 'expired',
            updated_at = clock_timestamp()

        WHERE expert_id = $1

          AND status IN (
              'pending_verification',
              'verified',
              'blocked'
          )

          AND expires_at <= clock_timestamp()
        `,
        [expertId]
    );

    return rowCount;
};


// ============================================
// FIND ACTIVE DELETION REQUEST
// ============================================

export const findActiveExpertDeletionRequest = async (
    expertId,
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT *

        FROM booking_expert_deletion_requests

        WHERE expert_id = $1

          AND status IN (
              'pending_verification',
              'verified',
              'blocked',
              'processing'
          )

        ORDER BY requested_at DESC

        LIMIT 1

        FOR UPDATE
        `,
        [expertId]
    );

    return rows[0] || null;
};


// ============================================
// CREATE DELETION REQUEST
// ============================================

export const createExpertDeletionRequest = async (
    {
        expertId,
        reason = null
    },
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        WITH request_clock AS MATERIALIZED (
            SELECT clock_timestamp() AS issued_at
        )

        INSERT INTO booking_expert_deletion_requests (
            expert_id,
            status,
            reason,
            requested_at,
            expires_at
        )

        SELECT
            $1,
            'pending_verification',
            $2,
            issued_at,
            issued_at + INTERVAL '10 minutes'

        FROM request_clock

        RETURNING *
        `,
        [
            expertId,
            reason
        ]
    );

    return rows[0];
};


// ============================================
// LOCK OWNED DELETION REQUEST
// ============================================

export const lockExpertDeletionRequest = async (
    {
        requestId,
        expertId
    },
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT *

        FROM booking_expert_deletion_requests

        WHERE request_id = $1
          AND expert_id = $2

        FOR UPDATE
        `,
        [
            requestId,
            expertId
        ]
    );

    return rows[0] || null;
};


// ============================================
// CANCEL DELETION REQUEST
// ============================================

export const cancelExpertDeletionRequest = async (
    {
        requestId,
        expertId
    },
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        UPDATE booking_expert_deletion_requests

        SET status = 'cancelled',
            cancelled_at = clock_timestamp(),
            updated_at = clock_timestamp()

        WHERE request_id = $1
          AND expert_id = $2

          AND status IN (
              'pending_verification',
              'verified',
              'blocked'
          )

        RETURNING *
        `,
        [
            requestId,
            expertId
        ]
    );

    return rows[0] || null;
};


// ============================================
// BIND CHALLENGE TO DELETION REQUEST
// ============================================

export const bindExpertDeletionChallenge = async (
    {
        requestId,
        expertId,
        sessionId,
        challengeId
    },
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        UPDATE booking_expert_deletion_requests d

        SET verification_challenge_id = $4,
            verification_session_id = $3,
            updated_at = clock_timestamp()

        WHERE d.request_id = $1
          AND d.expert_id = $2
          AND d.status = 'pending_verification'
          AND d.expires_at > clock_timestamp()

          AND EXISTS (
              SELECT 1

              FROM booking_expert_auth_challenges c

              WHERE c.challenge_id = $4
                AND c.expert_id = $2
                AND c.session_id = $3

                AND c.challenge_type =
                    'expert_account_deletion'

                AND c.consumed_at IS NULL
                AND c.expires_at > clock_timestamp()
                AND c.created_at >= d.requested_at
          )

        RETURNING d.*
        `,
        [
            requestId,
            expertId,
            sessionId,
            challengeId
        ]
    );

    return rows[0] || null;
};


// ============================================
// MARK DELETION VERIFIED
// INTERNAL USE AFTER CRYPTOGRAPHIC VERIFICATION
// ============================================

export const markExpertDeletionVerified = async (
    {
        requestId,
        expertId,
        sessionId,
        challengeId
    },
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        UPDATE booking_expert_deletion_requests d

        SET status = 'verified',
            verified_at = clock_timestamp(),
            confirmation_accepted = TRUE,
            confirmation_accepted_at =
                clock_timestamp(),
            updated_at = clock_timestamp()

        WHERE d.request_id = $1
          AND d.expert_id = $2
          AND d.verification_session_id = $3
          AND d.verification_challenge_id = $4

          AND d.status = 'pending_verification'
          AND d.expires_at > clock_timestamp()

          AND EXISTS (
              SELECT 1

              FROM booking_expert_auth_challenges c

              JOIN booking_expert_auth_sessions s
                ON s.session_id = c.session_id
               AND s.expert_id = c.expert_id

              JOIN booking_experts e
                ON e.expert_id = c.expert_id

              JOIN users u
                ON u.user_id = e.user_id

              WHERE c.challenge_id = $4
                AND c.expert_id = $2
                AND c.session_id = $3

                AND c.challenge_type =
                    'expert_account_deletion'

                AND c.consumed_at IS NOT NULL
                AND c.consumed_at >= d.requested_at
                AND c.consumed_at < c.expires_at

                AND c.expires_at > clock_timestamp()

                AND s.revoked_at IS NULL
                AND s.expires_at > clock_timestamp()

                AND e.onboarding_status = 'active'
                AND u.account_status = 'active'
                AND u.email_verified = TRUE

                AND c.email_identity_version =
                    u.email_identity_version

                AND s.email_identity_version =
                    u.email_identity_version

                AND e.verified_email_version =
                    u.email_identity_version
          )

        RETURNING d.*
        `,
        [
            requestId,
            expertId,
            sessionId,
            challengeId
        ]
    );

    return rows[0] || null;
};
// ============================================
// COMPLETE VERIFIED EXPERT DELETION
// ============================================

export const completeVerifiedExpertDeletion = async (
    {
        expertId,
        requestId,
        sessionId
    },
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT
            public.booking_complete_expert_deletion(
                $1::uuid,
                $2::uuid,
                $3::uuid
            ) AS result
        `,
        [
            expertId,
            requestId,
            sessionId
        ]
    );

    return rows[0].result;
};