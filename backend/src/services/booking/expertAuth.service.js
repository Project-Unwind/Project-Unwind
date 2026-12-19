import crypto from "node:crypto";
import bcrypt from "bcrypt";
import { isIP } from "node:net";

import AppError from "../../utils/AppError.js";

import {
    EXPERT_AUTH_CONFIG,
    validateExpertAuthConfiguration,
    generateExpertAccessToken,
    generateExpertRefreshToken,
    verifyExpertRefreshToken,
    hashExpertRefreshToken
} from "../../utils/booking/expertTokens.js";
import {
    EXPERT_SECURITY_EVENTS,
    createExpertSecurityEvent
} from "../../models/booking/expertSecurityEvent.model.js";
import {
    withExpertTransaction,
    findExpertLoginCredentials,
    lockExpertAuthIdentity,
    getExpertDatabaseTime,
    createExpertSession,
    createExpertRefreshTokenRecord,
    lockExpertSession,
    lockExpertRefreshToken,
    consumeExpertRefreshToken,
    updateExpertSessionToken,
    revokeExpertSession,
    revokeAllExpertSessions
} from "../../models/booking/expertSession.model.js";


// ============================================
// AUTHENTICATION ERRORS
// ============================================

const invalidCredentials = () =>
    new AppError(
        "Invalid expert username or password",
        401
    );

const invalidSession = () =>
    new AppError(
        "Invalid or expired expert session",
        401
    );


// ============================================
// DUMMY PASSWORD HASH
// Reduces username enumeration through timing.
// ============================================

let dummyHashPromise;

const getDummyPasswordHash = () => {
    if (!dummyHashPromise) {
        dummyHashPromise = bcrypt.hash(
            crypto.randomBytes(32).toString("hex"),
            12
        ).catch((error) => {
            dummyHashPromise = undefined;
            throw error;
        });
    }

    return dummyHashPromise;
};


// ============================================
// EMAIL IDENTITY VALIDATION
// PostgreSQL BIGINT values remain strings.
// ============================================

export const expertIdentityVersionsMatch = (
    first,
    second
) => {
    if (
        first === null ||
        first === undefined ||
        second === null ||
        second === undefined
    ) {
        return false;
    }

    const a = String(first);
    const b = String(second);

    return (
        /^[1-9]\d*$/.test(a) &&
        /^[1-9]\d*$/.test(b) &&
        a === b
    );
};


// ============================================
// CHECK EXPERT ELIGIBILITY
// ============================================

export const isExpertAuthEligible = (expert) => {
    return Boolean(
        expert &&
        expert.onboarding_status === "active" &&
        expert.restriction_type == null &&
        expert.user_account_status === "active" &&
        ["user", "admin"].includes(expert.user_role) &&
        expert.email_verified === true &&
        expert.expert_username &&
        expert.expert_password_hash &&
        expertIdentityVersionsMatch(
            expert.verified_email_version,
            expert.email_identity_version
        )
    );
};


// ============================================
// SANITIZE DEVICE METADATA
// ============================================

const sanitizeText = (value, maxLength) => {
    if (typeof value !== "string") return null;

    const sanitized = value
        .replace(/[\u0000-\u001F\u007F]/g, "")
        .trim()
        .slice(0, maxLength);

    return sanitized || null;
};

const sanitizeDeviceMetadata = (metadata = {}) => {
    return {
        deviceName: sanitizeText(
            metadata.deviceName,
            150
        ),

        browser: sanitizeText(
            metadata.browser,
            100
        ),

        operatingSystem: sanitizeText(
            metadata.operatingSystem,
            100
        ),

        ipAddress:
            typeof metadata.ipAddress === "string" &&
            isIP(metadata.ipAddress)
                ? metadata.ipAddress
                : null,

        userAgent: sanitizeText(
            metadata.userAgent,
            1024
        )
    };
};


// ============================================
// SAFE EXPERT RESPONSE
// ============================================

const buildExpertResponse = (expert) => ({
    expertId: expert.expert_id,
    expertUsername: expert.expert_username,
    displayName: expert.display_name,
    onboardingStatus: expert.onboarding_status,
    isListed: expert.is_listed
});


// ============================================
// BUILD AUTHENTICATION RESPONSE
// ============================================

