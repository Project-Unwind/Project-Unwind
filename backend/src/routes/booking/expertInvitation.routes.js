import express from "express";

import {
    authenticate
} from "../../middleware/authenticate.js";

import {
    requireAdmin
} from "../../middleware/admin/requireAdmin.js";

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
    inviteExpertSchema,
    expertIdParamSchema,
    invitationIdParamSchema
} from "../../validators/booking/onboarding.validator.js";

import {
    createExpertInvitation,
    resendInvitation,
    resendAccountSetup,
    revokeInvitation
} from "../../controllers/booking/expertInvitation.controller.js";


const router = express.Router();


// ============================================
// SECURITY MIDDLEWARE
// ============================================

router.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
});

router.use(
    authenticate,
    requireAdmin,
    requireAdminAccess,
    adminActionLimiter
);


// ============================================
// 1. INVITE EXPERT
// ============================================

router.post(
    "/experts/invite",

    validate({
        body: inviteExpertSchema
    }),

    createExpertInvitation
);


// ============================================
// 2. RESEND EXPERT INVITATION
// ============================================

router.post(
    "/experts/:expertId/resend-invitation",

    validate({
        params: expertIdParamSchema
    }),

    resendInvitation
);


// ============================================
// 3. RESEND PASSWORD SETUP EMAIL
// ============================================

router.post(
    "/experts/:expertId/resend-setup",

    validate({
        params: expertIdParamSchema
    }),

    resendAccountSetup
);


// ============================================
// 4. REVOKE EXPERT INVITATION
// ============================================

router.post(
    "/invitations/:invitationId/revoke",

    validate({
        params: invitationIdParamSchema
    }),

    revokeInvitation
);


export default router;