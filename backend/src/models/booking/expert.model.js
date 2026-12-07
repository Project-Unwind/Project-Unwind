
import pool from "../../config/database.js";

// ============================================
// EXPERT SELECT FIELDS
// ============================================

const EXPERT_FIELDS = `
    e.expert_id,
    e.user_id,
    e.expert_username,
    e.onboarding_status,
    e.verified_email_version,
    e.display_name,
    e.bio,
    e.specialization,
    e.is_listed,
    e.created_at,
    e.updated_at
`;


// ============================================
// FIND ELIGIBLE UNWIND USER
// ============================================
export const findEligibleUserByEmail = async (
    email,
    db = pool
) => {
    const query = `
        SELECT
            u.user_id,
            u.email,
            u.username,
            u.account_status,
            u.email_verified,
            u.email_identity_version,
            p.full_name
        FROM users u
        LEFT JOIN user_profiles p
            ON p.user_id = u.user_id
        WHERE LOWER(u.email) = LOWER($1)
        LIMIT 1
    `;

    const { rows } = await db.query(query, [
        email.trim()
    ]);

    return rows[0] || null;
};

// ============================================
// LOCK LINKED UNWIND USER IDENTITY
// ============================================

export const lockUserIdentityById = async (
    userId,
    db
) => {
    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required"
        );
    }

    const query = `
        SELECT
            u.user_id,
            u.email,
            u.username,
            u.account_status,
            u.email_verified,
            u.email_identity_version,
            p.full_name
        FROM users u
        LEFT JOIN user_profiles p
            ON p.user_id = u.user_id
        WHERE u.user_id = $1
        FOR UPDATE OF u
    `;

    const { rows } = await db.query(query, [
        userId
    ]);

    return rows[0] || null;
};

// ============================================
// FIND EXPERT BY ID
// ============================================

export const findExpertById = async (
    expertId,
    db = pool
) => {
    const query = `
        SELECT ${EXPERT_FIELDS}
        FROM booking_experts e
        WHERE e.expert_id = $1
        LIMIT 1
    `;

    const { rows } = await db.query(query, [
        expertId
    ]);

    return rows[0] || null;
};


// ============================================
// FIND EXPERT BY UNWIND USER ID
// ============================================

export const findExpertByUserId = async (
    userId,
    db = pool
) => {
    const query = `
        SELECT ${EXPERT_FIELDS}
        FROM booking_experts e
        WHERE e.user_id = $1
        LIMIT 1
    `;

    const { rows } = await db.query(query, [
        userId
    ]);

    return rows[0] || null;
};


// ============================================
// FIND EXPERT BY EXPERT USERNAME
// ============================================

export const findExpertByUsername = async (
    username,
    db = pool
) => {
    const query = `
        SELECT ${EXPERT_FIELDS}
        FROM booking_experts e
        WHERE LOWER(e.expert_username) = LOWER($1)
        LIMIT 1
    `;

    const { rows } = await db.query(query, [
        username.trim()
    ]);

    return rows[0] || null;
};


// ============================================
// CHECK EXPERT USERNAME AVAILABILITY
// ============================================

export const isExpertUsernameAvailable = async (
    username,
    db = pool
) => {
    const query = `
        SELECT EXISTS (
            SELECT 1
            FROM booking_experts
            WHERE LOWER(expert_username) = LOWER($1)
        ) AS username_exists
    `;

    const { rows } = await db.query(query, [
        username.trim()
    ]);

    return !rows[0].username_exists;
};


// ============================================
// CREATE EXPERT PROFILE
// ============================================

export const createExpert = async (
    {
        userId,
        displayName,
        bio = null,
        specialization = null
    },
    db = pool
) => {
    const query = `
        INSERT INTO booking_experts (
            user_id,
            display_name,
            bio,
            specialization,
            onboarding_status,
            is_listed
        )
        VALUES (
            $1,
            $2,
            $3,
            $4,
            'invited',
            FALSE
        )
        RETURNING
            expert_id,
            user_id,
            expert_username,
            onboarding_status,
            display_name,
            bio,
            specialization,
            is_listed,
            created_at,
            updated_at
    `;

    const { rows } = await db.query(query, [
        userId,
        displayName.trim(),
        bio,
        specialization
    ]);

    return rows[0];
};


// ============================================
// LOCK EXPERT FOR TRANSACTION
// ============================================

export const lockExpertById = async (
    expertId,
    db
) => {
    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required"
        );
    }

    const query = `
        SELECT ${EXPERT_FIELDS}
        FROM booking_experts e
        WHERE e.expert_id = $1
        FOR UPDATE
    `;

    const { rows } = await db.query(query, [
        expertId
    ]);

    return rows[0] || null;
};

// ============================================
// RESET STALE EXPERT ONBOARDING
// ============================================

