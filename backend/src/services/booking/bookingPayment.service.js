import pool from "../../config/database.js";

import AppError from "../../utils/AppError.js";
import {
    findAcceptedPolicyVersion
} from "../../models/booking/bookingPolicyAcceptance.model.js";
import {
    BOOKING_PAYMENT_CONFIG
} from "../../config/booking/payment.config.js";

import {
    BOOKING_POLICY_VERSION,
    BOOKING_POLICIES
} from "../../config/booking/bookingPolicy.config.js";

import {
    uploadPaymentProof,
    deletePaymentProof
} from "./paymentProof.service.js";

import * as model
    from "../../models/booking/bookingPayment.model.js";


async function validateClient(db, userId) {

    const { rows } = await db.query(`

        SELECT
            account_status,
            email_verified,
            role

        FROM public.users

        WHERE user_id = $1::UUID

        FOR UPDATE

    `, [userId]);

    const user = rows[0];

    if (
        !user ||
        user.account_status !== "active" ||
        !user.email_verified ||
        !["user", "admin"].includes(user.role)
    ) {

        throw new AppError(
            "Account is not eligible for booking payments",
            403
        );

    }

}


function formatPayment(payment, replayed = false) {

    return {

        paymentId: payment.payment_id,

        amountPaise: Number(payment.amount_paise),

        status: payment.status,

        submittedAt: payment.submitted_at,

        replayed

    };

}


function validateReplay(
    replay,
    booking,
    input,
    metadata
) {

    if (
        replay.booking_id !== booking.booking_id ||
        replay.payment_reference !== input.paymentReference ||
        replay.proof_sha256 !== metadata.sha256
    ) {

        throw new AppError(
            "Payment submission identifier has already been used",
            409
        );

    }

}


async function validateSubmission(
    db,
    userId,
    reference,
    input,
    metadata
) {

    await validateClient(db, userId);

    const booking = await model.lockPaymentBooking(
        db,
        userId,
        reference
    );

    if (!booking) {

        throw new AppError(
            "Booking not found",
            404
        );

    }

    const replay = await model.findPaymentReplay(
        db,
        input.idempotencyKey
    );

    if (replay) {

        validateReplay(
            replay,
            booking,
            input,
            metadata
        );

        return { booking, replay };

    }

    if (
        booking.status !== "awaiting_payment" ||
        booking.payment_review_started_at
    ) {

        throw new AppError(
            "Booking is not accepting payment submissions",
            409
        );

    }

    const { rows } = await db.query(`

        SELECT (

            payment_deadline_at > clock_timestamp()

            AND starts_at > clock_timestamp()

            AND expires_at > clock_timestamp()

        ) AS eligible

        FROM public.booking_requests

        WHERE booking_id = $1::UUID

    `, [booking.booking_id]);

    if (!rows[0]?.eligible) {

        throw new AppError(
            "Payment submission deadline has passed",
            409
        );

    }

   const acceptedPolicyVersion =
    await findAcceptedPolicyVersion(
        db,
        booking.booking_id,
        userId
    );

if (!acceptedPolicyVersion) {

    throw new AppError(
        "Booking policies must be accepted before payment",
        409
    );

}

    const activePayment =
        await model.findActiveAdvance(
            db,
            booking.booking_id
        );

    if (activePayment) {

        throw new AppError(
            "An active advance payment already exists",
            409
        );

    }

    const price = Number(booking.final_price_paise);

    if (
        ![10000, 50000].includes(price) ||
        Number(booking.advance_percent) !==
            BOOKING_PAYMENT_CONFIG.advancePercent
    ) {

        throw new AppError(
            "Invalid booking payment configuration",
            409
        );

    }

    return { booking, replay: null };

}


