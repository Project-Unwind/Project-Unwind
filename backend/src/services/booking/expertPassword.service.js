import crypto from "node:crypto";

import AppError from "../../utils/AppError.js";

import {
    createPasswordHash
} from "../password.service.js";
import {
    EXPERT_SECURITY_EVENTS,
    createExpertSecurityEvent
} from "../../models/booking/expertSecurityEvent.model.js";
import {
    withExpertTransaction,
    findExpertLoginCredentials,
    lockExpertAuthIdentity,
    getExpertDatabaseTime,
    updateExpertPassword,
    revokeAllExpertSessions
} from "../../models/booking/expertSession.model.js";

import {
    createAuthChallenge,
    findActiveAuthChallenge,
    lockActiveAuthChallenge,
    consumeAuthChallenge,
    invalidateExpertChallenges,
    findLatestExpertChallenge
} from "../../models/booking/authChallenge.model.js";
import {
    revokeAllExpertPasskeys
} from "../../models/booking/expertPasskey.model.js";
import {
    isExpertAuthEligible,
    expertIdentityVersionsMatch
} from "./expertAuth.service.js";

import {
    sendExpertPasswordResetEmail
} from "./expertEmail.service.js";


// ============================================
// CONFIGURATION
// ============================================

export const EXPERT_PASSWORD_RESET_CONFIG =
    Object.freeze({
        CHALLENGE_TYPE: "password_reset",
        EXPIRY_MINUTES: 15,
        RESEND_COOLDOWN_SECONDS: 60,
        MIN_PASSWORD_LENGTH: 12,
        MAX_PASSWORD_BYTES: 72
    });

const CHALLENGE_TYPE =
    EXPERT_PASSWORD_RESET_CONFIG.CHALLENGE_TYPE;


// ============================================
// GENERIC RESPONSE
// ============================================

const genericResetResponse = () => ({
    message:
        "If an eligible expert account exists, " +
        "password reset instructions will be sent."
});

const invalidResetToken = () =>
    new AppError(
        "Invalid or expired password reset link",
        400
    );


// ============================================
// TOKEN GENERATION AND HASHING
// ============================================

const hashResetToken = (token) => {
    if (
        typeof token !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(token)
    ) {
        throw invalidResetToken();
    }

    return crypto
        .createHash("sha256")
        .update(token)
        .digest("hex");
};

const createResetToken = () => {
    const token = crypto
        .randomBytes(32)
        .toString("base64url");

    return {
        token,
        tokenHash: hashResetToken(token)
    };
};


// ============================================
// PASSWORD VALIDATION
// ============================================

const validateNewPassword = (password) => {
    if (
        typeof password !== "string" ||
        password.length <
            EXPERT_PASSWORD_RESET_CONFIG
                .MIN_PASSWORD_LENGTH ||
        Buffer.byteLength(password, "utf8") >
            EXPERT_PASSWORD_RESET_CONFIG
                .MAX_PASSWORD_BYTES
    ) {
        throw new AppError(
            "Password must contain at least 12 characters " +
            "and must not exceed 72 UTF-8 bytes",
            400
        );
    }
};


// ============================================
// REQUEST EXPERT PASSWORD RESET
// ============================================

