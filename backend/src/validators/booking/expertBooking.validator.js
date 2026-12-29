import { z } from "zod";

import {
    BOOKING_STATUSES
} from "../../config/booking/workshop.config.js";

export {
    bookingReferenceSchema
} from "./clientBooking.validator.js";


export const REJECTION_REASONS = Object.freeze([
    "schedule_unavailable",
    "outside_expertise",
    "venue_unavailable",
    "logistical_constraints",
    "requirements_mismatch",
    "other"
]);


export const expertBookingListSchema = z.object({

    page: z.coerce.number()
        .int()
        .min(1)
        .max(10000)
        .default(1),

    limit: z.coerce.number()
        .int()
        .min(1)
        .max(50)
        .default(10),

    status: z.enum(BOOKING_STATUSES)
        .optional(),

    search: z.string()
        .trim()
        .min(1)
        .max(100)
        .optional(),

    sort: z.enum([
        "newest",
        "oldest",
        "upcoming"
    ]).default("newest")

}).strict();


export const emptyActionSchema =
    z.object({}).strict();


export const rejectBookingSchema = z.object({

    reasonCode: z.enum(REJECTION_REASONS),

    explanation: z.string()
        .trim()
        .min(1)
        .max(1000)
        .refine(
            value =>
                !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value),
            "Invalid explanation"
        )

}).strict();


const dateSchema = z.string()

    .regex(/^\d{4}-\d{2}-\d{2}$/)

    .refine(value => {

        const date = new Date(
            `${value}T00:00:00Z`
        );

        return (
            Number.isFinite(date.getTime()) &&
            date.toISOString().slice(0, 10) === value
        );

    }, "Invalid calendar date");


export const createUnavailabilitySchema = z.object({

    startDate: dateSchema,

    endDate: dateSchema,

reasonCode: z.enum([
    "leave",
    "holiday",
    "personal",
    "professional",
    "other"
]).optional()

}).strict().superRefine((input, context) => {

    if (input.endDate < input.startDate) {

        context.addIssue({

            code: "custom",

            path: ["endDate"],

            message:
                "End date cannot precede start date"

        });

    }

});


export const unavailabilityIdSchema =
    z.string().uuid();

    export const expertCalendarSchema = z.object({

    month: z.string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .refine(value => {

            const year = Number(value.slice(0, 4));

            return year >= 2000 && year <= 2100;

        }, "Invalid calendar month")

}).strict();

export const acknowledgeBalanceSchema = z.object({

    paymentReceived: z.literal(true),

    amountPaise: z.number()
        .int()
        .refine(value =>
            [7000, 35000].includes(value)
        ),

    paymentMethod: z.enum([
        "cash",
        "upi",
        "bank_transfer"
    ]),

    paymentReference: z.string()
        .trim()
        .regex(/^[A-Za-z0-9-]{6,100}$/)
        .optional(),

    idempotencyKey: z.string().uuid()

}).strict().superRefine((input, context) => {

    if (
        input.paymentMethod !== "cash" &&
        !input.paymentReference
    ) {

        context.addIssue({

            code: "custom",

            path: ["paymentReference"],

            message:
                "Transaction reference is required"

        });

    }

    if (
        input.paymentMethod === "cash" &&
        input.paymentReference
    ) {

        context.addIssue({

            code: "custom",

            path: ["paymentReference"],

            message:
                "Cash payments must not include a bank reference"

        });

    }

});