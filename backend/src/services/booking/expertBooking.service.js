import pool from "../../config/database.js";

import AppError from "../../utils/AppError.js";

import * as model
    from "../../models/booking/expertBooking.model.js";
import {
    WORKSHOP_CONFIG
} from "../../config/booking/workshop.config.js";
import {
    insertStatusEvent
} from "../../models/booking/clientBooking.model.js";
import {
    listUnavailability
} from "../../models/booking/expertAvailability.model.js";
import {
    getProposedSlotAvailability
} from "../../models/booking/expertAvailability.model.js";
import {
    enqueueClientAcceptanceEmail
} from "../../models/booking/bookingEmailOutbox.model.js";


// ============================================
// EXPERT TRANSACTION
// ============================================

export async function withExpertTransaction(
    expert,
    operation
) {

    const db = await pool.connect();

    try {

        await db.query("BEGIN");

        const account =
            await model.lockExpertAccount(
                db,
                expert.expertId
            );

        if (
            !account ||

            account.user_id !== expert.userId ||

            account.onboarding_status !== "active" ||

            account.account_status !== "active" ||

            !account.email_verified ||

            !account.email_version_matches ||

            !["user", "admin"].includes(account.role)
        ) {

            throw new AppError(
                "Expert account is unavailable",
                403
            );

        }

        const result = await operation(db);

        await db.query("COMMIT");

        return result;

    } catch (error) {

        await db.query("ROLLBACK").catch(() => {});

        throw error;

    } finally {

        db.release();

    }

}


// ============================================
// DASHBOARD METRICS
// ============================================

export async function getDashboard(expert) {

    return withExpertTransaction(
        expert,
        async db => {

            await model.expireExpertRequests(
                db,
                expert.expertId
            );

            return model.getExpertBookingMetrics(
                db,
                expert.expertId
            );

        }
    );

}


// ============================================
// LIST REQUESTS
// ============================================

export async function listBookings(
    expert,
    filters
) {

    return withExpertTransaction(
        expert,
        async db => {

            await model.expireExpertRequests(
                db,
                expert.expertId
            );

            return model.listExpertBookings(
                db,
                expert.expertId,
                filters
            );

        }
    );

}


// ============================================
// REQUEST DETAILS
// ============================================

export async function getBookingDetails(
    expert,
    reference
) {

    const result = await withExpertTransaction(
        expert,
        async db => {

            await model.expireExpertRequests(
                db,
                expert.expertId
            );

            const booking =
                await model.findExpertBooking(
                    db,
                    expert.expertId,
                    reference
                );

            if (!booking) return null;

            const alternatives =
                await model.getExpertBookingAlternatives(
                    db,
                    expert.expertId,
                    booking.booking_id
                );

            const timeline =
                await model.getExpertBookingTimeline(
                    db,
                    expert.expertId,
                    booking.booking_id
                );

            const proposedSlots =
                await getProposedSlotAvailability(
                    db,
                    expert.expertId,
                    booking.booking_id
                );

            const {
                booking_id,
                ...details
            } = booking;

            return {

                ...details,

                alternatives,

                timeline,

                proposedSlots,

                actions: {

                    canStartReview:
                        booking.status === "requested",

                    canAccept:
                        booking.status === "under_review" &&
                       proposedSlots.some(
    slot =>
        Number(slot.preference_order) === 0 &&
        slot.available
),

                    canReject:
    ["requested", "under_review"].includes(
        booking.status
    )

                }

            };

        }
    );

    if (!result) {

        throw new AppError(
            "Booking request not found",
            404
        );

    }

    return result;

}


// ============================================
// BOOKING ACTION
// ============================================

