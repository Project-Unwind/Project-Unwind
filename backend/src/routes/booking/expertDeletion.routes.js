import express from "express";

import rateLimit from "express-rate-limit";

import {authenticateExpert
 } from "../../middleware/booking/authenticateExpert.js";
import {
    bookingPreAuthLimiter
} from "../../middleware/rateLimiter.js";
import {protectExpertOrigin
 } from "../../middleware/booking/protectExpertOrigin.js";

import {validate
}from "../../middleware/validate.js";

import {
    getExpertDeletionEligibilitySchema,
    startExpertDeletionSchema,
    cancelExpertDeletionSchema,
    generateExpertDeletionVerificationSchema,
    completeExpertDeletionSchema
} from "../../validators/booking/expertDeletion.validator.js";

import {
    getDeletionEligibility,
    createDeletionRequest,
    cancelDeletionRequest,
    generateDeletionVerification,
    completeDeletionRequest
} from "../../controllers/booking/expertDeletion.controller.js";


const router = express.Router();

router.use(bookingPreAuthLimiter);


// ============================================
// RATE LIMITERS
// ============================================

const createDeletionLimiter = (
    windowMs,
    limit
) => rateLimit({

    windowMs,

    limit,

    standardHeaders: "draft-7",

    legacyHeaders: false,

    keyGenerator: (req) =>
        req.expert.expertId,

    message: {
        status: "fail",
        message:
            "Too many deletion requests. Please try again later."
    }

});

const eligibilityLimiter =
    createDeletionLimiter(
        60 * 1000,
        30
    );

const deletionActionLimiter =
    createDeletionLimiter(
        15 * 60 * 1000,
        10
    );

const deletionVerificationLimiter =
    createDeletionLimiter(
        15 * 60 * 1000,
        5
    );


// ============================================
// GLOBAL ROUTE SECURITY
// ============================================

router.use((req, res, next) => {

    res.setHeader(
        "Cache-Control",
        "no-store"
    );

    res.setHeader(
        "X-Content-Type-Options",
        "nosniff"
    );

    next();
});

router.use(authenticateExpert);


// ============================================
// GET DELETION ELIGIBILITY
// ============================================

router.get(
    "/eligibility",

    eligibilityLimiter,

    validate(
        getExpertDeletionEligibilitySchema
    ),

    getDeletionEligibility
);


// ============================================
// START DELETION REQUEST
// ============================================

router.post(
    "/requests",

    protectExpertOrigin,

    deletionActionLimiter,

    validate(
        startExpertDeletionSchema
    ),

    createDeletionRequest
);


// ============================================
// CANCEL DELETION REQUEST
// ============================================

router.post(
    "/requests/:requestId/cancel",

    protectExpertOrigin,

    deletionActionLimiter,

    validate(
        cancelExpertDeletionSchema
    ),

    cancelDeletionRequest
);


// ============================================
// GENERATE PASSKEY OPTIONS
// ============================================

router.post(
    "/requests/:requestId/verification/options",

    protectExpertOrigin,

    deletionVerificationLimiter,

    validate(
        generateExpertDeletionVerificationSchema
    ),

    generateDeletionVerification
);


// ============================================
// VERIFY AND COMPLETE DELETION
// ============================================

router.post(
    "/requests/:requestId/verification/complete",

    protectExpertOrigin,

    deletionVerificationLimiter,

    validate(
        completeExpertDeletionSchema
    ),

    completeDeletionRequest
);


export default router;