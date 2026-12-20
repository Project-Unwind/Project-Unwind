import pool from "../../config/database.js";


// ============================================
// TRANSACTION MANAGEMENT
// ============================================

export const withExpertTransaction = async (callback) => {
    const db = await pool.connect();

    try {
        await db.query("BEGIN");

        const result = await callback(db);

        await db.query("COMMIT");

        return result;
    } catch (error) {
        await db.query("ROLLBACK");
        throw error;
    } finally {
        db.release();
    }
};


// ============================================
// FIND EXPERT CREDENTIALS
// ============================================

export const findExpertLoginCredentials = async (
    username,
    db = pool
) => {
    const { rows } = await db.query(
        `
        SELECT
            expert_id,
            expert_username,
            expert_password_hash
        FROM booking_experts
        WHERE LOWER(expert_username) = LOWER($1)
        LIMIT 1
        `,
        [username]
    );

    return rows[0] || null;
};


// ============================================
// LOCK EXPERT AUTHENTICATION IDENTITY
// Lock order: Expert -> User -> Session -> Token
// ============================================

export const lockExpertAuthIdentity = async (
    expertId,
    db
) => {
    const expertResult = await db.query(
        `
        SELECT
            expert_id,
            user_id,
            expert_username,
            expert_password_hash,
           onboarding_status,
restriction_type,
verified_email_version,
            display_name,
            is_listed
        FROM booking_experts
        WHERE expert_id = $1
        FOR UPDATE
        `,
        [expertId]
    );

    const expert = expertResult.rows[0];

    if (!expert) return null;

 const userResult = await db.query(
    `
    SELECT
       user_id,
email,
role,
account_status,
email_verified,
email_identity_version
    FROM users
    WHERE user_id = $1
    FOR UPDATE
    `,
    [expert.user_id]
);

    const user = userResult.rows[0];

    if (!user) return null;
return {
    ...expert,
    email: user.email,
    user_account_status: user.account_status,
user_role: user.role,
    email_verified: user.email_verified,
    email_identity_version: user.email_identity_version
};
};


// ============================================
// DATABASE CLOCK
// ============================================

export const getExpertDatabaseTime = async (db) => {
    const { rows } = await db.query(
        "SELECT clock_timestamp() AS current_time"
    );

    return new Date(rows[0].current_time);
};


// ============================================
// CREATE AUTHENTICATION SESSION
// ============================================

export const createExpertSession = async (
    {
        sessionId,
        expertId,
        refreshTokenHash,
        emailIdentityVersion,
        expiresAt,
        authenticationMethod = "password",
        passkeyId = null,
        deviceName = null,
        browser = null,
        operatingSystem = null,
        ipAddress = null,
        userAgent = null
    },
    db
) => {

    const { rows } = await db.query(
        `
        INSERT INTO booking_expert_auth_sessions (
            session_id,
            expert_id,
            refresh_token_hash,
            email_identity_version,
            expires_at,
            authentication_method,
            device_name,
            browser,
            operating_system,
            ip_address,
            user_agent,
            passkey_id
        )
        VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, $11, $12
        )
        RETURNING
            session_id,
            expert_id,
            expires_at,
            authentication_method,
            passkey_id,
            created_at
        `,
        [
            sessionId,
            expertId,
            refreshTokenHash,
            emailIdentityVersion,
            expiresAt,
            authenticationMethod,
            deviceName,
            browser,
            operatingSystem,
            ipAddress,
            userAgent,
            passkeyId
        ]
    );

    return rows[0];
};


// ============================================
// INSERT REFRESH TOKEN HISTORY
// ============================================

export const createExpertRefreshTokenRecord = async (
    {
        sessionId,
        tokenHash,
        generation,
        expiresAt
    },
    db
) => {
    const { rows } = await db.query(
        `
        INSERT INTO booking_expert_refresh_tokens (
            session_id,
            token_hash,
            generation,
            expires_at
        )
        VALUES ($1, $2, $3, $4)
        RETURNING token_id, generation, expires_at
        `,
        [
            sessionId,
            tokenHash,
            generation,
            expiresAt
        ]
    );

    return rows[0];
};


// ============================================
// LOCK AUTHENTICATION SESSION
// ============================================

