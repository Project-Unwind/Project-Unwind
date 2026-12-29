import AppError from "../../utils/AppError.js";

import {
    withExpertTransaction
} from "./expertBooking.service.js";

import {
    insertStatusEvent
} from "../../models/booking/clientBooking.model.js";

import * as model
    from "../../models/booking/bookingExecution.model.js";

import {
    BOOKING_PAYMENT_CONFIG
} from "../../config/booking/payment.config.js";


async function execute(expert, reference, operation) {

    try {

        return await withExpertTransaction(
            expert,
            async db => {

                const booking =
                    await model.lockExecutionBooking(
                        db,
                        expert.expertId,
                        reference
                    );

                if (!booking) {

                    throw new AppError(
                        "Booking not found",
                        404
                    );

                }

                return operation(db, booking);

            }
        );

    } catch (error) {

        if (error.code === "23505") {

            throw new AppError(
                "Payment or settlement already recorded",
                409
            );

        }

        throw error;

    }

}


function getAmounts(booking) {

    const total = Number(
        booking.final_price_paise
    );

    if (
        ![10000, 50000].includes(total) ||
        Number(booking.advance_percent) !== 30
    ) {

        throw new AppError(
            "Invalid booking financial configuration",
            409
        );

    }

    const advance = Math.round(
        total *
        BOOKING_PAYMENT_CONFIG.advancePercent / 100
    );

    const balance = total - advance;

    const expertShare = Math.round(
        total *
        BOOKING_PAYMENT_CONFIG.expertSharePercent / 100
    );

    return {

        total,

        advance,

        balance,

        expertShare,

        settlement: expertShare - balance

    };

}


async function verifyPayments(
    db,
    booking,
    requireBalance = false
) {

    const amounts = getAmounts(booking);

    const payments =
        await model.getVerifiedPayments(
            db,
            booking.booking_id
        );

    const advances = payments.filter(
        p => p.payment_type === "advance"
    );

    const balances = payments.filter(
        p => p.payment_type === "balance"
    );

    if (
        advances.length !== 1 ||
        Number(advances[0].amount_paise)
            !== amounts.advance
    ) {

        throw new AppError(
            "Verified advance payment required",
            409
        );

    }

    if (
        requireBalance &&
        (
            balances.length !== 1 ||
            Number(balances[0].amount_paise)
                !== amounts.balance
        )
    ) {

        throw new AppError(
            "Full balance payment required",
            409
        );

    }

    return { amounts, balances };

}


async function recordEvent(
    db,
    expert,
    booking,
    nextStatus,
    reason
) {

    await insertStatusEvent(db, {

        bookingId: booking.booking_id,

        actorUserId: expert.userId,

        actorType: "expert",

        previousStatus: booking.status,

        nextStatus,

        reason

    });

}


// ============================================
// MARK ARRIVAL
// ============================================

export function arriveAtVenue(expert, reference) {

    return execute(
        expert,
        reference,
        async (db, booking) => {

            if (
                booking.expert_arrived_at &&
                ["confirmed", "in_progress", "completed"]
                    .includes(booking.status)
            ) {

                return {

                    bookingReference: reference,

                    arrivedAt: booking.expert_arrived_at,

                    replayed: true

                };

            }

            await verifyPayments(db, booking);

            const updated =
                await model.markExpertArrival(
                    db,
                    booking.booking_id
                );

            if (!updated) {

                throw new AppError(
                    "Arrival cannot be recorded at this time",
                    409
                );

            }

            return {

                bookingReference: reference,

                arrivedAt: updated.expert_arrived_at,

                replayed: false

            };

        }
    );

}


// ============================================
// ACKNOWLEDGE DIRECT BALANCE PAYMENT
// ============================================

