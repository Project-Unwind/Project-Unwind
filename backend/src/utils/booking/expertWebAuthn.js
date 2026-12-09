// ============================================
// EXPERT WEBAUTHN CONFIGURATION
// ============================================

import crypto from "node:crypto";

export const EXPERT_WEBAUTHN_CONFIG = Object.freeze({
    CHALLENGE_EXPIRY_MINUTES: 5,
    TIMEOUT_MS: 120_000,

    MAX_ACTIVE_PASSKEYS: 10,

    MAX_DEVICE_NAME_LENGTH: 150,
    MAX_CREDENTIAL_ID_LENGTH: 2048,
    MAX_CHALLENGE_LENGTH: 256,

    USER_VERIFICATION: "required",
    RESIDENT_KEY: "required",
    ATTESTATION: "none",

    REGISTRATION_CHALLENGE_TYPE:
        "passkey_registration",

    AUTHENTICATION_CHALLENGE_TYPE:
        "passkey_authentication"
});


// ============================================
// VALIDATE RELYING PARTY CONFIGURATION
// ============================================

export const getExpertWebAuthnConfig = () => {

    const rpName =
        process.env.BOOKING_WEBAUTHN_RP_NAME?.trim();

    const rpID =
        process.env.BOOKING_WEBAUTHN_RP_ID?.trim();

    const origin =
        process.env.BOOKING_WEBAUTHN_ORIGIN?.trim();

    const frontendOrigin =
        process.env.FRONTEND_URL?.trim();

    if (
        !rpName ||
        !rpID ||
        !origin ||
        !frontendOrigin
    ) {
        throw new Error(
            "Expert WebAuthn configuration is incomplete"
        );
    }

    let parsedOrigin;
    let parsedFrontend;

    try {
        parsedOrigin = new URL(origin);
        parsedFrontend = new URL(frontendOrigin);
    } catch {
        throw new Error(
            "Invalid expert WebAuthn origin configuration"
        );
    }

    if (
        parsedOrigin.origin !== origin ||
        parsedFrontend.origin !== frontendOrigin
    ) {
        throw new Error(
            "WebAuthn URLs must be exact origins"
        );
    }

    if (
        parsedOrigin.origin !==
        parsedFrontend.origin
    ) {
        throw new Error(
            "WebAuthn origin must match the frontend origin"
        );
    }

    const hostname = parsedOrigin.hostname;

    const isLocalDevelopment =
        process.env.NODE_ENV !== "production" &&
        hostname === "localhost" &&
        rpID === "localhost";

    if (
        parsedOrigin.protocol !== "https:" &&
        !(
            isLocalDevelopment &&
            parsedOrigin.protocol === "http:"
        )
    ) {
        throw new Error(
            "WebAuthn requires a secure origin"
        );
    }

    // Deliberately restrict M4 to the exact
    // frontend hostname rather than parent domains.

    if (hostname !== rpID) {
        throw new Error(
            "WebAuthn RP ID must match the frontend hostname"
        );
    }

    if (
        process.env.NODE_ENV === "production" &&
        hostname === "localhost"
    ) {
        throw new Error(
            "Localhost WebAuthn configuration is not allowed in production"
        );
    }

    return Object.freeze({
        rpName,
        rpID,
        origin
    });
};


// ============================================
// GENERATE RANDOM CHALLENGE
// ============================================

export const generateExpertWebAuthnChallenge = () => {
    return crypto.randomBytes(32).toString("base64url");
};


// ============================================
// HASH WEBAUTHN CHALLENGE
// ============================================

export const hashExpertWebAuthnChallenge = (
    challenge
) => {

    if (
        typeof challenge !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(challenge)
    ) {
        throw new Error(
            "Invalid WebAuthn challenge"
        );
    }

    const decoded = Buffer.from(
        challenge,
        "base64url"
    );

    if (
        decoded.length !== 32 ||
        decoded.toString("base64url") !== challenge
    ) {
        throw new Error(
            "Invalid WebAuthn challenge encoding"
        );
    }

    return crypto
        .createHash("sha256")
        .update(challenge, "utf8")
        .digest("hex");
};


// ============================================
// STABLE WEBAUTHN USER HANDLE
// ============================================

export const getExpertWebAuthnUserHandle = (
    expertId
) => {

    if (
        typeof expertId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
            .test(expertId)
    ) {
        throw new Error(
            "Invalid expert identifier"
        );
    }

    return new Uint8Array(
        Buffer.from(
            expertId.replace(/-/g, ""),
            "hex"
        )
    );
};