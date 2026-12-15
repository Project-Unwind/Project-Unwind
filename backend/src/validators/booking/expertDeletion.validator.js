import { z } from "zod";

import {
    secureInputSchema
} from "../../utils/booking/secureInput.js";

const emptySchema = z.object({}).strict();

const requestParamsSchema = z.object({
    requestId: z.uuid()
}).strict();

const confirmationSchema = z.literal("DELETE");

const base64url = (maxLength) =>
    z.string()
        .min(1)
        .max(maxLength)
        .regex(/^[A-Za-z0-9_-]+$/);

const authenticationResponseSchema = z.object({

    id: base64url(2048),

    rawId: base64url(2048),

    type: z.literal("public-key"),

    authenticatorAttachment: z.enum([
        "platform",
        "cross-platform"
    ]).optional(),

    response: z.object({

        clientDataJSON: base64url(16384),

        authenticatorData: base64url(16384),

        signature: base64url(8192),

        userHandle: base64url(2048)
            .nullable()
            .optional()

    }).strict(),

    clientExtensionResults: z.object({
        appid: z.boolean().optional()
    }).strict()

}).strict().refine(
    (data) => data.id === data.rawId,
    {
        message: "Credential identifiers must match"
    }
);

const requestSchema = ({
    body = emptySchema,
    params = emptySchema,
    query = emptySchema
} = {}) => secureInputSchema(

    z.object({

        body: z.preprocess(
            (value) => value === undefined ? {} : value,
            body
        ),

        params,

        query

    }).strict()

);


// ============================================
// GET DELETION ELIGIBILITY
// ============================================

export const getExpertDeletionEligibilitySchema =
    requestSchema();


// ============================================
// CREATE DELETION REQUEST
// ============================================

export const startExpertDeletionSchema =
    requestSchema({

        body: z.object({

            reason: z.string()
                .trim()
                .max(1000)
                .refine(
                    (value) =>
                        !/[\u0000-\u001F\u007F]/.test(value),
                    {
                        message: "Invalid deletion reason"
                    }
                )
                .nullable()
                .optional()

        }).strict()

    });


// ============================================
// CANCEL DELETION REQUEST
// ============================================

export const cancelExpertDeletionSchema =
    requestSchema({

        params: requestParamsSchema

    });


// ============================================
// GENERATE VERIFICATION OPTIONS
// ============================================

export const generateExpertDeletionVerificationSchema =
    requestSchema({

        params: requestParamsSchema,

        body: z.object({

            confirmation: confirmationSchema

        }).strict()

    });


// ============================================
// VERIFY AND COMPLETE DELETION
// ============================================

export const completeExpertDeletionSchema =
    requestSchema({

        params: requestParamsSchema,

        body: z.object({

            confirmation: confirmationSchema,

            response: authenticationResponseSchema

        }).strict()

    });