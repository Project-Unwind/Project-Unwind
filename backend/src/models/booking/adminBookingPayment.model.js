export async function listSubmittedPayments(
    db,
    { limit = 20, offset = 0 } = {}
) {

    const { rows } = await db.query(`

        SELECT

            p.payment_id,
            p.amount_paise,
            p.currency,
            p.payment_reference,
            p.submitted_at,
            p.status AS payment_status,

            b.booking_reference,
            b.organization_name,
            b.organization_type,
            b.workshop_topic,
            b.final_price_paise,
            b.starts_at,
            b.ends_at,
            b.payment_deadline_at,
            b.status AS booking_status,

            (
                b.starts_at <= clock_timestamp()
            ) AS workshop_start_passed

        FROM public.booking_payments p

        INNER JOIN public.booking_requests b
            ON b.booking_id = p.booking_id

        WHERE p.payment_type = 'advance'

          AND p.status = 'submitted'

        ORDER BY p.submitted_at ASC, p.payment_id ASC

        LIMIT $1::INTEGER

        OFFSET $2::INTEGER

    `, [limit, offset]);

    return rows;

}


export async function lockPaymentForReview(
    db,
    paymentId
) {

    // Lock the booking before the payment to maintain
    // the same lock order as client payment submission.

    const bookingResult = await db.query(`

        SELECT

            b.booking_id,
            b.booking_reference,
            b.status,
            b.client_user_id,
            b.final_price_paise,
            b.advance_percent,
            b.starts_at,
            b.payment_deadline_at,
            b.payment_review_started_at,
            b.expires_at

        FROM public.booking_requests b

        INNER JOIN public.booking_payments p
            ON p.booking_id = b.booking_id

        WHERE p.payment_id = $1::UUID

          AND p.payment_type = 'advance'

        FOR UPDATE OF b

    `, [paymentId]);

    const booking = bookingResult.rows[0];

    if (!booking) return null;

    const paymentResult = await db.query(`

        SELECT *

        FROM public.booking_payments

        WHERE payment_id = $1::UUID

          AND booking_id = $2::UUID

          AND payment_type = 'advance'

        FOR UPDATE

    `, [paymentId, booking.booking_id]);

    const payment = paymentResult.rows[0];

    if (!payment) return null;

    return { booking, payment };

}


export async function findVerifiedReference(
    db,
    paymentReference,
    paymentId
) {

    const { rows } = await db.query(`

        SELECT payment_id

        FROM public.booking_payments

        WHERE status = 'verified'

          AND upper(trim(payment_reference))
              = upper(trim($1::VARCHAR))

          AND payment_id <> $2::UUID

        LIMIT 1

    `, [paymentReference, paymentId]);

    return rows[0] ?? null;

}


export async function verifyAdvancePayment(
    db,
    {
        paymentId,
        adminId,
        paidAt,
        receiptReference
    }
) {

    const { rows } = await db.query(`

        UPDATE public.booking_payments

        SET

            status = 'verified',

            paid_at = $3::TIMESTAMPTZ,

            verified_at = clock_timestamp(),

            verified_by = $2::UUID,

            receipt_reference = $4::VARCHAR,

            receipt_issued_at = clock_timestamp(),

            updated_at = clock_timestamp()

        WHERE payment_id = $1::UUID

          AND payment_type = 'advance'

          AND status = 'submitted'

          AND $3::TIMESTAMPTZ <= clock_timestamp()

        RETURNING

            payment_id,
            booking_id,
            amount_paise,
            status,
            verified_at,
            receipt_reference,
            receipt_issued_at

    `, [
        paymentId,
        adminId,
        paidAt,
        receiptReference
    ]);

    return rows[0] ?? null;

}


export async function confirmPaidBooking(
    db,
    bookingId
) {

    const { rows } = await db.query(`

        UPDATE public.booking_requests b

        SET

            status = 'confirmed',

            confirmed_at = clock_timestamp(),

            payment_review_started_at = NULL,

            updated_at = clock_timestamp()

        WHERE b.booking_id = $1::UUID

          AND b.status = 'awaiting_payment'

          AND b.payment_review_started_at IS NOT NULL

          AND b.starts_at > clock_timestamp()

          AND EXISTS (

              SELECT 1

              FROM public.booking_payments p

              WHERE p.booking_id = b.booking_id

                AND p.payment_type = 'advance'

                AND p.status = 'verified'

                AND p.amount_paise = ROUND(
                    b.final_price_paise::NUMERIC
                    * b.advance_percent / 100
                )

          )

        RETURNING

            b.booking_id,
            b.booking_reference,
            b.status,
            b.confirmed_at

    `, [bookingId]);

    return rows[0] ?? null;

}


export async function rejectAdvancePayment(
    db,
    {
        paymentId,
        adminId,
        reason
    }
) {

    const { rows } = await db.query(`

        UPDATE public.booking_payments

        SET

            status = 'rejected',

            rejected_at = clock_timestamp(),

            rejected_by = $2::UUID,

            rejection_reason = $3::VARCHAR,

            updated_at = clock_timestamp()

        WHERE payment_id = $1::UUID

          AND payment_type = 'advance'

          AND status = 'submitted'

        RETURNING

            payment_id,
            booking_id,
            status,
            rejected_at,
            rejection_reason

    `, [paymentId, adminId, reason]);

    return rows[0] ?? null;

}


export async function releasePaymentReview(
    db,
    bookingId
) {

    const { rows } = await db.query(`

        UPDATE public.booking_requests

        SET

            payment_review_started_at = NULL,

            status = CASE

                WHEN payment_deadline_at
                    <= clock_timestamp()

                  OR expires_at
                    <= clock_timestamp()

                  OR starts_at
                    <= clock_timestamp()

                THEN 'expired'

                ELSE 'awaiting_payment'

            END,

            updated_at = clock_timestamp()

        WHERE booking_id = $1::UUID

          AND status = 'awaiting_payment'

          AND payment_review_started_at IS NOT NULL

        RETURNING

            booking_id,
            booking_reference,
            status,
            updated_at

    `, [bookingId]);

    return rows[0] ?? null;

}


export async function insertPaymentStatusEvent(
    db,
    {
        bookingId,
        adminId,
        previousStatus,
        nextStatus,
        reason
    }
) {

    await db.query(`

        INSERT INTO public.booking_status_events (

            booking_id,
            actor_user_id,
            actor_type,
            previous_status,
            next_status,
            reason

        )

        VALUES (

            $1::UUID,
            $2::UUID,
            'admin',
            $3::VARCHAR,
            $4::VARCHAR,
            $5::VARCHAR

        )

    `, [
        bookingId,
        adminId,
        previousStatus,
        nextStatus,
        reason
    ]);

}

export async function findPaymentProof(
    db,
    paymentId
) {

    const { rows } = await db.query(`

        SELECT

            payment_id,

            booking_id,

            status,

            proof_public_id,

            proof_asset_id,

            proof_format,

            proof_size_bytes,

            proof_sha256

        FROM public.booking_payments

        WHERE payment_id = $1::UUID

          AND payment_type = 'advance'

          AND status IN (
              'submitted',
              'verified',
              'rejected'
          )

          AND proof_public_id IS NOT NULL

    `, [paymentId]);

    return rows[0] ?? null;

}