export const resetExpertOnboarding = async (
    expertId,
    currentEmailIdentityVersion,
    db
) => {
    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required"
        );
    }

    if (
        typeof currentEmailIdentityVersion !== "string" ||
        !/^[1-9]\d*$/.test(currentEmailIdentityVersion)
    ) {
        throw new Error(
            "Invalid email identity version"
        );
    }

    const query = `
        UPDATE booking_experts AS e

        SET
            onboarding_status = 'invited',
            verified_email_version = NULL,
            is_listed = FALSE,
            updated_at = clock_timestamp()

        WHERE e.expert_id = $1

          AND e.onboarding_status = 'otp_verified'

          AND e.expert_password_hash IS NULL

          AND e.verified_email_version
              IS DISTINCT FROM $2::bigint

          AND EXISTS (
              SELECT 1
              FROM users u
              WHERE u.user_id = e.user_id
                AND u.email_identity_version = $2::bigint
                AND u.email_verified = TRUE
                AND u.account_status = 'active'
          )

        RETURNING ${EXPERT_FIELDS}
    `;

    const { rows } = await db.query(query, [
        expertId,
        currentEmailIdentityVersion
    ]);

    return rows[0] || null;
};
// ============================================
// COMPLETE EXPERT OTP VERIFICATION
// ============================================

// ============================================
// COMPLETE EXPERT OTP VERIFICATION
// ============================================

export const markExpertOtpVerified = async (
    expertId,
    expertUsername,
    emailIdentityVersion,
    db
) => {
    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required"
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
        UPDATE booking_experts AS e

        SET
            expert_username = COALESCE(
                e.expert_username,
                $2
            ),

            verified_email_version = $3::bigint,

            onboarding_status = 'otp_verified',

            updated_at = clock_timestamp()

        WHERE e.expert_id = $1

          AND e.onboarding_status = 'invited'

          AND e.expert_password_hash IS NULL

          AND EXISTS (
              SELECT 1
              FROM users u
              WHERE u.user_id = e.user_id
                AND u.email_identity_version = $3::bigint
                AND u.email_verified = TRUE
                AND u.account_status = 'active'
          )

        RETURNING
            expert_id,
            user_id,
            expert_username,
            onboarding_status,
            verified_email_version,
            display_name,
            updated_at
    `;

    const { rows } = await db.query(query, [
        expertId,
        expertUsername,
        emailIdentityVersion
    ]);

    return rows[0] || null;
};


// ============================================
// SET PASSWORD AND ACTIVATE EXPERT
// ============================================

// ============================================
// SET PASSWORD AND ACTIVATE EXPERT
// ============================================

export const activateExpertAccount = async (
    expertId,
    passwordHash,
    emailIdentityVersion,
    db
) => {
    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required"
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
        UPDATE booking_experts AS e
        SET
            expert_password_hash = $2,
            onboarding_status = 'active',
            updated_at = NOW()

        WHERE e.expert_id = $1

          AND e.onboarding_status = 'otp_verified'

          AND e.expert_username IS NOT NULL

          AND e.expert_password_hash IS NULL

          AND e.verified_email_version = $3::bigint

          AND EXISTS (
              SELECT 1
              FROM users u
              WHERE u.user_id = e.user_id
                AND u.email_identity_version = $3::bigint
                AND u.email_verified = TRUE
                AND u.account_status = 'active'
          )

        RETURNING
            expert_id,
            user_id,
            expert_username,
            onboarding_status,
            verified_email_version,
            display_name,
            is_listed,
            updated_at
    `;

    const { rows } = await db.query(query, [
        expertId,
        passwordHash,
        emailIdentityVersion
    ]);

    return rows[0] || null;
};


// ============================================
// GET EXPERT WITH LINKED USER DETAILS
// ============================================

export const findExpertWithUserDetails = async (
    expertId,
    db = pool
) => {
    const query = `
        SELECT
            ${EXPERT_FIELDS},
            u.email,
            u.username AS unwind_username,
            u.account_status AS user_account_status,
            u.email_verified,
            u.email_identity_version,
            p.full_name
        FROM booking_experts e
        INNER JOIN users u
            ON u.user_id = e.user_id
        LEFT JOIN user_profiles p
            ON p.user_id = e.user_id
        WHERE e.expert_id = $1
        LIMIT 1
    `;

    const { rows } = await db.query(query, [
        expertId
    ]);

    return rows[0] || null;
};


// ============================================
// FIND EXPERT AUTHENTICATION CREDENTIALS
// INTERNAL AUTHENTICATION USE ONLY
// ============================================

export const findExpertCredentialsByUsername = async (
    username,
    db = pool
) => {
    const query = `
        SELECT
            e.expert_id,
            e.user_id,
            e.expert_username,
            e.expert_password_hash,
            e.onboarding_status,
            u.account_status AS user_account_status,
            u.email_verified
        FROM booking_experts e
        INNER JOIN users u
            ON u.user_id = e.user_id
        WHERE LOWER(e.expert_username) = LOWER($1)
        LIMIT 1
    `;

    const { rows } = await db.query(query, [
        username.trim()
    ]);

    return rows[0] || null;
};
