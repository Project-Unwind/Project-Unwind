
import pool from "../../config/database.js";


// ============================================
// INVITATION SELECT FIELDS
// ============================================

const INVITATION_FIELDS = `
    invitation_id,
    expert_id,
    invited_by,
    email_identity_version,
    status,
    attempt_count,
    max_attempts,
    expires_at,
    verified_at,
    created_at
`;


// ============================================
// CREATE EXPERT INVITATION
// ============================================

export const createInvitation = async (
    {
        expertId,
        invitedBy,
        otpHash,
        emailIdentityVersion,
        expiryMinutes,
        maxAttempts = 5
    },
    db
) => {
    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required"
        );
    }

    if (
        !Number.isSafeInteger(expiryMinutes) ||
        expiryMinutes <= 0
    ) {
        throw new Error(
            "Invalid invitation expiry duration"
        );
    }

    if (
        typeof emailIdentityVersion !== "string" ||
        !/^[1-9]\d*$/.test(emailIdentityVersion)
    ) {
        throw new Error(
            "Invalid email identity version"
        );
    }

    const query = `
        WITH invitation_clock AS MATERIALIZED (
            SELECT clock_timestamp() AS issued_at
        )

        INSERT INTO booking_expert_invitations (
            expert_id,
            invited_by,
            otp_hash,
            email_identity_version,
            expires_at,
            max_attempts,
            status,
            created_at
        )

        SELECT
            $1,
            $2,
            $3,
            $6::bigint,
            issued_at + make_interval(mins => $4::integer),
            $5,
            'pending',
            issued_at
        FROM invitation_clock

        RETURNING ${INVITATION_FIELDS}
    `;

    const { rows } = await db.query(query, [
        expertId,
        invitedBy,
        otpHash,
        expiryMinutes,
        maxAttempts,
        emailIdentityVersion
    ]);

    return rows[0];
};


// ============================================
// FIND INVITATION BY ID
// ============================================

export const findInvitationById = async (
    invitationId,
    db = pool
) => {
    const query = `
        SELECT ${INVITATION_FIELDS}
        FROM booking_expert_invitations
        WHERE invitation_id = $1
        LIMIT 1
    `;

    const { rows } = await db.query(query, [
        invitationId
    ]);

    return rows[0] || null;
};


// ============================================
// FIND ACTIVE INVITATION FOR EXPERT
// ============================================

export const findActiveInvitationByExpertId = async (
    expertId,
    db = pool
) => {
    const query = `
        SELECT ${INVITATION_FIELDS}
        FROM booking_expert_invitations
        WHERE expert_id = $1
          AND status = 'pending'
          AND expires_at > clock_timestamp()
          AND attempt_count < max_attempts
        LIMIT 1
    `;

    const { rows } = await db.query(query, [
        expertId
    ]);

    return rows[0] || null;
};


// ============================================
// LOCK INVITATION FOR OTP VERIFICATION
// INTERNAL USE ONLY
// ============================================

export const lockInvitationForVerification = async (
    invitationId,
    db
) => {
    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required"
        );
    }

    const query = `
        SELECT
            ${INVITATION_FIELDS},
            otp_hash
        FROM booking_expert_invitations
        WHERE invitation_id = $1
        FOR UPDATE
    `;

    const { rows } = await db.query(query, [
        invitationId
    ]);

    return rows[0] || null;
};


// ============================================
// RECORD FAILED OTP ATTEMPT
// ============================================

export const incrementInvitationAttempts = async (
    invitationId,
    db = pool
) => {
    const query = `
        UPDATE booking_expert_invitations
        SET
            attempt_count = attempt_count + 1,

            status = CASE
                WHEN attempt_count + 1 >= max_attempts
                THEN 'revoked'
                ELSE status
            END

        WHERE invitation_id = $1
          AND status = 'pending'
          AND expires_at > clock_timestamp()
          AND attempt_count < max_attempts

        RETURNING ${INVITATION_FIELDS}
    `;

    const { rows } = await db.query(query, [
        invitationId
    ]);

    return rows[0] || null;
};


