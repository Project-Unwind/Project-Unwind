import bcrypt from "bcrypt";

import {
    generateAuthenticationOptions,
    verifyAuthenticationResponse
} from "@simplewebauthn/server";

import AppError from "../../utils/AppError.js";

import {
    createPasswordHash
} from "../password.service.js";

import {
    withExpertTransaction,
    findExpertLoginCredentials,
    lockExpertAuthIdentity,
    lockValidExpertSession,
    updateExpertUsername,
    updateExpertPassword,
    revokeAllExpertSessions
} from "../../models/booking/expertSession.model.js";

import {
    createAuthChallenge,
    lockActiveAuthChallenge,
    consumeAuthChallenge,
    invalidateExpertChallenges
} from "../../models/booking/authChallenge.model.js";

import {
    findActiveExpertPasskeys,
    lockExpertPasskey,
    updateExpertPasskeyUsage
} from "../../models/booking/expertPasskey.model.js";

import {
    EXPERT_SECURITY_EVENTS,
    createExpertSecurityEvent
} from "../../models/booking/expertSecurityEvent.model.js";

import {
    isExpertAuthEligible,
    expertIdentityVersionsMatch
} from "./expertAuth.service.js";

import {
    isValidCredentialId,
    extractChallenge,
    isValidUserHandle
} from "./expertPasskeyAuthentication.service.js";

import {
    getExpertWebAuthnConfig,
    generateExpertWebAuthnChallenge,
    hashExpertWebAuthnChallenge
} from "../../utils/booking/expertWebAuthn.js";

import {
    expertChangeUsernameSchema,
    expertChangePasswordSchema,
    expertCredentialVerificationSchema,
    expertUsernameAvailabilitySchema
} from "../../validators/booking/expertAuth.validator.js";

const PURPOSES = Object.freeze({
    username_change: "expert_username_change",
    password_change: "expert_password_change"
});


// ============================================
// VALIDATE AUTHENTICATED EXPERT
// ============================================

const authorizeCredentialChange = async (
    context,
    db
) => {
    const expert = await lockExpertAuthIdentity(
        context.expertId,
        db
    );

    if (!isExpertAuthEligible(expert)) {
        throw new AppError(
            "Expert account is not eligible",
            403
        );
    }

    const session = await lockValidExpertSession(
        {
            expertId: expert.expert_id,
            sessionId: context.sessionId,
            emailIdentityVersion:
                expert.email_identity_version
        },
        db
    );

    if (!session) {
        throw new AppError(
            "Expert session has expired",
            401
        );
    }

    return expert;
};


// ============================================
// VERIFY CURRENT PASSWORD
// ============================================

const verifyCurrentPassword = async (
    expert,
    password
) => {
    const valid = await bcrypt.compare(
        password,
        expert.expert_password_hash
    );

    if (!valid) {
        throw new AppError(
            "Current password is incorrect",
            403
        );
    }
};


// ============================================
// GET ELIGIBLE PASSKEYS
// ============================================

const getEligiblePasskeys = async (
    expert,
    db
) => {
    const passkeys = await findActiveExpertPasskeys(
        expert.expert_id,
        db
    );

    return passkeys.filter(passkey =>
        expertIdentityVersionsMatch(
            passkey.email_identity_version,
            expert.email_identity_version
        )
    );
};


// ============================================
// CHECK USERNAME AVAILABILITY
// ============================================

export const checkExpertUsernameAvailability =
async (context, payload) => {

    const { username } =
        expertUsernameAvailabilitySchema.parse(payload);

    return withExpertTransaction(async db => {
        const expert =
            await authorizeCredentialChange(
                context,
                db
            );

        const existing =
            await findExpertLoginCredentials(
                username,
                db
            );

        return {
            username,

            available:
                !existing ||
                existing.expert_id === expert.expert_id,

            unchanged:
                username.toLowerCase() ===
                expert.expert_username.toLowerCase()
        };
    });
};


// ============================================
// GENERATE CREDENTIAL VERIFICATION OPTIONS
// ============================================

