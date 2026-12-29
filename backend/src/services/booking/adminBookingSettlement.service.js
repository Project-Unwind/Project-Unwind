import AppError from "../../utils/AppError.js";

import {
    withAdminTransaction
} from "./adminBookingPayment.service.js";

import * as model
    from "../../models/booking/adminBookingSettlement.model.js";


async function validateObligation(db, settlement) {

    const amount = Number(settlement.amount_paise);

    const total = Number(settlement.final_price_paise);

    if (

        !Number.isSafeInteger(amount) ||

        amount <= 0 ||

        ![10000, 50000].includes(total) ||

        Number(settlement.advance_percent) !== 30

    ) {

        throw new AppError(
            "Invalid settlement amount or workshop price",
            409
        );

    }

    const payments = await model.getVerifiedPayments(

        db,

        settlement.booking_id

    );

    const advances = payments.filter(
        p => p.payment_type === "advance"
    );

    const balances = payments.filter(
        p => p.payment_type === "balance"
    );

    if (

        advances.length !== 1 ||

        Number(advances[0].amount_paise) !==
            Math.round(total * 0.30)

    ) {

        throw new AppError(
            "Verified advance payment is inconsistent",
            409
        );

    }

    if (settlement.settlement_type === "completed_session") {

        if (

            settlement.booking_status !== "completed" ||

            !settlement.expert_arrived_at ||

            !settlement.balance_received_at ||

            !settlement.workshop_started_at ||

            !settlement.completed_at ||

            balances.length !== 1 ||

            Number(balances[0].amount_paise) !==
                Math.round(total * 0.70) ||

            amount !== Math.round(total * 0.10)

        ) {

            throw new AppError(
                "Completed workshop settlement is inconsistent",
                409
            );

        }

    } else if (
        settlement.settlement_type === "cancellation_charge"
    ) {

        const retained =
            Number(settlement.retained_amount_paise);

        const refunded =
            Number(settlement.refund_amount_paise);

        const advance =
            Number(settlement.advance_paid_paise);

        if (

            settlement.booking_status !== "cancelled" ||

            !settlement.cancelled_at ||

            settlement.cancelled_by_role !== "client" ||

            balances.length !== 0 ||

            advance !== Number(advances[0].amount_paise) ||

            retained + refunded !== advance ||

            retained <= 0 ||

            refunded < 0 ||

            amount !== Number(settlement.expert_share_paise) ||

            amount !== Math.round(retained * 0.80)

        ) {

            throw new AppError(
                "Cancellation settlement is inconsistent",
                409
            );

        }

    } else {

        throw new AppError(
            "Unsupported settlement type",
            409
        );

    }

    return amount;

}


function formatResult(settlement, replayed = false) {

    return {

        settlementId: settlement.settlement_id,

        settlementType: settlement.settlement_type,

        status: settlement.status,

        amountPaise: Number(settlement.amount_paise),

        settlementReference:
            settlement.settlement_reference,

        approvedAt: settlement.approved_at,

        paidAt: settlement.paid_at,

        dueAt: settlement.due_at,

        replayed

    };

}


export async function listSettlements({

    adminId,

    adminSessionId,

    status = "pending",

    page = 1,

    limit = 20

}) {

    return withAdminTransaction(

        adminId,

        adminSessionId,

        async db => ({

            page,

            limit,

            settlements: await model.listSettlements(

                db,

                {

                    status,

                    limit,

                    offset: (page - 1) * limit

                }

            )

        })

    );

}


async function transition({

    adminId,

    adminSessionId,

    settlementId,

    previousStatus,

    nextStatus

}) {

    return withAdminTransaction(

        adminId,

        adminSessionId,

        async db => {

            const settlement =
                await model.lockSettlement(db, settlementId);

            if (!settlement) {

                throw new AppError(
                    "Settlement not found",
                    404
                );

            }

            if (

                settlement.status === nextStatus &&

                settlement.approved_by === adminId

            ) {

                return formatResult(settlement, true);

            }

            if (settlement.status !== previousStatus) {

                throw new AppError(
                    "Settlement is not eligible for this action",
                    409
                );

            }

            if (

                nextStatus === "processing" &&

                settlement.approved_by !== adminId

            ) {

                throw new AppError(
                    "Settlement belongs to another administrator",
                    403
                );

            }

            await validateObligation(db, settlement);

            const updated =
                await model.transitionSettlement(db, {

                    settlementId,

                    adminId,

                    previousStatus,

                    nextStatus

                });

            if (!updated) {

                throw new AppError(
                    "Settlement transition failed",
                    409
                );

            }

            await model.writeSettlementAudit(db, {

                adminId,

                adminSessionId,

                settlementId,

                action: `booking_settlement_${nextStatus}`,

                previousStatus,

                newValue: {

                    status: nextStatus,

                    amountPaise:
                        Number(updated.amount_paise)

                }

            });

            return formatResult(updated);

        }

    );

}


export function approveSettlement(context) {

    return transition({

        ...context,

        previousStatus: "pending",

        nextStatus: "approved"

    });

}


export function beginSettlement(context) {

    return transition({

        ...context,

        previousStatus: "approved",

        nextStatus: "processing"

    });

}


export async function verifySettlement({

    adminId,

    adminSessionId,

    settlementId,

    input

}) {

    return withAdminTransaction(

        adminId,

        adminSessionId,

        async db => {

            const settlement =
                await model.lockSettlement(db, settlementId);

            if (!settlement) {

                throw new AppError(
                    "Settlement not found",
                    404
                );

            }

            if (settlement.approved_by !== adminId) {

                throw new AppError(
                    "Settlement belongs to another administrator",
                    403
                );

            }

            const reference =
                input.settlementReference
                    .trim()
                    .toUpperCase();

            if (

                input.bankTransferVerified !== true ||

                input.recipientVerified !== true ||

                input.transferredAmountPaise !==
                    Number(settlement.amount_paise)

            ) {

                throw new AppError(
                    "Settlement verification is incomplete",
                    400
                );

            }

            if (settlement.status === "paid") {

                if (

                    settlement.settlement_reference !== reference ||

                    new Date(settlement.paid_at).getTime() !==
                    new Date(input.paidAt).getTime()

                ) {

                    throw new AppError(
                        "Settlement has already been paid with different details",
                        409
                    );

                }

                return formatResult(settlement, true);

            }

            if (settlement.status !== "processing") {

                throw new AppError(
                    "Settlement must be processing",
                    409
                );

            }

            const amount =
                await validateObligation(db, settlement);

            const payments =
                await model.getVerifiedPayments(
                    db,
                    settlement.booking_id
                );

            if (payments.some(payment =>

                payment.payment_reference
                    ?.trim()
                    .toUpperCase() === reference

            )) {

                throw new AppError(
                    "Settlement reference matches an existing payment",
                    409
                );

            }

            const updated =
                await model.markSettlementPaid(db, {

                    settlementId,

                    adminId,

                    settlementReference: reference,

                    paidAt: input.paidAt

                });

            if (!updated) {

                throw new AppError(
                    "Invalid transfer timestamp or settlement status",
                    409
                );

            }

            await model.writeSettlementAudit(db, {

                adminId,

                adminSessionId,

                settlementId,

                action: "booking_settlement_paid",

                previousStatus: "processing",

                newValue: {

                    status: "paid",

                    amountPaise: amount,

                    settlementReference: reference,

                    paidAt: updated.paid_at

                }

            });

            return formatResult(updated);

        }

    );

}