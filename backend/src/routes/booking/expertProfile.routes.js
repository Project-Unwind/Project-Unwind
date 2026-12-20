import express from "express";
import rateLimit from "express-rate-limit";

import {
    authenticateExpert
} from "../../middleware/booking/authenticateExpert.js";
import {
    bookingPreAuthLimiter
} from "../../middleware/rateLimiter.js";
import { protectExpertOrigin
}from "../../middleware/booking/protectExpertOrigin.js";

import {validate
}from "../../middleware/validate.js";

import expertDocumentUpload
    from "../../middleware/booking/expertDocumentUpload.js";

import * as controller
    from "../../controllers/booking/expertProfile.controller.js";

import * as validator
    from "../../validators/booking/expertProfile.validator.js";

const router = express.Router();

router.use(bookingPreAuthLimiter);


// ============================================
// RATE LIMITER CONFIGURATION
// ============================================

function createProfileLimiter(
    windowMs,
    limit,
    message
) {

    return rateLimit({

        windowMs,

        limit,

        standardHeaders: "draft-7",

        legacyHeaders: false,

        keyGenerator: req =>
            `expert-profile:${req.expert.expertId}`,

        handler: (req, res) => {

            res.status(429).json({

                status: "fail",

                message

            });

        }

    });

}


const profileReadLimiter =
    createProfileLimiter(
        60 * 1000,
        120,
        "Too many profile requests. Please try again later."
    );


const profileWriteLimiter =
    createProfileLimiter(
        60 * 1000,
        60,
        "Too many profile changes. Please try again later."
    );


const profileUploadLimiter =
    createProfileLimiter(
        15 * 60 * 1000,
        15,
        "Document upload limit reached. Please try again later."
    );


const profileDownloadLimiter =
    createProfileLimiter(
        60 * 1000,
        15,
        "Document download limit reached. Please try again later."
    );


const profileActionLimiter =
    createProfileLimiter(
        10 * 60 * 1000,
        10,
        "Too many profile actions. Please try again later."
    );


// ============================================
// GLOBAL PROFILE SECURITY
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
// PROFILE READ ENDPOINTS
// ============================================

router.get(
    "/current",

    profileReadLimiter,

    validate(
        validator.getCurrentExpertProfileSchema
    ),

    controller.getCurrentExpertProfile
);


router.get(
    "/:profileId/history",

    profileReadLimiter,

    validate(
        validator.getExpertProfileHistorySchema
    ),

    controller.getExpertProfileHistory
);


router.get(
    "/:profileId/revisions/:revisionId",

    profileReadLimiter,

    validate(
        validator.getExpertProfileRevisionSchema
    ),

    controller.getExpertProfileRevision
);


router.get(
    "/:profileId",

    profileReadLimiter,

    validate(
        validator.getExpertProfileSchema
    ),

    controller.getExpertProfile
);


// ============================================
// PROFILE REVISION MANAGEMENT
// ============================================

router.post(
    "/:profileId/revisions",

    protectExpertOrigin,

    profileActionLimiter,

    validate(
        validator.createExpertProfileRevisionSchema
    ),

    controller.createExpertProfileRevision
);


router.put(
    "/:profileId/revisions/:revisionId/information",

    protectExpertOrigin,

    profileWriteLimiter,

    validate(
        validator.updateExpertProfileInformationSchema
    ),

    controller.updateExpertProfileInformation
);


// ============================================
// QUALIFICATION MANAGEMENT
// ============================================

router.post(
    "/:profileId/revisions/:revisionId/qualifications",

    protectExpertOrigin,

    profileWriteLimiter,

    validate(
        validator.addExpertProfileQualificationSchema
    ),

    controller.addExpertProfileQualification
);


router.put(
    "/:profileId/revisions/:revisionId/qualifications/:qualificationId",

    protectExpertOrigin,

    profileWriteLimiter,

    validate(
        validator.updateExpertProfileQualificationSchema
    ),

    controller.updateExpertProfileQualification
);


router.delete(
    "/:profileId/revisions/:revisionId/qualifications/:qualificationId",

    protectExpertOrigin,

    profileWriteLimiter,

    validate(
        validator.deleteExpertProfileQualificationSchema
    ),

    controller.deleteExpertProfileQualification
);


// ============================================
// PROFESSIONAL CREDENTIAL MANAGEMENT
// ============================================

router.post(
    "/:profileId/revisions/:revisionId/credentials",

    protectExpertOrigin,

    profileWriteLimiter,

    validate(
        validator.addExpertProfileCredentialSchema
    ),

    controller.addExpertProfileCredential
);


router.put(
    "/:profileId/revisions/:revisionId/credentials/:credentialId",

    protectExpertOrigin,

    profileWriteLimiter,

    validate(
        validator.updateExpertProfileCredentialSchema
    ),

    controller.updateExpertProfileCredential
);


router.delete(
    "/:profileId/revisions/:revisionId/credentials/:credentialId",

    protectExpertOrigin,

    profileWriteLimiter,

    validate(
        validator.deleteExpertProfileCredentialSchema
    ),

    controller.deleteExpertProfileCredential
);


// ============================================
// PRIVATE DOCUMENT MANAGEMENT
// ============================================

router.post(
    "/:profileId/revisions/:revisionId/documents",

    protectExpertOrigin,

    profileUploadLimiter,

    expertDocumentUpload,

    validate(
        validator.uploadExpertProfileDocumentSchema
    ),

    controller.uploadExpertProfileDocument
);


router.get(
    "/:profileId/revisions/:revisionId/documents/:documentId",

    profileDownloadLimiter,

    validate(
        validator.getExpertProfileDocumentSchema
    ),

    controller.downloadExpertProfileDocument
);


router.delete(
    "/:profileId/revisions/:revisionId/documents/:documentId",

    protectExpertOrigin,

    profileWriteLimiter,

    validate(
        validator.deleteExpertProfileDocumentSchema
    ),

    controller.removeExpertProfileDocument
);


// ============================================
// PROFILE SUBMISSION READINESS
// ============================================

router.get(
    "/:profileId/revisions/:revisionId/readiness",

    profileReadLimiter,

    validate(
        validator.getExpertProfileReadinessSchema
    ),

    controller.getExpertProfileReadiness
);


// ============================================
// SUBMIT PROFILE FOR MAJORITY REVIEW
// ============================================

router.post(
    "/:profileId/revisions/:revisionId/submit",

    protectExpertOrigin,

    profileActionLimiter,

    validate(
        validator.submitExpertProfileSchema
    ),

    controller.submitExpertProfile
);


export default router;