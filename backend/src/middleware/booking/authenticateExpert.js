import AppError from "../../utils/AppError.js";

import {
    verifyExpertAccessToken
} from "../../utils/booking/expertTokens.js";

import {
    findAuthenticatedExpertSession
} from "../../models/booking/expertSession.model.js";


// ============================================
// AUTHENTICATE EXPERT REQUEST
// ============================================

export const authenticateExpert = async (
    req,
    res,
    next
) => {
    try {
        const authorization =
            req.headers.authorization;

        if (
            typeof authorization !== "string"
        ) {
            throw new AppError(
                "Expert authentication required",
                401
            );
        }

        const match = authorization.match(
            /^Bearer ([^\s]+)$/i
        );

        if (!match) {
            throw new AppError(
                "Invalid authorization header",
                401
            );
        }

        const claims =
            verifyExpertAccessToken(match[1]);

        const session =
            await findAuthenticatedExpertSession(
                claims.sub,
                claims.sid
            );

        if (!session) {
            throw new AppError(
                "Invalid or expired expert session",
                401
            );
        }

        req.expert = Object.freeze({
            expertId: session.expert_id,
            userId: session.user_id,
            sessionId: session.session_id,
            expertUsername:
                session.expert_username,
            displayName: session.display_name,
            authenticationMethod:
                session.authentication_method,
            sessionExpiresAt: session.expires_at,
            isListed: session.is_listed
        });

        next();

    } catch (error) {
        next(error);
    }
};