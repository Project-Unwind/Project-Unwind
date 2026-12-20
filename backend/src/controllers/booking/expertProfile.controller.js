import AppError from "../../utils/AppError.js";

import * as profileService
    from "../../services/booking/expertProfile.service.js";

import {
    uploadProfileDraftDocument,
    getProfileDocument,
    deleteProfileDraftDocument
} from "../../services/booking/expertDocumentLifecycle.service.js";

import {
    sendExpertDocument
} from "../../utils/booking/expertDocumentResponse.js";


// ============================================
// AUTHENTICATED EXPERT CONTEXT
// ============================================

function getExpertContext(req) {

    const expert = req.expert;

    if (
        !expert?.expertId ||
        !expert?.userId ||
        !expert?.sessionId
    ) {
        throw new AppError(
            "Expert authentication required",
            401
        );
    }

    return {

        expertId: expert.expertId,

        userId: expert.userId,

        sessionId: expert.sessionId

    };

}


// ============================================
// PROFILE REQUEST CONTEXT
// ============================================

function getProfileContext(req) {

    return {

        ...getExpertContext(req),

        profileId: req.params.profileId,

        revisionId: req.params.revisionId,

        qualificationId: req.params.qualificationId,

        credentialId: req.params.credentialId,

        documentId: req.params.documentId

    };

}


// ============================================
// STANDARD RESPONSE
// ============================================

function sendResponse(res, data, statusCode = 200) {

    res.setHeader(
        "Cache-Control",
        "no-store"
    );

    return res.status(statusCode).json({

        status: "success",

        data

    });

}


// ============================================
// ASYNC CONTROLLER WRAPPER
// ============================================

function handleRequest(handler) {

    return async (req, res, next) => {

        try {

            await handler(req, res);

        } catch (error) {

            next(error);

        }

    };

}


// ============================================
// GET CURRENT EXPERT PROFILE
// ============================================

export const getCurrentExpertProfile =
    handleRequest(async (req, res) => {

        const result =
            await profileService.getCurrentExpertProfile(
                getExpertContext(req)
            );

        return sendResponse(res, result);

    });


// ============================================
// GET SPECIFIC EXPERT PROFILE
// ============================================

export const getExpertProfile =
    handleRequest(async (req, res) => {

        const result =
            await profileService.getExpertProfile(
                getProfileContext(req)
            );

        return sendResponse(res, result);

    });


// ============================================
// GET SPECIFIC PROFILE REVISION
// ============================================

export const getExpertProfileRevision =
    handleRequest(async (req, res) => {

        const result =
            await profileService.getExpertProfileRevision(
                getProfileContext(req)
            );

        return sendResponse(res, result);

    });


// ============================================
// GET PROFILE REVISION HISTORY
// ============================================

export const getExpertProfileHistory =
    handleRequest(async (req, res) => {

        const query =
            req.validatedQuery ?? {};

        const result =
            await profileService.getExpertProfileHistory({

                ...getProfileContext(req),

                page: query.page ?? 1,

                limit: query.limit ?? 20

            });

        return sendResponse(res, result);

    });


// ============================================
// CREATE PROFILE REVISION
// ============================================

export const createExpertProfileRevision =
    handleRequest(async (req, res) => {

        const result =
            await profileService.startExpertProfileRevision({

                ...getProfileContext(req),

                confirmation: req.body.confirmation

            });

        return sendResponse(
            res,
            result,
            result.created ? 201 : 200
        );

    });


// ============================================
// UPDATE PROFESSIONAL INFORMATION
// ============================================

export const updateExpertProfileInformation =
    handleRequest(async (req, res) => {

        const result =
            await profileService.saveExpertProfileInformation(

                getProfileContext(req),

                req.body

            );

        return sendResponse(res, result);

    });


// ============================================
// ADD QUALIFICATION
// ============================================

export const addExpertProfileQualification =
    handleRequest(async (req, res) => {

        const result =
            await profileService.addExpertProfileQualification(

                getProfileContext(req),

                req.body

            );

        return sendResponse(res, result, 201);

    });


// ============================================
// UPDATE QUALIFICATION
// ============================================

export const updateExpertProfileQualification =
    handleRequest(async (req, res) => {

        const result =
            await profileService.editExpertProfileQualification(

                getProfileContext(req),

                req.body

            );

        return sendResponse(res, result);

    });


// ============================================
// DELETE QUALIFICATION
// ============================================

export const deleteExpertProfileQualification =
    handleRequest(async (req, res) => {

        const result =
            await profileService.removeExpertProfileQualification(
                getProfileContext(req)
            );

        return sendResponse(res, result);

    });


// ============================================
// ADD CREDENTIAL
// ============================================

export const addExpertProfileCredential =
    handleRequest(async (req, res) => {

        const result =
            await profileService.addExpertProfileCredential(

                getProfileContext(req),

                req.body

            );

        return sendResponse(res, result, 201);

    });


// ============================================
// UPDATE CREDENTIAL
// ============================================

export const updateExpertProfileCredential =
    handleRequest(async (req, res) => {

        const result =
            await profileService.editExpertProfileCredential(

                getProfileContext(req),

                req.body

            );

        return sendResponse(res, result);

    });


// ============================================
// DELETE CREDENTIAL
// ============================================

export const deleteExpertProfileCredential =
    handleRequest(async (req, res) => {

        const result =
            await profileService.removeExpertProfileCredential(
                getProfileContext(req)
            );

        return sendResponse(res, result);

    });


// ============================================
// GET PROFILE READINESS
// ============================================

export const getExpertProfileReadiness =
    handleRequest(async (req, res) => {

        const result =
            await profileService.getExpertProfileReadiness(
                getProfileContext(req)
            );

        return sendResponse(res, result);

    });


// ============================================
// SUBMIT PROFILE FOR ADMINISTRATOR REVIEW
// ============================================

export const submitExpertProfile =
    handleRequest(async (req, res) => {

        const result =
            await profileService.submitExpertProfile(

                getProfileContext(req),

                req.body

            );

        return sendResponse(res, result);

    });

    // ============================================
// UPLOAD PROFESSIONAL PROFILE DOCUMENT
// ============================================

export const uploadExpertProfileDocument =
    handleRequest(async (req, res) => {

        if (!req.file) {

            throw new AppError(
                "A supporting document is required",
                400
            );

        }

        const result =
            await uploadProfileDraftDocument({

                ...getProfileContext(req),

                file: req.file,

                input: req.body

            });

        return sendResponse(res, result, 201);

    });


// ============================================
// DOWNLOAD PROFESSIONAL PROFILE DOCUMENT
// ============================================

export const downloadExpertProfileDocument =
    handleRequest(async (req, res) => {

        const document =
            await getProfileDocument(
                getProfileContext(req)
            );

        return sendExpertDocument(
            res,
            document
        );

    });


// ============================================
// DELETE PROFESSIONAL PROFILE DOCUMENT
// ============================================

export const removeExpertProfileDocument =
    handleRequest(async (req, res) => {

        const result =
            await deleteProfileDraftDocument(
                getProfileContext(req)
            );

        return sendResponse(res, result);

    });