import { z } from "zod";


export const paymentIdSchema =
    z.string().uuid();


export const paymentListSchema = z.object({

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


export const approvePaymentSchema = z.object({

    bankTransactionVerified:
        z.literal(true),

    verifiedAmountPaise:
        z.number()
            .int()
            .refine(value =>
                [3000, 15000].includes(value)
            ),

    paymentReference:
        z.string()
            .trim()
            .regex(/^[0-9]{12}$/),

    paidAt:
        z.iso.datetime({
            offset: true
        })

}).strict();


export const rejectPaymentSchema = z.object({

    bankTransactionNotReceived:
        z.literal(true),

    reason:
        z.string()
            .trim()
            .min(10)
            .max(1000)
            .refine(value =>
                !value.includes("\0")
            )

}).strict();