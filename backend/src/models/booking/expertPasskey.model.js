import pool from "../../config/database.js";


// ============================================
// PASSKEY SELECT FIELDS
// ============================================

const PASSKEY_FIELDS = `
    passkey_id,
    expert_id,
    credential_id,
    public_key,
    counter,
    device_type,
    backed_up,
    transports,
    device_name,
    email_identity_version,
    last_used_at,
    revoked_at,
    created_at
`;

const requireTransaction = (db) => {
    if (!db || db === pool) {
        throw new Error(
            "Passkey mutation requires a transaction client"
        );
    }
};


// ============================================
// CREATE PASSKEY
// ============================================

export const createExpertPasskey = async (
    {
        expertId,
        credentialId,
        publicKey,
        counter,
        deviceType,
        backedUp,
        transports = [],
        deviceName = null,
        emailIdentityVersion
    },
    db
) => {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        INSERT INTO booking_expert_passkeys (
            expert_id,
            credential_id,
            public_key,
            counter,
            device_type,
            backed_up,
            transports,
            device_name,
            email_identity_version
        )
        VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9
        )
        ON CONFLICT (credential_id) DO NOTHING

        RETURNING ${PASSKEY_FIELDS}
        `,
        [
            expertId,
            credentialId,
            Buffer.from(publicKey),
            counter,
            deviceType,
            backedUp,
            transports,
            deviceName,
            emailIdentityVersion
        ]
    );

    return rows[0] || null;
};


// ============================================
// LIST ACTIVE PASSKEYS
// ============================================

export const findActiveExpertPasskeys = async (
    expertId,
    db = pool
) => {
    const { rows } = await db.query(
        `
        SELECT ${PASSKEY_FIELDS}
        FROM booking_expert_passkeys
        WHERE expert_id = $1
          AND revoked_at IS NULL
        ORDER BY created_at DESC
        `,
        [expertId]
    );

    return rows;
};


// ============================================
// FIND ALL REGISTERED CREDENTIALS
// Includes revoked credentials for exclusion.
// ============================================

export const findExpertCredentialIds = async (
    expertId,
    db = pool
) => {
    const { rows } = await db.query(
        `
        SELECT credential_id, transports
        FROM booking_expert_passkeys
        WHERE expert_id = $1
        `,
        [expertId]
    );

    return rows;
};


// ============================================
// FIND PASSKEY BY CREDENTIAL ID
// ============================================

export const findExpertPasskeyByCredentialId = async (
    credentialId,
    db = pool
) => {
    const { rows } = await db.query(
        `
        SELECT ${PASSKEY_FIELDS}
        FROM booking_expert_passkeys
        WHERE credential_id = $1
          AND revoked_at IS NULL
        LIMIT 1
        `,
        [credentialId]
    );

    return rows[0] || null;
};


// ============================================
// LOCK PASSKEY
// ============================================

export const lockExpertPasskey = async (
    passkeyId,
    expertId,
    db
) => {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT ${PASSKEY_FIELDS}
        FROM booking_expert_passkeys
        WHERE passkey_id = $1
          AND expert_id = $2
        FOR UPDATE
        `,
        [passkeyId, expertId]
    );

    return rows[0] || null;
};


// ============================================
// COUNT ACTIVE PASSKEYS
// ============================================

export const countActiveExpertPasskeys = async (
    expertId,
    db = pool
) => {
    const { rows } = await db.query(
        `
        SELECT COUNT(*)::INTEGER AS active_count
        FROM booking_expert_passkeys
        WHERE expert_id = $1
          AND revoked_at IS NULL
        `,
        [expertId]
    );

    return rows[0].active_count;
};


// ============================================
// UPDATE AUTHENTICATOR USAGE
// ============================================

export const updateExpertPasskeyUsage = async (
    {
        passkeyId,
        expertId,
        counter,
        backedUp
    },
    db
) => {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        UPDATE booking_expert_passkeys
        SET
            counter = $3,
            backed_up = $4,
            last_used_at = clock_timestamp()
        WHERE passkey_id = $1
          AND expert_id = $2
          AND revoked_at IS NULL

        RETURNING ${PASSKEY_FIELDS}
        `,
        [
            passkeyId,
            expertId,
            counter,
            backedUp
        ]
    );

    return rows[0] || null;
};


// ============================================
// RENAME PASSKEY
// ============================================

export const renameExpertPasskey = async (
    {
        passkeyId,
        expertId,
        deviceName
    },
    db
) => {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        UPDATE booking_expert_passkeys
        SET device_name = $3
        WHERE passkey_id = $1
          AND expert_id = $2
          AND revoked_at IS NULL

        RETURNING ${PASSKEY_FIELDS}
        `,
        [passkeyId, expertId, deviceName]
    );

    return rows[0] || null;
};


// ============================================
// SOFT REVOKE PASSKEY
// ============================================

export const revokeExpertPasskey = async (
    passkeyId,
    expertId,
    db
) => {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        UPDATE booking_expert_passkeys
        SET revoked_at = clock_timestamp()
        WHERE passkey_id = $1
          AND expert_id = $2
          AND revoked_at IS NULL

        RETURNING ${PASSKEY_FIELDS}
        `,
        [passkeyId, expertId]
    );

    return rows[0] || null;
};
// ============================================
// REVOKE ALL EXPERT PASSKEYS
// ============================================

export const revokeAllExpertPasskeys = async (
    expertId,
    db
) => {
    requireTransaction(db);

    const { rowCount } = await db.query(
        `
        UPDATE booking_expert_passkeys
        SET revoked_at = clock_timestamp()
        WHERE expert_id = $1
          AND revoked_at IS NULL
        `,
        [expertId]
    );

    return rowCount;
};