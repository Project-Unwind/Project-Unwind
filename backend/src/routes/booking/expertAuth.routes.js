import express from "express";
import rateLimit from "express-rate-limit";

import {
    validate
} from "../../middleware/validate.js";
import {
    expertUsernameAvailabilitySchema,
    expertCredentialVerificationSchema,
    expertChangeUsernameSchema,
    expertChangePasswordSchema
} from "../../validators/booking/expertAuth.validator.js";

import {
    expertUsernameAvailability,
    expertCredentialVerificationOptions,
    expertChangeUsername,
    expertChangePassword
} from "../../controllers/booking/expertAuth.controller.js";
import {
    authenticateExpert
} from "../../middleware/booking/authenticateExpert.js";

import {
    protectExpertOrigin
} from "../../middleware/booking/protectExpertOrigin.js";

import {
    expertLoginSchema,
    expertForgotPasswordSchema,
    expertResetPasswordSchema,
    expertSessionParamsSchema
} from "../../validators/booking/expertAuth.validator.js";

import {
    expertLogin,
    expertRefresh,
    expertMe,
    expertSessions,
    expertLogout,
    expertLogoutAll,
    expertRevokeSession,
    expertForgotPassword,
    expertResetPassword
} from "../../controllers/booking/expertAuth.controller.js";
import {
    expertPasskeyRegistrationOptionsSchema,
    expertPasskeyRegistrationVerifySchema,
    expertPasskeyAuthenticationOptionsSchema,
    expertPasskeyAuthenticationVerifySchema,
    expertPasskeyParamsSchema,
    expertPasskeyRenameSchema,
    expertPasskeyRevokeSchema
} from "../../validators/booking/expertPasskey.validator.js";

import {
    expertPasskeyRegistrationOptions,
    expertPasskeyRegistrationVerify,
    expertPasskeyAuthenticationOptions,
    expertPasskeyAuthenticationVerify,
    expertPasskeys,
    expertRenamePasskey,
    expertRevokePasskey
} from "../../controllers/booking/expertAuth.controller.js";

const router = express.Router();


// ============================================
// RATE LIMITER FACTORY
// ============================================

const createLimiter = (
    windowMs,
    limit,
    message,
    options = {}
) => rateLimit({
    windowMs,
    limit,

    standardHeaders: "draft-7",
    legacyHeaders: false,

    message: {
        success: false,
        message
    },

    ...options
});


// ============================================
// RATE LIMITERS
// ============================================

const loginLimiter = createLimiter(
    15 * 60 * 1000,
    15,
    "Too many login attempts. Please try again later.",
    {
        skipSuccessfulRequests: true
    }
);

const usernameLoginLimiter = createLimiter(
    15 * 60 * 1000,
    10,
    "Too many login attempts. Please try again later.",
    {
        keyGenerator: (req) =>
            req.body.username.toLowerCase(),

        skipSuccessfulRequests: true
    }
);

const refreshLimiter = createLimiter(
    60 * 1000,
    30,
    "Too many refresh requests."
);

const forgotPasswordLimiter = createLimiter(
    15 * 60 * 1000,
    5,
    "Too many password reset requests."
);

const resetPasswordLimiter = createLimiter(
    15 * 60 * 1000,
    10,
    "Too many password reset attempts."
);
// ============================================
// PASSKEY RATE LIMITERS
// ============================================

const passkeyAuthenticationOptionsLimiter =
    createLimiter(
        60 * 1000,
        15,
        "Too many passkey authentication requests."
    );

const passkeyAuthenticationVerifyLimiter =
    createLimiter(
        15 * 60 * 1000,
        20,
        "Too many passkey authentication attempts."
    );

const passkeyPasswordIpLimiter =
    createLimiter(
        15 * 60 * 1000,
        20,
        "Too many credential security requests."
    );

const passkeyPasswordExpertLimiter =
    createLimiter(
        15 * 60 * 1000,
        10,
        "Too many credential security requests.",
        {
            keyGenerator: (req) =>
                req.expert.expertId
        }
    );

const passkeyRegistrationVerifyLimiter =
    createLimiter(
        60 * 1000,
        10,
        "Too many passkey registration attempts.",
        {
            keyGenerator: (req) =>
                req.expert.expertId
        }
    );

const passkeyManagementLimiter =
    createLimiter(
        60 * 1000,
        30,
        "Too many passkey management requests.",
        {
            keyGenerator: (req) =>
                req.expert.expertId
        }
    );
const protectedLimiter = createLimiter(
    60 * 1000,
    120,
    "Too many expert authentication requests."
);


