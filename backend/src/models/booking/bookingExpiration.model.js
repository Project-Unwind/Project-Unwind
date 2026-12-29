import pool from "../../config/database.js";


export async function expireDueBookingRequests(
    db = pool
) {

    const result = await db.query(`

        WITH candidates AS (

            SELECT
                booking_id,
                status AS previous_status

            FROM public.booking_requests

            WHERE status IN (
                'requested',
                'under_review',
                'negotiating',
                'awaiting_confirmation',
                'awaiting_payment'
            )

            AND payment_review_started_at IS NULL

            AND (

                expires_at <= clock_timestamp()

                OR (

                    status IN (
                        'awaiting_confirmation',
                        'awaiting_payment'
                    )

                    AND payment_deadline_at IS NOT NULL

                    AND payment_deadline_at
                        <= clock_timestamp()

                )

            )

            ORDER BY expires_at, booking_id

            LIMIT 100

            FOR UPDATE SKIP LOCKED

        ), expired AS (

            UPDATE public.booking_requests b

            SET
                status = 'expired',
                updated_at = clock_timestamp()

            FROM candidates c

            WHERE b.booking_id = c.booking_id

            AND b.payment_review_started_at IS NULL

            RETURNING
                b.booking_id,
                c.previous_status

        )

        INSERT INTO public.booking_status_events (

            booking_id,
            actor_type,
            previous_status,
            next_status,
            reason

        )

        SELECT

            booking_id,
            'system',
            previous_status,
            'expired',

            CASE

                WHEN previous_status IN (
                    'awaiting_confirmation',
                    'awaiting_payment'
                )

                THEN
                    'Booking confirmation or payment deadline passed'

                ELSE
                    'Latest proposed workshop start time passed'

            END

        FROM expired

    `);

    return result.rowCount;

}