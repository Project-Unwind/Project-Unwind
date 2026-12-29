import { z } from "zod";


export const refundIdSchema =
    z.string().uuid();


export const refundListSchema = z.object({

    status: z.enum([

        "all",

        "pending",

        "processing",

        "completed",

        "failed"

    ]).default("pending"),

    page: z.coerce.number()
        .int()
        .min(1)
        .max(10000)
        .default(1),

    limit: z.coerce.number()
        .int()
        .min(1)
        .max(50)
        .default(20)

}).strict();


export const verifyRefundSchema = z.object({

    bankTransferVerified:
        z.literal(true),

    refundedAmountPaise:
        z.number()
            .int()
            .positive()
            .max(15000),
    recipientVerified: z.literal(true),
    refundReference:
        z.string()
            .trim()
            .regex(/^[A-Za-z0-9-]{6,100}$/),

    processedAt:
        z.iso.datetime({
            offset: true
        })

}).strict();


export const beginRefundSchema = z.object({

    confirmProcessing: z.literal(true)

}).strict();