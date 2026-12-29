import { z } from "zod";
import {
    BOOKING_POLICY_VERSION
} from "../../config/booking/bookingPolicy.config.js";
import {
    WORKSHOP_CONFIG,
    BOOKING_STATUSES
} from "../../config/booking/workshop.config.js";


const requiredText = max =>
    z.string()
        .trim()
        .min(1)
        .max(max)
        .refine(value => !value.includes("\0"));


const optionalText = max =>
    z.string()
        .trim()
        .max(max)
        .refine(value => !value.includes("\0"))
        .optional()
        .transform(value => value || null);


const optionalUrl = max =>
    optionalText(max).refine(value => {

        if (!value) return true;

        try {

            const url = new URL(value);

            return (
                url.protocol === "https:" &&
                !url.username &&
                !url.password
            );

        } catch {

            return false;

        }

    });


const dateSchema = z.string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(value => {

        const date = new Date(`${value}T00:00:00Z`);

        return (
            Number.isFinite(date.getTime()) &&
            date.toISOString().slice(0, 10) === value
        );

    });


const preferredSlotSchema = z.object({

    date: dateSchema,

    startTime: z.string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)

}).strict();


export const createBookingSchema = z.object({

    expertId: z.string().uuid(),

    idempotencyKey: z.string().uuid(),

    organizationType:
        z.enum(WORKSHOP_CONFIG.organizationTypes),

    organizationName: requiredText(200),

    organizationWebsite: optionalUrl(500),

    organizationAddress: optionalText(1000),

    contactName: requiredText(150),

    contactDesignation: optionalText(100),

    contactEmail: z.string()
        .trim()
        .max(255)
        .email()
        .transform(value => value.toLowerCase()),

    contactPhone: z.string()
        .trim()
        .regex(/^\+?[0-9]{7,15}$/),

    workshopTopic: requiredText(200),

    workshopObjective: requiredText(2000),

    participantCount: z.number()
        .int()
        .min(1)
        .max(10000),

    audience: requiredText(200),

    preferredLanguage: requiredText(50),

    specificRequirements: optionalText(2000),

    additionalInformation: optionalText(2000),

    venueName: requiredText(200),

    venueAddress: requiredText(1000),

    venueCity: requiredText(100),

    venueState: requiredText(100),

    venuePostalCode: z.string()
        .trim()
        .regex(/^[A-Za-z0-9][A-Za-z0-9 -]{1,11}$/),

    venueMapsUrl: optionalUrl(1000),

    venueType: optionalText(50),

    venueFacilities: optionalText(1000),

    logisticsNotes: optionalText(2000),

    duration: z.number()
        .int()
        .refine(value =>
            WORKSHOP_CONFIG.durations.includes(value)
        ),

    preferredSlot: preferredSlotSchema,

    alternatives: z.array(preferredSlotSchema)
        .max(WORKSHOP_CONFIG.maxAlternativeDates)
        .default([]),

    acknowledged: z.literal(true)

}).strict().superRefine((value, ctx) => {

    const dates = [
        value.preferredSlot.date,
        ...value.alternatives.map(slot => slot.date)
    ];

    if (new Set(dates).size !== dates.length) {

        ctx.addIssue({
            code: "custom",
            path: ["alternatives"],
            message: "Preferred dates must be different"
        });

    }

});


export const bookingReferenceSchema =
    z.string().regex(
        /^UW-BK-\d{4}-[0-9A-HJKMNP-TV-Z]{8}$/
    );


export const bookingListSchema = z.object({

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
        .max(40)
        .optional(),

    sort: z.enum(["newest", "oldest"])
        .default("newest")

}).strict();


export const withdrawBookingSchema =
    z.object({}).strict();


    export const confirmBookingSchema = z.object({

    policyVersion: z.literal(
        BOOKING_POLICY_VERSION
    ),

    consents: z.object({

        workshop_details: z.literal(true),

        payment_terms: z.literal(true),

        cancellation_policy: z.literal(true),

        booking_terms: z.literal(true),

        wellness_consent: z.literal(true)

    }).strict()

}).strict();

export const submitAdvancePaymentSchema = z.object({

    paymentReference: z.string()
        .trim()
        .regex(/^[0-9]{12}$/),

    idempotencyKey: z.string().uuid()

}).strict();