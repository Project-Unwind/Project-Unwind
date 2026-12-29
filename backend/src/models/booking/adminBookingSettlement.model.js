export async function listSettlements(
    db,
    { status, limit, offset }
) {

    const { rows } = await db.query(`

        SELECT

            s.*,

            b.booking_reference,

            b.organization_name,

            b.expert_id,

            b.final_price_paise,

            (
                s.status NOT IN ('paid', 'cancelled')

                AND s.due_at < clock_timestamp()

            ) AS overdue

        FROM public.booking_expert_settlements s

        JOIN public.booking_requests b
            ON b.booking_id = s.booking_id

        WHERE (
            $1::VARCHAR = 'all'
            OR s.status = $1
        )

        ORDER BY

            CASE
                WHEN s.status IN ('paid', 'cancelled')
                THEN 1
                ELSE 0
            END,

            s.due_at ASC NULLS LAST,

            s.settlement_id ASC

        LIMIT $2 OFFSET $3

    `, [status, limit, offset]);

    return rows;

}


export async function lockSettlement(
    db,
    settlementId
) {

    const { rows } = await db.query(`

        SELECT

            s.*,

            b.status AS booking_status,

            b.final_price_paise,

            b.advance_percent,

            b.expert_arrived_at,

            b.balance_received_at,

            b.workshop_started_at,

            b.completed_at,

            b.cancelled_at,

            c.expert_share_paise,

            c.retained_amount_paise,

            c.refund_amount_paise,

            c.advance_paid_paise,

            c.cancelled_by_role

        FROM public.booking_expert_settlements s

        JOIN public.booking_requests b
            ON b.booking_id = s.booking_id

        LEFT JOIN public.booking_cancellations c
            ON c.booking_id = b.booking_id

        WHERE s.settlement_id = $1::UUID

        FOR UPDATE OF s

    `, [settlementId]);

    return rows[0] ?? null;

}


export async function getVerifiedPayments(
    db,
    bookingId
) {

    const { rows } = await db.query(`

        SELECT

            payment_type,

            amount_paise,

            payment_reference

        FROM public.booking_payments

        WHERE booking_id = $1::UUID

          AND status = 'verified'

    `, [bookingId]);

    return rows;

}


export async function transitionSettlement(
    db,
    {
        settlementId,
        adminId,
        previousStatus,
        nextStatus
    }
) {

    const { rows } = await db.query(`

        UPDATE public.booking_expert_settlements

        SET

            status = $4,

            approved_by = CASE

                WHEN $4 = 'approved'
                THEN $2::UUID

                ELSE approved_by

            END,

            approved_at = CASE

                WHEN $4 = 'approved'
                THEN clock_timestamp()

                ELSE approved_at

            END,

            updated_at = clock_timestamp()

        WHERE settlement_id = $1::UUID

          AND status = $3

          AND (

              $4 = 'approved'

              OR approved_by = $2::UUID

          )

        RETURNING *

    `, [

        settlementId,

        adminId,

        previousStatus,

        nextStatus

    ]);

    return rows[0] ?? null;

}


export async function markSettlementPaid(
    db,
    {
        settlementId,
        adminId,
        settlementReference,
        paidAt
    }
) {

    const { rows } = await db.query(`

        UPDATE public.booking_expert_settlements

        SET

            status = 'paid',

            settlement_reference = $3,

            paid_at = $4::TIMESTAMPTZ,

            updated_at = clock_timestamp()

        WHERE settlement_id = $1::UUID

          AND status = 'processing'

          AND approved_by = $2::UUID

          AND $4::TIMESTAMPTZ >= approved_at

          AND $4::TIMESTAMPTZ >= updated_at

          AND $4::TIMESTAMPTZ <= clock_timestamp()

        RETURNING *

    `, [

        settlementId,

        adminId,

        settlementReference,

        paidAt

    ]);

    return rows[0] ?? null;

}


export async function writeSettlementAudit(
    db,
    {
        adminId,
        adminSessionId,
        settlementId,
        action,
        previousStatus,
        newValue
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

            $2,

            'booking_settlement',

            $3::UUID,

            $4::JSONB,

            $5::JSONB,

            $6::JSONB

        )

    `, [

        adminId,

        action,

        settlementId,

        JSON.stringify({
            status: previousStatus
        }),

        JSON.stringify(newValue),

        JSON.stringify({
            adminSessionId
        })

    ]);

}