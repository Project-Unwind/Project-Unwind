import { z } from "zod";


export const settlementIdSchema =
    z.string().uuid();


export const settlementListSchema = z.object({

    status: z.enum([

        "all",
        "pending",
        "approved",
        "processing",
        "paid",
        "failed",
        "cancelled"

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


export const approveSettlementSchema = z.object({

    confirmApproval: z.literal(true)

}).strict();


export const beginSettlementSchema = z.object({

    confirmProcessing: z.literal(true)

}).strict();


export const verifySettlementSchema = z.object({

    bankTransferVerified: z.literal(true),

    recipientVerified: z.literal(true),

    transferredAmountPaise: z.number()
        .int()
        .positive()
        .max(12000),

    settlementReference: z.string()
        .trim()
        .regex(/^[A-Za-z0-9-]{6,100}$/),

    paidAt: z.iso.datetime({
        offset: true
    })

}).strict();