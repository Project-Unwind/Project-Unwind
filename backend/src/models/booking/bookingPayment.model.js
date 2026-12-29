export async function lockPaymentBooking(
    db,
    userId,
    reference
) {

    const { rows } = await db.query(`

        SELECT
            booking_id,
            booking_reference,
            client_user_id,
            status,
            final_price_paise,
            advance_percent,
            payment_deadline_at,
            payment_review_started_at,
            starts_at,
            expires_at

        FROM public.booking_requests

        WHERE client_user_id = $1::UUID

          AND booking_reference = $2::VARCHAR

        FOR UPDATE

    `, [userId, reference]);

    return rows[0] ?? null;

}


export async function getAcceptedPolicyCount(
    db,
    bookingId,
    userId,
    policyVersion,
    policyKeys
) {

    const { rows } = await db.query(`

        SELECT COUNT(DISTINCT policy_key)::INTEGER
            AS accepted_count

        FROM public.booking_policy_acceptances

        WHERE booking_id = $1::UUID

          AND user_id = $2::UUID

          AND policy_version = $3::VARCHAR

          AND policy_key = ANY($4::VARCHAR[])

    `, [
        bookingId,
        userId,
        policyVersion,
        policyKeys
    ]);

    return rows[0].accepted_count;

}


export async function findActiveAdvance(
    db,
    bookingId
) {

    const { rows } = await db.query(`

        SELECT
            payment_id,
            status,
            amount_paise,
            submitted_at

        FROM public.booking_payments

        WHERE booking_id = $1::UUID

          AND payment_type = 'advance'

          AND status IN (
              'pending',
              'submitted',
              'verified'
          )

        LIMIT 1

    `, [bookingId]);

    return rows[0] ?? null;

}


export async function findPaymentReplay(
    db,
    idempotencyKey
) {

    const { rows } = await db.query(`

        SELECT
            payment_id,
            booking_id,
            payment_reference,
            proof_sha256,
            status,
            amount_paise,
            submitted_at

        FROM public.booking_payments

        WHERE idempotency_key = $1::UUID

    `, [idempotencyKey]);

    return rows[0] ?? null;

}


export async function reservePaymentReview(
    db,
    bookingId
) {

    const { rows } = await db.query(`

        WITH submission_time AS (
            SELECT clock_timestamp() AS submitted_at
        )

        UPDATE public.booking_requests b

        SET
            payment_review_started_at = t.submitted_at,
            updated_at = t.submitted_at

        FROM submission_time t

        WHERE b.booking_id = $1::UUID

          AND b.status = 'awaiting_payment'

          AND b.payment_review_started_at IS NULL

          AND b.payment_deadline_at > t.submitted_at

          AND b.starts_at > t.submitted_at

          AND b.expires_at > t.submitted_at

        RETURNING
            b.payment_review_started_at

    `, [bookingId]);

    return rows[0] ?? null;

}


export async function insertAdvancePayment(
    db,
    input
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
            due_at,
            proof_public_id,
            proof_asset_id,
            proof_format,
            proof_size_bytes,
            proof_sha256,
            submitted_at

        )

        VALUES (

            $1::UUID,
            'advance',
            $2::BIGINT,
            'INR',
            'upi',
            $3::VARCHAR,
            $4::UUID,
            'submitted',
            $5::TIMESTAMPTZ,
            $6::VARCHAR,
            $7::VARCHAR,
            $8::VARCHAR,
            $9::INTEGER,
            $10::VARCHAR,
            $11::TIMESTAMPTZ

        )

        RETURNING

            payment_id,
            amount_paise,
            status,
            submitted_at

    `, [

        input.bookingId,
        input.amountPaise,
        input.paymentReference,
        input.idempotencyKey,
        input.dueAt,
        input.proof.publicId,
        input.proof.assetId,
        input.proof.format,
        input.proof.sizeBytes,
        input.proof.sha256,
        input.submittedAt

    ]);

    return rows[0];

}


export async function getClientPaymentStatus(
    db,
    userId,
    reference
) {

    const { rows } = await db.query(`

        SELECT

            b.booking_reference,
            b.status AS booking_status,
            b.final_price_paise,
            b.advance_percent,
            b.payment_deadline_at,
            b.payment_review_started_at,

            p.payment_id,
            p.status AS payment_status,
            p.amount_paise,
            p.payment_reference,
            p.submitted_at,
            p.verified_at,
            p.rejected_at,
            p.rejection_reason,
            p.receipt_reference

        FROM public.booking_requests b

        LEFT JOIN LATERAL (

            SELECT *

            FROM public.booking_payments

            WHERE booking_id = b.booking_id

              AND payment_type = 'advance'

            ORDER BY

                CASE
                    WHEN status = 'verified' THEN 0
                    WHEN status = 'submitted' THEN 1
                    WHEN status = 'pending' THEN 2
                    ELSE 3
                END,

                created_at DESC,
                payment_id DESC

            LIMIT 1

        ) p ON TRUE

        WHERE b.client_user_id = $1::UUID

          AND b.booking_reference = $2::VARCHAR

    `, [userId, reference]);

    return rows[0] ?? null;

}