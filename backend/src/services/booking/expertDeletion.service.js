import crypto from "node:crypto";

import {
    generateAuthenticationOptions,
    verifyAuthenticationResponse
} from "@simplewebauthn/server";

import AppError from "../../utils/AppError.js";

import {
    EXPERT_WEBAUTHN_CONFIG,
    getExpertWebAuthnConfig,
    generateExpertWebAuthnChallenge,
    hashExpertWebAuthnChallenge,
    getExpertWebAuthnUserHandle
} from "../../utils/booking/expertWebAuthn.js";

import {
    withExpertTransaction,
    lockExpertAuthIdentity,
    lockExpertSession,
    getExpertDatabaseTime
} from "../../models/booking/expertSession.model.js";

import {
    createAuthChallenge,
    lockActiveAuthChallenge,
    consumeAuthChallenge,
    invalidateExpertChallenges
} from "../../models/booking/authChallenge.model.js";

import {
    findActiveExpertPasskeys,
    findExpertPasskeyByCredentialId,
    lockExpertPasskey,
    updateExpertPasskeyUsage
} from "../../models/booking/expertPasskey.model.js";

import {
    getExpertDeletionBlockers,
    expireExpertDeletionRequests,
    findActiveExpertDeletionRequest,
    createExpertDeletionRequest,
    lockExpertDeletionRequest,
    cancelExpertDeletionRequest,
    bindExpertDeletionChallenge,
    markExpertDeletionVerified,
    completeVerifiedExpertDeletion
} from "../../models/booking/expertDeletion.model.js";

import {
    isExpertAuthEligible,
    expertIdentityVersionsMatch
} from "./expertAuth.service.js";


const CONFIG = EXPERT_WEBAUTHN_CONFIG;

const CHALLENGE_TYPE = "expert_account_deletion";

const CHALLENGE_EXPIRY_MINUTES = 5;


// ============================================
// ERROR HELPERS
// ============================================

const invalidSession = () =>
    new AppError(
        "Invalid or expired expert session",
        401
    );

const invalidVerification = () =>
    new AppError(
        "Invalid or expired deletion verification",
        401
    );

const invalidRequest = () =>
    new AppError(
        "Invalid or expired deletion request",
        409
    );


// ============================================
// LOCK AUTHENTICATED IDENTITY
// ============================================

const lockDeletionIdentity = async (
    expertId,
    sessionId,
    db
) => {

    const expert = await lockExpertAuthIdentity(
        expertId,
        db
    );

    if (!isExpertAuthEligible(expert)) {
        throw invalidSession();
    }

    const session = await lockExpertSession(
        sessionId,
        expertId,
        db
    );

    const now = await getExpertDatabaseTime(db);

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

    return {
        expert,
        session,
        now
    };
};


// ============================================
// VALIDATE CONFIRMATION
// ============================================

const validateConfirmation = (confirmation) => {

    if (confirmation !== "DELETE") {

        throw new AppError(
            "Type DELETE to confirm expert account deletion",
            400
        );
    }
};


// ============================================
// VALIDATE DELETION REASON
// ============================================

const normalizeReason = (reason) => {

    if (reason === undefined || reason === null) {
        return null;
    }

    if (
        typeof reason !== "string" ||
        reason.length > 1000 ||
        /[\u0000-\u001F\u007F]/.test(reason)
    ) {
        throw new AppError(
            "Invalid deletion reason",
            400
        );
    }

    return reason.trim() || null;
};


// ============================================
// VALIDATE CREDENTIAL IDENTIFIER
// ============================================

const isValidCredentialId = (value) => {

    return (
        typeof value === "string" &&
        value.length > 0 &&
        value.length <=
            CONFIG.MAX_CREDENTIAL_ID_LENGTH &&
        /^[A-Za-z0-9_-]+$/.test(value) &&
        Buffer.from(
            value,
            "base64url"
        ).toString("base64url") === value
    );
};


// ============================================
// EXTRACT CLIENT CHALLENGE
// ============================================