const buildAuthResponse = ({
    expert,
    sessionId,
    sessionExpiresAt,
    refreshToken
}) => {
    const accessToken = generateExpertAccessToken({
        expertId: expert.expert_id,
        sessionId,
        sessionExpiresAt
    });

    return {
        accessToken,
        refreshToken,
        tokenType: "Bearer",

        accessTokenExpiresIn: Math.min(
            EXPERT_AUTH_CONFIG.ACCESS_TOKEN_SECONDS,
            Math.floor(
                new Date(sessionExpiresAt).getTime() / 1000
            ) - Math.floor(Date.now() / 1000)
        ),

        sessionId,
        sessionExpiresAt,

        expert: buildExpertResponse(expert)
    };
};

// ============================================
// SHARED AUTHENTICATED EXPERT SESSION
//
// Caller must verify authentication proof
// and hold expert and user identity locks.
// ============================================

export const issueAuthenticatedExpertSession = async (
    {
        expert,
        authenticationMethod = "password",
        passkeyId = null,
        device = {}
    },
    db
) => {

    validateExpertAuthConfiguration();

    if (!isExpertAuthEligible(expert)) {
        throw invalidSession();
    }

    if (
        !["password", "passkey"].includes(
            authenticationMethod
        ) ||
        (
            authenticationMethod === "password" &&
            passkeyId !== null
        ) ||
        (
            authenticationMethod === "passkey" &&
            !passkeyId
        )
    ) {
        throw new Error(
            "Invalid authentication method binding"
        );
    }

    const metadata = sanitizeDeviceMetadata(device);

    const databaseNow =
        await getExpertDatabaseTime(db);

    const sessionId = crypto.randomUUID();

    const sessionExpiresAt = new Date(
        Math.floor(databaseNow.getTime() / 1000) *
            1000 +
        EXPERT_AUTH_CONFIG.SESSION_LIFETIME_SECONDS *
            1000
    );

    const refresh = generateExpertRefreshToken({
        expertId: expert.expert_id,
        sessionId,
        generation: 0,
        sessionExpiresAt
    });

    await createExpertSession(
        {
            sessionId,
            expertId: expert.expert_id,

            refreshTokenHash: refresh.tokenHash,

            emailIdentityVersion:
                expert.email_identity_version,

            expiresAt: sessionExpiresAt,

            authenticationMethod,
            passkeyId,

            ...metadata
        },
        db
    );

    await createExpertRefreshTokenRecord(
        {
            sessionId,
            tokenHash: refresh.tokenHash,
            generation: refresh.generation,
            expiresAt: refresh.expiresAt
        },
        db
    );

    await createExpertSecurityEvent(
        {
            expertId: expert.expert_id,
            sessionId,

            eventType:
                authenticationMethod === "passkey"
                    ? EXPERT_SECURITY_EVENTS
                        .PASSKEY_LOGIN_SUCCESS
                    : EXPERT_SECURITY_EVENTS
                        .LOGIN_SUCCESS
        },
        db
    );

    return buildAuthResponse({
        expert,
        sessionId,
        sessionExpiresAt,
        refreshToken: refresh.token
    });
};
// ============================================
// EXPERT PASSWORD LOGIN
// ============================================

export const loginExpert = async ({
    username,
    password,
    device = {}
}) => {

    validateExpertAuthConfiguration();

    if (
        typeof username !== "string" ||
        typeof password !== "string" ||
        username.trim().length === 0 ||
        username.trim().length > 150 ||
        password.length === 0 ||
        Buffer.byteLength(password, "utf8") > 72
    ) {
        throw invalidCredentials();
    }

    const normalizedUsername = username.trim();

    const credentials =
        await findExpertLoginCredentials(
            normalizedUsername
        );

    const passwordHash =
        credentials?.expert_password_hash ||
        await getDummyPasswordHash();

    const passwordMatches = await bcrypt.compare(
        password,
        passwordHash
    );

    if (
        !credentials ||
        !credentials.expert_password_hash ||
        !passwordMatches
    ) {
        throw invalidCredentials();
    }

    return withExpertTransaction(async (db) => {

        const expert = await lockExpertAuthIdentity(
            credentials.expert_id,
            db
        );

        if (
            !isExpertAuthEligible(expert) ||
            expert.expert_password_hash !==
                credentials.expert_password_hash ||
            expert.expert_username.toLowerCase() !==
                normalizedUsername.toLowerCase()
        ) {
            throw invalidCredentials();
        }

        return issueAuthenticatedExpertSession(
            {
                expert,
                authenticationMethod: "password",
                device
            },
            db
        );
    });
};


// ============================================
// REFRESH TOKEN ROTATION
// ============================================

