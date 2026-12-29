import AppError from "../../utils/AppError.js";

import {
    withClientTransaction
} from "./clientBooking.service.js";

import {
    withExpertTransaction
} from "./expertBooking.service.js";

import {
    calculateCancellation
} from "../../utils/booking/calculateCancellation.util.js";

import {
    BOOKING_POLICY_VERSION
} from "../../config/booking/bookingPolicy.config.js";

import {
    findAcceptedPolicyVersion
} from "../../models/booking/bookingPolicyAcceptance.model.js";

import {
    insertStatusEvent
} from "../../models/booking/clientBooking.model.js";

import * as model
    from "../../models/booking/bookingCancellation.model.js";


const CANCELLABLE_STATUSES = new Set([

    "under_review",

    "negotiating",

    "awaiting_confirmation",

    "awaiting_payment",

    "confirmed"

]);


function formatResult(
    reference,
    cancellation,
    replayed
) {

    return {

        bookingReference: reference,

        status: "cancelled",

        cancellationId:
            cancellation.cancellation_id,

        cancelledBy:
            cancellation.cancelled_by_role,

        cancelledAt:
            cancellation.cancelled_at,

        policyVersion:
            cancellation.policy_version,

        refundPercent:
            Number(cancellation.refund_percent),

        advancePaidPaise:
            Number(cancellation.advance_paid_paise),

        refundAmountPaise:
            Number(cancellation.refund_amount_paise),

        retainedAmountPaise:
            Number(cancellation.retained_amount_paise),

        replayed

    };

}


