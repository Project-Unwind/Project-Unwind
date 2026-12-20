import pool from "../../config/database.js";


// ============================================
// BOOKING AUDIT ACTIONS
// ============================================

export const BOOKING_AUDIT_ACTIONS = Object.freeze({
    EXPERT_INVITED:
        "booking_expert_invited",

    INVITATION_RESENT:
        "booking_invitation_resent",

    INVITATION_REVOKED:
        "booking_invitation_revoked",

    SETUP_EMAIL_RESENT:
        "booking_setup_email_resent",

    ONBOARDING_RESTARTED:
        "booking_onboarding_restarted"
});


// ============================================
// BOOKING AUDIT TARGET TYPES
// ============================================

export const BOOKING_AUDIT_TARGETS = Object.freeze({
    EXPERT: "booking_expert",

    INVITATION: "booking_expert_invitation"
});


// ============================================
// ALLOWED ACTION AND TARGET COMBINATIONS
// ============================================

const ACTION_TARGET_MAP = Object.freeze({
    [BOOKING_AUDIT_ACTIONS.EXPERT_INVITED]:
        BOOKING_AUDIT_TARGETS.EXPERT,

    [BOOKING_AUDIT_ACTIONS.INVITATION_RESENT]:
        BOOKING_AUDIT_TARGETS.INVITATION,

    [BOOKING_AUDIT_ACTIONS.INVITATION_REVOKED]:
        BOOKING_AUDIT_TARGETS.INVITATION,

    [BOOKING_AUDIT_ACTIONS.SETUP_EMAIL_RESENT]:
        BOOKING_AUDIT_TARGETS.EXPERT,

    [BOOKING_AUDIT_ACTIONS.ONBOARDING_RESTARTED]:
        BOOKING_AUDIT_TARGETS.EXPERT
});


// ============================================
// INTERNAL VALIDATION
// ============================================

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isValidUuid = (value) => {
    return (
        typeof value === "string" &&
        UUID_PATTERN.test(value)
    );
};

const isJsonObject = (value) => {
    return (
        value !== null &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        Object.getPrototypeOf(value) === Object.prototype
    );
};


// ============================================
// CREATE TRANSACTIONAL BOOKING AUDIT LOG
// ============================================

export const createBookingAuditLog = async (
    {
        adminId,
        action,
        targetType,
        targetId,
        reason = null,
        oldValue = null,
        newValue = null,
        metadata = {},
        ipAddress = null
    },
    db
) => {

    // Audit insertion must use the same
    // transaction client as the admin operation.

    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required for booking audit logging"
        );
    }

    if (!isValidUuid(adminId)) {
        throw new Error(
            "Invalid booking audit administrator ID"
        );
    }

    if (!isValidUuid(targetId)) {
        throw new Error(
            "Invalid booking audit target ID"
        );
    }

    if (
        !Object.hasOwn(ACTION_TARGET_MAP, action)
    ) {
        throw new Error(
            "Unsupported booking audit action"
        );
    }

    if (ACTION_TARGET_MAP[action] !== targetType) {
        throw new Error(
            "Invalid target type for booking audit action"
        );
    }

    if (
        oldValue !== null &&
        !isJsonObject(oldValue)
    ) {
        throw new Error(
            "Invalid booking audit old value"
        );
    }

    if (
        newValue !== null &&
        !isJsonObject(newValue)
    ) {
        throw new Error(
            "Invalid booking audit new value"
        );
    }

    if (!isJsonObject(metadata)) {
        throw new Error(
            "Invalid booking audit metadata"
        );
    }

    if (
        reason !== null &&
        (
            typeof reason !== "string" ||
            reason.length > 1000
        )
    ) {
        throw new Error(
            "Invalid booking audit reason"
        );
    }

    if (
        ipAddress !== null &&
        (
            typeof ipAddress !== "string" ||
            ipAddress.length > 45
        )
    ) {
        throw new Error(
            "Invalid booking audit IP address"
        );
    }

    // ========================================
    // INSERT AUDIT RECORD
    // ========================================

    const query = `
        INSERT INTO admin_audit_logs (
            admin_id,
            action,
            target_type,
            target_id,
            reason,
            old_value,
            new_value,
            metadata,
            ip_address
        )

        VALUES (
            $1,
            $2,
            $3,
            $4,
            $5,
            $6::jsonb,
            $7::jsonb,
            $8::jsonb,
            $9
        )

        RETURNING
            audit_id,
            action,
            target_type,
            target_id,
            created_at
    `;

    const { rows } = await db.query(
        query,
        [
            adminId,
            action,
            targetType,
            targetId,
            reason,

            oldValue === null
                ? null
                : JSON.stringify(oldValue),

            newValue === null
                ? null
                : JSON.stringify(newValue),

            JSON.stringify(metadata),

            ipAddress
        ]
    );

    return rows[0];
};