import express from "express";
import { z } from "zod";

import {
    authenticate
} from "../../middleware/authenticate.js";
import {
    bookingPreAuthLimiter
} from "../../middleware/rateLimiter.js";
import {
    validate
} from "../../middleware/validate.js";

import {
    expertApplicationReadLimiter,
    expertApplicationWriteLimiter,
    expertApplicationActionLimiter,
    expertDocumentUploadLimiter,
    expertDocumentDownloadLimiter
} from "../../middleware/rateLimiter.js";

import {
    expertDocumentUpload
} from "../../middleware/booking/expertDocumentUpload.js";

import {
    secureInputSchema
} from "../../utils/booking/secureInput.js";

import {
    applicationIdParamSchema,
    applicationRevisionParamSchema,
    personalInformationSchema,
    professionalInformationSchema,
    qualificationInputSchema,
    qualificationParamSchema,
    declarationSchema,
    submitApplicationSchema,
    resubmitApplicationSchema,
    withdrawApplicationSchema
} from "../../validators/booking/expertApplication.validator.js";

import {
    applicationDocumentUploadSchema,
    expertDocumentParamsSchema
} from "../../validators/booking/expertDocument.validator.js";

import * as controller
    from "../../controllers/booking/expertApplication.controller.js";


const router = express.Router();

router.use(bookingPreAuthLimiter);

const revisionPath =
    "/:applicationId/revisions/:revisionId";

const qualificationPath =
    `${revisionPath}/qualifications/:qualificationId`;

const emptyBodySchema = secureInputSchema(
    z.preprocess(
        (value) => value === undefined ? {} : value,
        z.strictObject({})
    )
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

router.use(authenticate);


// ============================================
// START APPLICATION
// ============================================

router.post(
    "/",

    expertApplicationActionLimiter,

    validate({
        body: emptyBodySchema
    }),

    controller.startApplication
);


// ============================================
// CURRENT APPLICATION
// ============================================

router.get(
    "/current",

    expertApplicationReadLimiter,

    controller.getCurrentApplication
);


// ============================================
// APPLICATION HISTORY
// ============================================

router.get(
    "/history",

    expertApplicationReadLimiter,

    controller.getApplicationHistory
);


// ============================================
// SECURE DOCUMENT DOWNLOAD
// ============================================

router.get(
    "/documents/:documentId",

    expertDocumentDownloadLimiter,

    validate({
        params: expertDocumentParamsSchema
    }),

    controller.downloadDocument
);


// ============================================
// REMOVE DOCUMENT
// ============================================

router.delete(
    "/documents/:documentId",

    expertApplicationWriteLimiter,

    validate({
        params: expertDocumentParamsSchema
    }),

    controller.removeDocument
);


// ============================================
// APPLICATION DETAILS
// ============================================

router.get(
    "/:applicationId",

    expertApplicationReadLimiter,

    validate({
        params: applicationIdParamSchema
    }),

    controller.getApplication
);


// ============================================
// PERSONAL INFORMATION
// ============================================

router.put(
    `${revisionPath}/personal`,

    expertApplicationWriteLimiter,

    validate({
        params: applicationRevisionParamSchema,
        body: personalInformationSchema
    }),

    controller.savePersonalInformation
);


// ============================================
// PROFESSIONAL INFORMATION
// ============================================

router.put(
    `${revisionPath}/professional`,

    expertApplicationWriteLimiter,

    validate({
        params: applicationRevisionParamSchema,
        body: professionalInformationSchema
    }),

    controller.saveProfessionalInformation
);


// ============================================
// ADD QUALIFICATION
// ============================================

router.post(
    `${revisionPath}/qualifications`,

    expertApplicationWriteLimiter,

    validate({
        params: applicationRevisionParamSchema,
        body: qualificationInputSchema
    }),

    controller.addQualification
);


// ============================================
// EDIT QUALIFICATION
// ============================================

router.put(
    qualificationPath,

    expertApplicationWriteLimiter,

    validate({
        params: qualificationParamSchema,
        body: qualificationInputSchema
    }),

    controller.editQualification
);


// ============================================
// REMOVE QUALIFICATION
// ============================================

router.delete(
    qualificationPath,

    expertApplicationWriteLimiter,

    validate({
        params: qualificationParamSchema
    }),

    controller.removeQualification
);


// ============================================
// UPLOAD DOCUMENT
// ============================================

router.post(
    `${revisionPath}/documents`,

    expertDocumentUploadLimiter,

    validate({
        params: applicationRevisionParamSchema
    }),

    expertDocumentUpload,

    validate({
        body: applicationDocumentUploadSchema
    }),

    controller.uploadDocument
);


// ============================================
// APPLICATION READINESS
// ============================================

router.get(
    `${revisionPath}/readiness`,

    expertApplicationReadLimiter,

    validate({
        params: applicationRevisionParamSchema
    }),

    controller.getReadiness
);


// ============================================
// ACCEPT DECLARATION
// ============================================

router.put(
    `${revisionPath}/declaration`,

    expertApplicationWriteLimiter,

    validate({
        params: applicationRevisionParamSchema,
        body: declarationSchema
    }),

    controller.saveDeclaration
);


// ============================================
// SUBMIT APPLICATION
// ============================================

router.post(
    "/:applicationId/submit",

    expertApplicationActionLimiter,

    validate({
        params: applicationIdParamSchema,
        body: submitApplicationSchema
    }),

    controller.submitApplication
);


// ============================================
// START CORRECTION
// ============================================

router.post(
    "/:applicationId/corrections",

    expertApplicationActionLimiter,

    validate({
        params: applicationIdParamSchema,
        body: emptyBodySchema
    }),

    controller.startCorrection
);


// ============================================
// RESUBMIT APPLICATION
// ============================================

router.post(
    "/:applicationId/resubmit",

    expertApplicationActionLimiter,

    validate({
        params: applicationIdParamSchema,
        body: resubmitApplicationSchema
    }),

    controller.resubmitApplication
);


// ============================================
// WITHDRAW APPLICATION
// ============================================

router.post(
    "/:applicationId/withdraw",

    expertApplicationActionLimiter,

    validate({
        params: applicationIdParamSchema,
        body: withdrawApplicationSchema
    }),

    controller.withdrawApplication
);


export default router;