export const lockExpertSession = async (
    sessionId,
    expertId,
    db
) => {
    const { rows } = await db.query(
        `
        SELECT
            session_id,
            expert_id,
            refresh_token_hash,
            email_identity_version,
            expires_at,
            revoked_at,
authentication_method,
passkey_id
        FROM booking_expert_auth_sessions
        WHERE session_id = $1
          AND expert_id = $2
        FOR UPDATE
        `,
        [sessionId, expertId]
    );

    return rows[0] || null;
};

// ============================================
// VALIDATE LOCKED EXPERT SESSION
// ============================================

export const lockValidExpertSession = async (
    {
        expertId,
        sessionId,
        emailIdentityVersion
    },
    db
) => {
    if (!db || db === pool) {
        throw new Error(
            "Session validation requires a transaction client"
        );
    }

    if (
        !expertId ||
        !sessionId ||
        !emailIdentityVersion
    ) {
        return null;
    }

    const { rows } = await db.query(
        `
        SELECT
            s.session_id,
            s.expert_id,
            s.email_identity_version,
            s.authentication_method,
            s.passkey_id,
            s.expires_at

        FROM public.booking_expert_auth_sessions s

        WHERE s.session_id = $1
          AND s.expert_id = $2
          AND s.email_identity_version = $3
          AND s.revoked_at IS NULL
          AND s.expires_at > clock_timestamp()

        FOR UPDATE OF s
        `,
        [
            sessionId,
            expertId,
            emailIdentityVersion
        ]
    );

    return rows[0] ?? null;
};
// ============================================
// LOCK REFRESH TOKEN RECORD
// ============================================

export const lockExpertRefreshToken = async (
    sessionId,
    tokenHash,
    db
) => {
    const { rows } = await db.query(
        `
        SELECT
            token_id,
            session_id,
            generation,
            expires_at,
            consumed_at,
            revoked_at
        FROM booking_expert_refresh_tokens
        WHERE session_id = $1
          AND token_hash = $2
        FOR UPDATE
        `,
        [sessionId, tokenHash]
    );

    return rows[0] || null;
};


// ============================================
// CONSUME REFRESH TOKEN
// ============================================

export const consumeExpertRefreshToken = async (
    tokenId,
    db
) => {
    const { rowCount } = await db.query(
        `
        UPDATE booking_expert_refresh_tokens
        SET consumed_at = clock_timestamp()
        WHERE token_id = $1
          AND consumed_at IS NULL
          AND revoked_at IS NULL
          AND expires_at > clock_timestamp()
        `,
        [tokenId]
    );

    return rowCount === 1;
};


// ============================================
// UPDATE CURRENT SESSION TOKEN
// ============================================

export const updateExpertSessionToken = async (
    sessionId,
    tokenHash,
    db
) => {
    const { rowCount } = await db.query(
        `
        UPDATE booking_expert_auth_sessions
        SET
            refresh_token_hash = $2,
            last_used_at = clock_timestamp()
        WHERE session_id = $1
          AND revoked_at IS NULL
          AND expires_at > clock_timestamp()
        `,
        [sessionId, tokenHash]
    );

    return rowCount === 1;
};


// ============================================
// REVOKE SESSION AND TOKEN FAMILY
// ============================================

export const revokeExpertSession = async (
    sessionId,
    expertId,
    reason,
    db
) => {
    const { rowCount } = await db.query(
        `
        UPDATE booking_expert_auth_sessions
        SET
            revoked_at = clock_timestamp(),
            revocation_reason = $3,
            replay_detected_at = CASE
                WHEN $3 = 'token_reuse'
                THEN clock_timestamp()
                ELSE replay_detected_at
            END
        WHERE session_id = $1
          AND expert_id = $2
          AND revoked_at IS NULL
        `,
        [sessionId, expertId, reason]
    );

    if (rowCount === 0) return false;

    await db.query(
        `
        UPDATE booking_expert_refresh_tokens
        SET revoked_at = clock_timestamp()
        WHERE session_id = $1
          AND revoked_at IS NULL
        `,
        [sessionId]
    );

    return true;
};


// ============================================
// REVOKE ALL EXPERT SESSIONS
// ============================================

