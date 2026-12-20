import pool from "../../config/database.js";

export const EXPERT_SECURITY_EVENTS = Object.freeze({
    LOGIN_SUCCESS: "login_success",

    REFRESH_TOKEN_REUSE: "refresh_token_reuse",

    SESSION_LOGOUT: "session_logout",

    ALL_SESSIONS_REVOKED: "all_sessions_revoked",

    DEVICE_REVOKED: "device_revoked",

    PASSWORD_RESET_REQUESTED:
        "password_reset_requested",

    PASSWORD_RESET_COMPLETED:
        "password_reset_completed",

    EMAIL_IDENTITY_INVALIDATED:
        "email_identity_invalidated",

    ACCOUNT_INELIGIBLE:
        "account_ineligible",

    PASSKEY_REGISTERED:
        "passkey_registered",

    PASSKEY_LOGIN_SUCCESS:
        "passkey_login_success",

    PASSKEY_RENAMED:
        "passkey_renamed",

    PASSKEY_REVOKED:
        "passkey_revoked",

   PASSKEY_COUNTER_ANOMALY:
    "passkey_counter_anomaly",

USERNAME_CHANGED:
    "username_changed",

PASSWORD_CHANGED:
    "password_changed"
});

const allowedEvents = new Set(
    Object.values(EXPERT_SECURITY_EVENTS)
);

export const createExpertSecurityEvent = async (
    {
        expertId,
        sessionId = null,
        eventType,
        revokedSessions
    },
    db
) => {
    if (!db || db === pool) {
        throw new Error(
            "Security events require a transaction client"
        );
    }

    if (!allowedEvents.has(eventType)) {
        throw new Error(
            "Invalid expert security event"
        );
    }

    const metadata = {};

    if (revokedSessions !== undefined) {
        if (
            !Number.isSafeInteger(revokedSessions) ||
            revokedSessions < 0
        ) {
            throw new Error(
                "Invalid revoked session count"
            );
        }

        metadata.revokedSessions = revokedSessions;
    }

    const { rows } = await db.query(
        `
        INSERT INTO booking_expert_security_events (
            expert_id,
            session_id,
            event_type,
            metadata
        )
        VALUES ($1, $2, $3, $4::jsonb)

        RETURNING event_id, created_at
        `,
        [
            expertId,
            sessionId,
            eventType,
            JSON.stringify(metadata)
        ]
    );

    return rows[0];
};