export const generateCredentialVerification =
async (context, payload) => {

    const {
        purpose,
        currentPassword
    } = expertCredentialVerificationSchema.parse(
        payload
    );

    return withExpertTransaction(async db => {

        const expert =
            await authorizeCredentialChange(
                context,
                db
            );

        await verifyCurrentPassword(
            expert,
            currentPassword
        );

        const passkeys = await getEligiblePasskeys(
            expert,
            db
        );

        if (!passkeys.length) {
            return {
                passkeyRequired: false
            };
        }

        const challengeType = PURPOSES[purpose];

        const { rpID } =
            getExpertWebAuthnConfig();

        const challenge =
            generateExpertWebAuthnChallenge();

        const options =
            await generateAuthenticationOptions({
                rpID,

                challenge: new Uint8Array(
                    Buffer.from(
                        challenge,
                        "base64url"
                    )
                ),

                timeout: 60000,

                userVerification: "required",

                allowCredentials:
                    passkeys.map(passkey => ({
                        id: passkey.credential_id,
                        transports: passkey.transports
                    }))
            });

        await invalidateExpertChallenges(
            expert.expert_id,
            challengeType,
            db
        );

        await createAuthChallenge(
            {
                expertId: expert.expert_id,

                sessionId: context.sessionId,

                challengeHash:
                    hashExpertWebAuthnChallenge(
                        options.challenge
                    ),

                challengeType,

                emailIdentityVersion:
                    String(expert.email_identity_version),

                expiryMinutes: 5
            },
            db
        );

        return {
            passkeyRequired: true,
            options
        };
    });
};


// ============================================
// VERIFY PURPOSE-BOUND PASSKEY
// ============================================

const verifyCredentialPasskey = async (
    {
        expert,
        sessionId,
        purpose,
        response
    },
    db
) => {

    const passkeys = await getEligiblePasskeys(
        expert,
        db
    );

    if (!passkeys.length) {
        return !response;
    }

    if (
        !response ||
        !isValidCredentialId(response.id) ||
        response.rawId !== response.id ||
        response.type !== "public-key"
    ) {
        return false;
    }

    let challenge;

    try {
        challenge = extractChallenge(response);
    } catch {
        return false;
    }

    const challengeType = PURPOSES[purpose];

    const storedChallenge =
        await lockActiveAuthChallenge(
            hashExpertWebAuthnChallenge(challenge),
            challengeType,
            db
        );

    if (
        !storedChallenge ||
        storedChallenge.expert_id !== expert.expert_id ||
        storedChallenge.session_id !== sessionId ||
        !expertIdentityVersionsMatch(
            storedChallenge.email_identity_version,
            expert.email_identity_version
        )
    ) {
        return false;
    }

    const consumed = await consumeAuthChallenge(
        storedChallenge.challenge_id,
        challengeType,
        db
    );

    if (!consumed) {
        return false;
    }

    const candidate = passkeys.find(
        passkey =>
            passkey.credential_id === response.id
    );

    if (!candidate) {
        return false;
    }

    const passkey = await lockExpertPasskey(
        candidate.passkey_id,
        expert.expert_id,
        db
    );

    if (
        !passkey ||
        passkey.revoked_at ||
        passkey.credential_id !== response.id ||
        !expertIdentityVersionsMatch(
            passkey.email_identity_version,
            expert.email_identity_version
        ) ||
        new Date(passkey.created_at) >
            new Date(storedChallenge.created_at) ||
        !isValidUserHandle(
            response,
            expert.expert_id
        )
    ) {
        return false;
    }

    const counter = Number(passkey.counter);

    if (
        !Number.isSafeInteger(counter) ||
        counter < 0 ||
        counter > 4294967295
    ) {
        return false;
    }

    const { rpID, origin } =
        getExpertWebAuthnConfig();

    let verification;

    try {
        verification =
            await verifyAuthenticationResponse({
                response,

                expectedChallenge: challenge,

                expectedOrigin: origin,

                expectedRPID: rpID,

                expectedType: "webauthn.get",

                requireUserVerification: true,

                credential: {
                    id: passkey.credential_id,

                    publicKey: new Uint8Array(
                        passkey.public_key
                    ),

                    counter,

                    transports: passkey.transports
                }
            });
    } catch {
        return false;
    }

    const info = verification.authenticationInfo;

    if (
        !verification.verified ||
        !info?.userVerified ||
        info.credentialID !== passkey.credential_id ||
        info.credentialDeviceType !== passkey.device_type ||
        !Number.isSafeInteger(info.newCounter) ||
        info.newCounter < 0 ||
        info.newCounter > 4294967295 ||
        (
            (counter !== 0 || info.newCounter !== 0) &&
            info.newCounter <= counter
        )
    ) {
        return false;
    }

    const updated = await updateExpertPasskeyUsage(
        {
            passkeyId: passkey.passkey_id,
            expertId: expert.expert_id,
            counter: info.newCounter,
            backedUp: info.credentialBackedUp
        },
        db
    );

    return Boolean(updated);
};