export const revokeAllExpertSessions = async (
    expertId,
    reason,
    db
) => {
    const { rows } = await db.query(
        `
        UPDATE booking_expert_auth_sessions
        SET
            revoked_at = clock_timestamp(),
            revocation_reason = $2
        WHERE expert_id = $1
          AND revoked_at IS NULL
        RETURNING session_id
        `,
        [expertId, reason]
    );

    const sessionIds = rows.map(
        (row) => row.session_id
    );

    if (sessionIds.length > 0) {
        await db.query(
            `
            UPDATE booking_expert_refresh_tokens
            SET revoked_at = clock_timestamp()
            WHERE session_id = ANY($1::uuid[])
              AND revoked_at IS NULL
            `,
            [sessionIds]
        );
    }

    return sessionIds.length;
};
// ============================================
// FIND AUTHENTICATED EXPERT SESSION
// ============================================

export const findAuthenticatedExpertSession = async (
    expertId,
    sessionId,
    db = pool
) => {
    const { rows } = await db.query(
        `
        SELECT
            e.expert_id,
            e.user_id,
            e.expert_username,
            e.display_name,
            e.onboarding_status,
            e.is_listed,
            s.session_id,
            s.authentication_method,
            s.expires_at
        FROM booking_experts e

        INNER JOIN users u
            ON u.user_id = e.user_id

        INNER JOIN booking_expert_auth_sessions s
            ON s.expert_id = e.expert_id

        WHERE e.expert_id = $1
          AND s.session_id = $2

          AND e.onboarding_status = 'active'
          AND e.expert_password_hash IS NOT NULL
          AND e.expert_username IS NOT NULL

          AND u.account_status = 'active'
AND u.email_verified = TRUE
AND u.role IN ('user', 'admin')

          AND e.verified_email_version =
              u.email_identity_version

          AND s.email_identity_version =
              u.email_identity_version

          AND s.revoked_at IS NULL
          AND s.expires_at > clock_timestamp()

        LIMIT 1
        `,
        [expertId, sessionId]
    );

    return rows[0] || null;
};


// ============================================
// LIST ACTIVE EXPERT SESSIONS
// ============================================

export const findActiveExpertSessions = async (
    expertId,
    db = pool
) => {
    const { rows } = await db.query(
        `
        SELECT
            s.session_id,
            s.device_name,
            s.browser,
            s.operating_system,
            s.ip_address,
            s.authentication_method,
            s.created_at,
            s.last_used_at,
            s.expires_at

        FROM booking_expert_auth_sessions s

        INNER JOIN booking_experts e
            ON e.expert_id = s.expert_id

        INNER JOIN users u
            ON u.user_id = e.user_id

        WHERE s.expert_id = $1

          AND e.onboarding_status = 'active'
        AND u.account_status = 'active'
AND u.email_verified = TRUE
AND u.role IN ('user', 'admin')

          AND e.verified_email_version =
              u.email_identity_version

          AND s.email_identity_version =
              u.email_identity_version

          AND s.revoked_at IS NULL
          AND s.expires_at > clock_timestamp()

        ORDER BY s.last_used_at DESC
        `,
        [expertId]
    );

    return rows;
};
// ============================================
// UPDATE EXPERT PASSWORD
// ============================================

export const updateExpertPassword = async (
    expertId,
    passwordHash,
    db
) => {
    const { rowCount } = await db.query(
        `
        UPDATE booking_experts
        SET
            expert_password_hash = $2,
            updated_at = clock_timestamp()
        WHERE expert_id = $1
          AND onboarding_status = 'active'
        `,
        [expertId, passwordHash]
    );

    return rowCount === 1;
};

// ============================================
// UPDATE EXPERT USERNAME
// ============================================

export const updateExpertUsername = async (
    expertId,
    username,
    db
) => {
    if (!db || db === pool) {
        throw new Error(
            "Username update requires a transaction client"
        );
    }

    const { rows } = await db.query(
        `
        UPDATE booking_experts
        SET
            expert_username = $2,
            updated_at = clock_timestamp()
        WHERE expert_id = $1
          AND onboarding_status = 'active'

        RETURNING expert_id, expert_username
        `,
        [expertId, username]
    );

    return rows[0] || null;
};