export async function submitAdvancePayment(
    userId,
    reference,
    input,
    file,
    metadata
) {

    // Preflight validation before uploading evidence.

    const preflightDb = await pool.connect();

    try {

        await preflightDb.query("BEGIN");

        const preflight = await validateSubmission(
            preflightDb,
            userId,
            reference,
            input,
            metadata
        );

        await preflightDb.query("COMMIT");

        if (preflight.replay) {

            return formatPayment(
                preflight.replay,
                true
            );

        }

    } catch (error) {

        await preflightDb.query("ROLLBACK")
            .catch(() => {});

        throw error;

    } finally {

        preflightDb.release();

    }


    // Do not hold database locks during Cloudinary upload.

    const proof = await uploadPaymentProof(
        file.buffer,
        metadata
    );

    let db;

    let commitAttempted = false;

    let retainProof = false;

    try {

        db = await pool.connect();

        await db.query("BEGIN");

        // Revalidate after the external upload.

        const { booking, replay } =
            await validateSubmission(
                db,
                userId,
                reference,
                input,
                metadata
            );

        if (replay) {

            await db.query("ROLLBACK");

            return formatPayment(replay, true);

        }

        const reservation =
            await model.reservePaymentReview(
                db,
                booking.booking_id
            );

        if (!reservation) {

            throw new AppError(
                "Payment deadline or booking status changed",
                409
            );

        }

        const amountPaise = Math.round(

            Number(booking.final_price_paise) *

            BOOKING_PAYMENT_CONFIG.advancePercent /

            100

        );

        const payment =
            await model.insertAdvancePayment(db, {

                bookingId: booking.booking_id,

                amountPaise,

                paymentReference: input.paymentReference,

                idempotencyKey: input.idempotencyKey,

                dueAt: booking.payment_deadline_at,

                submittedAt:
                    reservation.payment_review_started_at,

                proof

            });

        commitAttempted = true;

        await db.query("COMMIT");

        retainProof = true;

        return formatPayment(payment);

    } catch (error) {

        if (db) {

            await db.query("ROLLBACK")
                .catch(() => {});

        }

        if (error.code === "23505") {

            throw new AppError(
                "Duplicate payment submission. Refresh and try again.",
                409
            );

        }

        throw error;

    } finally {

        if (db) {

            db.release();

        }

        if (!retainProof && !commitAttempted) {

            await deletePaymentProof(proof.publicId)
                .catch(() => {

                    console.error({
                        event: "booking_payment_proof_cleanup_failed"
                    });

                });

        }

        // Preserve evidence if COMMIT outcome is uncertain.
        // It must be reconciled before deletion.

    }

}


export async function getPaymentStatus(
    userId,
    reference
) {

    const db = await pool.connect();

    try {

        await db.query("BEGIN");

        await validateClient(db, userId);

        const payment =
            await model.getClientPaymentStatus(
                db,
                userId,
                reference
            );

        if (!payment) {

            throw new AppError(
                "Booking not found",
                404
            );

        }

        await db.query("COMMIT");

        return payment;

    } catch (error) {

        await db.query("ROLLBACK")
            .catch(() => {});

        throw error;

    } finally {

        db.release();

    }

}

export async function authorizePaymentQr(
    userId,
    reference
) {

    const db = await pool.connect();

    try {

        await db.query("BEGIN");

        await validateClient(db, userId);

        const booking =
            await model.lockPaymentBooking(
                db,
                userId,
                reference
            );

        if (!booking) {

            throw new AppError(
                "Booking not found",
                404
            );

        }

        if (
            booking.status !== "awaiting_payment" ||
            booking.payment_review_started_at
        ) {

            throw new AppError(
                "Payment is not currently available",
                409
            );

        }

        const { rows } = await db.query(`

            SELECT (

                payment_deadline_at > clock_timestamp()

                AND starts_at > clock_timestamp()

                AND expires_at > clock_timestamp()

            ) AS eligible

            FROM public.booking_requests

            WHERE booking_id = $1::UUID

        `, [booking.booking_id]);

        if (!rows[0]?.eligible) {

            throw new AppError(
                "Payment deadline has passed",
                409
            );

        }

        const policyVersion =
            await findAcceptedPolicyVersion(
                db,
                booking.booking_id,
                userId
            );

        if (!policyVersion) {

            throw new AppError(
                "Booking policies must be accepted",
                409
            );

        }

        const activePayment =
            await model.findActiveAdvance(
                db,
                booking.booking_id
            );

        if (activePayment) {

            throw new AppError(
                "An active payment already exists",
                409
            );

        }

        const price = Number(
            booking.final_price_paise
        );

        if (
            ![10000, 50000].includes(price) ||
            Number(booking.advance_percent) !==
                BOOKING_PAYMENT_CONFIG.advancePercent
        ) {

            throw new AppError(
                "Invalid payment configuration",
                409
            );

        }

        await db.query("COMMIT");

        return {

            amountPaise: Math.round(
                price *
                BOOKING_PAYMENT_CONFIG.advancePercent /
                100
            )

        };

    } catch (error) {

        await db.query("ROLLBACK")
            .catch(() => {});

        throw error;

    } finally {

        db.release();

    }

}