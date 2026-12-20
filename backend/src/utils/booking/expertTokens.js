import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import AppError from "../AppError.js";


// ============================================
// EXPERT AUTHENTICATION CONFIGURATION
// ============================================

export const EXPERT_AUTH_CONFIG = Object.freeze({
    ACCESS_TOKEN_SECONDS: 15 * 60,
    SESSION_LIFETIME_SECONDS: 30 * 24 * 60 * 60,

    ISSUER: "unwind-expert-auth",

    ACCESS_AUDIENCE: "unwind-expert-api",
    REFRESH_AUDIENCE: "unwind-expert-refresh",

    ACCESS_PURPOSE: "expert_access",
    REFRESH_PURPOSE: "expert_refresh",

    ALGORITHM: "HS256"
});


const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


// ============================================
// VALIDATE AUTHENTICATION SECRETS
// ============================================

const getSecrets = () => {
    const accessSecret =
        process.env.BOOKING_EXPERT_ACCESS_SECRET;

    const refreshSecret =
        process.env.BOOKING_EXPERT_REFRESH_SECRET;

    if (
        !accessSecret ||
        !refreshSecret ||
        !/^[a-f0-9]{128}$/i.test(accessSecret) ||
        !/^[a-f0-9]{128}$/i.test(refreshSecret)
    ) {
        throw new Error(
            "Expert authentication secrets are missing or invalid"
        );
    }

    const isolatedSecrets = [
        process.env.JWT_ACCESS_SECRET,
        process.env.JWT_REFRESH_SECRET,
        process.env.BOOKING_OTP_SECRET
    ]
        .filter(Boolean)
        .map(secret => secret.toLowerCase());

    if (
        accessSecret.toLowerCase() ===
        refreshSecret.toLowerCase()
    ) {
        throw new Error(
            "Expert authentication secrets must be different"
        );
    }

    if (
        isolatedSecrets.includes(
            accessSecret.toLowerCase()
        ) ||
        isolatedSecrets.includes(
            refreshSecret.toLowerCase()
        )
    ) {
        throw new Error(
            "Expert authentication secrets must not be reused"
        );
    }

    return {
        accessSecret,
        refreshSecret
    };
};


export const validateExpertAuthConfiguration = () => {
    getSecrets();
    return true;
};


// ============================================
// HASH REFRESH TOKEN
// ============================================

export const hashExpertRefreshToken = (token) => {

    if (
        typeof token !== "string" ||
        token.length === 0 ||
        token.length > 4096
    ) {
        throw new AppError("Invalid refresh token", 401);
    }

    return crypto
        .createHash("sha256")
        .update(token)
        .digest("hex");
};


// ============================================
// VALIDATE TOKEN IDENTITY
// ============================================

const validateIdentity = (expertId, sessionId) => {

    if (
        typeof expertId !== "string" ||
        typeof sessionId !== "string" ||
        !UUID_PATTERN.test(expertId) ||
        !UUID_PATTERN.test(sessionId)
    ) {
        throw new Error("Invalid expert session identity");
    }
};


// ============================================
// GENERATE EXPERT ACCESS TOKEN
// ============================================

export const generateExpertAccessToken = ({
    expertId,
    sessionId,
    sessionExpiresAt
}) => {

    validateIdentity(expertId, sessionId);

    const { accessSecret } = getSecrets();

    const now = Math.floor(Date.now() / 1000);

    const sessionExpiry = Math.floor(
        new Date(sessionExpiresAt).getTime() / 1000
    );

    const expiresAt = Math.min(
        now + EXPERT_AUTH_CONFIG.ACCESS_TOKEN_SECONDS,
        sessionExpiry
    );

    if (
        !Number.isSafeInteger(expiresAt) ||
        expiresAt <= now
    ) {
        throw new AppError("Expert session expired", 401);
    }

    return jwt.sign(
        {
            sid: sessionId,
            purpose: EXPERT_AUTH_CONFIG.ACCESS_PURPOSE,
            exp: expiresAt
        },
        accessSecret,
        {
            algorithm: EXPERT_AUTH_CONFIG.ALGORITHM,
            issuer: EXPERT_AUTH_CONFIG.ISSUER,
            audience: EXPERT_AUTH_CONFIG.ACCESS_AUDIENCE,
            subject: expertId,
            jwtid: crypto.randomUUID()
        }
    );
};


