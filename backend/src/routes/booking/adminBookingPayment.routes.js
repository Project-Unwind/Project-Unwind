import express from "express";

import rateLimit from "express-rate-limit";
import * as settlementService
    from "../../services/booking/adminBookingSettlement.service.js";

import * as settlementValidator
    from "../../validators/booking/adminBookingSettlement.validator.js";
import AppError from "../../utils/AppError.js";
import * as refundService
    from "../../services/booking/adminBookingRefund.service.js";

import * as refundValidator
    from "../../validators/booking/adminBookingRefund.validator.js";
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

import * as validator
    from "../../validators/booking/adminBookingPayment.validator.js";

import * as service
    from "../../services/booking/adminBookingPayment.service.js";


const router = express.Router();


function createLimiter(limit, windowMs) {

    return rateLimit({

        windowMs,

        limit,

        standardHeaders: "draft-7",

        legacyHeaders: false,

        keyGenerator: req =>
            `admin-payment:${req.adminAccess.admin_id}`,

        message: {

            status: "fail",

            message:
                "Too many payment requests. Please try again later."

        }

    });

}


const readLimiter =
    createLimiter(90, 60 * 1000);

const actionLimiter =
    createLimiter(30, 10 * 60 * 1000);

const proofLimiter =
    createLimiter(15, 60 * 1000);


function validate(schema, input, message) {

    const result = schema.safeParse(input);

    if (!result.success) {

        throw new AppError(message, 400);

    }

    return result.data;

}


function rejectQueryParameters(query) {

    if (Object.keys(query).length) {

        throw new AppError(
            "Unexpected query parameters",
            400
        );

    }

}


function protectAdminOrigin(req, res, next) {

    let url;

    try {

        url = new URL(process.env.FRONTEND_URL);

        const localDevelopment =

            process.env.NODE_ENV === "development" &&

            url.protocol === "http:" &&

            ["localhost", "127.0.0.1"]
                .includes(url.hostname);

        if (
            (
                url.protocol !== "https:" &&
                !localDevelopment
            ) ||

            url.username ||

            url.password ||

            url.pathname !== "/" ||

            url.search ||

            url.hash
        ) {

            throw new Error(
                "Invalid frontend origin"
            );

        }

    } catch {

        return next(

            new AppError(
                "Administrator origin unavailable",
                503
            )

        );

    }

    if (req.get("origin") !== url.origin) {

        return next(

            new AppError(
                "Request origin is not authorized",
                403
            )

        );

    }

    next();

}


function handleError(error, next) {

    if (error instanceof AppError) {

        return next(error);

    }

    console.error({

        event: "admin_booking_payment_error",

        errorType: error.name,

        code: error.code

    });

    return next(

        new AppError(
            "Unable to process payment request",
            500
        )

    );

}


function adminContext(req) {

    return {

        adminId:
            req.adminAccess.admin_id,

        adminSessionId:
            req.adminAccess.session_id

    };

}


router.use((req, res, next) => {

    res.setHeader(
        "Cache-Control",
        "private, no-store"
    );

    res.setHeader(
        "X-Content-Type-Options",
        "nosniff"
    );

    next();

});


router.use(bookingPreAuthLimiter);

router.use(

    authenticate,

    requireAdmin,

    requireAdminAccess

);


// ============================================
// PENDING PAYMENT QUEUE
// ============================================

router.get(

    "/",

    readLimiter,

    async (req, res, next) => {

        try {

            const filters = validate(

                validator.paymentListSchema,

                req.query,

                "Invalid payment filters"

            );

            const result =
                await service.listPendingPayments({

                    ...adminContext(req),

                    ...filters

                });

            return res.json({

                status: "success",

                data: result

            });

        } catch (error) {

            handleError(error, next);

        }

    }

);


// ============================================
// PRIVATE PAYMENT SCREENSHOT
// ============================================

router.get(

    "/:paymentId/proof",

    proofLimiter,

    async (req, res, next) => {

        try {

            rejectQueryParameters(req.query);

            const paymentId = validate(

                validator.paymentIdSchema,

                req.params.paymentId,

                "Invalid payment identifier"

            );

            const proof =
                await service.getAdminPaymentProof({

                    ...adminContext(req),

                    paymentId

                });

            res.setHeader(
                "Content-Type",
                proof.mimeType
            );

            res.setHeader(
                "Content-Length",
                proof.size
            );

            res.setHeader(
                "Content-Disposition",
                `attachment; filename="${proof.filename}"`
            );

            return res.send(proof.buffer);

        } catch (error) {

            handleError(error, next);

        }

    }

);


// ============================================
// APPROVE ADVANCE PAYMENT
// ============================================

