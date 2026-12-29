import express from "express";
import rateLimit from "express-rate-limit";
import {
    downloadClientReceipt
} from "../../services/booking/bookingReceipt.service.js";
import AppError from "../../utils/AppError.js";
import {
    paymentProofUpload
} from "../../middleware/booking/paymentProofUpload.js";
import { readFile } from "node:fs/promises";
import * as paymentService
    from "../../services/booking/bookingPayment.service.js";
import {
    authenticate
} from "../../middleware/authenticate.js";
import * as cancellationService
    from "../../services/booking/bookingCancellation.service.js";

import {
    clientCancellationSchema
} from "../../validators/booking/bookingCancellation.validator.js";
import {
    bookingPreAuthLimiter
} from "../../middleware/rateLimiter.js";

import * as validator
    from "../../validators/booking/clientBooking.validator.js";

import * as service
    from "../../services/booking/clientBooking.service.js";


const router = express.Router();


function createClientLimiter(windowMs, limit) {

    return rateLimit({

        windowMs,

        limit,

        standardHeaders: "draft-7",

        legacyHeaders: false,

        keyGenerator: req =>
            `client-booking:${req.user.user_id}`,

        message: {

            status: "fail",

            message:
                "Too many booking requests. Please try again later."

        }

    });

}


const readLimiter =
    createClientLimiter(60 * 1000, 90);


const writeLimiter =
    createClientLimiter(10 * 60 * 1000, 20);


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


function handleError(error, next) {

    if (error instanceof AppError) {

        return next(error);

    }

    console.error({
        event: "client_booking_error",
        errorType: error.name,
        code: error.code
    });

    return next(
        new AppError(
            "Unable to process booking request",
            500
        )
    );

}


router.use((req, res, next) => {

    res.setHeader("Cache-Control", "no-store");

    res.setHeader(
        "X-Content-Type-Options",
        "nosniff"
    );

    next();

});


router.use(bookingPreAuthLimiter);

router.use(authenticate);


router.post("/", writeLimiter, async (req, res, next) => {

    try {

        rejectQueryParameters(req.query);

        const input = validate(
            validator.createBookingSchema,
            req.body,
            "Invalid booking request information"
        );

        const result =
            await service.createBookingRequest(
                req.user.user_id,
                input
            );

        return res.status(
            result.replayed ? 200 : 201
        ).json({

            status: "success",

            data: result

        });

    } catch (error) {

        handleError(error, next);

    }

});


router.get("/", readLimiter, async (req, res, next) => {

    try {

        const filters = validate(
            validator.bookingListSchema,
            req.query,
            "Invalid booking filters"
        );

        const bookings =
            await service.listBookings(
                req.user.user_id,
                filters
            );

        return res.json({

            status: "success",

            data: bookings

        });

    } catch (error) {

        handleError(error, next);

    }

});


