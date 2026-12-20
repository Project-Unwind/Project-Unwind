import AppError from "../../utils/AppError.js";

import * as applicationService from
    "../../services/booking/adminExpertApplication.service.js";

import {
    submitAdminApplicationVote
} from "../../services/booking/adminExpertApplicationVote.service.js";

import {
    getAdminExpertApplicationDocument
} from "../../services/booking/adminExpertDocument.service.js";

import {
    sendExpertDocument
} from "../../utils/booking/expertDocumentResponse.js";


function getAdminContext(req) {

    const adminId = req.user?.user_id;

    const adminSessionId =
        req.adminAccess?.session_id;

    if (
        !adminId ||
        req.user.role !== "admin"
    ) {
        throw new AppError(
            "Administrator access required",
            403
        );
    }

    if (
        !adminSessionId ||
        req.adminAccess.admin_id !== adminId
    ) {
        throw new AppError(
            "Verified administrator session required",
            403
        );
    }

    return {
        adminId,
        adminSessionId
    };
}


function adminController(
    operation,
    message,
    statusCode = 200
) {
    return async (req, res, next) => {
        try {

            const context = getAdminContext(req);

            const data = await operation(
                req,
                context
            );

            return res.status(statusCode).json({
                success: true,
                message,
                data
            });

        } catch (error) {
            next(error);
        }
    };
}


// ============================================
// DASHBOARD
// ============================================

export const getStatistics = adminController(
    (req, context) =>
        applicationService.getAdminApplicationStatistics(
            context.adminId
        ),

    "Application statistics retrieved"
);


export const getApplications = adminController(
    (req, context) =>
        applicationService.getAdminApplications({
            adminId: context.adminId,
            filters: req.validatedQuery
        }),

    "Expert applications retrieved"
);


// ============================================
// APPLICATION DETAILS
// ============================================

export const getApplication = adminController(
    (req, context) =>
        applicationService.getAdminApplicationDetails({
            applicationId: req.params.applicationId,
            adminId: context.adminId
        }),

    "Application details retrieved"
);


export const getRevisions = adminController(
    (req, context) =>
        applicationService.getAdminApplicationRevisions({
            applicationId: req.params.applicationId,
            adminId: context.adminId
        }),

    "Application revisions retrieved"
);


export const getRevision = adminController(
    (req, context) =>
        applicationService.getAdminApplicationRevision({
            applicationId: req.params.applicationId,
            revisionId: req.params.revisionId,
            adminId: context.adminId
        }),

    "Application revision retrieved"
);


export const getEvents = adminController(
    (req, context) =>
        applicationService.getAdminApplicationEvents({
            applicationId: req.params.applicationId,
            adminId: context.adminId
        }),

    "Application timeline retrieved"
);


// ============================================
// REVIEW AND VOTING
// ============================================

export const getVoting = adminController(
    (req, context) =>
        applicationService.getAdminApplicationVoting({
            applicationId: req.params.applicationId,
            adminId: context.adminId
        }),

    "Application voting details retrieved"
);


export const startReview = adminController(
    (req, context) =>
        applicationService.startAdminApplicationReview({
            applicationId: req.params.applicationId,
            ...context
        }),

    "Application review initialized"
);


export const submitVote = adminController(
    (req, context) =>
        submitAdminApplicationVote({
            applicationId: req.params.applicationId,
            roundId: req.params.roundId,
            ...context,
            input: req.body
        }),

    "Administrator vote recorded"
);


// ============================================
// SECURE DOCUMENT RETRIEVAL
// ============================================

export async function downloadDocument(
    req,
    res,
    next
) {
    try {

        const context = getAdminContext(req);

        const document =
            await getAdminExpertApplicationDocument({
                documentId: req.params.documentId,
                ...context
            });

        return sendExpertDocument(
            res,
            document
        );

    } catch (error) {
        next(error);
    }
}