async function performCancellation(
    db,
    {
        reference,
        actorRole,
        actorId,
        actorUserId,
        reasonCode
    }
) {

    const booking =
        await model.lockCancellationBooking(

            db,

            reference,

            actorRole,

            actorId

        );

    if (!booking) {

        throw new AppError(
            "Booking not found",
            404
        );

    }

    // Safe replay of an existing cancellation.

    if (booking.status === "cancelled") {

        const existing =
            await model.findExistingCancellation(
                db,
                booking.booking_id
            );

        if (existing) {

            return formatResult(
                reference,
                existing,
                true
            );

        }

        throw new AppError(
            "Booking has already been withdrawn or cancelled",
            409
        );

    }

    if (
        !CANCELLABLE_STATUSES.has(booking.status)
    ) {

        throw new AppError(
            "Booking cannot be cancelled in its current state",
            409
        );

    }

    // Protect unresolved advance payments.

    if (booking.payment_review_started_at) {

        throw new AppError(
            "Payment verification is pending. Contact Unwind support.",
            409
        );

    }

    // Direct payments require separate reconciliation.

    if (
        booking.balance_received_at ||
        booking.workshop_started_at
    ) {

        throw new AppError(
            "This booking requires administrator reconciliation",
            409
        );

    }

    const payments =
        await model.lockCancellationPayments(
            db,
            booking.booking_id
        );

    if (
        payments.some(payment =>

            ["pending", "submitted"].includes(
                payment.status
            )

            ||

            (
                payment.payment_type === "balance" &&
                payment.status === "verified"
            )

        )
    ) {

        throw new AppError(
            "Unresolved payment records require administrator review",
            409
        );

    }

    const advances = payments.filter(
        payment =>

            payment.payment_type === "advance" &&

            payment.status === "verified"
    );

    if (advances.length > 1) {

        throw new AppError(
            "Inconsistent advance payment records",
            409
        );

    }

    const advance = advances[0] ?? null;

    const advancePaidPaise =
        advance ? Number(advance.amount_paise) : 0;

    if (booking.status === "confirmed") {

        const total =
            Number(booking.final_price_paise);

        if (
            ![10000, 50000].includes(total) ||

            Number(booking.advance_percent) !== 30 ||

            !advance ||

            advancePaidPaise !==
                Math.round(total * 30 / 100)
        ) {

            throw new AppError(
                "Confirmed booking has inconsistent payment records",
                409
            );

        }

    } else if (advance) {

        throw new AppError(
            "Unexpected verified advance requires administrator review",
            409
        );

    }

    const acceptedPolicyVersion =
        await findAcceptedPolicyVersion(

            db,

            booking.booking_id,

            booking.client_user_id

        );

    if (advance && !acceptedPolicyVersion) {

        throw new AppError(
            "Accepted cancellation policy could not be verified",
            409
        );

    }

    // Use database time after acquiring the locks.

    const { rows } = await db.query(`
        SELECT clock_timestamp() AS cancelled_at
    `);

    const cancelledAt = rows[0].cancelled_at;

    if (
        new Date(cancelledAt).getTime() >=
        new Date(booking.starts_at).getTime()
    ) {

        throw new AppError(
            "Workshop start time has passed. Contact Unwind support.",
            409
        );

    }

    const calculation = calculateCancellation({

        startsAt: booking.starts_at,

        cancelledAt,

        expertArrivedAt:
            booking.expert_arrived_at,

        cancelledByRole: actorRole,

        advancePaidPaise,

        policyVersion:
            acceptedPolicyVersion ??
            BOOKING_POLICY_VERSION

    });

    const updated =
        await model.markBookingCancelled(

            db,

            booking.booking_id,

            booking.status,

            cancelledAt

        );

    if (!updated) {

        throw new AppError(
            "Booking cancellation failed",
            409
        );

    }

    const cancellation =
        await model.insertCancellation(db, {

            bookingId: booking.booking_id,

            actorUserId,

            actorRole,

            reasonCode,

            cancelledAt,

            ...calculation

        });

    if (!cancellation) {

        throw new AppError(
            "Cancellation record creation failed",
            500
        );

    }

    let refund = null;

    let settlement = null;

    if (
        calculation.refundAmountPaise > 0 ||
        calculation.expertSharePaise > 0
    ) {

        const dueAt =
            await model.getBusinessDeadline(
                db,
                cancelledAt,
                5
            );

        if (!dueAt) {

            throw new AppError(
                "Financial deadline calculation failed",
                500
            );

        }

        if (calculation.refundAmountPaise > 0) {

            refund =
                await model.createRefundObligation(
                    db,
                    {

                        cancellationId:
                            cancellation.cancellation_id,

                        paymentId:
                            advance.payment_id,

                        amountPaise:
                            calculation.refundAmountPaise,

                        dueAt

                    }
                );

            if (!refund) {

                throw new AppError(
                    "Refund obligation creation failed",
                    500
                );

            }

        }

        if (calculation.expertSharePaise > 0) {

            settlement =
                await model.createCancellationSettlement(
                    db,
                    {

                        bookingId:
                            booking.booking_id,

                        amountPaise:
                            calculation.expertSharePaise,

                        dueAt

                    }
                );

            if (!settlement) {

                throw new AppError(
                    "Cancellation settlement creation failed",
                    500
                );

            }

        }

    }

    await insertStatusEvent(db, {

        bookingId: booking.booking_id,

        actorUserId,

        actorType: actorRole,

        previousStatus: booking.status,

        nextStatus: "cancelled",

        reason: `Booking cancelled by ${actorRole}: ${reasonCode}`

    });

    return {

        ...formatResult(
            reference,
            cancellation,
            false
        ),

        refund: refund ? {

            amountPaise:
                Number(refund.amount_paise),

            status: refund.status,

            dueAt: refund.due_at

        } : null

    };

}


// ============================================
// CLIENT CANCELLATION
// ============================================

export async function cancelClientBooking(
    userId,
    reference,
    input
) {

    return withClientTransaction(

        userId,

        db => performCancellation(db, {

            reference,

            actorRole: "client",

            actorId: userId,

            actorUserId: userId,

            reasonCode: input.reasonCode

        })

    );

}


// ============================================
// EXPERT CANCELLATION
// ============================================

export async function cancelExpertBooking(
    expert,
    reference,
    input
) {

    return withExpertTransaction(

        expert,

        db => performCancellation(db, {

            reference,

            actorRole: "expert",

            actorId: expert.expertId,

            actorUserId: expert.userId,

            reasonCode: input.reasonCode

        })

    );

}