export const refreshExpertSession = async (
    refreshToken
) => {
    validateExpertAuthConfiguration();

    const claims =
        verifyExpertRefreshToken(refreshToken);

    const tokenHash =
        hashExpertRefreshToken(refreshToken);

    const result = await withExpertTransaction(
        async (db) => {

            // Consistent lock order:
            // Expert -> User -> Session -> Refresh token

            const expert =
                await lockExpertAuthIdentity(
                    claims.sub,
                    db
                );

            if (!expert) {
                return { denied: true };
            }

            const session = await lockExpertSession(
                claims.sid,
                claims.sub,
                db
            );

            if (!session || session.revoked_at) {
                return { denied: true };
            }

            const databaseNow =
                await getExpertDatabaseTime(db);

            if (
                new Date(session.expires_at) <=
                databaseNow
            ) {
                return { denied: true };
            }

            // Email identity changes invalidate every
            // session issued for the previous identity.

           if (
    !expertIdentityVersionsMatch(
        session.email_identity_version,
        expert.email_identity_version
    ) ||
    !expertIdentityVersionsMatch(
        expert.verified_email_version,
        expert.email_identity_version
    )
) {
    await revokeExpertSession(
        session.session_id,
        expert.expert_id,
        "email_identity_changed",
        db
    );

    await createExpertSecurityEvent(
        {
            expertId: expert.expert_id,
            sessionId: session.session_id,
            eventType:
                EXPERT_SECURITY_EVENTS.EMAIL_IDENTITY_INVALIDATED
        },
        db
    );

    return { denied: true };
}

         if (!isExpertAuthEligible(expert)) {
    const revokedSessions =
        await revokeAllExpertSessions(
            expert.expert_id,
            "account_ineligible",
            db
        );

    await createExpertSecurityEvent(
        {
            expertId: expert.expert_id,
            sessionId: session.session_id,
            eventType:
                EXPERT_SECURITY_EVENTS.ACCOUNT_INELIGIBLE,
            revokedSessions
        },
        db
    );

    return { denied: true };
}

            const storedToken =
                await lockExpertRefreshToken(
                    session.session_id,
                    tokenHash,
                    db
                );

            if (
                !storedToken ||
                storedToken.generation !==
                    claims.generation
            ) {
                return { denied: true };
            }

            // A previously consumed token is being reused.
            // Revoke the complete affected token family.

            if (storedToken.consumed_at) {
                await revokeExpertSession(
                    session.session_id,
                    expert.expert_id,
                    "token_reuse",
                    db
                );
await createExpertSecurityEvent(
    {
        expertId: expert.expert_id,
        sessionId: session.session_id,
        eventType:
            EXPERT_SECURITY_EVENTS.REFRESH_TOKEN_REUSE
    },
    db
);
                return {
                    denied: true,
                    replayDetected: true
                };
            }

            if (
                storedToken.revoked_at ||
                new Date(storedToken.expires_at) <=
                    databaseNow ||
                session.refresh_token_hash !== tokenHash
            ) {
                return { denied: true };
            }

            const nextRefresh =
                generateExpertRefreshToken({
                    expertId: expert.expert_id,
                    sessionId: session.session_id,
                    generation:
                        storedToken.generation + 1,
                    sessionExpiresAt:
                        session.expires_at
                });

            // Consume the old token before inserting
            // the replacement to satisfy the unique index.

            const consumed =
                await consumeExpertRefreshToken(
                    storedToken.token_id,
                    db
                );

            if (!consumed) {
                throw invalidSession();
            }

            await createExpertRefreshTokenRecord(
                {
                    sessionId: session.session_id,
                    tokenHash: nextRefresh.tokenHash,
                    generation: nextRefresh.generation,
                    expiresAt: nextRefresh.expiresAt
                },
                db
            );

            const updated =
                await updateExpertSessionToken(
                    session.session_id,
                    nextRefresh.tokenHash,
                    db
                );

            if (!updated) {
                throw invalidSession();
            }

            return {
                denied: false,

                auth: buildAuthResponse({
                    expert,
                    sessionId: session.session_id,
                    sessionExpiresAt:
                        session.expires_at,
                    refreshToken: nextRefresh.token
                })
            };
        }
    );

    // IMPORTANT:
    // Throw only after the transaction commits.
    // Otherwise replay revocation would be rolled back.

    if (result.denied) {
        throw invalidSession();
    }

    return result.auth;
};