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
    findExpertLoginCredentials,
    lockExpertAuthIdentity
} from "../../models/booking/expertSession.model.js";

import {
    createAuthChallenge,
    lockActiveAuthChallenge,
    consumeAuthChallenge
} from "../../models/booking/authChallenge.model.js";

import {
    findActiveExpertPasskeys,
    findExpertPasskeyByCredentialId,
    lockExpertPasskey,
    updateExpertPasskeyUsage
} from "../../models/booking/expertPasskey.model.js";

import {
    isExpertAuthEligible,
    expertIdentityVersionsMatch,
    issueAuthenticatedExpertSession
} from "./expertAuth.service.js";

const CONFIG = EXPERT_WEBAUTHN_CONFIG;

const CHALLENGE_TYPE =
    CONFIG.AUTHENTICATION_CHALLENGE_TYPE;


// ============================================
// GENERIC AUTHENTICATION ERROR
// ============================================

const invalidAuthentication = () =>
    new AppError(
        "Invalid or expired passkey authentication",
        401
    );


// ============================================
// VALIDATE CREDENTIAL ID
// ============================================

export const isValidCredentialId = (value) => {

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
// EXTRACT AUTHENTICATION CHALLENGE
// ============================================

export const extractChallenge = (response) => {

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
            decoded.toString("base64url") !== encoded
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

        hashExpertWebAuthnChallenge(data.challenge);

        return data.challenge;

    } catch {
        throw invalidAuthentication();
    }
};


// ============================================
// VALIDATE OPTIONAL USER HANDLE
// ============================================

export const isValidUserHandle = (
    response,
    expertId
) => {

    const handle =
        response?.response?.userHandle;

    // Username-first authentication may omit it.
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
// GENERATE AUTHENTICATION OPTIONS
// ============================================

export const generateExpertPasskeyAuthentication =
async ({ username }) => {

    const { rpID } =
        getExpertWebAuthnConfig();

    if (
        typeof username !== "string" ||
        !/^[A-Za-z][A-Za-z0-9_]{2,79}$/
            .test(username.trim())
    ) {
        throw invalidAuthentication();
    }

    const credentials =
        await findExpertLoginCredentials(
            username.trim()
        );

    return withExpertTransaction(async (db) => {

        let expert = null;
        let passkeys = [];

        if (credentials) {

            const candidate =
                await lockExpertAuthIdentity(
                    credentials.expert_id,
                    db
                );

            if (
                isExpertAuthEligible(candidate) &&
                candidate.expert_username.toLowerCase() ===
                    username.trim().toLowerCase()
            ) {

                expert = candidate;

                const activePasskeys =
                    await findActiveExpertPasskeys(
                        expert.expert_id,
                        db
                    );

                passkeys = activePasskeys.filter(
                    (passkey) =>
                        expertIdentityVersionsMatch(
                            passkey.email_identity_version,
                            expert.email_identity_version
                        )
                );
            }
        }

        // Return a structurally valid response even
        // for unknown or ineligible accounts.

        const allowCredentials =
            passkeys.length > 0
                ? passkeys.map((passkey) => ({
                    id: passkey.credential_id,
                    transports: passkey.transports
                }))
                : [{
                    id: crypto.randomBytes(32)
                        .toString("base64url")
                }];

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

                userVerification:
                    CONFIG.USER_VERIFICATION,

                allowCredentials
            });

        await createAuthChallenge(
            {
                expertId:
                    expert?.expert_id || null,

                challengeHash:
                    hashExpertWebAuthnChallenge(
                        options.challenge
                    ),

                challengeType: CHALLENGE_TYPE,

                emailIdentityVersion:
                    expert?.email_identity_version ||
                    null,

                expiryMinutes:
                    CONFIG.CHALLENGE_EXPIRY_MINUTES
            },
            db
        );

        return options;
    });
};


// ============================================
// VERIFY PASSKEY AUTHENTICATION
// ============================================

export const verifyExpertPasskeyAuthentication =
async ({
    response,
    device = {}
}) => {

    const { rpID, origin } =
        getExpertWebAuthnConfig();

    if (
        !isValidCredentialId(response?.id) ||
        response.rawId !== response.id ||
        response.type !== "public-key"
    ) {
        throw invalidAuthentication();
    }

    const challenge =
        extractChallenge(response);

    const challengeHash =
        hashExpertWebAuthnChallenge(challenge);

    const candidate =
        await findExpertPasskeyByCredentialId(
            response.id
        );

    if (!candidate) {
        throw invalidAuthentication();
    }

    const result =
        await withExpertTransaction(async (db) => {

            // Consistent identity-first lock order.

            const expert =
                await lockExpertAuthIdentity(
                    candidate.expert_id,
                    db
                );

            if (!isExpertAuthEligible(expert)) {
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
                storedChallenge.expert_id !==
                    expert.expert_id ||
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
        new Date(storedChallenge.created_at)
) {
    return { denied: true };
}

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
                    expert.expert_id
                )
            ) {
                return { denied: true };
            }

            const storedCounter =
                Number(passkey.counter);

            if (
                !Number.isSafeInteger(storedCounter) ||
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

                            counter: storedCounter,

                            transports: passkey.transports
                        }
                    });

            } catch {

                // Do not expose verifier errors or
                // untrusted authenticator data.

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

                        expertId:
                            expert.expert_id,

                        counter:
                            info.newCounter,

                        backedUp:
                            info.credentialBackedUp
                    },
                    db
                );

            if (!updated) {
                throw invalidAuthentication();
            }

            const auth =
                await issueAuthenticatedExpertSession(
                    {
                        expert,

                        authenticationMethod:
                            "passkey",

                        passkeyId:
                            passkey.passkey_id,

                        device
                    },
                    db
                );

            return { auth };
        });

    // Commit consumed challenges before returning
    // authentication errors.

    if (result.denied) {
        throw invalidAuthentication();
    }

    return result.auth;
};