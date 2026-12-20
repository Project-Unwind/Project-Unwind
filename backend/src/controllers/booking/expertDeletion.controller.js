import AppError from "../../utils/AppError.js";

import {
    getExpertDeletionEligibility,
    startExpertDeletion,
    cancelExpertDeletion,
    generateExpertDeletionVerification,
    verifyAndCompleteExpertDeletion
} from "../../services/booking/expertDeletion.service.js";


// ============================================
// AUTHENTICATED EXPERT CONTEXT
// ============================================

const getExpertContext = (req) => {

    if (
        !req.expert?.expertId ||
        !req.expert?.sessionId
    ) {
        throw new AppError(
            "Expert authentication required",
            401
        );
    }

    return {
        expertId: req.expert.expertId,
        sessionId: req.expert.sessionId
    };
};


// ============================================
// CONTROLLER WRAPPER
// ============================================

const handleRequest = (handler) =>
    async (req, res, next) => {

        try {

            res.setHeader(
                "Cache-Control",
                "no-store"
            );

            res.setHeader(
                "X-Content-Type-Options",
                "nosniff"
            );

            await handler(req, res);

        } catch (error) {

            next(error);

        }
    };


// ============================================
// DELETION ELIGIBILITY
// ============================================

export const getDeletionEligibility =
    handleRequest(async (req, res) => {

        const result =
            await getExpertDeletionEligibility(
                getExpertContext(req)
            );

        return res.status(200).json({

            status: "success",

            data: result

        });
    });


// ============================================
// START DELETION
// ============================================

export const createDeletionRequest =
    handleRequest(async (req, res) => {

        const result =
            await startExpertDeletion({

                ...getExpertContext(req),

                reason: req.body.reason

            });

        return res.status(
            result.eligible ? 200 : 409
        ).json({

            status:
                result.eligible
                    ? "success"
                    : "blocked",

            data: result

        });
    });


// ============================================
// CANCEL DELETION
// ============================================

export const cancelDeletionRequest =
    handleRequest(async (req, res) => {

        const result =
            await cancelExpertDeletion({

                ...getExpertContext(req),

                requestId:
                    req.params.requestId

            });

        return res.status(200).json({

            status: "success",

            data: result

        });
    });


// ============================================
// GENERATE PASSKEY OPTIONS
// ============================================

export const generateDeletionVerification =
    handleRequest(async (req, res) => {

        const result =
            await generateExpertDeletionVerification({

                ...getExpertContext(req),

                requestId:
                    req.params.requestId,

                confirmation:
                    req.body.confirmation

            });

        return res.status(
            result.eligible ? 200 : 409
        ).json({

            status:
                result.eligible
                    ? "success"
                    : "blocked",

            data: result

        });
    });


// ============================================
// COMPLETE EXPERT ACCOUNT DELETION
// ============================================

export const completeDeletionRequest =
    handleRequest(async (req, res) => {

        const result =
            await verifyAndCompleteExpertDeletion({

                ...getExpertContext(req),

                requestId:
                    req.params.requestId,

                confirmation:
                    req.body.confirmation,

                response:
                    req.body.response

            });

        return res.status(
            result.completed ? 200 : 409
        ).json({

            status:
                result.completed
                    ? "success"
                    : "blocked",

            data: result

        });
    });