async function performAction(
    expert,
    reference,
    action,
    rejection = {}
) {

    const transitions = {

        review: {
            previousStatus: "requested",
            nextStatus: "under_review",
            reason: "Expert started reviewing request"
        },

      accept: {
    previousStatus: "under_review",
    nextStatus: "awaiting_confirmation",
    reason: "Expert accepted workshop at fixed price"
},

        reject: {
            previousStatus: "under_review",
            nextStatus: "rejected",
            reason: "Expert rejected request"
        }

    };

    const transition = transitions[action];

    if (!transition) {

        throw new AppError(
            "Invalid booking action",
            400
        );

    }

    const result = await withExpertTransaction(
        expert,
        async db => {

            await model.expireExpertRequests(
                db,
                expert.expertId
            );

            const booking =
                await model.findExpertBooking(
                    db,
                    expert.expertId,
                    reference,
                    true
                );

            if (!booking) {

                return {
                    error: "Booking request not found",
                    statusCode: 404
                };

            }

            const permittedPreviousStatuses =
    action === "reject"
        ? ["requested", "under_review"]
        : [transition.previousStatus];

if (
    !permittedPreviousStatuses.includes(
        booking.status
    )
) {

                return {
                    error:
                        "This action is not permitted for the current booking status",
                    statusCode: 409
                };

            }

            if (action === "accept") {

                const slots =
                    await getProposedSlotAvailability(
                        db,
                        expert.expertId,
                        booking.booking_id
                    );

                if (
                   !slots.some(
    slot =>
        Number(slot.preference_order) === 0 &&
        slot.available
)
                ) {

                    return {
                        error:
                            "The requested workshop schedule is no longer available",
                        statusCode: 409
                    };

                }

            }

            const updated =

    action === "accept"

        ? await model.acceptFixedPriceBooking(
            db,
            {

                expertId: expert.expertId,

                reference,

                deadlineHours:
                    WORKSHOP_CONFIG.paymentDeadlineHours

            }
        )

        : await model.transitionExpertBooking(
            db,
            {

                expertId: expert.expertId,

                reference,

                previousStatus:
                    booking.status,

                nextStatus:
                    transition.nextStatus,

                reasonCode:
                    rejection.reasonCode ?? null,

                explanation:
                    rejection.explanation ?? null

            }
        );

            if (!updated) {

                return {
                    error:
                        "Booking status or availability changed. Refresh and try again.",
                    statusCode: 409
                };

            }
if (action === "accept") {

    await enqueueClientAcceptanceEmail(
        db,
        updated.booking_id
    );

}
            await insertStatusEvent(
                db,
                {

                    bookingId: updated.booking_id,

                    actorUserId: expert.userId,

                    actorType: "expert",

                    previousStatus:
    booking.status,

                    nextStatus:
                        transition.nextStatus,

                    reason: transition.reason

                }
            );

           return {

    bookingReference:
        updated.booking_reference,

    status: updated.status,

    updatedAt: updated.updated_at,

    ...(action === "accept" ? {

        finalPricePaise:
            Number(updated.final_price_paise),

        advanceAmountPaise:
            Math.round(
                Number(updated.final_price_paise)
                * WORKSHOP_CONFIG.pricing.advancePercent
                / 100
            ),

        balanceAmountPaise:
            Math.round(
                Number(updated.final_price_paise)
                * WORKSHOP_CONFIG.pricing.balancePercent
                / 100
            ),

        expertAcceptedAt:
            updated.expert_accepted_at,

        paymentDeadlineAt:
            updated.payment_deadline_at

    } : {})

};

        }
    );

    if (result.error) {

        throw new AppError(
            result.error,
            result.statusCode
        );

    }

    return result;

}


// ============================================
// EXPORTED ACTIONS
// ============================================

export function startReview(expert, reference) {

    return performAction(
        expert,
        reference,
        "review"
    );

}


export function acceptBooking(expert, reference) {

    return performAction(
        expert,
        reference,
        "accept"
    );

}


export function rejectBooking(
    expert,
    reference,
    rejection
) {

    return performAction(
        expert,
        reference,
        "reject",
        rejection
    );

}

export async function getCalendar(expert, month) {

    return withExpertTransaction(
        expert,
        async db => {
await model.expireExpertRequests(
    db,
    expert.expertId
);
            const workshops =
                await model.getExpertCalendar(
                    db,
                    expert.expertId,
                    month
                );

            const blocks =
                await listUnavailability(
                    db,
                    expert.expertId
                );

            return {

                month,

                timezone: "Asia/Kolkata",

                workshops,

                unavailability: blocks.filter(block =>

                    block.start_date.slice(0, 7) <= month &&

                    block.end_date.slice(0, 7) >= month

                )

            };

        }
    );

}