export const requestExpertPasswordReset = async (
    { username },
    {
        sendReset = sendExpertPasswordResetEmail
    } = {}
) => {
    if (
        typeof username !== "string" ||
        username.trim().length === 0 ||
        username.trim().length > 80
    ) {
        return genericResetResponse();
    }

    const normalizedUsername = username.trim();

    const credentials =
        await findExpertLoginCredentials(
            normalizedUsername
        );

    if (!credentials) {
        return genericResetResponse();
    }

    const delivery = await withExpertTransaction(
        async (db) => {

            const expert =
                await lockExpertAuthIdentity(
                    credentials.expert_id,
                    db
                );

            if (
                !isExpertAuthEligible(expert) ||
                !expert.email ||
                expert.expert_username.toLowerCase() !==
                    normalizedUsername.toLowerCase()
            ) {
                return null;
            }

            const latest =
                await findLatestExpertChallenge(
                    expert.expert_id,
                    CHALLENGE_TYPE,
                    db
                );

            const now =
                await getExpertDatabaseTime(db);

            // Enforce resend cooldown while holding
            // the expert identity lock.

            if (latest) {
                const elapsed =
                    now.getTime() -
                    new Date(
                        latest.created_at
                    ).getTime();

                if (
                    elapsed <
                    EXPERT_PASSWORD_RESET_CONFIG
                        .RESEND_COOLDOWN_SECONDS * 1000
                ) {
                    return null;
                }
            }

            // Invalidate previous reset links.

            await invalidateExpertChallenges(
                expert.expert_id,
                CHALLENGE_TYPE,
                db
            );

            const reset = createResetToken();

            const challenge =
                await createAuthChallenge(
                    {
                        expertId: expert.expert_id,

                        challengeHash:
                            reset.tokenHash,

                        challengeType:
                            CHALLENGE_TYPE,

                        emailIdentityVersion:
                            String(
                                expert.email_identity_version
                            ),

                        expiryMinutes:
                            EXPERT_PASSWORD_RESET_CONFIG
                                .EXPIRY_MINUTES
                    },
                    db
                );

                      await createExpertSecurityEvent(
                {
                    expertId: expert.expert_id,
                    eventType:
                        EXPERT_SECURITY_EVENTS.PASSWORD_RESET_REQUESTED
                },
                db
            );

            return {
                challengeId:
                    challenge.challenge_id,

                expertId: expert.expert_id,

                userId: expert.user_id,

                recipientEmail: expert.email,

                displayName: expert.display_name,

                resetToken: reset.token
            };
        }
    );

    if (!delivery) {
        return genericResetResponse();
    }

    // Email delivery occurs after transaction commit.
    // Do not hold database locks during network calls.

    try {
        const result = await sendReset({
            userId: delivery.userId,
            recipientEmail:
                delivery.recipientEmail,
            displayName:
                delivery.displayName,
            resetToken:
                delivery.resetToken
        });

        if (result?.success !== true) {
            console.error(
                "[BOOKING] Expert password reset email failed",
                {
                    expertId: delivery.expertId,
                    challengeId:
                        delivery.challengeId
                }
            );
        }

    } catch {
        console.error(
            "[BOOKING] Expert password reset email failed",
            {
                expertId: delivery.expertId,
                challengeId:
                    delivery.challengeId
            }
        );
    }

    return genericResetResponse();
};


// ============================================
// COMPLETE EXPERT PASSWORD RESET
// ============================================

export const resetExpertPassword = async ({
    token,
    newPassword
}) => {
    validateNewPassword(newPassword);

    const tokenHash = hashResetToken(token);

    // Preliminary lookup before expensive hashing.

    const metadata =
        await findActiveAuthChallenge(
            tokenHash,
            CHALLENGE_TYPE
        );

    if (!metadata || !metadata.expert_id) {
        throw invalidResetToken();
    }

    // Hash outside the database transaction.

    const passwordHash =
        await createPasswordHash(newPassword);

    return withExpertTransaction(async (db) => {

        // Maintain expert-first lock ordering.

        const expert =
            await lockExpertAuthIdentity(
                metadata.expert_id,
                db
            );

        if (!isExpertAuthEligible(expert)) {
            throw invalidResetToken();
        }

        const challenge =
            await lockActiveAuthChallenge(
                tokenHash,
                CHALLENGE_TYPE,
                db
            );

        if (
            !challenge ||
            challenge.expert_id !==
                expert.expert_id ||
            !expertIdentityVersionsMatch(
                challenge.email_identity_version,
                expert.email_identity_version
            )
        ) {
            throw invalidResetToken();
        }

        // Consume the token atomically.

        const consumed =
            await consumeAuthChallenge(
                challenge.challenge_id,
                CHALLENGE_TYPE,
                db
            );

        if (!consumed) {
            throw invalidResetToken();
        }

        const updated =
            await updateExpertPassword(
                expert.expert_id,
                passwordHash,
                db
            );

        if (!updated) {
            throw invalidResetToken();
        }

        // Invalidate any other outstanding reset links.

        await invalidateExpertChallenges(
            expert.expert_id,
            CHALLENGE_TYPE,
            db
        );

        // Terminate every existing expert session.

               const revokedSessions =
            await revokeAllExpertSessions(
                expert.expert_id,
                "password_reset",
                db
            );
            await revokeAllExpertPasskeys(
    expert.expert_id,
    db
);

        await createExpertSecurityEvent(
            {
                expertId: expert.expert_id,
                eventType:
                    EXPERT_SECURITY_EVENTS.PASSWORD_RESET_COMPLETED,
                revokedSessions
            },
            db
        );

        return {
            passwordReset: true,

            message:
                "Expert password reset successfully. " +
                "Please log in again."
        };
    });
};