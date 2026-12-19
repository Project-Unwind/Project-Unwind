import express from "express";

import {
    authenticate
} from "../../middleware/authenticate.js";
import {
    bookingPreAuthLimiter
} from "../../middleware/rateLimiter.js";
import {
    requireAdmin
} from "../../middleware/admin/requireAdmin.js";

import {
    requireAdminAccess
} from "../../middleware/admin/requireAdminAccess.js";

import {
    validate
} from "../../middleware/validate.js";

import {
    adminExpertReadLimiter,
    adminExpertReviewLimiter,
    adminExpertVoteLimiter,
    adminExpertDocumentLimiter
} from "../../middleware/rateLimiter.js";

import {
    adminApplicationListQuerySchema,
    adminApplicationParamsSchema,
    adminApplicationRevisionParamsSchema,
    adminApplicationDocumentParamsSchema,
    startApplicationReviewSchema
} from "../../validators/booking/adminExpertApplication.validator.js";

import {
    applicationVotingParamsSchema,
    applicationVoteSchema
} from "../../validators/booking/adminExpertApplicationVote.validator.js";

import * as controller from
    "../../controllers/booking/adminExpertApplication.controller.js";


const router = express.Router();

router.use(bookingPreAuthLimiter);


// ============================================
// SECURITY
// ============================================

router.use((req, res, next) => {

    res.set({
        "Cache-Control": "private, no-store",
        "Pragma": "no-cache",
        "X-Content-Type-Options": "nosniff"
    });

    next();
});


router.use(
    authenticate,
    requireAdmin,
    requireAdminAccess
);


// ============================================
// MUTATION ORIGIN PROTECTION
// ============================================

function protectAdminMutationOrigin(
    req,
    res,
    next
) {
    try {

        const frontend = new URL(
            process.env.FRONTEND_URL
        );

        const localDevelopment =
            process.env.NODE_ENV !== "production" &&
            frontend.protocol === "http:" &&
            ["localhost", "127.0.0.1"].includes(
                frontend.hostname
            );

        if (
            (
                frontend.protocol !== "https:" &&
                !localDevelopment
            ) ||
            frontend.username ||
            frontend.password ||
            frontend.search ||
            frontend.hash ||
            frontend.pathname !== "/"
        ) {
            throw new Error(
                "Invalid frontend origin configuration"
            );
        }

        if (
            req.get("Origin") !== frontend.origin
        ) {
            return res.status(403).json({
                success: false,
                message: "Invalid request origin"
            });
        }

        next();

    } catch {
        return res.status(500).json({
            success: false,
            message:
                "Unable to validate request origin"
        });
    }
}


// ============================================
// DASHBOARD
// ============================================

router.get(
    "/statistics",

    adminExpertReadLimiter,

    controller.getStatistics
);


router.get(
    "/",

    adminExpertReadLimiter,

    validate({
        query: adminApplicationListQuerySchema
    }),

    controller.getApplications
);


// ============================================
// DOCUMENTS
// ============================================

router.get(
    "/documents/:documentId",

    adminExpertDocumentLimiter,

    validate({
        params:
            adminApplicationDocumentParamsSchema
    }),

    controller.downloadDocument
);


// ============================================
// APPLICATION DETAILS
// ============================================

router.get(
    "/:applicationId",

    adminExpertReadLimiter,

    validate({
        params: adminApplicationParamsSchema
    }),

    controller.getApplication
);


router.get(
    "/:applicationId/revisions",

    adminExpertReadLimiter,

    validate({
        params: adminApplicationParamsSchema
    }),

    controller.getRevisions
);


router.get(
    "/:applicationId/revisions/:revisionId",

    adminExpertReadLimiter,

    validate({
        params:
            adminApplicationRevisionParamsSchema
    }),

    controller.getRevision
);


router.get(
    "/:applicationId/events",

    adminExpertReadLimiter,

    validate({
        params: adminApplicationParamsSchema
    }),

    controller.getEvents
);


// ============================================
// VOTING PROGRESS
// ============================================

router.get(
    "/:applicationId/voting",

    adminExpertReadLimiter,

    validate({
        params: adminApplicationParamsSchema
    }),

    controller.getVoting
);


// ============================================
// START OR RESUME REVIEW
// ============================================

router.post(
    "/:applicationId/review",

    protectAdminMutationOrigin,

    adminExpertReviewLimiter,

    validate({
        params: adminApplicationParamsSchema,
        body: startApplicationReviewSchema
    }),

    controller.startReview
);


// ============================================
// SUBMIT VOTE
// ============================================

router.post(
    "/:applicationId/rounds/:roundId/vote",

    protectAdminMutationOrigin,

    adminExpertVoteLimiter,

    validate({
        params: applicationVotingParamsSchema,
        body: applicationVoteSchema
    }),

    controller.submitVote
);


export default router;