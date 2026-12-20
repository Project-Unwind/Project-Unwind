import AppError from "../../utils/AppError.js";

import * as service
    from "../../services/booking/adminExpertProfile.service.js";

import {
    sendExpertDocument
} from "../../utils/booking/expertDocumentResponse.js";


function getAdminContext(req) {

    if (
        !req.adminAccess?.admin_id ||
        !req.adminAccess?.session_id
    ) {
        throw new AppError(
            "Verified administrator session required",
            403
        );
    }

    return {
        adminId: req.adminAccess.admin_id,
        adminSessionId: req.adminAccess.session_id,
        profileId: req.params.profileId,
        revisionId: req.params.revisionId,
        roundId: req.params.roundId,
        documentId: req.params.documentId
    };
}


function handleRequest(operation, statusCode = 200) {

    return async (req, res, next) => {

        try {

            const result = await operation(req);

            res.setHeader("Cache-Control", "no-store");

            return res.status(statusCode).json({
                status: "success",
                data: result
            });

        } catch (error) {

            next(error);

        }

    };

}


export const getStatistics = handleRequest(
    req => service.getAdminExpertProfileStatistics(
        getAdminContext(req)
    )
);


export const listProfiles = handleRequest(
    req => service.listAdminExpertProfiles({
        ...getAdminContext(req),
        query: req.validatedQuery
    })
);


export const getProfile = handleRequest(
    req => service.getAdminExpertProfile(
        getAdminContext(req)
    )
);


export const getRevision = handleRequest(
    req => service.getAdminExpertProfileRevision(
        getAdminContext(req)
    )
);


export const startReview = handleRequest(
    req => service.startAdminProfileReview({
        ...getAdminContext(req),
        confirmation: req.body.confirmation
    })
);


export const getVoting = handleRequest(
    req => service.getAdminProfileVoting(
        getAdminContext(req)
    )
);


export const submitVote = handleRequest(
    req => service.submitAdminProfileVote({
        ...getAdminContext(req),
        input: req.body
    })
);


export async function downloadDocument(req, res, next) {

    try {

        const document =
            await service.getAdminProfileDocument(
                getAdminContext(req)
            );

        return sendExpertDocument(res, document);

    } catch (error) {

        next(error);

    }

}