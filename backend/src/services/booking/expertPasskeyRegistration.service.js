import bcrypt from "bcrypt";

import {
    generateRegistrationOptions,
    verifyRegistrationResponse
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
    findAuthenticatedExpertSession,
    getExpertDatabaseTime
} from "../../models/booking/expertSession.model.js";

import {
    createAuthChallenge,
    lockActiveAuthChallenge,
    consumeAuthChallenge
} from "../../models/booking/authChallenge.model.js";

import {
    createExpertPasskey,
    findExpertCredentialIds,
    countActiveExpertPasskeys
} from "../../models/booking/expertPasskey.model.js";

import {
    EXPERT_SECURITY_EVENTS,
    createExpertSecurityEvent
} from "../../models/booking/expertSecurityEvent.model.js";

import {
    isExpertAuthEligible,
    expertIdentityVersionsMatch
} from "./expertAuth.service.js";

const CONFIG = EXPERT_WEBAUTHN_CONFIG;

const CHALLENGE_TYPE =
    CONFIG.REGISTRATION_CHALLENGE_TYPE;

// Explicit, widely supported algorithms.
// ES256, RS256 and EdDSA.
const SUPPORTED_ALGORITHMS = [-7, -257, -8];


// ============================================
// SAFE ERRORS
// ============================================

const invalidSession = () =>
    new AppError(
        "Invalid or expired expert session",
        401
    );

const invalidRegistration = () =>
    new AppError(
        "Invalid or expired passkey registration",
        400
    );

const invalidPassword = () =>
    new AppError(
        "Incorrect expert password",
        401
    );


// ============================================
// SAFE PASSKEY RESPONSE
// ============================================

const buildPasskeyResponse = (passkey) => ({
    passkeyId: passkey.passkey_id,
    deviceName: passkey.device_name,
    deviceType: passkey.device_type,
    backedUp: passkey.backed_up,
    transports: passkey.transports,
    createdAt: passkey.created_at,
    lastUsedAt: passkey.last_used_at
});


// ============================================
// VALIDATE DEVICE NAME
// ============================================

const normalizeDeviceName = (value) => {
    if (value === undefined || value === null) {
        return "Passkey";
    }

    if (typeof value !== "string") {
        throw new AppError(
            "Invalid passkey name",
            400
        );
    }

    const name = value
        .replace(/[\u0000-\u001F\u007F]/g, "")
        .trim();

    if (
        !name ||
        name.length > CONFIG.MAX_DEVICE_NAME_LENGTH
    ) {
        throw new AppError(
            "Invalid passkey name",
            400
        );
    }

    return name;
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
            decoded.toString("base64url") !== encoded
        ) {
            throw new Error();
        }

        const data = JSON.parse(
            decoded.toString("utf8")
        );

        if (
            data.type !== "webauthn.create" ||
            data.crossOrigin === true
        ) {
            throw new Error();
        }

        // Validates canonical encoding and length.
        hashExpertWebAuthnChallenge(data.challenge);

        return data.challenge;

    } catch {
        throw invalidRegistration();
    }
};


// ============================================
// LOCK AND VALIDATE EXPERT SESSION
// ============================================

const lockRegistrationIdentity = async (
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

    return { expert, session };
};


// ============================================
// GENERATE REGISTRATION OPTIONS
// ============================================

export const generateExpertPasskeyRegistration =
async ({
    expertId,
    sessionId,
    password
}) => {

    const { rpName, rpID } =
        getExpertWebAuthnConfig();

    if (
        typeof password !== "string" ||
        password.length === 0 ||
        Buffer.byteLength(password, "utf8") > 72
    ) {
        throw invalidPassword();
    }

    // Preliminary authenticated session lookup.
    const authenticated =
        await findAuthenticatedExpertSession(
            expertId,
            sessionId
        );

    if (!authenticated) {
        throw invalidSession();
    }

    // Obtain a credential snapshot without keeping
    // database locks during expensive bcrypt work.
    const passwordHash =
        await withExpertTransaction(async (db) => {
            const { expert } =
                await lockRegistrationIdentity(
                    expertId,
                    sessionId,
                    db
                );

            return expert.expert_password_hash;
        });

    const matches = await bcrypt.compare(
        password,
        passwordHash
    );

    if (!matches) {
        throw invalidPassword();
    }

    return withExpertTransaction(async (db) => {

        const { expert } =
            await lockRegistrationIdentity(
                expertId,
                sessionId,
                db
            );

        // Reject a password changed during verification.
        if (
            expert.expert_password_hash !== passwordHash
        ) {
            throw invalidPassword();
        }

        const activeCount =
            await countActiveExpertPasskeys(
                expertId,
                db
            );

        if (
            activeCount >= CONFIG.MAX_ACTIVE_PASSKEYS
        ) {
            throw new AppError(
                "Maximum number of passkeys reached",
                409
            );
        }

        const existingCredentials =
            await findExpertCredentialIds(
                expertId,
                db
            );

        const challenge =
            generateExpertWebAuthnChallenge();

        const options =
            await generateRegistrationOptions({
                rpName,
                rpID,

                userName: expert.expert_username,

                userDisplayName: expert.display_name,

                userID:
                    getExpertWebAuthnUserHandle(
                        expertId
                    ),

                // Supply raw bytes to avoid double encoding.
                challenge: new Uint8Array(
                    Buffer.from(
                        challenge,
                        "base64url"
                    )
                ),

                timeout: CONFIG.TIMEOUT_MS,

                attestationType: CONFIG.ATTESTATION,

                authenticatorSelection: {
                    residentKey: CONFIG.RESIDENT_KEY,
                    requireResidentKey: true,
                    userVerification:
                        CONFIG.USER_VERIFICATION
                },

                supportedAlgorithmIDs:
                    SUPPORTED_ALGORITHMS,

                excludeCredentials:
                    existingCredentials.map(
                        (credential) => ({
                            id: credential.credential_id,
                            transports:
                                credential.transports
                        })
                    )
            });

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
                    CONFIG.CHALLENGE_EXPIRY_MINUTES
            },
            db
        );

        return options;
    });
};


