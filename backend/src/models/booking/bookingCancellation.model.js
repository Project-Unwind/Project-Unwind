export async function lockCancellationBooking(
    db,
    reference,
    actorRole,
    actorId
) {

    const { rows } = await db.query(`

        SELECT

            b.*,

            clock_timestamp() AS database_now

        FROM public.booking_requests b

        WHERE b.booking_reference = $1

          AND (

              (
                  $2::VARCHAR = 'client'

                  AND b.client_user_id = $3::UUID
              )

              OR

              (
                  $2::VARCHAR = 'expert'

                  AND b.expert_id = $3::UUID
              )

          )

        FOR UPDATE OF b

    `, [

        reference,

        actorRole,

        actorId

    ]);

    return rows[0] ?? null;

}


export async function lockCancellationPayments(
    db,
    bookingId
) {

    const { rows } = await db.query(`

        SELECT

            payment_id,

            payment_type,

            amount_paise,

            status

        FROM public.booking_payments

        WHERE booking_id = $1::UUID

        ORDER BY payment_id

        FOR UPDATE

    `, [bookingId]);

    return rows;

}


export async function findExistingCancellation(
    db,
    bookingId
) {

    const { rows } = await db.query(`

        SELECT *

        FROM public.booking_cancellations

        WHERE booking_id = $1::UUID

    `, [bookingId]);

    return rows[0] ?? null;

}


export async function insertCancellation(
    db,
    input
) {

    const { rows } = await db.query(`

        INSERT INTO public.booking_cancellations (

            booking_id,

            cancelled_by_user_id,

            cancelled_by_role,

            reason_code,

            policy_version,

            days_before_session,

            advance_paid_paise,

            refund_percent,

            refund_amount_paise,

            retained_amount_paise,

            expert_share_paise,

            unwind_share_paise,

            cancelled_at

        )

        VALUES (

            $1::UUID,

            $2::UUID,

            $3,

            $4,

            $5,

            $6,

            $7,

            $8,

            $9,

            $10,

            $11,

            $12,

            $13::TIMESTAMPTZ

        )

        RETURNING *

    `, [

        input.bookingId,

        input.actorUserId,

        input.actorRole,

        input.reasonCode,

        input.policyVersion,

        input.daysBeforeSession,

        input.advancePaidPaise,

        input.refundPercent,

        input.refundAmountPaise,

        input.retainedAmountPaise,

        input.expertSharePaise,

        input.unwindSharePaise,

        input.cancelledAt

    ]);

    return rows[0] ?? null;

}


export async function markBookingCancelled(
    db,
    bookingId,
    previousStatus,
    cancelledAt
) {

    const { rows } = await db.query(`

        UPDATE public.booking_requests

        SET

            status = 'cancelled',

            cancelled_at = $3::TIMESTAMPTZ,

            updated_at = clock_timestamp()

        WHERE booking_id = $1::UUID

          AND status = $2

          AND status IN (

              'under_review',

              'negotiating',

              'awaiting_confirmation',

              'awaiting_payment',

              'confirmed'

          )

          AND payment_review_started_at IS NULL

          AND balance_received_at IS NULL

          AND workshop_started_at IS NULL

        RETURNING

            booking_id,

            booking_reference,

            status,

            cancelled_at

    `, [

        bookingId,

        previousStatus,

        cancelledAt

    ]);

    return rows[0] ?? null;

}


export async function createRefundObligation(
    db,
    {
        cancellationId,
        paymentId,
        amountPaise,
        dueAt
    }
) {

    const { rows } = await db.query(`

        INSERT INTO public.booking_refunds (

            cancellation_id,

            payment_id,

            amount_paise,

            status,

            due_at

        )

        VALUES (

            $1::UUID,

            $2::UUID,

            $3,

            'pending',

            $4::TIMESTAMPTZ

        )

        RETURNING

            refund_id,

            amount_paise,

            status,

            due_at

    `, [

        cancellationId,

        paymentId,

        amountPaise,

        dueAt

    ]);

    return rows[0] ?? null;

}


export async function createCancellationSettlement(
    db,
    {
        bookingId,
        amountPaise,
        dueAt
    }
) {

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

            'cancellation_charge',

            $2,

            'pending',

            $3::TIMESTAMPTZ

        )

        RETURNING

            settlement_id,

            amount_paise,

            status,

            due_at

    `, [

        bookingId,

        amountPaise,

        dueAt

    ]);

    return rows[0] ?? null;

}


export async function getBusinessDeadline(
    db,
    fromDate,
    businessDays = 5
) {

    const { rows } = await db.query(`

        SELECT

            (
                (
                    business_date + INTERVAL '1 day'
                ) AT TIME ZONE 'Asia/Kolkata'
            ) - INTERVAL '1 millisecond' AS due_at

        FROM generate_series(

            (
                (
                    $1::TIMESTAMPTZ
                    AT TIME ZONE 'Asia/Kolkata'
                )::DATE + 1
            )::TIMESTAMP,

            (
                (
                    $1::TIMESTAMPTZ
                    AT TIME ZONE 'Asia/Kolkata'
                )::DATE + 30
            )::TIMESTAMP,

            INTERVAL '1 day'

        ) AS dates(business_date)

        WHERE EXTRACT(
            ISODOW FROM business_date
        ) BETWEEN 1 AND 5

        ORDER BY business_date

        OFFSET ($2::INTEGER - 1)

        LIMIT 1

    `, [

        fromDate,

        businessDays

    ]);

    return rows[0]?.due_at ?? null;

}