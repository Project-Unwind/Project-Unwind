export async function createReceiptSnapshot(
    db,
    paymentId,
    policyVersion
) {

    const { rows } = await db.query(`

        UPDATE public.booking_payments p

        SET receipt_snapshot = jsonb_build_object(

            'payment_status', p.status,

            'receipt_reference', p.receipt_reference,

            'receipt_issued_at', p.receipt_issued_at,

            'booking_reference', b.booking_reference,

            'organization_name', b.organization_name,

            'workshop_topic', b.workshop_topic,

            'expert_name', e.display_name,

            'venue_name', b.venue_name,

            'starts_at', b.starts_at,

            'ends_at', b.ends_at,

            'final_price_paise', b.final_price_paise,

            'amount_paise', p.amount_paise,

            'payment_reference', p.payment_reference,

            'paid_at', p.paid_at,

            'verified_at', p.verified_at,

            'policy_version', $2::VARCHAR

        )

        FROM public.booking_requests b

        LEFT JOIN public.booking_public_expert_profiles e
            ON e.expert_id = b.expert_id

        WHERE p.payment_id = $1::UUID

          AND p.booking_id = b.booking_id

          AND p.payment_type = 'advance'

          AND p.status = 'verified'

          AND p.receipt_reference IS NOT NULL

          AND p.receipt_snapshot IS NULL

        RETURNING p.receipt_snapshot

    `, [paymentId, policyVersion]);

    return rows[0]?.receipt_snapshot ?? null;

}


export async function findClientReceipt(
    db,
    userId,
    reference
) {

    const { rows } = await db.query(`

        SELECT

            p.receipt_reference,

            p.receipt_snapshot

        FROM public.booking_payments p

        INNER JOIN public.booking_requests b
            ON b.booking_id = p.booking_id

        INNER JOIN public.users u
            ON u.user_id = b.client_user_id

        WHERE b.client_user_id = $1::UUID

          AND b.booking_reference = $2

          AND u.account_status = 'active'

          AND u.email_verified = TRUE

          AND u.role IN ('user', 'admin')

          AND p.payment_type = 'advance'

          AND p.status = 'verified'

          AND p.receipt_reference IS NOT NULL

          AND p.receipt_snapshot IS NOT NULL

        LIMIT 1

    `, [userId, reference]);

    return rows[0] ?? null;

}