// ============================================
// GENERATE EXPERT REFRESH TOKEN
// ============================================

export const generateExpertRefreshToken = ({
    expertId,
    sessionId,
    generation,
    sessionExpiresAt
}) => {

    validateIdentity(expertId, sessionId);

    if (
        !Number.isSafeInteger(generation) ||
        generation < 0
    ) {
        throw new Error("Invalid refresh token generation");
    }

    const { refreshSecret } = getSecrets();

    const expiresAt = Math.floor(
        new Date(sessionExpiresAt).getTime() / 1000
    );

    if (
        !Number.isSafeInteger(expiresAt) ||
        expiresAt <= Math.floor(Date.now() / 1000)
    ) {
        throw new AppError("Expert session expired", 401);
    }

    const token = jwt.sign(
        {
            sid: sessionId,
            generation,
            purpose: EXPERT_AUTH_CONFIG.REFRESH_PURPOSE,
            exp: expiresAt
        },
        refreshSecret,
        {
            algorithm: EXPERT_AUTH_CONFIG.ALGORITHM,
            issuer: EXPERT_AUTH_CONFIG.ISSUER,
            audience: EXPERT_AUTH_CONFIG.REFRESH_AUDIENCE,
            subject: expertId,
            jwtid: crypto.randomUUID()
        }
    );

    return {
        token,
        tokenHash: hashExpertRefreshToken(token),
        generation,
        expiresAt: new Date(expiresAt * 1000)
    };
};


// ============================================
// VERIFY EXPERT TOKENS
// ============================================

const verifyToken = (
    token,
    secret,
    audience,
    purpose
) => {

    if (
        typeof token !== "string" ||
        token.length === 0 ||
        token.length > 4096
    ) {
        throw new AppError("Invalid expert token", 401);
    }

    try {

        const payload = jwt.verify(
            token,
            secret,
            {
                algorithms: [
                    EXPERT_AUTH_CONFIG.ALGORITHM
                ],
                issuer: EXPERT_AUTH_CONFIG.ISSUER,
                audience
            }
        );

        if (
            !payload ||
            typeof payload !== "object" ||
            payload.purpose !== purpose ||
            typeof payload.sub !== "string" ||
            typeof payload.sid !== "string" ||
            typeof payload.jti !== "string" ||
            !UUID_PATTERN.test(payload.sub) ||
            !UUID_PATTERN.test(payload.sid) ||
            !UUID_PATTERN.test(payload.jti) ||
            !Number.isSafeInteger(payload.exp) ||
            !Number.isSafeInteger(payload.iat)
        ) {
            throw new Error("Invalid token claims");
        }

        return payload;

    } catch {
        throw new AppError(
            "Invalid or expired expert token",
            401
        );
    }
};


// ============================================
// VERIFY ACCESS TOKEN
// ============================================

export const verifyExpertAccessToken = (token) => {

    const { accessSecret } = getSecrets();

    return verifyToken(
        token,
        accessSecret,
        EXPERT_AUTH_CONFIG.ACCESS_AUDIENCE,
        EXPERT_AUTH_CONFIG.ACCESS_PURPOSE
    );
};


// ============================================
// VERIFY REFRESH TOKEN
// ============================================

export const verifyExpertRefreshToken = (token) => {

    const { refreshSecret } = getSecrets();

    const payload = verifyToken(
        token,
        refreshSecret,
        EXPERT_AUTH_CONFIG.REFRESH_AUDIENCE,
        EXPERT_AUTH_CONFIG.REFRESH_PURPOSE
    );

    if (
        !Number.isSafeInteger(payload.generation) ||
        payload.generation < 0
    ) {
        throw new AppError(
            "Invalid expert refresh token",
            401
        );
    }

    return payload;
};