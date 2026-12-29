import express from "express";

import rateLimit from "express-rate-limit";

import AppError from "../../utils/AppError.js";
import * as cancellationService
    from "../../services/booking/bookingCancellation.service.js";

import {
    expertCancellationSchema
} from "../../validators/booking/bookingCancellation.validator.js";
import {
    authenticateExpert
} from "../../middleware/booking/authenticateExpert.js";
import * as execution
    from "../../services/booking/bookingExecution.service.js";
import {
    protectExpertOrigin
} from "../../middleware/booking/protectExpertOrigin.js";

import {
    bookingPreAuthLimiter
} from "../../middleware/rateLimiter.js";

import * as validator
    from "../../validators/booking/expertBooking.validator.js";

import * as booking
    from "../../services/booking/expertBooking.service.js";

import * as availability
    from "../../services/booking/expertAvailability.service.js";


const router = express.Router();


function createLimiter(windowMs, limit) {

    return rateLimit({

        windowMs,

        limit,

        standardHeaders: "draft-7",

        legacyHeaders: false,

        keyGenerator: req =>
            `expert-booking:${req.expert.expertId}`,

        message: {

            status: "fail",

            message:
                "Too many requests. Please try again later."

        }

    });

}


const readLimiter =
    createLimiter(60 * 1000, 90);

const writeLimiter =
    createLimiter(10 * 60 * 1000, 30);


function validate(schema, input, message) {

    const result = schema.safeParse(input);

    if (!result.success) {

        throw new AppError(message, 400);

    }

    return result.data;

}


function rejectQuery(req) {

    if (Object.keys(req.query).length) {

        throw new AppError(
            "Unexpected query parameters",
            400
        );

    }

}


function referenceFrom(req) {

    return validate(
        validator.bookingReferenceSchema,
        req.params.reference,
        "Invalid booking reference"
    );

}


function emptyBody(req) {

    validate(
        validator.emptyActionSchema,
        req.body ?? {},
        "Unexpected request information"
    );

}


function endpoint(handler, statusCode = 200) {

    return async (req, res, next) => {

        try {

            const data = await handler(req);

            return res.status(statusCode).json({

                status: "success",

                data

            });

        } catch (error) {

            if (error instanceof AppError) {

                return next(error);

            }

            console.error({

                event: "expert_booking_error",

                errorType: error.name,

                code: error.code

            });

            return next(
                new AppError(
                    "Unable to process expert booking request",
                    500
                )
            );

        }

    };

}


// ============================================
// GLOBAL SECURITY
// ============================================

router.use((req, res, next) => {

    res.setHeader(
        "Cache-Control",
        "no-store"
    );

    res.setHeader(
        "X-Content-Type-Options",
        "nosniff"
    );

    next();

});


router.use(bookingPreAuthLimiter);

router.use(authenticateExpert);


// ============================================
// DASHBOARD
// ============================================

router.get(
    "/dashboard",

    readLimiter,

    endpoint(req => {

        rejectQuery(req);

        return booking.getDashboard(
            req.expert
        );

    })
);


// ============================================
// AVAILABILITY
// ============================================

router.get(
    "/availability",

    readLimiter,

    endpoint(req => {

        rejectQuery(req);

        return availability.getAvailability(
            req.expert
        );

    })
);


router.post(
    "/availability/unavailability",

    protectExpertOrigin,

    writeLimiter,

    endpoint(req => {

        rejectQuery(req);

        const input = validate(
            validator.createUnavailabilitySchema,
            req.body,
            "Invalid availability information"
        );

        return availability.createUnavailability(
            req.expert,
            input
        );

    }, 201)
);


router.delete(
    "/availability/unavailability/:id",

    protectExpertOrigin,

    writeLimiter,

    endpoint(req => {

        rejectQuery(req);

        emptyBody(req);

        const id = validate(
            validator.unavailabilityIdSchema,
            req.params.id,
            "Invalid availability block"
        );

        return availability.removeUnavailability(
            req.expert,
            id
        );

    })
);


// ============================================
// BOOKING REQUESTS
// ============================================

router.get(
    "/requests",

    readLimiter,

    endpoint(req => {

        const filters = validate(
            validator.expertBookingListSchema,
            req.query,
            "Invalid booking filters"
        );

        return booking.listBookings(
            req.expert,
            filters
        );

    })
);


router.get(
    "/requests/:reference",

    readLimiter,

    endpoint(req => {

        rejectQuery(req);

        return booking.getBookingDetails(
            req.expert,
            referenceFrom(req)
        );

    })
);


// ============================================
// START REVIEW
// ============================================

router.post(
    "/requests/:reference/review",

    protectExpertOrigin,

    writeLimiter,

    endpoint(req => {

        rejectQuery(req);

        emptyBody(req);

        return booking.startReview(
            req.expert,
            referenceFrom(req)
        );

    })
);


// ============================================
// ACCEPT REQUEST
// ============================================

router.post(
    "/requests/:reference/accept",

    protectExpertOrigin,

    writeLimiter,

    endpoint(req => {

        rejectQuery(req);

        emptyBody(req);

        return booking.acceptBooking(
            req.expert,
            referenceFrom(req)
        );

    })
);


// ============================================
// REJECT REQUEST
// ============================================

router.post(
    "/requests/:reference/reject",

    protectExpertOrigin,

    writeLimiter,

    endpoint(req => {

        rejectQuery(req);

        const rejection = validate(
            validator.rejectBookingSchema,
            req.body,
            "Invalid rejection information"
        );

        return booking.rejectBooking(
            req.expert,
            referenceFrom(req),
            rejection
        );

    })
);

router.get(
    "/calendar",

    readLimiter,

    endpoint(req => {

        const input = validate(
            validator.expertCalendarSchema,
            req.query,
            "Invalid calendar month"
        );

        return booking.getCalendar(
            req.expert,
            input.month
        );

    })
);


// ============================================
// WORKSHOP EXECUTION
// ============================================

router.post(

    "/requests/:reference/arrive",

    protectExpertOrigin,

    writeLimiter,

    endpoint(req => {

        rejectQuery(req);

        emptyBody(req);

        return execution.arriveAtVenue(
            req.expert,
            referenceFrom(req)
        );

    })

);


router.post(

    "/requests/:reference/balance",

    protectExpertOrigin,

    writeLimiter,

    endpoint(req => {

        rejectQuery(req);

        const input = validate(

            validator.acknowledgeBalanceSchema,

            req.body,

            "Invalid balance payment information"

        );

        return execution.acknowledgeBalance(

            req.expert,

            referenceFrom(req),

            input

        );

    })

);


router.post(

    "/requests/:reference/start",

    protectExpertOrigin,

    writeLimiter,

    endpoint(req => {

        rejectQuery(req);

        emptyBody(req);

        return execution.beginWorkshop(
            req.expert,
            referenceFrom(req)
        );

    })

);


router.post(

    "/requests/:reference/complete",

    protectExpertOrigin,

    writeLimiter,

    endpoint(req => {

        rejectQuery(req);

        emptyBody(req);

        return execution.finishWorkshop(
            req.expert,
            referenceFrom(req)
        );

    })

);

// ============================================
// EXPERT BOOKING CANCELLATION
// ============================================

router.post(

    "/requests/:reference/cancel",

    protectExpertOrigin,

    writeLimiter,

    endpoint(req => {

        rejectQuery(req);

        const input = validate(

            expertCancellationSchema,

            req.body,

            "Invalid cancellation information"

        );

        return cancellationService.cancelExpertBooking(

            req.expert,

            referenceFrom(req),

            input

        );

    })

);
export default router;