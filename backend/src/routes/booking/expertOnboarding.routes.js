import express from "express";

import rateLimit from "express-rate-limit";
import {
    verifyExpertInvitationSchema,
    setupExpertPasswordSchema,
    confirmExpertParticipationSchema
} from "../../validators/booking/onboarding.validator.js";
import {
    validate
} from "../../middleware/validate.js";



import {
    verifyInvitationOTP,
    completeExpertPasswordSetup,
    confirmParticipation
} from "../../controllers/booking/expertOnboarding.controller.js";


const router = express.Router();


// ============================================
// BOOKING-SPECIFIC RATE LIMITERS
// ============================================

const invitationVerificationLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,

    limit: 10,

    standardHeaders: "draft-7",
    legacyHeaders: false,

    message: {
        success: false,
        message:
            "Too many invitation verification attempts. Please try again later."
    }
});


const passwordSetupLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,

    limit: 10,

    standardHeaders: "draft-7",
    legacyHeaders: false,

    message: {
        success: false,
        message:
            "Too many password setup attempts. Please try again later."
    }
});

const participationConfirmationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,

    limit: 10,

    standardHeaders: "draft-7",
    legacyHeaders: false,

    message: {
        success: false,
        message:
            "Too many confirmation attempts. Please try again later."
    }
});

// ============================================
// SECURITY HEADERS
// ============================================

router.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");

    next();
});


// ============================================
// 1. VERIFY EXPERT INVITATION OTP
// ============================================

router.post(
    "/verify-invitation",

    invitationVerificationLimiter,

    validate({
        body: verifyExpertInvitationSchema
    }),

    verifyInvitationOTP
);


// ============================================
// 2. COMPLETE EXPERT PASSWORD SETUP
// ============================================

router.post(
    "/setup-password",

    passwordSetupLimiter,

    validate({
        body: setupExpertPasswordSchema
    }),

    completeExpertPasswordSetup
);

router.post(
    "/confirm-participation",

    participationConfirmationLimiter,

    validate({
        body: confirmExpertParticipationSchema
    }),

    confirmParticipation
);
export default router;