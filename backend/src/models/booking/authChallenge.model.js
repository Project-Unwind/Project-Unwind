
import pool from "../../config/database.js";


// ============================================
// CHALLENGE SELECT FIELDS
// ============================================

const CHALLENGE_FIELDS = `
    challenge_id,
    expert_id,
    session_id,
    challenge_type,
    email_identity_version,
    expires_at,
    consumed_at,
    created_at
`;


// ============================================
// REQUIRE TRANSACTION CLIENT
// ============================================

const requireTransaction = (db) => {
    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required"
        );
    }
};


// ============================================
// CREATE AUTHENTICATION CHALLENGE
// ============================================

export const createAuthChallenge = async (
    {
    expertId = null,
    sessionId = null,
    challengeHash,
    challengeType,
    emailIdentityVersion = null,
    expiryMinutes
},
    db = pool
) => {
    if (
        !Number.isSafeInteger(expiryMinutes) ||
        expiryMinutes <= 0
    ) {
        throw new Error(
            "Invalid challenge expiry duration"
        );
    }

    // Password setup challenges must be bound
    // to a verified email identity.

    if (challengeType === "password_setup") {
        requireTransaction(db);

        if (!expertId) {
            throw new Error(
                "Expert ID is required for password setup"
            );
        }

        if (
            typeof emailIdentityVersion !== "string" ||
            !/^[1-9]\d*$/.test(emailIdentityVersion)
        ) {
            throw new Error(
                "Email identity version is required for password setup"
            );
        }
    }

    if (
        emailIdentityVersion !== null &&
        (
            typeof emailIdentityVersion !== "string" ||
            !/^[1-9]\d*$/.test(emailIdentityVersion)
        )
    ) {
        throw new Error(
            "Invalid email identity version"
        );
    }
const sessionBoundChallengeTypes = [
    "passkey_registration",
    "expert_account_deletion",
    "expert_username_change",
    "expert_password_change"
];

const webAuthnChallengeTypes = [
    ...sessionBoundChallengeTypes,
    "passkey_authentication"
];

if (webAuthnChallengeTypes.includes(challengeType)) {

    requireTransaction(db);

    if (
        typeof challengeHash !== "string" ||
        !/^[a-f0-9]{64}$/.test(challengeHash)
    ) {
        throw new Error(
            "Invalid WebAuthn challenge hash"
        );
    }

    if (
        sessionBoundChallengeTypes.includes(
            challengeType
        )
    ) {
        if (
            !expertId ||
            !sessionId ||
            !emailIdentityVersion
        ) {
            throw new Error(
                "Expert, session and email identity binding required"
            );
        }
    }

    if (challengeType === "passkey_authentication") {
        if (
            sessionId !== null ||
            Boolean(expertId) !==
                Boolean(emailIdentityVersion)
        ) {
            throw new Error(
                "Invalid passkey authentication challenge binding"
            );
        }
    }

 if (
    [
        "expert_account_deletion",
        "expert_username_change",
        "expert_password_change"
    ].includes(challengeType) &&
    expiryMinutes > 5
) {
    throw new Error(
        "Sensitive action challenge cannot exceed five minutes"
    );
}
}

if (
    sessionId !== null &&
    !sessionBoundChallengeTypes.includes(
        challengeType
    )
) {
    throw new Error(
        "Invalid session-bound challenge purpose"
    );
}
   const query = `
    WITH challenge_clock AS MATERIALIZED (
        SELECT clock_timestamp() AS issued_at
    )

    INSERT INTO booking_expert_auth_challenges (
        expert_id,
        challenge_hash,
        challenge_type,
        email_identity_version,
        expires_at,
        created_at,
        session_id
    )

    SELECT
        $1,
        $2,
        $3,
        $5::bigint,
        issued_at + make_interval(mins => $4::integer),
        issued_at,
        $6
    FROM challenge_clock

    RETURNING ${CHALLENGE_FIELDS}
`;

const { rows } = await db.query(query, [
    expertId,
    challengeHash,
    challengeType,
    expiryMinutes,
    emailIdentityVersion,
    sessionId
]);

    return rows[0];
};
// ============================================
// FIND CHALLENGE BY ID
// ============================================