const extractChallenge = (response) => {

    try {

        const encoded =
            response?.response?.clientDataJSON;

        if (
            typeof encoded !== "string" ||
            encoded.length > 16384 ||
            !/^[A-Za-z0-9_-]+$/.test(encoded)
        ) {
            throw new Error();
        }

        const decoded = Buffer.from(
            encoded,
            "base64url"
        );

        if (
            decoded.toString("base64url") !==
            encoded
        ) {
            throw new Error();
        }

        const data = JSON.parse(
            decoded.toString("utf8")
        );

        if (
            data.type !== "webauthn.get" ||
            data.crossOrigin === true
        ) {
            throw new Error();
        }

        hashExpertWebAuthnChallenge(
            data.challenge
        );

        return data.challenge;

    } catch {
        throw invalidVerification();
    }
};


// ============================================
// VALIDATE OPTIONAL USER HANDLE
// ============================================

const isValidUserHandle = (
    response,
    expertId
) => {

    const handle =
        response?.response?.userHandle;

    if (
        handle === undefined ||
        handle === null
    ) {
        return true;
    }

    if (
        typeof handle !== "string" ||
        !/^[A-Za-z0-9_-]{22}$/.test(handle)
    ) {
        return false;
    }

    const expected = Buffer.from(
        getExpertWebAuthnUserHandle(expertId)
    );

    const received = Buffer.from(
        handle,
        "base64url"
    );

    return (
        received.toString("base64url") === handle &&
        received.length === expected.length &&
        crypto.timingSafeEqual(
            received,
            expected
        )
    );
};


// ============================================
// SAFE DELETION REQUEST RESPONSE
// ============================================

const buildDeletionResponse = (request) => {

    if (!request) {
        return null;
    }

    return {
        requestId: request.request_id,

        status: request.status,

        requestedAt: request.requested_at,

        expiresAt: request.expires_at,

        verifiedAt: request.verified_at,

        completedAt: request.completed_at,

        blockers: request.blocking_reasons || [],

        regularAccountPreserved: true
    };
};


// ============================================
// GET USABLE PASSKEYS
// ============================================

const getUsablePasskeys = async (
    expert,
    db
) => {

    const passkeys =
        await findActiveExpertPasskeys(
            expert.expert_id,
            db
        );

    return passkeys.filter(
        (passkey) =>
            !passkey.revoked_at &&
            expertIdentityVersionsMatch(
                passkey.email_identity_version,
                expert.email_identity_version
            )
    );
};


// ============================================
// CHECK DELETION ELIGIBILITY
// ============================================

export const getExpertDeletionEligibility = async ({
    expertId,
    sessionId
}) => {

    return withExpertTransaction(async (db) => {

        const { expert } =
            await lockDeletionIdentity(
                expertId,
                sessionId,
                db
            );

        const blockers =
            await getExpertDeletionBlockers(
                expertId,
                db
            );

        const passkeys =
            await getUsablePasskeys(
                expert,
                db
            );

        await expireExpertDeletionRequests(
            expertId,
            db
        );

        const activeRequest =
            await findActiveExpertDeletionRequest(
                expertId,
                db
            );

        return {

            eligible:
                blockers.length === 0 &&
                passkeys.length > 0,

            blockers,

            passkeyRequired: true,

            hasUsablePasskey:
                passkeys.length > 0,

            activeRequest:
                buildDeletionResponse(
                    activeRequest
                ),

            confirmationText: "DELETE",

            regularAccountPreserved: true
        };
    });
};


// ============================================
// START DELETION REQUEST
// ============================================

export const startExpertDeletion = async ({
    expertId,
    sessionId,
    reason
}) => {

    const normalizedReason =
        normalizeReason(reason);

    return withExpertTransaction(async (db) => {

        const { expert } =
            await lockDeletionIdentity(
                expertId,
                sessionId,
                db
            );

        const blockers =
            await getExpertDeletionBlockers(
                expertId,
                db
            );

        if (blockers.length > 0) {

            return {
                eligible: false,
                blockers
            };
        }

        const passkeys =
            await getUsablePasskeys(
                expert,
                db
            );

        if (passkeys.length === 0) {

            throw new AppError(
                "Register a passkey before deleting your expert account",
                409
            );
        }

        await expireExpertDeletionRequests(
            expertId,
            db
        );

        const existing =
            await findActiveExpertDeletionRequest(
                expertId,
                db
            );

        if (existing) {

            return {
                eligible: true,
                request:
                    buildDeletionResponse(existing)
            };
        }

        const request =
            await createExpertDeletionRequest(
                {
                    expertId,
                    reason: normalizedReason
                },
                db
            );

        return {
            eligible: true,

            request:
                buildDeletionResponse(request)
        };
    });
};


