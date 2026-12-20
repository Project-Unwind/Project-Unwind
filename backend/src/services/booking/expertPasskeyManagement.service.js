import bcrypt from "bcrypt";

import AppError from "../../utils/AppError.js";

import {
    withExpertTransaction,
    lockExpertAuthIdentity,
    lockExpertSession,
    getExpertDatabaseTime
} from "../../models/booking/expertSession.model.js";

import {
    findActiveExpertPasskeys,
    lockExpertPasskey,
    renameExpertPasskey,
    revokeExpertPasskey
} from "../../models/booking/expertPasskey.model.js";

import {
    EXPERT_SECURITY_EVENTS,
    createExpertSecurityEvent
} from "../../models/booking/expertSecurityEvent.model.js";

import {
    isExpertAuthEligible,
    expertIdentityVersionsMatch
} from "./expertAuth.service.js";


// ============================================
// ERROR HELPERS
// ============================================

const invalidSession = () =>
    new AppError(
        "Invalid or expired expert session",
        401
    );

const passkeyNotFound = () =>
    new AppError(
        "Passkey not found",
        404
    );

const invalidPassword = () =>
    new AppError(
        "Incorrect expert password",
        401
    );


// ============================================
// VALIDATE PASSKEY IDENTIFIER
// ============================================

const validatePasskeyId = (passkeyId) => {
    if (
        typeof passkeyId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
            .test(passkeyId)
    ) {
        throw new AppError(
            "Invalid passkey identifier",
            400
        );
    }
};


// ============================================
// LOCK CURRENT AUTHENTICATED SESSION
// ============================================

const lockCurrentIdentity = async (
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
        throw invalidSession();
    }

    const session =
        await lockExpertSession(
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
        throw invalidSession();
    }

    return { expert, session };
};


// ============================================
// SAFE PASSKEY RESPONSE
// ============================================

const buildPasskeyResponse = (
    passkey,
    session,
    expert
) => ({
    passkeyId: passkey.passkey_id,

    deviceName: passkey.device_name,

    deviceType: passkey.device_type,

    backedUp: passkey.backed_up,

    transports: passkey.transports,

    createdAt: passkey.created_at,

    lastUsedAt: passkey.last_used_at,

    isCurrent:
        session.passkey_id ===
        passkey.passkey_id,

    isUsable:
        !passkey.revoked_at &&
        expertIdentityVersionsMatch(
            passkey.email_identity_version,
            expert.email_identity_version
        )
});


// ============================================
// LIST REGISTERED PASSKEYS
// ============================================

export const getExpertPasskeys = async ({
    expertId,
    sessionId
}) => {

    return withExpertTransaction(async (db) => {

        const { expert, session } =
            await lockCurrentIdentity(
                expertId,
                sessionId,
                db
            );

        const passkeys =
            await findActiveExpertPasskeys(
                expertId,
                db
            );

        return passkeys.map((passkey) =>
            buildPasskeyResponse(
                passkey,
                session,
                expert
            )
        );
    });
};


// ============================================
// RENAME REGISTERED PASSKEY
// ============================================

export const updateExpertPasskeyName = async ({
    expertId,
    sessionId,
    passkeyId,
    deviceName
}) => {

    validatePasskeyId(passkeyId);

    if (typeof deviceName !== "string") {
        throw new AppError(
            "Invalid passkey name",
            400
        );
    }

    const name = deviceName
        .replace(/[\u0000-\u001F\u007F]/g, "")
        .trim();

    if (!name || name.length > 150) {
        throw new AppError(
            "Invalid passkey name",
            400
        );
    }

    return withExpertTransaction(async (db) => {

        const { expert, session } =
            await lockCurrentIdentity(
                expertId,
                sessionId,
                db
            );

        const updated =
            await renameExpertPasskey(
                {
                    expertId,
                    passkeyId,
                    deviceName: name
                },
                db
            );

        if (!updated) {
            throw passkeyNotFound();
        }

        await createExpertSecurityEvent(
            {
                expertId,
                sessionId,

                eventType:
                    EXPERT_SECURITY_EVENTS
                        .PASSKEY_RENAMED
            },
            db
        );

        return buildPasskeyResponse(
            updated,
            session,
            expert
        );
    });
};


// ============================================
// REVOKE REGISTERED PASSKEY
// ============================================

export const removeExpertPasskey = async ({
    expertId,
    sessionId,
    passkeyId,
    password
}) => {

    validatePasskeyId(passkeyId);

    if (
        typeof password !== "string" ||
        password.length === 0 ||
        Buffer.byteLength(password, "utf8") > 72
    ) {
        throw invalidPassword();
    }

    // Obtain password snapshot.
    const passwordHash =
        await withExpertTransaction(async (db) => {

            const { expert } =
                await lockCurrentIdentity(
                    expertId,
                    sessionId,
                    db
                );

            return expert.expert_password_hash;
        });

    // Expensive bcrypt operation outside transaction.
    const passwordMatches =
        await bcrypt.compare(
            password,
            passwordHash
        );

    if (!passwordMatches) {
        throw invalidPassword();
    }

    return withExpertTransaction(async (db) => {

        const { expert, session } =
            await lockCurrentIdentity(
                expertId,
                sessionId,
                db
            );

        if (
            expert.expert_password_hash !==
            passwordHash
        ) {
            throw invalidPassword();
        }

        const passkey =
            await lockExpertPasskey(
                passkeyId,
                expertId,
                db
            );

        if (!passkey || passkey.revoked_at) {
            throw passkeyNotFound();
        }

        const revoked =
            await revokeExpertPasskey(
                passkeyId,
                expertId,
                db
            );

        if (!revoked) {
            throw passkeyNotFound();
        }

        // PostgreSQL trigger automatically revokes
        // associated sessions and refresh tokens.

        await createExpertSecurityEvent(
            {
                expertId,
                sessionId,

                eventType:
                    EXPERT_SECURITY_EVENTS
                        .PASSKEY_REVOKED
            },
            db
        );

        return {
            revoked: true,

            passkeyId: revoked.passkey_id,

            currentSessionRevoked:
                session.passkey_id ===
                revoked.passkey_id
        };
    });
};