export function acknowledgeBalance(
    expert,
    reference,
    input
) {

    return execute(
        expert,
        reference,
        async (db, booking) => {

            if (
                booking.status !== "confirmed" ||
                !booking.expert_arrived_at
            ) {

                throw new AppError(
                    "Confirmed booking and expert arrival required",
                    409
                );

            }

            const { amounts, balances } =
                await verifyPayments(db, booking);

            if (
                input.paymentReceived !== true ||
                input.amountPaise !== amounts.balance
            ) {

                throw new AppError(
                    "Incorrect balance payment amount",
                    400
                );

            }

            const paymentReference =
                input.paymentReference
                    ?.trim()
                    .toUpperCase() ?? null;

            const replay = await db.query(`

                SELECT

                    booking_id,

                    payment_type,

                    amount_paise,

                    payment_method,

                    payment_reference,

                    status,

                    paid_at

                FROM public.booking_payments

                WHERE idempotency_key = $1::UUID

            `, [input.idempotencyKey]);

            const existing = replay.rows[0];

            if (existing) {

                if (
                    existing.booking_id !== booking.booking_id ||
                    existing.payment_type !== "balance" ||
                    existing.status !== "verified" ||
                    Number(existing.amount_paise)
                        !== amounts.balance ||
                    existing.payment_method
                        !== input.paymentMethod ||
                    existing.payment_reference
                        !== paymentReference ||
                    !booking.balance_received_at
                ) {

                    throw new AppError(
                        "Payment request conflicts with an existing record",
                        409
                    );

                }

                return {

                    bookingReference: reference,

                    amountPaise: amounts.balance,

                    receivedAt: booking.balance_received_at,

                    replayed: true

                };

            }

            if (
                balances.length > 0 ||
                booking.balance_received_at
            ) {

                throw new AppError(
                    "Balance payment already recorded",
                    409
                );

            }

            const payment =
                await model.recordBalancePayment(
                    db,
                    {

                        bookingId: booking.booking_id,

                        amountPaise: amounts.balance,

                        paymentMethod: input.paymentMethod,

                        paymentReference,

                        idempotencyKey: input.idempotencyKey

                    }
                );

            const updated =
                await model.markBalanceReceived(
                    db,
                    booking.booking_id
                );

            if (!payment || !updated) {

                throw new AppError(
                    "Balance payment could not be recorded",
                    409
                );

            }

            return {

                bookingReference: reference,

                amountPaise: amounts.balance,

                receivedAt: updated.balance_received_at,

                receivedBy: "expert",

                replayed: false

            };

        }
    );

}


// ============================================
// START WORKSHOP
// ============================================

export function beginWorkshop(expert, reference) {

    return execute(
        expert,
        reference,
        async (db, booking) => {

            if (
                booking.status === "in_progress" &&
                booking.workshop_started_at
            ) {

                return {

                    bookingReference: reference,

                    status: booking.status,

                    startedAt: booking.workshop_started_at,

                    replayed: true

                };

            }

            await verifyPayments(
                db,
                booking,
                true
            );

            const updated =
                await model.startWorkshop(
                    db,
                    booking.booking_id
                );

            if (!updated) {

                throw new AppError(
                    "Workshop cannot be started at this time",
                    409
                );

            }

            await recordEvent(
                db,
                expert,
                booking,
                "in_progress",
                "Expert started workshop after receiving full payment"
            );

            return {

                bookingReference: reference,

                status: updated.status,

                startedAt: updated.workshop_started_at,

                replayed: false

            };

        }
    );

}


// ============================================
// COMPLETE WORKSHOP
// ============================================

export function finishWorkshop(expert, reference) {

    return execute(
        expert,
        reference,
        async (db, booking) => {

            const { amounts } =
                await verifyPayments(
                    db,
                    booking,
                    true
                );

            if (
                booking.status === "completed" &&
                booking.completed_at
            ) {

                const { rows } = await db.query(`

                    SELECT

                        settlement_id,

                        amount_paise,

                        status,

                        due_at

                    FROM public.booking_expert_settlements

                    WHERE booking_id = $1::UUID

                      AND settlement_type = 'completed_session'

                      AND status <> 'cancelled'

                `, [booking.booking_id]);

                if (
                    rows.length !== 1 ||
                    Number(rows[0].amount_paise)
                        !== amounts.settlement
                ) {

                    throw new AppError(
                        "Settlement requires administrator review",
                        409
                    );

                }

                return {

                    bookingReference: reference,

                    status: "completed",

                    completedAt: booking.completed_at,

                    settlement: rows[0],

                    replayed: true

                };

            }

            const updated =
                await model.completeWorkshop(
                    db,
                    booking.booking_id
                );

            if (!updated) {

                throw new AppError(
                    "Workshop cannot be completed at this time",
                    409
                );

            }

            const settlement =
                await model.createCompletionSettlement(
                    db,
                    booking.booking_id,
                    amounts.settlement
                );

            if (!settlement) {

                throw new AppError(
                    "Settlement creation failed",
                    500
                );

            }

            await recordEvent(
                db,
                expert,
                booking,
                "completed",
                "Expert confirmed workshop completion"
            );

            return {

                bookingReference: reference,

                status: updated.status,

                completedAt: updated.completed_at,

                totalExpertEarningsPaise:
                    amounts.expertShare,

                directPaymentPaise:
                    amounts.balance,

                settlementAmountPaise:
                    amounts.settlement,

                settlement,

                replayed: false

            };

        }
    );

}