// ============================================
// CANCEL DELETION REQUEST
// ============================================

export const cancelExpertDeletion = async ({
    expertId,
    sessionId,
    requestId
}) => {

    return withExpertTransaction(async (db) => {

        await lockDeletionIdentity(
            expertId,
            sessionId,
            db
        );

        const request =
            await cancelExpertDeletionRequest(
                {
                    requestId,
                    expertId
                },
                db
            );

        if (!request) {
            throw invalidRequest();
        }

        await invalidateExpertChallenges(
            expertId,
            CHALLENGE_TYPE,
            db
        );

        return buildDeletionResponse(request);
    });
};


// ============================================
// GENERATE DELETION PASSKEY OPTIONS
// ============================================

export const generateExpertDeletionVerification =
async ({
    expertId,
    sessionId,
    requestId,
    confirmation
}) => {

    validateConfirmation(confirmation);

    const { rpID } =
        getExpertWebAuthnConfig();

    return withExpertTransaction(async (db) => {

        const { expert, now } =
            await lockDeletionIdentity(
                expertId,
                sessionId,
                db
            );

        const request =
            await lockExpertDeletionRequest(
                {
                    requestId,
                    expertId
                },
                db
            );

        if (
            !request ||
            request.status !==
                "pending_verification" ||
            new Date(request.expires_at) <= now
        ) {
            throw invalidRequest();
        }

        const blockers =
            await getExpertDeletionBlockers(
                expertId,
                db
            );

        if (blockers.length > 0) {

            return {
                eligible: false,
                blockers
            };
        }

        const passkeys =
            await getUsablePasskeys(
                expert,
                db
            );

        if (passkeys.length === 0) {

            throw new AppError(
                "No usable passkey available",
                409
            );
        }

        // Invalidate previous deletion challenges.

        await invalidateExpertChallenges(
            expertId,
            CHALLENGE_TYPE,
            db
        );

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

                timeout: CONFIG.TIMEOUT_MS,

                userVerification: "required",

                allowCredentials:
                    passkeys.map((passkey) => ({
                        id: passkey.credential_id,
                        transports:
                            passkey.transports
                    }))
            });

        const storedChallenge =
            await createAuthChallenge(
                {
                    expertId,
                    sessionId,

                    challengeHash:
                        hashExpertWebAuthnChallenge(
                            options.challenge
                        ),

                    challengeType: CHALLENGE_TYPE,

                    emailIdentityVersion:
                        expert.email_identity_version,

                    expiryMinutes:
                        CHALLENGE_EXPIRY_MINUTES
                },
                db
            );

        const bound =
            await bindExpertDeletionChallenge(
                {
                    requestId,
                    expertId,
                    sessionId,

                    challengeId:
                        storedChallenge.challenge_id
                },
                db
            );

        if (!bound) {
            throw invalidRequest();
        }

        return {
            eligible: true,

            requestId,

            options,

            expiresAt:
                storedChallenge.expires_at
        };
    });
};


// ============================================
// VERIFY PASSKEY AND COMPLETE DELETION
// ============================================

