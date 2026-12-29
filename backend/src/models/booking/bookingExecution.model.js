import {
    getBusinessDeadline
} from "./bookingCancellation.model.js";

import AppError from "../../utils/AppError.js";

export async function lockExecutionBooking(
    db,
    expertId,
    reference
) {

    const { rows } = await db.query(`

        SELECT

            b.*,

            clock_timestamp() AS database_now

        FROM public.booking_requests b

        WHERE b.expert_id = $1::UUID

          AND b.booking_reference = $2

        FOR UPDATE OF b

    `, [expertId, reference]);

    return rows[0] ?? null;

}


export async function getVerifiedPayments(
    db,
    bookingId
) {

    const { rows } = await db.query(`

        SELECT

            payment_id,

            payment_type,

            amount_paise,

            payment_method,

            paid_at

        FROM public.booking_payments

        WHERE booking_id = $1::UUID

          AND status = 'verified'

        FOR UPDATE

    `, [bookingId]);

    return rows;

}


export async function markExpertArrival(
    db,
    bookingId
) {

    const { rows } = await db.query(`

        UPDATE public.booking_requests

        SET

            expert_arrived_at = clock_timestamp(),

            updated_at = clock_timestamp()

        WHERE booking_id = $1::UUID

          AND status = 'confirmed'

          AND expert_arrived_at IS NULL

          AND (
              starts_at AT TIME ZONE 'Asia/Kolkata'
          )::DATE = (
              clock_timestamp()
              AT TIME ZONE 'Asia/Kolkata'
          )::DATE

          AND ends_at > clock_timestamp()

        RETURNING expert_arrived_at

    `, [bookingId]);

    return rows[0] ?? null;

}


export async function recordBalancePayment(
    db,
    {
        bookingId,
        amountPaise,
        paymentMethod,
        paymentReference,
        idempotencyKey
    }
) {

    const { rows } = await db.query(`

        INSERT INTO public.booking_payments (

            booking_id,

            payment_type,

            amount_paise,

            currency,

            payment_method,

            payment_reference,

            idempotency_key,

            status,

            paid_at,

            verified_at

        )

        VALUES (

            $1::UUID,

            'balance',

            $2,

            'INR',

            $3,

            $4,

            $5::UUID,

            'verified',

            clock_timestamp(),

            clock_timestamp()

        )

        RETURNING

            payment_id,

            amount_paise,

            paid_at

    `, [

        bookingId,

        amountPaise,

        paymentMethod,

        paymentReference,

        idempotencyKey

    ]);

    return rows[0] ?? null;

}


export async function markBalanceReceived(
    db,
    bookingId
) {

    const { rows } = await db.query(`

        UPDATE public.booking_requests

        SET

            balance_received_at = clock_timestamp(),

            updated_at = clock_timestamp()

        WHERE booking_id = $1::UUID

          AND status = 'confirmed'

          AND expert_arrived_at IS NOT NULL

          AND balance_received_at IS NULL

          AND ends_at > clock_timestamp()

        RETURNING balance_received_at

    `, [bookingId]);

    return rows[0] ?? null;

}


export async function startWorkshop(
    db,
    bookingId
) {

    const { rows } = await db.query(`

        UPDATE public.booking_requests

        SET

            status = 'in_progress',

            workshop_started_at = clock_timestamp(),

            updated_at = clock_timestamp()

        WHERE booking_id = $1::UUID

          AND status = 'confirmed'

          AND expert_arrived_at IS NOT NULL

          AND balance_received_at IS NOT NULL

          AND workshop_started_at IS NULL

          AND starts_at <= clock_timestamp()

          AND ends_at > clock_timestamp()

        RETURNING

            booking_id,

            booking_reference,

            status,

            workshop_started_at

    `, [bookingId]);

    return rows[0] ?? null;

}


export async function completeWorkshop(
    db,
    bookingId
) {

    const { rows } = await db.query(`

        UPDATE public.booking_requests

        SET

            status = 'completed',

            completed_at = clock_timestamp(),

            updated_at = clock_timestamp()

        WHERE booking_id = $1::UUID

          AND status = 'in_progress'

          AND workshop_started_at IS NOT NULL

          AND balance_received_at IS NOT NULL

          AND ends_at <= clock_timestamp()

          AND completed_at IS NULL

        RETURNING

            booking_id,

            booking_reference,

            status,

            completed_at

    `, [bookingId]);

    return rows[0] ?? null;

}


export async function createCompletionSettlement(
    db,
    bookingId,
    amountPaise
) {

    const { rows: bookings } = await db.query(`

        SELECT completed_at

        FROM public.booking_requests

        WHERE booking_id = $1::UUID

          AND status = 'completed'

    `, [bookingId]);

    if (!bookings[0]?.completed_at) {

        throw new AppError(
            "Workshop completion could not be verified",
            409
        );

    }

    const dueAt = await getBusinessDeadline(

        db,

        bookings[0].completed_at,

        5

    );

    if (!dueAt) {

        throw new AppError(
            "Settlement deadline calculation failed",
            500
        );

    }

    const { rows } = await db.query(`

        INSERT INTO public.booking_expert_settlements (

            booking_id,
            settlement_type,
            amount_paise,
            status,
            due_at

        )

        VALUES (

            $1::UUID,
            'completed_session',
            $2,
            'pending',
            $3::TIMESTAMPTZ

        )

        RETURNING

            settlement_id,
            amount_paise,
            status,
            due_at

    `, [bookingId, amountPaise, dueAt]);

    return rows[0] ?? null;

}