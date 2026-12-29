import AppError from "../../utils/AppError.js";

import {
    withAdminTransaction
} from "./adminBookingPayment.service.js";

import * as model
    from "../../models/booking/adminBookingRefund.model.js";


export async function listRefunds({

    adminId,

    adminSessionId,

    status = "pending",

    page = 1,

    limit = 20

}) {

    return withAdminTransaction(

        adminId,

        adminSessionId,

        async db => {

            const refunds = await model.listRefunds(

                db,

                {

                    status,

                    limit,

                    offset: (page - 1) * limit

                }

            );

            return {

                page,

                limit,

                refunds

            };

        }

    );

}


export async function verifyRefund({

    adminId,

    adminSessionId,

    refundId,

    input

}) {

    return withAdminTransaction(

        adminId,

        adminSessionId,

        async db => {

            const refund =
                await model.lockRefund(
                    db,
                    refundId
                );

            if (!refund) {

    throw new AppError(
        "Refund not found",
        404
    );

}

if (refund.claimed_by !== adminId) {

    throw new AppError(
        "Refund is not assigned to this administrator",
        403
    );

}

if (

    refund.status !== "processing" &&

    refund.status !== "completed"

) {

    throw new AppError(
        "Refund must be claimed before verification",
        409
    );

}

const amount =
    Number(refund.amount_paise);

            const refundReference =
                input.refundReference
                    .trim()
                    .toUpperCase();

           if (

    input.bankTransferVerified !== true ||

    input.recipientVerified !== true ||

    input.refundedAmountPaise !== amount

) {

                throw new AppError(
                    "Refund amount does not match the obligation",
                    400
                );

            }

            // Idempotent verification.

            if (refund.status === "completed") {

                if (

                    refund.refund_reference !== refundReference ||

                    new Date(refund.processed_at).getTime() !==
                    new Date(input.processedAt).getTime()

                ) {

                    throw new AppError(
                        "Refund has already been completed with different transaction details",
                        409
                    );

                }

                return {

                    refundId,

                    status: "completed",

                    amountPaise: amount,

                    refundReference,

                    processedAt: refund.processed_at,

                    replayed: true

                };

            }

            if (

                refund.booking_status !== "cancelled" ||

                refund.payment_status !== "verified" ||

                refund.payment_type !== "advance" ||

                refund.payment_booking_id !== refund.booking_id ||

                amount <= 0 ||

                amount !== Number(refund.refund_amount_paise) ||

                amount > Number(refund.original_amount_paise)

            ) {

                throw new AppError(
                    "Refund financial records are inconsistent",
                    409
                );

            }

            if (

                refundReference ===
                refund.original_payment_reference
                    ?.trim()
                    .toUpperCase()

            ) {

                throw new AppError(
                    "Refund reference must differ from the original payment reference",
                    400
                );

            }

            const { rows } = await db.query(`

                SELECT (

                    $1::TIMESTAMPTZ >= $2::TIMESTAMPTZ

                    AND

                    $1::TIMESTAMPTZ <= clock_timestamp()

                ) AS valid

            `, [

                input.processedAt,

                refund.cancelled_at

            ]);

            if (!rows[0]?.valid) {

                throw new AppError(
                    "Invalid refund transfer timestamp",
                    400
                );

            }

            const completed =
                await model.completeRefund(

                    db,

                    {

                        refundId,

                        adminId,

                        refundReference,

                        processedAt: input.processedAt

                    }

                );

            if (!completed) {

                throw new AppError(
                    "Refund could not be completed",
                    409
                );

            }

            await model.writeRefundAudit(

                db,

                {

                    adminId,

                    adminSessionId,

                    refundId,

                    previousStatus: refund.status,

                    refundReference,

                    amountPaise: amount,

                    processedAt: completed.processed_at

                }

            );

            return {

                refundId,

                status: completed.status,

                amountPaise: amount,

                refundReference,

                processedAt: completed.processed_at,

                replayed: false

            };

        }

    );

}

export async function beginRefund({

    adminId,

    adminSessionId,

    refundId

}) {

    return withAdminTransaction(

        adminId,

        adminSessionId,

        async db => {

            const refund =
                await model.lockRefund(db, refundId);

            if (!refund) {

                throw new AppError(
                    "Refund not found",
                    404
                );

            }

            if (

                refund.status === "processing" &&

                refund.claimed_by === adminId

            ) {

                return {

                    refundId,

                    status: "processing",

                    amountPaise:
                        Number(refund.amount_paise),

                    claimedAt: refund.claimed_at,

                    replayed: true

                };

            }

            if (refund.status !== "pending") {

                throw new AppError(
                    "Refund is not available for processing",
                    409
                );

            }

            const amount =
                Number(refund.amount_paise);

            if (

                refund.booking_status !== "cancelled" ||

                refund.payment_status !== "verified" ||

                refund.payment_type !== "advance" ||

                refund.payment_booking_id !==
                    refund.booking_id ||

                !Number.isSafeInteger(amount) ||

                amount <= 0 ||

                amount !==
                    Number(refund.refund_amount_paise) ||

                amount >
                    Number(refund.original_amount_paise)

            ) {

                throw new AppError(
                    "Refund financial records are inconsistent",
                    409
                );

            }

            const claimed =
                await model.claimRefund(db, {

                    refundId,

                    adminId

                });

            if (!claimed) {

                throw new AppError(
                    "Refund has already been claimed",
                    409
                );

            }

            await model.writeRefundClaimAudit(db, {

                adminId,

                adminSessionId,

                refundId

            });

            return {

                refundId,

                status: "processing",

                amountPaise:
                    Number(claimed.amount_paise),

                claimedAt: claimed.claimed_at,

                replayed: false

            };

        }

    );

}