router.get(
    "/:reference",

    readLimiter,

    async (req, res, next) => {

        try {

            rejectQueryParameters(req.query);

            const reference = validate(
                validator.bookingReferenceSchema,
                req.params.reference,
                "Invalid booking reference"
            );

            const result =
                await service.getBookingDetails(
                    req.user.user_id,
                    reference
                );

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
    "/:reference/withdraw",

    writeLimiter,

    async (req, res, next) => {

        try {

            rejectQueryParameters(req.query);

            validate(
                validator.withdrawBookingSchema,
                req.body ?? {},
                "Unexpected withdrawal information"
            );

            const reference = validate(
                validator.bookingReferenceSchema,
                req.params.reference,
                "Invalid booking reference"
            );

            const result =
                await service.withdrawBooking(
                    req.user.user_id,
                    reference
                );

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
    "/:reference/confirm",

    writeLimiter,

    async (req, res, next) => {

        try {

            rejectQueryParameters(req.query);

            const reference = validate(
                validator.bookingReferenceSchema,
                req.params.reference,
                "Invalid booking reference"
            );

            const input = validate(
                validator.confirmBookingSchema,
                req.body,
                "All current booking policies must be accepted"
            );

            const result =
                await service.confirmBooking(
                    req.user.user_id,
                    reference,
                    input
                );

            return res.json({

                status: "success",

                data: result

            });

        } catch (error) {

            handleError(error, next);

        }

    }
);


router.get(

    "/:reference/payment",

    readLimiter,

    async (req, res, next) => {

        try {

            rejectQueryParameters(req.query);

            const reference = validate(

                validator.bookingReferenceSchema,

                req.params.reference,

                "Invalid booking reference"

            );

            const result =
                await paymentService.getPaymentStatus(

                    req.user.user_id,

                    reference

                );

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

    "/:reference/payment",

    writeLimiter,

    paymentProofUpload,

    async (req, res, next) => {

        try {

            rejectQueryParameters(req.query);

            const reference = validate(

                validator.bookingReferenceSchema,

                req.params.reference,

                "Invalid booking reference"

            );

            const input = validate(

                validator.submitAdvancePaymentSchema,

                req.body,

                "Invalid payment transaction information"

            );

            const result =
                await paymentService.submitAdvancePayment(

                    req.user.user_id,

                    reference,

                    input,

                    req.file,

                    req.paymentProofMetadata

                );

            return res.status(

                result.replayed ? 200 : 201

            ).json({

                status: "success",

                data: result

            });

        } catch (error) {

            handleError(error, next);

        }

    }

);

router.get(

    "/:reference/payment/receipt",

    readLimiter,

    async (req, res, next) => {

        try {

            rejectQueryParameters(req.query);

            const reference = validate(

                validator.bookingReferenceSchema,

                req.params.reference,

                "Invalid booking reference"

            );

            const receipt =
                await downloadClientReceipt(

                    req.user.user_id,

                    reference

                );

            res.setHeader(
                "Cache-Control",
                "private, no-store"
            );

            res.setHeader(
                "Content-Type",
                "application/pdf"
            );

            res.setHeader(
                "X-Content-Type-Options",
                "nosniff"
            );

            res.setHeader(
                "Content-Length",
                receipt.size
            );

            res.setHeader(
                "Content-Disposition",
                `attachment; filename="${receipt.filename}"`
            );

            return res.send(receipt.buffer);

        } catch (error) {

            handleError(error, next);

        }

    }

);

// ============================================
// CLIENT BOOKING CANCELLATION
// ============================================

router.post(

    "/:reference/cancel",

    writeLimiter,

    async (req, res, next) => {

        try {

            rejectQueryParameters(req.query);

            const reference = validate(

                validator.bookingReferenceSchema,

                req.params.reference,

                "Invalid booking reference"

            );

            const input = validate(

                clientCancellationSchema,

                req.body,

                "Invalid cancellation information"

            );

            const result =
                await cancellationService.cancelClientBooking(

                    req.user.user_id,

                    reference,

                    input

                );

            return res.status(200).json({

                status: "success",

                data: result

            });

        } catch (error) {

            handleError(error, next);

        }

    }

);

router.get(

    "/:reference/payment/qr",

    readLimiter,

    async (req, res, next) => {

        try {

            rejectQueryParameters(req.query);

            const reference = validate(

                validator.bookingReferenceSchema,

                req.params.reference,

                "Invalid booking reference"

            );

            await paymentService.authorizePaymentQr(

                req.user.user_id,

                reference

            );

            let qr;

            try {

                qr = await readFile(

                    new URL(
                        "../../assets/booking/payment-qr.png",
                        import.meta.url
                    )

                );

            } catch (error) {

                if (error.code === "ENOENT") {

                    throw new AppError(
                        "Payment QR is temporarily unavailable",
                        503
                    );

                }

                throw error;

            }

            const pngSignature = Buffer.from([
                137, 80, 78, 71,
                13, 10, 26, 10
            ]);

            if (

                qr.length > 2 * 1024 * 1024 ||

                !qr.subarray(0, 8)
                    .equals(pngSignature)

            ) {

                throw new AppError(
                    "Payment QR configuration is invalid",
                    503
                );

            }

            res.setHeader(
                "Cache-Control",
                "private, no-store"
            );

            res.setHeader(
                "Content-Type",
                "image/png"
            );

            res.setHeader(
                "X-Content-Type-Options",
                "nosniff"
            );

            res.setHeader(
                "Content-Length",
                qr.length
            );

            return res.send(qr);

        } catch (error) {

            handleError(error, next);

        }

    }

);
export default router;