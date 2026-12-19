import express from "express";

import {
    authenticate
} from "../../middleware/authenticate.js";

import {
    requireAdmin
} from "../../middleware/admin/requireAdmin.js";
import {
    bookingPreAuthLimiter
} from "../../middleware/rateLimiter.js";
import {
    requireAdminAccess
} from "../../middleware/admin/requireAdminAccess.js";

import {
    adminActionLimiter
} from "../../middleware/rateLimiter.js";

import {
    validate
} from "../../middleware/validate.js";

import {
    expertIdParamSchema,
    invitationIdParamSchema
} from "../../validators/booking/onboarding.validator.js";

import {
    provisionExpertSchema
} from "../../validators/booking/expertProvisioning.validator.js";

import {
    createExpertInvitation,
    resendInvitation,
    resendAccountSetup,
    revokeInvitation
} from "../../controllers/booking/expertInvitation.controller.js";

import AppError from "../../utils/AppError.js";

const router = express.Router();

router.use(bookingPreAuthLimiter);


// ============================================
// PRIVATE RESPONSE HEADERS
// ============================================

router.use((req, res, next) => {

    res.setHeader(
        "Cache-Control",
        "no-store"
    );

    res.setHeader(
        "Pragma",
        "no-cache"
    );

    res.setHeader(
        "X-Content-Type-Options",
        "nosniff"
    );

    next();

});


// ============================================
// ADMINISTRATOR AUTHENTICATION
// ============================================

router.use(

    authenticate,

    requireAdmin,

    requireAdminAccess,

    adminActionLimiter

);


// ============================================
// ADMINISTRATIVE MUTATION ORIGIN PROTECTION
// ============================================

const protectAdminMutationOrigin = (
    req,
    res,
    next
) => {

    let configuredOrigin;

    try {

        configuredOrigin = new URL(
            process.env.FRONTEND_URL
        );

        const localDevelopment =

            process.env.NODE_ENV !== "production" &&

            configuredOrigin.protocol === "http:" &&

            [
                "localhost",
                "127.0.0.1",
                "[::1]"
            ].includes(configuredOrigin.hostname);


        if (

            (
                configuredOrigin.protocol !== "https:" &&
                !localDevelopment
            ) ||

            configuredOrigin.username ||

            configuredOrigin.password ||

            configuredOrigin.pathname !== "/" ||

            configuredOrigin.search ||

            configuredOrigin.hash

        ) {

            throw new Error(
                "Invalid frontend origin"
            );

        }

    } catch {

        return next(
            new AppError(
                "Administrator origin configuration is invalid",
                500
            )
        );

    }


    const requestOrigin =
        req.get("Origin");


    if (
        !requestOrigin ||
        requestOrigin !== configuredOrigin.origin
    ) {

        return next(
            new AppError(
                "Unauthorized request origin",
                403
            )
        );

    }

    next();

};


// ============================================
// 1. PROVISION AND INVITE AUTHORIZED EXPERT
// ============================================

router.post(

    "/experts/invite",

    protectAdminMutationOrigin,

    validate({

        body:
            provisionExpertSchema

    }),

    createExpertInvitation

);


// ============================================
// 2. RESEND EXPERT INVITATION
// ============================================

router.post(

    "/experts/:expertId/resend-invitation",

    protectAdminMutationOrigin,

    validate({

        params:
            expertIdParamSchema

    }),

    resendInvitation

);


// ============================================
// 3. RESEND PASSWORD SETUP EMAIL
// ============================================

router.post(

    "/experts/:expertId/resend-setup",

    protectAdminMutationOrigin,

    validate({

        params:
            expertIdParamSchema

    }),

    resendAccountSetup

);


// ============================================
// 4. REVOKE EXPERT INVITATION
// ============================================

router.post(

    "/invitations/:invitationId/revoke",

    protectAdminMutationOrigin,

    validate({

        params:
            invitationIdParamSchema

    }),

    revokeInvitation

);


export default router;