export const findAuthChallengeById = async (
    challengeId,
    db = pool
) => {
    const query = `
        SELECT ${CHALLENGE_FIELDS}
        FROM booking_expert_auth_challenges
        WHERE challenge_id = $1
        LIMIT 1
    `;

    const { rows } = await db.query(query, [
        challengeId
    ]);

    return rows[0] || null;
};


// ============================================
// FIND ACTIVE CHALLENGE BY HASH
// ============================================

export const findActiveAuthChallenge = async (
    challengeHash,
    challengeType,
    db = pool
) => {
    const query = `
        SELECT ${CHALLENGE_FIELDS}
        FROM booking_expert_auth_challenges
        WHERE challenge_hash = $1
          AND challenge_type = $2
          AND consumed_at IS NULL
          AND expires_at > clock_timestamp()
        LIMIT 1
    `;

    const { rows } = await db.query(query, [
        challengeHash,
        challengeType
    ]);

    return rows[0] || null;
};


// ============================================
// LOCK ACTIVE CHALLENGE FOR VERIFICATION
// ============================================

export const lockActiveAuthChallenge = async (
    challengeHash,
    challengeType,
    db
) => {
    requireTransaction(db);

    const query = `
        SELECT ${CHALLENGE_FIELDS}
        FROM booking_expert_auth_challenges
        WHERE challenge_hash = $1
          AND challenge_type = $2
          AND consumed_at IS NULL
          AND expires_at > clock_timestamp()
        FOR UPDATE
    `;

    const { rows } = await db.query(query, [
        challengeHash,
        challengeType
    ]);

    return rows[0] || null;
};


// ============================================
// CONSUME AUTHENTICATION CHALLENGE
// ============================================

export const consumeAuthChallenge = async (
    challengeId,
    challengeType,
    db
) => {
    requireTransaction(db);

    const query = `
        UPDATE booking_expert_auth_challenges
        SET consumed_at = clock_timestamp()
        WHERE challenge_id = $1
          AND challenge_type = $2
          AND consumed_at IS NULL
          AND expires_at > clock_timestamp()
        RETURNING ${CHALLENGE_FIELDS}
    `;

    const { rows } = await db.query(query, [
        challengeId,
        challengeType
    ]);

    return rows[0] || null;
};


// ============================================
// INVALIDATE PREVIOUS EXPERT CHALLENGES
// ============================================

export const invalidateExpertChallenges = async (
    expertId,
    challengeType,
    db
) => {
    requireTransaction(db);

    const query = `
        UPDATE booking_expert_auth_challenges
        SET consumed_at = clock_timestamp()
        WHERE expert_id = $1
          AND challenge_type = $2
          AND consumed_at IS NULL
    `;

    const { rowCount } = await db.query(query, [
        expertId,
        challengeType
    ]);

    return rowCount;
};


// ============================================
// GET LATEST EXPERT CHALLENGE
// ============================================

export const findLatestExpertChallenge = async (
    expertId,
    challengeType,
    db = pool
) => {
    const query = `
        SELECT ${CHALLENGE_FIELDS}
        FROM booking_expert_auth_challenges
        WHERE expert_id = $1
          AND challenge_type = $2
        ORDER BY created_at DESC, challenge_id DESC
        LIMIT 1
    `;

    const { rows } = await db.query(query, [
        expertId,
        challengeType
    ]);

    return rows[0] || null;
};


// ============================================
// COUNT ACTIVE EXPERT CHALLENGES
// ============================================

export const countActiveExpertChallenges = async (
    expertId,
    challengeType,
    db = pool
) => {
    const query = `
        SELECT COUNT(*)::INTEGER AS active_count
        FROM booking_expert_auth_challenges
        WHERE expert_id = $1
          AND challenge_type = $2
          AND consumed_at IS NULL
          AND expires_at > clock_timestamp()
    `;

    const { rows } = await db.query(query, [
        expertId,
        challengeType
    ]);

    return rows[0].active_count;
};
