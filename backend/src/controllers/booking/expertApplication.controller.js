import AppError from "../../utils/AppError.js";

import * as applicationService
    from "../../services/booking/expertApplication.service.js";

import * as documentService
    from "../../services/booking/expertDocumentLifecycle.service.js";

import {
    sendExpertDocument
} from "../../utils/booking/expertDocumentResponse.js";


// ============================================
// AUTHENTICATED USER
// ============================================

function getUserId(req) {
    if (!req.user?.user_id) {
        throw new AppError(
            "Authentication required",
            401
        );
    }

    return req.user.user_id;
}


// ============================================
// CONTROLLER WRAPPER
// ============================================

function applicationController(
    operation,
    message,
    statusCode = 200
) {
    return async function controller(req, res, next) {
        try {
            const userId = getUserId(req);

            const result = await operation({
                req,
                userId
            });

            return res.status(statusCode).json({
                success: true,
                message,
                data: result
            });
        } catch (error) {
            next(error);
        }
    };
}


// ============================================
// APPLICATION CREATION
// ============================================

export const startApplication =
    applicationController(
        ({ userId }) =>
            applicationService.startExpertApplication(
                userId
            ),
        "Application retrieved successfully"
    );


// ============================================
// APPLICATION RETRIEVAL
// ============================================

export const getCurrentApplication =
    applicationController(
        ({ userId }) =>
            applicationService.getCurrentExpertApplication(
                userId
            ),
        "Current application retrieved"
    );

export const getApplicationHistory =
    applicationController(
        ({ userId }) =>
            applicationService.getExpertApplicationHistory(
                userId
            ),
        "Application history retrieved"
    );

export const getApplication =
    applicationController(
        ({ req, userId }) =>
            applicationService.getExpertApplication({
                applicationId: req.params.applicationId,
                userId
            }),
        "Application retrieved successfully"
    );


// ============================================
// PERSONAL INFORMATION
// ============================================

export const savePersonalInformation =
    applicationController(
        ({ req, userId }) =>
            applicationService.saveApplicationPersonalInformation({
                applicationId: req.params.applicationId,
                revisionId: req.params.revisionId,
                userId,
                input: req.body
            }),
        "Personal information saved"
    );


// ============================================
// PROFESSIONAL INFORMATION
// ============================================

export const saveProfessionalInformation =
    applicationController(
        ({ req, userId }) =>
            applicationService.saveApplicationProfessionalInformation({
                applicationId: req.params.applicationId,
                revisionId: req.params.revisionId,
                userId,
                input: req.body
            }),
        "Professional information saved"
    );


// ============================================
// QUALIFICATIONS
// ============================================

export const addQualification =
    applicationController(
        ({ req, userId }) =>
            applicationService.addExpertApplicationQualification({
                applicationId: req.params.applicationId,
                revisionId: req.params.revisionId,
                userId,
                input: req.body
            }),
        "Qualification added",
        201
    );

export const editQualification =
    applicationController(
        ({ req, userId }) =>
            applicationService.editExpertApplicationQualification({
                applicationId: req.params.applicationId,
                revisionId: req.params.revisionId,
                qualificationId: req.params.qualificationId,
                userId,
                input: req.body
            }),
        "Qualification updated"
    );

export const removeQualification =
    applicationController(
        ({ req, userId }) =>
            applicationService.removeExpertApplicationQualification({
                applicationId: req.params.applicationId,
                revisionId: req.params.revisionId,
                qualificationId: req.params.qualificationId,
                userId
            }),
        "Qualification removed"
    );


// ============================================
// DOCUMENT UPLOAD
// ============================================

export const uploadDocument =
    applicationController(
        ({ req, userId }) =>
            documentService.uploadApplicationDraftDocument({
                applicationId: req.params.applicationId,
                revisionId: req.params.revisionId,
                userId,
                file: req.file,
                input: req.body
            }),
        "Document uploaded and awaiting security scanning",
        201
    );


// ============================================
// SECURE DOCUMENT DOWNLOAD
// ============================================

export async function downloadDocument(
    req,
    res,
    next
) {
    try {
        const userId = getUserId(req);

        const document =
            await documentService.getApplicationDocument({
                documentId: req.params.documentId,
                userId
            });

        return sendExpertDocument(
            res,
            document
        );
    } catch (error) {
        next(error);
    }
}


// ============================================
// DOCUMENT REMOVAL
// ============================================

export const removeDocument =
    applicationController(
        ({ req, userId }) =>
            documentService.deleteApplicationDraftDocument({
                documentId: req.params.documentId,
                userId
            }),
        "Document removed"
    );


// ============================================
// APPLICATION READINESS
// ============================================

export const getReadiness =
    applicationController(
        ({ req, userId }) =>
            applicationService.getApplicationReadiness({
                applicationId: req.params.applicationId,
                revisionId: req.params.revisionId,
                userId
            }),
        "Application readiness evaluated"
    );


// ============================================
// DECLARATION
// ============================================

export const saveDeclaration =
    applicationController(
        ({ req, userId }) =>
            applicationService.saveApplicationDeclaration({
                applicationId: req.params.applicationId,
                revisionId: req.params.revisionId,
                userId,
                input: req.body
            }),
        "Declaration accepted"
    );


// ============================================
// APPLICATION SUBMISSION
// ============================================

export const submitApplication =
    applicationController(
        ({ req, userId }) =>
            applicationService.submitExpertApplication({
                applicationId: req.params.applicationId,
                userId,
                input: req.body
            }),
        "Application submitted for verification"
    );


// ============================================
// CORRECTIONS
// ============================================

export const startCorrection =
    applicationController(
        ({ req, userId }) =>
            applicationService.startApplicationCorrection({
                applicationId: req.params.applicationId,
                userId
            }),
        "Correction revision retrieved"
    );

export const resubmitApplication =
    applicationController(
        ({ req, userId }) =>
            applicationService.resubmitExpertApplication({
                applicationId: req.params.applicationId,
                userId,
                input: req.body
            }),
        "Corrected application submitted"
    );


// ============================================
// WITHDRAWAL
// ============================================

export const withdrawApplication =
    applicationController(
        ({ req, userId }) =>
            applicationService.withdrawExpertApplication({
                applicationId: req.params.applicationId,
                userId,
                input: req.body
            }),
        "Application withdrawn successfully"
    );