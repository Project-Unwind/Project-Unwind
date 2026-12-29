export async function listRefunds(
    db,
    { status, limit, offset }
) {

    const { rows } = await db.query(`

        SELECT

            r.refund_id,
            r.amount_paise,
            r.status,
            r.due_at,
            r.refund_reference,
            r.processed_at,
            r.claimed_by,
r.claimed_at,

            b.booking_reference,
            b.organization_name,

            c.cancelled_by_role,
            c.cancelled_at,
            c.refund_percent,
            c.advance_paid_paise,

            p.payment_reference AS original_payment_reference,

            (
                r.status <> 'completed'
                AND r.due_at < clock_timestamp()
            ) AS overdue

        FROM public.booking_refunds r

        JOIN public.booking_cancellations c
            ON c.cancellation_id = r.cancellation_id

        JOIN public.booking_requests b
            ON b.booking_id = c.booking_id

        JOIN public.booking_payments p
            ON p.payment_id = r.payment_id

        WHERE (
            $1::VARCHAR = 'all'
            OR r.status = $1
        )

        ORDER BY

            CASE
                WHEN r.status = 'completed' THEN 1
                ELSE 0
            END,

            r.due_at ASC,

            r.refund_id ASC

        LIMIT $2

        OFFSET $3

    `, [status, limit, offset]);

    return rows;

}


export async function lockRefund(
    db,
    refundId
) {

    const { rows } = await db.query(`

        SELECT

            r.*,

            c.booking_id,
            c.cancelled_at,
            c.refund_amount_paise,

            b.status AS booking_status,

            p.booking_id AS payment_booking_id,
            p.amount_paise AS original_amount_paise,
            p.status AS payment_status,
            p.payment_type,
            p.payment_reference AS original_payment_reference

        FROM public.booking_refunds r

        JOIN public.booking_cancellations c
            ON c.cancellation_id = r.cancellation_id

        JOIN public.booking_requests b
            ON b.booking_id = c.booking_id

        JOIN public.booking_payments p
            ON p.payment_id = r.payment_id

        WHERE r.refund_id = $1::UUID

        FOR UPDATE OF r

    `, [refundId]);

    return rows[0] ?? null;

}


export async function completeRefund(
    db,
    {
        refundId,
        adminId,
        refundReference,
        processedAt
    }
) {

    const { rows } = await db.query(`

        UPDATE public.booking_refunds

        SET

            status = 'completed',

            refund_reference = $3,

            processed_at = $4::TIMESTAMPTZ,

            processed_by = $2::UUID,

            updated_at = clock_timestamp()

        WHERE refund_id = $1::UUID

          AND status = 'processing'

AND claimed_by = $2::UUID

AND claimed_at IS NOT NULL

AND $4::TIMESTAMPTZ >= claimed_at

          AND $4::TIMESTAMPTZ <= clock_timestamp()

        RETURNING

            refund_id,
            amount_paise,
            status,
            refund_reference,
            processed_at,
            processed_by,
            due_at

    `, [

        refundId,

        adminId,

        refundReference,

        processedAt

    ]);

    return rows[0] ?? null;

}


export async function writeRefundAudit(
    db,
    {
        adminId,
        adminSessionId,
        refundId,
        previousStatus,
        refundReference,
        amountPaise,
        processedAt
    }
) {

    await db.query(`

        INSERT INTO public.admin_audit_logs (

            admin_id,
            action,
            target_type,
            target_id,
            old_value,
            new_value,
            metadata

        )

        VALUES (

            $1::UUID,

            'booking_refund_completed',

            'booking_refund',

            $2::UUID,

            $3::JSONB,

            $4::JSONB,

            $5::JSONB

        )

    `, [

        adminId,

        refundId,

        JSON.stringify({
            status: previousStatus
        }),

        JSON.stringify({

            status: "completed",

            refundReference,

            amountPaise,

            processedAt

        }),

        JSON.stringify({
            adminSessionId
        })

    ]);

}

export async function claimRefund(
    db,
    { refundId, adminId }
) {

    const { rows } = await db.query(`

        UPDATE public.booking_refunds

        SET

            status = 'processing',

            claimed_by = $2::UUID,

            claimed_at = clock_timestamp(),

            updated_at = clock_timestamp()

        WHERE refund_id = $1::UUID

          AND status = 'pending'

          AND claimed_by IS NULL

          AND claimed_at IS NULL

        RETURNING *

    `, [refundId, adminId]);

    return rows[0] ?? null;

}


export async function writeRefundClaimAudit(
    db,
    {
        adminId,
        adminSessionId,
        refundId
    }
) {

    await db.query(`

        INSERT INTO public.admin_audit_logs (

            admin_id,
            action,
            target_type,
            target_id,
            old_value,
            new_value,
            metadata

        )

        VALUES (

            $1::UUID,

            'booking_refund_claimed',

            'booking_refund',

            $2::UUID,

            '{"status":"pending"}'::JSONB,

            '{"status":"processing"}'::JSONB,

            $3::JSONB

        )

    `, [

        adminId,

        refundId,

        JSON.stringify({
            adminSessionId
        })

    ]);

}