router.post(

    "/:paymentId/approve",

    protectAdminOrigin,

    actionLimiter,

    async (req, res, next) => {

        try {

            rejectQueryParameters(req.query);

            const paymentId = validate(

                validator.paymentIdSchema,

                req.params.paymentId,

                "Invalid payment identifier"

            );

            const input = validate(

                validator.approvePaymentSchema,

                req.body,

                "Invalid payment verification information"

            );

            const result =
                await service.approvePayment({

                    ...adminContext(req),

                    paymentId,

                    input

                });

            return res.json({

                status: "success",

                data: result

            });

        } catch (error) {

            handleError(error, next);

        }

    }

);


// ============================================
// REJECT ADVANCE PAYMENT
// ============================================

router.post(

    "/:paymentId/reject",

    protectAdminOrigin,

    actionLimiter,

    async (req, res, next) => {

        try {

            rejectQueryParameters(req.query);

            const paymentId = validate(

                validator.paymentIdSchema,

                req.params.paymentId,

                "Invalid payment identifier"

            );

            const input = validate(

                validator.rejectPaymentSchema,

                req.body,

                "Invalid payment rejection information"

            );

            const result =
                await service.rejectPayment({

                    ...adminContext(req),

                    paymentId,

                    input

                });

            return res.json({

                status: "success",

                data: result

            });

        } catch (error) {

            handleError(error, next);

        }

    }

);

// ============================================
// ADMINISTRATOR REFUNDS
// ============================================

router.get(

    "/refunds",

    readLimiter,

    async (req, res, next) => {

        try {

            const input = validate(

                refundValidator.refundListSchema,

                req.query,

                "Invalid refund filters"

            );

            const result =
                await refundService.listRefunds({

                    ...adminContext(req),

                    ...input

                });

            return res.json({

                status: "success",

                data: result

            });

        } catch (error) {

            handleError(error, next);

        }

    }

);


router.post(

    "/refunds/:refundId/verify",

    protectAdminOrigin,

    actionLimiter,

    async (req, res, next) => {

        try {

            rejectQueryParameters(req.query);

            const refundId = validate(

                refundValidator.refundIdSchema,

                req.params.refundId,

                "Invalid refund ID"

            );

            const input = validate(

                refundValidator.verifyRefundSchema,

                req.body,

                "Invalid refund transaction information"

            );

            const result =
                await refundService.verifyRefund({

                    ...adminContext(req),

                    refundId,

                    input

                });

            return res.json({

                status: "success",

                data: result

            });

        } catch (error) {

            handleError(error, next);

        }

    }

);


// ============================================
// ADMINISTRATOR EXPERT SETTLEMENTS
// ============================================

router.get(

    "/settlements",

    readLimiter,

    async (req, res, next) => {

        try {

            const input = validate(

                settlementValidator.settlementListSchema,

                req.query,

                "Invalid settlement filters"

            );

            const result =
                await settlementService.listSettlements({

                    ...adminContext(req),

                    ...input

                });

            return res.json({

                status: "success",

                data: result

            });

        } catch (error) {

            handleError(error, next);

        }

    }

);


function settlementAction(schema, operation) {

    return async (req, res, next) => {

        try {

            rejectQueryParameters(req.query);

            const settlementId = validate(

                settlementValidator.settlementIdSchema,

                req.params.settlementId,

                "Invalid settlement ID"

            );

            const input = validate(

                schema,

                req.body,

                "Invalid settlement information"

            );

            const result = await operation({

                ...adminContext(req),

                settlementId,

                input

            });

            return res.json({

                status: "success",

                data: result

            });

        } catch (error) {

            handleError(error, next);

        }

    };

}


router.post(

    "/settlements/:settlementId/approve",

    protectAdminOrigin,

    actionLimiter,

    settlementAction(

        settlementValidator.approveSettlementSchema,

        settlementService.approveSettlement

    )

);


router.post(

    "/settlements/:settlementId/begin",

    protectAdminOrigin,

    actionLimiter,

    settlementAction(

        settlementValidator.beginSettlementSchema,

        settlementService.beginSettlement

    )

);


router.post(

    "/settlements/:settlementId/verify",

    protectAdminOrigin,

    actionLimiter,

    settlementAction(

        settlementValidator.verifySettlementSchema,

        settlementService.verifySettlement

    )

);

router.post(

    "/refunds/:refundId/begin",

    protectAdminOrigin,

    actionLimiter,

    async (req, res, next) => {

        try {

            rejectQueryParameters(req.query);

            const refundId = validate(

                refundValidator.refundIdSchema,

                req.params.refundId,

                "Invalid refund ID"

            );

            validate(

                refundValidator.beginRefundSchema,

                req.body,

                "Refund processing confirmation required"

            );

            const result =
                await refundService.beginRefund({

                    ...adminContext(req),

                    refundId

                });

            return res.json({

                status: "success",

                data: result

            });

        } catch (error) {

            handleError(error, next);

        }

    }

);
export default router;