export const verifyAndCompleteExpertDeletion =
async ({
    expertId,
    sessionId,
    requestId,
    confirmation,
    response
}) => {

    validateConfirmation(confirmation);

    const { rpID, origin } =
        getExpertWebAuthnConfig();

    if (
        !isValidCredentialId(response?.id) ||
        response.rawId !== response.id ||
        response.type !== "public-key"
    ) {
        throw invalidVerification();
    }

    const challenge =
        extractChallenge(response);

    const challengeHash =
        hashExpertWebAuthnChallenge(challenge);

    const candidate =
        await findExpertPasskeyByCredentialId(
            response.id
        );

    if (
        !candidate ||
        candidate.expert_id !== expertId
    ) {
        throw invalidVerification();
    }

    let result;

    try {

        result =
            await withExpertTransaction(async (db) => {

                const { expert, now } =
                    await lockDeletionIdentity(
                        expertId,
                        sessionId,
                        db
                    );

                const request =
                    await lockExpertDeletionRequest(
                        {
                            requestId,
                            expertId
                        },
                        db
                    );

                if (
                    !request ||
                    request.status !==
                        "pending_verification" ||
                    request.verification_session_id !==
                        sessionId ||
                    new Date(request.expires_at) <= now
                ) {
                    return { denied: true };
                }

                const storedChallenge =
                    await lockActiveAuthChallenge(
                        challengeHash,
                        CHALLENGE_TYPE,
                        db
                    );

                if (
                    !storedChallenge ||

                    storedChallenge.challenge_id !==
                        request.verification_challenge_id ||

                    storedChallenge.expert_id !==
                        expertId ||

                    storedChallenge.session_id !==
                        sessionId ||

                    !expertIdentityVersionsMatch(
                        storedChallenge.email_identity_version,
                        expert.email_identity_version
                    )
                ) {
                    return { denied: true };
                }

                const passkey =
                    await lockExpertPasskey(
                        candidate.passkey_id,
                        expertId,
                        db
                    );

                if (
                    !passkey ||
                    passkey.revoked_at ||

                    passkey.credential_id !==
                        response.id ||

                    !expertIdentityVersionsMatch(
                        passkey.email_identity_version,
                        expert.email_identity_version
                    ) ||

                    new Date(passkey.created_at) >
                        new Date(
                            storedChallenge.created_at
                        )
                ) {
                    return { denied: true };
                }

                // Consume the challenge once.

                const consumed =
                    await consumeAuthChallenge(
                        storedChallenge.challenge_id,
                        CHALLENGE_TYPE,
                        db
                    );

                if (!consumed) {
                    return { denied: true };
                }

                if (
                    !isValidUserHandle(
                        response,
                        expertId
                    )
                ) {
                    return { denied: true };
                }

                const storedCounter =
                    Number(passkey.counter);

                if (
                    !Number.isSafeInteger(
                        storedCounter
                    ) ||
                    storedCounter < 0 ||
                    storedCounter > 4294967295
                ) {
                    return { denied: true };
                }

                let verification;

                try {

                    verification =
                        await verifyAuthenticationResponse({
                            response,

                            expectedChallenge:
                                challenge,

                            expectedOrigin:
                                origin,

                            expectedRPID:
                                rpID,

                            expectedType:
                                "webauthn.get",

                            requireUserVerification:
                                true,

                            credential: {

                                id:
                                    passkey.credential_id,

                                publicKey:
                                    new Uint8Array(
                                        passkey.public_key
                                    ),

                                counter:
                                    storedCounter,

                                transports:
                                    passkey.transports
                            }
                        });

                } catch {
                    return { denied: true };
                }

                if (
                    !verification.verified ||

                    !verification.authenticationInfo
                        ?.userVerified
                ) {
                    return { denied: true };
                }

                const info =
                    verification.authenticationInfo;

                if (
                    info.credentialID !==
                        passkey.credential_id ||

                    info.credentialDeviceType !==
                        passkey.device_type ||

                    !Number.isSafeInteger(
                        info.newCounter
                    ) ||

                    info.newCounter < 0 ||

                    info.newCounter > 4294967295 ||

                    (
                        (
                            storedCounter !== 0 ||
                            info.newCounter !== 0
                        ) &&
                        info.newCounter <= storedCounter
                    )
                ) {
                    return { denied: true };
                }

                const updated =
                    await updateExpertPasskeyUsage(
                        {
                            passkeyId:
                                passkey.passkey_id,

                            expertId,

                            counter:
                                info.newCounter,

                            backedUp:
                                info.credentialBackedUp
                        },
                        db
                    );

                if (!updated) {
                    throw invalidVerification();
                }

                // Mark verified only after successful
                // cryptographic verification.

                const verified =
                    await markExpertDeletionVerified(
                        {
                            requestId,
                            expertId,
                            sessionId,

                            challengeId:
                                storedChallenge.challenge_id
                        },
                        db
                    );

                if (!verified) {
                    throw invalidRequest();
                }

                // Execute offboarding in the same
                // transaction as passkey verification.

                const deletion =
                    await completeVerifiedExpertDeletion(
                        {
                            expertId,
                            requestId,
                            sessionId
                        },
                        db
                    );

                return {
                    deletion
                };
            });

    } catch (error) {

        if (
            ["40001", "40P01", "55P03"]
                .includes(error.code)
        ) {

            throw new AppError(
                "Account deletion is temporarily unavailable. Generate a new verification challenge and retry.",
                503
            );
        }

        throw error;
    }

    // Commit consumed challenges before returning
    // cryptographic verification errors.

    if (result.denied) {
        throw invalidVerification();
    }

    return result.deletion;
};