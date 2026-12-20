import AppError from "../../utils/AppError.js";

import {
    withExpertTransaction,
    lockExpertAuthIdentity,
    lockExpertSession,
    getExpertDatabaseTime,
    findAuthenticatedExpertSession,
    findActiveExpertSessions,
    revokeExpertSession,
    revokeAllExpertSessions
} from "../../models/booking/expertSession.model.js";
import {
    EXPERT_SECURITY_EVENTS,
    createExpertSecurityEvent
} from "../../models/booking/expertSecurityEvent.model.js";
import {
    isExpertAuthEligible,
    expertIdentityVersionsMatch
} from "./expertAuth.service.js";


const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


// ============================================
// LOCK AND VALIDATE CURRENT SESSION
// ============================================

const lockCurrentSession = async (
    expertId,
    sessionId,
    db
) => {
    const expert =
        await lockExpertAuthIdentity(
            expertId,
            db
        );

    if (!isExpertAuthEligible(expert)) {
        throw new AppError(
            "Invalid expert session",
            401
        );
    }

    const session = await lockExpertSession(
        sessionId,
        expertId,
        db
    );

    const now =
        await getExpertDatabaseTime(db);

    if (
        !session ||
        session.revoked_at ||
        new Date(session.expires_at) <= now ||
        !expertIdentityVersionsMatch(
            session.email_identity_version,
            expert.email_identity_version
        )
    ) {
        throw new AppError(
            "Invalid or expired expert session",
            401
        );
    }

    return session;
};


// ============================================
// GET CURRENT EXPERT PROFILE
// ============================================

export const getCurrentExpert = async ({
    expertId,
    sessionId
}) => {
    const expert =
        await findAuthenticatedExpertSession(
            expertId,
            sessionId
        );

    if (!expert) {
        throw new AppError(
            "Invalid expert session",
            401
        );
    }

    return {
        expertId: expert.expert_id,
        expertUsername: expert.expert_username,
        displayName: expert.display_name,
        onboardingStatus:
            expert.onboarding_status,
        isListed: expert.is_listed,

        session: {
            sessionId: expert.session_id,
            authenticationMethod:
                expert.authentication_method,
            expiresAt: expert.expires_at
        }
    };
};


// ============================================
// LIST EXPERT DEVICES
// ============================================

export const getExpertSessions = async ({
    expertId,
    sessionId
}) => {
    return withExpertTransaction(async (db) => {

        await lockCurrentSession(
            expertId,
            sessionId,
            db
        );

        const sessions =
            await findActiveExpertSessions(
                expertId,
                db
            );

        return sessions.map((session) => ({
            sessionId: session.session_id,

            deviceName: session.device_name,
            browser: session.browser,
            operatingSystem:
                session.operating_system,

            ipAddress: session.ip_address,

            authenticationMethod:
                session.authentication_method,

            createdAt: session.created_at,
            lastUsedAt: session.last_used_at,
            expiresAt: session.expires_at,

            isCurrent:
                session.session_id === sessionId
        }));
    });
};


// ============================================
// LOGOUT CURRENT DEVICE
// ============================================

export const logoutExpert = async ({
    expertId,
    sessionId
}) => {
    return withExpertTransaction(async (db) => {

        await lockCurrentSession(
            expertId,
            sessionId,
            db
        );

              await revokeExpertSession(
            sessionId,
            expertId,
            "logout",
            db
        );

        await createExpertSecurityEvent(
            {
                expertId,
                sessionId,
                eventType:
                    EXPERT_SECURITY_EVENTS.SESSION_LOGOUT
            },
            db
        );

        return {
            loggedOut: true
        };
    });
};


// ============================================
// LOGOUT ALL DEVICES
// ============================================

export const logoutAllExpertDevices = async ({
    expertId,
    sessionId
}) => {
    return withExpertTransaction(async (db) => {

        await lockCurrentSession(
            expertId,
            sessionId,
            db
        );

              const revokedCount =
            await revokeAllExpertSessions(
                expertId,
                "logout_all",
                db
            );

        await createExpertSecurityEvent(
            {
                expertId,
                sessionId,
                eventType:
                    EXPERT_SECURITY_EVENTS.ALL_SESSIONS_REVOKED,
                revokedSessions: revokedCount
            },
            db
        );

        return {
            loggedOut: true,
            revokedSessions: revokedCount
        };
    });
};


// ============================================
// REVOKE SPECIFIC DEVICE
// ============================================

export const revokeExpertDevice = async ({
    expertId,
    sessionId,
    targetSessionId
}) => {
    if (
        typeof targetSessionId !== "string" ||
        !UUID_PATTERN.test(targetSessionId)
    ) {
        throw new AppError(
            "Invalid session identifier",
            400
        );
    }

    return withExpertTransaction(async (db) => {

        await lockCurrentSession(
            expertId,
            sessionId,
            db
        );

        const revoked =
            await revokeExpertSession(
                targetSessionId,
                expertId,
                "device_revoked",
                db
            );

             if (!revoked) {
            throw new AppError(
                "Session not found",
                404
            );
        }

        await createExpertSecurityEvent(
            {
                expertId,
                sessionId: targetSessionId,
                eventType:
                    EXPERT_SECURITY_EVENTS.DEVICE_REVOKED
            },
            db
        );

        return {
            revoked: true,

            currentSessionRevoked:
                targetSessionId === sessionId
        };
    });
};