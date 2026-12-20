import express from "express";
import rateLimit from "express-rate-limit";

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

import * as controller
    from "../../controllers/booking/adminExpertProfile.controller.js";

import * as validator
    from "../../validators/booking/adminExpertProfile.validator.js";

const router = express.Router();

router.use(bookingPreAuthLimiter);


function createLimiter(limit, windowMs) {

    return rateLimit({

        windowMs,
        limit,

        standardHeaders: "draft-7",
        legacyHeaders: false,

        keyGenerator: req =>
            `admin-profile:${req.adminAccess.admin_id}`,

        message: {
            status: "fail",
            message: "Too many requests. Please try again later."
        }

    });

}


const readLimiter = createLimiter(
    120,
    60 * 1000
);

const actionLimiter = createLimiter(
    30,
    10 * 60 * 1000
);

const documentLimiter = createLimiter(
    20,
    60 * 1000
);


function protectAdminOrigin(req, res, next) {

    let allowedOrigin;

    try {

        allowedOrigin =
            new URL(process.env.FRONTEND_URL).origin;

    } catch {

        return res.status(503).json({
            status: "fail",
            message: "Administrator origin configuration unavailable"
        });

    }

    if (req.get("origin") !== allowedOrigin) {

        return res.status(403).json({
            status: "fail",
            message: "Request origin is not authorized"
        });

    }

    next();

}


router.use((req, res, next) => {

    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");

    next();

});


router.use(
    authenticate,
    requireAdmin,
    requireAdminAccess
);


router.get(
    "/statistics",
    readLimiter,
    controller.getStatistics
);


router.get(
    "/",
    readLimiter,
    validate(validator.listAdminExpertProfilesSchema),
    controller.listProfiles
);


router.get(
    "/:profileId",
    readLimiter,
    validate(validator.getAdminExpertProfileSchema),
    controller.getProfile
);


router.get(
    "/:profileId/revisions/:revisionId",
    readLimiter,
    validate(validator.getAdminExpertProfileRevisionSchema),
    controller.getRevision
);


router.get(
    "/:profileId/revisions/:revisionId/documents/:documentId",
    documentLimiter,
    validate(validator.getAdminProfileDocumentSchema),
    controller.downloadDocument
);


router.post(
    "/:profileId/revisions/:revisionId/review",
    protectAdminOrigin,
    actionLimiter,
    validate(validator.startAdminProfileReviewSchema),
    controller.startReview
);


router.get(
    "/:profileId/voting/:roundId",
    readLimiter,
    validate(validator.getAdminProfileVotingSchema),
    controller.getVoting
);


router.post(
    "/:profileId/voting/:roundId/vote",
    protectAdminOrigin,
    actionLimiter,
    validate(validator.submitAdminProfileVoteSchema),
    controller.submitVote
);


export default router;