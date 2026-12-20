import express from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";

import {
    authenticate
} from "../../middleware/authenticate.js";
import {
    bookingPreAuthLimiter
} from "../../middleware/rateLimiter.js";
import {
    authenticateExpert
} from "../../middleware/booking/authenticateExpert.js";

import {
    secureInputSchema
} from "../../utils/booking/secureInput.js";
import {
    resendExpertConfirmation
} from "../../services/booking/expertOnboardingWorkflow.service.js";
import {
    getMembershipStatus,
    deactivateMembership,
    reactivateMembership
} from "../../controllers/booking/expertLifecycle.controller.js";

import AppError from "../../utils/AppError.js";

const router = express.Router();

router.use(bookingPreAuthLimiter);

const actionLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false
});


const requireTrustedOrigin = (req, res, next) => {

    const allowedOrigin = process.env.FRONTEND_URL;

    if (
        !allowedOrigin ||
        req.get("origin") !== allowedOrigin
    ) {
        return next(
            new AppError("Invalid request origin", 403)
        );
    }

    next();
};


const validateBody = schema => (req, res, next) => {

    const result = schema.safeParse(req.body);

    if (!result.success) {
        return next(
            new AppError("Invalid request body", 400)
        );
    }

    req.body = result.data;

    next();
};


const deactivateSchema = secureInputSchema(
    z.strictObject({
        confirmation: z.literal(true)
    })
);


const reactivateSchema = secureInputSchema(
    z.strictObject({
        confirmation: z.literal(true),

        password: z.string()
            .min(1)
            .max(72)
            .refine(
                value =>
                    Buffer.byteLength(value, "utf8") <= 72
            )
    })
);


router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});


router.get(
    "/status",
    authenticate,
    getMembershipStatus
);


router.post(
    "/deactivate",
    actionLimiter,
    requireTrustedOrigin,
    authenticateExpert,
    validateBody(deactivateSchema),
    deactivateMembership
);


router.post(
    "/reactivate",
    actionLimiter,
    requireTrustedOrigin,
    authenticate,
    validateBody(reactivateSchema),
    reactivateMembership
);

router.post(
    "/resend-confirmation",
    actionLimiter,
    requireTrustedOrigin,
    authenticate,
    validateBody(secureInputSchema(z.strictObject({}))),
    async (req, res, next) => {
        try {
            const userId = req.user?.user_id;

            if (!userId) {
                throw new AppError("Unauthorized", 401);
            }

            const result =
                await resendExpertConfirmation(userId);

            res.status(200).json({
                success: true,
                data: result
            });
        } catch (error) {
            next(error);
        }
    }
);
export default router;