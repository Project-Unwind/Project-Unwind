import express from "express";
import rateLimit from "express-rate-limit";

import AppError from "../../utils/AppError.js";

import {
    authenticate
} from "../../middleware/authenticate.js";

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


export default router;