// ============================================
// MARK INVITATION AS VERIFIED
// ============================================

export const markInvitationVerified = async (
    invitationId,
    db
) => {
    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required"
        );
    }

    const query = `
        UPDATE booking_expert_invitations
        SET
            status = 'verified',
            verified_at = clock_timestamp()
        WHERE invitation_id = $1
          AND status = 'pending'
          AND expires_at > clock_timestamp()
          AND attempt_count < max_attempts

        RETURNING ${INVITATION_FIELDS}
    `;

    const { rows } = await db.query(query, [
        invitationId
    ]);

    return rows[0] || null;
};


// ============================================
// EXPIRE INDIVIDUAL INVITATION
// ============================================

export const expireInvitation = async (
    invitationId,
    db = pool
) => {
    const query = `
        UPDATE booking_expert_invitations
        SET status = 'expired'
        WHERE invitation_id = $1
          AND status = 'pending'
          AND expires_at <= clock_timestamp()

        RETURNING ${INVITATION_FIELDS}
    `;

    const { rows } = await db.query(query, [
        invitationId
    ]);

    return rows[0] || null;
};


// ============================================
// EXPIRE ALL OUTDATED INVITATIONS
// ============================================

export const expireOutdatedInvitations = async (
    db = pool
) => {
    const query = `
        UPDATE booking_expert_invitations
        SET status = 'expired'
        WHERE status = 'pending'
          AND expires_at <= clock_timestamp()
    `;

    const { rowCount } = await db.query(query);

    return rowCount;
};


// ============================================
// REVOKE INDIVIDUAL INVITATION
// ============================================

export const revokeInvitation = async (
    invitationId,
    db = pool
) => {
    const query = `
        UPDATE booking_expert_invitations
        SET status = 'revoked'
        WHERE invitation_id = $1
          AND status = 'pending'

        RETURNING ${INVITATION_FIELDS}
    `;

    const { rows } = await db.query(query, [
        invitationId
    ]);

    return rows[0] || null;
};


// ============================================
// REVOKE ACTIVE INVITATION
// ADMINISTRATIVE REVOCATION
// ============================================

export const revokeActiveInvitation = async (
    invitationId,
    db
) => {
    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required"
        );
    }

    const query = `
        UPDATE booking_expert_invitations

        SET status = 'revoked'

        WHERE invitation_id = $1
          AND status = 'pending'
          AND expires_at > clock_timestamp()

        RETURNING ${INVITATION_FIELDS}
    `;

    const { rows } = await db.query(
        query,
        [invitationId]
    );

    return rows[0] || null;
};
// ============================================
// REVOKE EXISTING PENDING INVITATIONS
// ============================================

export const revokePendingInvitationsByExpertId = async (
    expertId,
    db
) => {
    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required"
        );
    }

    const query = `
        UPDATE booking_expert_invitations
        SET status = 'revoked'
        WHERE expert_id = $1
          AND status = 'pending'
    `;

    const { rowCount } = await db.query(query, [
        expertId
    ]);

    return rowCount;
};


// ============================================
// GET EXPERT INVITATION HISTORY
// ============================================

export const getInvitationHistoryByExpertId = async (
    expertId,
    {
        limit = 20,
        offset = 0
    } = {},
    db = pool
) => {
    const safeLimit = Number.isSafeInteger(limit)
        ? Math.min(Math.max(limit, 1), 100)
        : 20;

    const safeOffset = Number.isSafeInteger(offset)
        ? Math.max(offset, 0)
        : 0;

    const query = `
        SELECT ${INVITATION_FIELDS}
        FROM booking_expert_invitations
        WHERE expert_id = $1
        ORDER BY created_at DESC, invitation_id DESC
        LIMIT $2 OFFSET $3
    `;

    const { rows } = await db.query(query, [
        expertId,
        safeLimit,
        safeOffset
    ]);

    return rows;
};
