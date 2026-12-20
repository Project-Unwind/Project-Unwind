import { z } from "zod";

import {
    secureInputSchema
} from "../../utils/booking/secureInput.js";


const uuidSchema = z.uuid();

const applicationStatusSchema = z.enum([
    "submitted",
    "under_review",
    "information_requested",
    "approved",
    "rejected",
    "withdrawn",
    "provisioned"
]);

const professionalCategorySchema = z.enum([
    "psychiatrist",
    "clinical_psychologist",
    "counselling_psychologist",
    "mental_health_counsellor",
    "psychotherapist",
    "wellness_coach",
    "other"
]);


function paginationNumber(defaultValue, max) {
    return z.preprocess(
        (value) => {
            if (value === undefined) {
                return defaultValue;
            }

            if (
                typeof value === "string" &&
                /^\d+$/.test(value)
            ) {
                return Number(value);
            }

            return value;
        },
        z.number().int().min(1).max(max)
    );
}


export const adminApplicationListQuerySchema =
    secureInputSchema(
        z.strictObject({
            page: paginationNumber(1, 10000),

            limit: paginationNumber(20, 100),

            status: applicationStatusSchema.optional(),

            category: professionalCategorySchema.optional(),

            search: z.string()
                .trim()
                .max(150)
                .refine(
                    value => !value.includes("\0"),
                    "Invalid search value"
                )
                .optional(),

            sort: z.enum([
                "newest",
                "oldest"
            ]).default("newest")
        })
    );


export const adminApplicationParamsSchema =
    secureInputSchema(
        z.strictObject({
            applicationId: uuidSchema
        })
    );


export const adminApplicationRevisionParamsSchema =
    secureInputSchema(
        z.strictObject({
            applicationId: uuidSchema,
            revisionId: uuidSchema
        })
    );


export const adminApplicationDocumentParamsSchema =
    secureInputSchema(
        z.strictObject({
            documentId: uuidSchema
        })
    );


export const startApplicationReviewSchema =
    secureInputSchema(
        z.strictObject({
            confirmation: z.literal(true)
        })
    );