// ============================================
// INVALIDATE OLD AUTHORIZATION
// ============================================

const finalizeCredentialChange = async (
    expert,
    sessionId,
    purpose,
    db
) => {

    for (const challengeType of [
        "password_reset",
        "password_setup",
        "passkey_registration",
        "passkey_authentication",
        "expert_account_deletion",
        "expert_username_change",
        "expert_password_change"
    ]) {
        await invalidateExpertChallenges(
            expert.expert_id,
            challengeType,
            db
        );
    }

    const revokedSessions =
        await revokeAllExpertSessions(
            expert.expert_id,
            purpose,
            db
        );

    await createExpertSecurityEvent(
        {
            expertId: expert.expert_id,

            sessionId,

            eventType:
                purpose === "username_change"
                    ? EXPERT_SECURITY_EVENTS.USERNAME_CHANGED
                    : EXPERT_SECURITY_EVENTS.PASSWORD_CHANGED,

            revokedSessions
        },
        db
    );

    return revokedSessions;
};


// ============================================
// CHANGE EXPERT USERNAME
// ============================================

export const changeExpertUsername =
async (context, payload) => {

    const {
        newUsername,
        currentPassword,
        passkeyResponse
    } = expertChangeUsernameSchema.parse(payload);

    let result;

    try {
        result = await withExpertTransaction(async db => {

            const expert =
                await authorizeCredentialChange(
                    context,
                    db
                );

            await verifyCurrentPassword(
                expert,
                currentPassword
            );

            if (
                newUsername.toLowerCase() ===
                expert.expert_username.toLowerCase()
            ) {
                throw new AppError(
                    "Choose a different username",
                    400
                );
            }

            const existing =
                await findExpertLoginCredentials(
                    newUsername,
                    db
                );

            if (existing) {
                throw new AppError(
                    "Username is unavailable",
                    409
                );
            }

            const verified =
                await verifyCredentialPasskey(
                    {
                        expert,
                        sessionId: context.sessionId,
                        purpose: "username_change",
                        response: passkeyResponse
                    },
                    db
                );

            if (!verified) {
                return { denied: true };
            }

            const updated =
                await updateExpertUsername(
                    expert.expert_id,
                    newUsername,
                    db
                );

            if (!updated) {
                throw new AppError(
                    "Unable to update username",
                    409
                );
            }

            const revokedSessions =
                await finalizeCredentialChange(
                    expert,
                    context.sessionId,
                    "username_change",
                    db
                );

            return {
                usernameChanged: true,
                expertUsername: updated.expert_username,
                revokedSessions,
                requiresLogin: true
            };
        });

    } catch (error) {
        if (error.code === "23505") {
            throw new AppError(
                "Username is unavailable",
                409
            );
        }

        throw error;
    }

    if (result.denied) {
        throw new AppError(
            "Fresh passkey verification is required",
            403
        );
    }

    return result;
};


// ============================================
// CHANGE EXPERT PASSWORD
// ============================================

export const changeExpertPassword =
async (context, payload) => {

    const {
        currentPassword,
        newPassword,
        passkeyResponse
    } = expertChangePasswordSchema.parse(payload);

    const result =
        await withExpertTransaction(async db => {

            const expert =
                await authorizeCredentialChange(
                    context,
                    db
                );

            await verifyCurrentPassword(
                expert,
                currentPassword
            );

            const verified =
                await verifyCredentialPasskey(
                    {
                        expert,
                        sessionId: context.sessionId,
                        purpose: "password_change",
                        response: passkeyResponse
                    },
                    db
                );

            if (!verified) {
                return { denied: true };
            }

            const passwordHash =
                await createPasswordHash(newPassword);

            const updated =
                await updateExpertPassword(
                    expert.expert_id,
                    passwordHash,
                    db
                );

            if (!updated) {
                throw new AppError(
                    "Unable to update password",
                    409
                );
            }

            const revokedSessions =
                await finalizeCredentialChange(
                    expert,
                    context.sessionId,
                    "password_change",
                    db
                );

            return {
                passwordChanged: true,
                revokedSessions,
                requiresLogin: true
            };
        });

    if (result.denied) {
        throw new AppError(
            "Fresh passkey verification is required",
            403
        );
    }

    return result;
};