// ============================================
// VERIFY AND REGISTER PASSKEY
// ============================================

export const verifyExpertPasskeyRegistration =
async ({
    expertId,
    sessionId,
    response,
    deviceName
}) => {

    const { rpID, origin } =
        getExpertWebAuthnConfig();

    const name = normalizeDeviceName(deviceName);

    const challenge = extractChallenge(response);

    const challengeHash =
        hashExpertWebAuthnChallenge(challenge);

    const result =
        await withExpertTransaction(async (db) => {

            const { expert } =
                await lockRegistrationIdentity(
                    expertId,
                    sessionId,
                    db
                );

            const storedChallenge =
                await lockActiveAuthChallenge(
                    challengeHash,
                    CHALLENGE_TYPE,
                    db
                );

            if (
                !storedChallenge ||
                storedChallenge.expert_id !== expertId ||
                storedChallenge.session_id !== sessionId ||
                !expertIdentityVersionsMatch(
                    storedChallenge.email_identity_version,
                    expert.email_identity_version
                )
            ) {
                throw invalidRegistration();
            }

            // Consume once, even if cryptographic
            // verification subsequently fails.
            const consumed =
                await consumeAuthChallenge(
                    storedChallenge.challenge_id,
                    CHALLENGE_TYPE,
                    db
                );

            if (!consumed) {
                throw invalidRegistration();
            }

            let verification;

            try {
                verification =
                    await verifyRegistrationResponse({
                        response,

                        expectedChallenge: challenge,

                        expectedOrigin: origin,

                        expectedRPID: rpID,

                        expectedType: "webauthn.create",

                        requireUserPresence: true,

                        requireUserVerification: true,

                        supportedAlgorithmIDs:
                            SUPPORTED_ALGORITHMS
                    });

            } catch {
                return { denied: true };
            }

            if (
                !verification.verified ||
                !verification.registrationInfo
                    ?.userVerified
            ) {
                return { denied: true };
            }

            const info =
                verification.registrationInfo;

            const credential = info.credential;

            if (
                !credential ||
                typeof credential.id !== "string" ||
                credential.id.length === 0 ||
                credential.id.length >
                    CONFIG.MAX_CREDENTIAL_ID_LENGTH ||
                !/^[A-Za-z0-9_-]+$/.test(
                    credential.id
                ) ||
                Buffer.from(
                    credential.id,
                    "base64url"
                ).toString("base64url") !== credential.id ||
                !credential.publicKey?.length ||
                !Number.isSafeInteger(
                    credential.counter
                ) ||
                credential.counter < 0 ||
                credential.counter > 4294967295
            ) {
                return { denied: true };
            }

            // Recheck the limit under the expert lock.
            const activeCount =
                await countActiveExpertPasskeys(
                    expertId,
                    db
                );

            if (
                activeCount >=
                CONFIG.MAX_ACTIVE_PASSKEYS
            ) {
                return { limitReached: true };
            }

            const allowedTransports = new Set([
                "usb",
                "nfc",
                "ble",
                "internal",
                "hybrid",
                "smart-card"
            ]);

            const transports = [
                ...new Set(
                    (credential.transports || [])
                        .filter((transport) =>
                            allowedTransports.has(
                                transport
                            )
                        )
                )
            ];

            const passkey =
                await createExpertPasskey(
                    {
                        expertId,

                        credentialId: credential.id,

                        publicKey:
                            credential.publicKey,

                        counter: credential.counter,

                        deviceType:
                            info.credentialDeviceType,

                        backedUp:
                            info.credentialBackedUp,

                        transports,

                        deviceName: name,

                        emailIdentityVersion:
                            expert.email_identity_version
                    },
                    db
                );

            if (!passkey) {
                return { denied: true };
            }

            await createExpertSecurityEvent(
                {
                    expertId,
                    sessionId,

                    eventType:
                        EXPERT_SECURITY_EVENTS
                            .PASSKEY_REGISTERED
                },
                db
            );

            return {
                passkey:
                    buildPasskeyResponse(passkey)
            };
        });

    // Throw after committing consumed challenges.
    if (result.limitReached) {
        throw new AppError(
            "Maximum number of passkeys reached",
            409
        );
    }

    if (result.denied) {
        throw invalidRegistration();
    }

    return result.passkey;
};