// ============================================
// SECURITY HEADERS
// ============================================

router.use((req, res, next) => {
    res.setHeader(
        "Cache-Control",
        "no-store"
    );

    res.setHeader(
        "Referrer-Policy",
        "no-referrer"
    );

    next();
});


// ============================================
// CSRF PROTECTION
// ============================================

router.use((req, res, next) => {
    if (
        ["GET", "HEAD", "OPTIONS"].includes(
            req.method
        )
    ) {
        return next();
    }

    return protectExpertOrigin(
        req,
        res,
        next
    );
});


// ============================================
// PUBLIC AUTHENTICATION ROUTES
// ============================================

router.post(
    "/login",

    loginLimiter,

    validate({
        body: expertLoginSchema
    }),

    usernameLoginLimiter,

    expertLogin
);

router.post(
    "/refresh",
    refreshLimiter,
    expertRefresh
);

router.post(
    "/forgot-password",

    forgotPasswordLimiter,

    validate({
        body: expertForgotPasswordSchema
    }),

    expertForgotPassword
);

router.post(
    "/reset-password",

    resetPasswordLimiter,

    validate({
        body: expertResetPasswordSchema
    }),

    expertResetPassword
);


// ============================================
// PROTECTED AUTHENTICATION ROUTES
// ============================================
// ============================================
// PUBLIC PASSKEY AUTHENTICATION
// ============================================

router.post(
    "/passkeys/authenticate/options",

    passkeyAuthenticationOptionsLimiter,

    validate({
        body:
            expertPasskeyAuthenticationOptionsSchema
    }),

    expertPasskeyAuthenticationOptions
);

router.post(
    "/passkeys/authenticate/verify",

    passkeyAuthenticationVerifyLimiter,

    validate({
        body:
            expertPasskeyAuthenticationVerifySchema
    }),

    expertPasskeyAuthenticationVerify
);
router.use(
    protectedLimiter,
    authenticateExpert
);

router.get(
    "/me",
    expertMe
);

router.get(
    "/sessions",
    expertSessions
);

router.post(
    "/logout",
    expertLogout
);

router.post(
    "/logout-all",
    expertLogoutAll
);

router.delete(
    "/sessions/:sessionId",

    validate({
        params: expertSessionParamsSchema
    }),

    expertRevokeSession
);

// ============================================
// PROTECTED PASSKEY REGISTRATION
// ============================================

router.post(
    "/passkeys/register/options",

    passkeyPasswordIpLimiter,

    passkeyPasswordExpertLimiter,

    validate({
        body:
            expertPasskeyRegistrationOptionsSchema
    }),

    expertPasskeyRegistrationOptions
);

router.post(
    "/passkeys/register/verify",

    passkeyRegistrationVerifyLimiter,

    validate({
        body:
            expertPasskeyRegistrationVerifySchema
    }),

    expertPasskeyRegistrationVerify
);


// ============================================
// PROTECTED PASSKEY MANAGEMENT
// ============================================

router.get(
    "/passkeys",

    passkeyManagementLimiter,

    expertPasskeys
);

router.patch(
    "/passkeys/:passkeyId",

    passkeyManagementLimiter,

    validate({
        params: expertPasskeyParamsSchema,

        body: expertPasskeyRenameSchema
    }),

    expertRenamePasskey
);

router.delete(
    "/passkeys/:passkeyId",

    passkeyPasswordIpLimiter,

    passkeyPasswordExpertLimiter,

    validate({
        params: expertPasskeyParamsSchema,

        body: expertPasskeyRevokeSchema
    }),

    expertRevokePasskey
);


// ============================================
// EXPERT CREDENTIAL MANAGEMENT
// ============================================

router.get(
    "/username/availability",

    passkeyManagementLimiter,

    validate({
        query: expertUsernameAvailabilitySchema
    }),

    expertUsernameAvailability
);

router.post(
    "/credentials/verification/options",

    passkeyPasswordIpLimiter,

    passkeyPasswordExpertLimiter,

    validate({
        body: expertCredentialVerificationSchema
    }),

    expertCredentialVerificationOptions
);

router.patch(
    "/credentials/username",

    passkeyPasswordIpLimiter,

    passkeyPasswordExpertLimiter,

    validate({
        body: expertChangeUsernameSchema
    }),

    expertChangeUsername
);

router.patch(
    "/credentials/password",

    passkeyPasswordIpLimiter,

    passkeyPasswordExpertLimiter,

    validate({
        body: expertChangePasswordSchema
    }),

    expertChangePassword
);

export default router;