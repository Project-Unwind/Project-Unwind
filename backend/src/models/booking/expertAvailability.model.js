import {
    BLOCKING_BOOKING_STATUSES
} from "../../config/booking/workshop.config.js";


// ============================================
// LIST UNAVAILABILITY
// ============================================

export async function listUnavailability(
    db,
    expertId
) {

    const { rows } = await db.query(`
        SELECT

            unavailability_id,

            TO_CHAR(
                starts_at AT TIME ZONE 'Asia/Kolkata',
                'YYYY-MM-DD'
            ) AS start_date,

            TO_CHAR(
                (
                    ends_at AT TIME ZONE 'Asia/Kolkata'
                ) - INTERVAL '1 microsecond',
                'YYYY-MM-DD'
            ) AS end_date,

            reason_code,
            created_at

        FROM public.booking_expert_unavailability

        WHERE expert_id = $1

          AND ends_at > clock_timestamp()

        ORDER BY starts_at
    `, [expertId]);

    return rows;

}


// ============================================
// CHECK DATE RANGE
// ============================================

export async function inspectUnavailabilityRange(
    db,
    expertId,
    startDate,
    endDate
) {

    const { rows } = await db.query(`
        WITH requested_range AS (

            SELECT

                (
                    $2::DATE::TIMESTAMP
                    AT TIME ZONE 'Asia/Kolkata'
                ) AS starts_at,

                (
                    ($3::DATE + 1)::TIMESTAMP
                    AT TIME ZONE 'Asia/Kolkata'
                ) AS ends_at

        )

        SELECT

            (
                $2::DATE >=
                (
                    clock_timestamp()
                    AT TIME ZONE 'Asia/Kolkata'
                )::DATE

                AND $3::DATE >= $2::DATE

                AND $3::DATE <=
                (
                    clock_timestamp()
                    AT TIME ZONE 'Asia/Kolkata'
                )::DATE + 365

            ) AS valid_range,

            EXISTS (

                SELECT 1

                FROM public.booking_requests b

                CROSS JOIN requested_range r

                WHERE b.expert_id = $1

                  AND b.status = ANY($4::VARCHAR[])

                  AND b.starts_at < r.ends_at

                  AND b.ends_at > r.starts_at

            ) AS booking_conflict,

            EXISTS (

                SELECT 1

                FROM public.booking_expert_unavailability u

                CROSS JOIN requested_range r

                WHERE u.expert_id = $1

                  AND u.starts_at < r.ends_at

                  AND u.ends_at > r.starts_at

            ) AS overlapping_block
    `, [
        expertId,
        startDate,
        endDate,
        BLOCKING_BOOKING_STATUSES
    ]);

    return rows[0];

}


// ============================================
// CREATE FULL-DAY BLOCK
// ============================================

export async function insertUnavailability(
    db,
    expertId,
    {
        startDate,
        endDate,
        reasonCode
    }
) {

    const { rows } = await db.query(`
        INSERT INTO public.booking_expert_unavailability (

            expert_id,
            starts_at,
            ends_at,
            reason_code

        )

        VALUES (

            $1,

            (
                $2::DATE::TIMESTAMP
                AT TIME ZONE 'Asia/Kolkata'
            ),

            (
                ($3::DATE + 1)::TIMESTAMP
                AT TIME ZONE 'Asia/Kolkata'
            ),

            $4

        )

        RETURNING unavailability_id
    `, [
        expertId,
        startDate,
        endDate,
        reasonCode ?? null
    ]);

    return rows[0];

}


// ============================================
// REMOVE OWN UNAVAILABILITY
// ============================================

export async function deleteUnavailability(
    db,
    expertId,
    unavailabilityId
) {

    const { rows } = await db.query(`
        DELETE FROM public.booking_expert_unavailability

        WHERE expert_id = $1

          AND unavailability_id = $2

          AND ends_at > clock_timestamp()

        RETURNING unavailability_id
    `, [
        expertId,
        unavailabilityId
    ]);

    return rows[0] ?? null;

}


// ============================================
// CHECK EXISTING PROPOSED SCHEDULES
// ============================================

export async function getProposedSlotAvailability(
    db,
    expertId,
    bookingId
) {

    const { rows } = await db.query(`
        WITH proposed_slots AS (

            SELECT
                0 AS preference_order,
                starts_at,
                ends_at

            FROM public.booking_requests

            WHERE booking_id = $2
              AND expert_id = $1

            UNION ALL

            SELECT
                a.preference_order::INTEGER,
                a.starts_at,
                a.ends_at

            FROM public.booking_request_alternatives a

            JOIN public.booking_requests b
                ON b.booking_id = a.booking_id

            WHERE a.booking_id = $2
              AND b.expert_id = $1

        ), local_slots AS (

            SELECT
                *,
                starts_at AT TIME ZONE
                    'Asia/Kolkata' AS local_start,

                ends_at AT TIME ZONE
                    'Asia/Kolkata' AS local_end

            FROM proposed_slots

        )

        SELECT

            s.preference_order,
            s.starts_at,
            s.ends_at,

            (

                s.starts_at > clock_timestamp()

                AND EXTRACT(
                    ISODOW FROM s.local_start
                ) BETWEEN 1 AND 5

                AND s.local_start::DATE =
                    s.local_end::DATE

                AND s.local_start::TIME >= TIME '11:00'

                AND s.local_end::TIME <= TIME '17:00'

                AND (
                    NOT EXISTS (

                        SELECT 1

                        FROM public.booking_expert_availability a

                        WHERE a.expert_id = $1

                    )

                    OR EXISTS (

                        SELECT 1

                        FROM public.booking_expert_availability a

                        WHERE a.expert_id = $1

                          AND a.is_active = TRUE

                          AND a.timezone = 'Asia/Kolkata'

                          AND a.day_of_week = EXTRACT(
                              DOW FROM s.local_start
                          )

                          AND a.start_time <=
                              s.local_start::TIME

                          AND a.end_time >=
                              s.local_end::TIME

                    )
                )

                AND NOT EXISTS (

                    SELECT 1

                    FROM public.booking_expert_unavailability u

                    WHERE u.expert_id = $1

                      AND u.starts_at < s.ends_at

                      AND u.ends_at > s.starts_at

                )

                AND NOT EXISTS (

                    SELECT 1

                    FROM public.booking_requests b

                    WHERE b.expert_id = $1

                      AND b.booking_id <> $2

                      AND b.status = ANY($3::VARCHAR[])

                      AND b.starts_at < (
                          (s.local_start::DATE + 1)::TIMESTAMP
                          AT TIME ZONE 'Asia/Kolkata'
                      )

                      AND b.ends_at > (
                          s.local_start::DATE::TIMESTAMP
                          AT TIME ZONE 'Asia/Kolkata'
                      )

                )

            ) AS available

        FROM local_slots s

        ORDER BY s.preference_order
    `, [
        expertId,
        bookingId,
        BLOCKING_BOOKING_STATUSES
    ]);

    return rows;

}