import pool from "../../config/database.js";

import {
    WORKSHOP_CONFIG,
    BLOCKING_BOOKING_STATUSES
} from "../../config/booking/workshop.config.js";


export async function getPublicExpertAvailability(
    expertId,
    db = pool
) {

    const { rows } = await db.query(
        `
        WITH eligible_expert AS (

            SELECT expert_id

            FROM public.booking_public_expert_profiles

            WHERE expert_id = $1

        ),

        calendar AS (

            SELECT
                e.expert_id,

                (
                    (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE
                    + day_offset
                ) AS available_date

            FROM eligible_expert e

            CROSS JOIN generate_series(0, $2::INTEGER) AS offsets(day_offset)

        ),

        working_days AS (

            SELECT *

            FROM calendar

            WHERE EXTRACT(
                ISODOW FROM available_date
            ) BETWEEN 1 AND 5

        ),

        working_windows AS (

            SELECT
                d.expert_id,
                d.available_date,

                GREATEST(
                    a.start_time,
                    TIME '11:00'
                ) AS start_time,

                LEAST(
                    a.end_time,
                    TIME '17:00'
                ) AS end_time

            FROM working_days d

            JOIN public.booking_expert_availability a

                ON a.expert_id = d.expert_id

                AND a.day_of_week = EXTRACT(
                    DOW FROM d.available_date
                )

                AND a.is_active = TRUE

AND a.timezone = 'Asia/Kolkata'

            UNION ALL

            SELECT
                d.expert_id,
                d.available_date,
                TIME '11:00',
                TIME '17:00'

            FROM working_days d

            WHERE NOT EXISTS (

                SELECT 1

                FROM public.booking_expert_availability a

                WHERE a.expert_id = d.expert_id

            )

        ),

        candidate_slots AS (

            SELECT
                w.expert_id,
                w.available_date,
                duration.minutes,

                slot.starts_at,

                slot.starts_at +
                    make_interval(
                        mins => duration.minutes
                    ) AS ends_at

            FROM working_windows w

            CROSS JOIN unnest(
                $3::INTEGER[]
            ) AS duration(minutes)

            CROSS JOIN LATERAL generate_series(

                (
                    w.available_date + w.start_time
                ) AT TIME ZONE 'Asia/Kolkata',

                (
                    (
                        w.available_date + w.end_time
                    ) AT TIME ZONE 'Asia/Kolkata'
                ) - make_interval(
                    mins => duration.minutes
                ),

                INTERVAL '30 minutes'

            ) AS slot(starts_at)

        ),

        valid_slots AS (

            SELECT DISTINCT
                s.available_date,
                s.minutes,
                s.starts_at,
                s.ends_at

            FROM candidate_slots s

            WHERE s.starts_at >= statement_timestamp()
    + make_interval(hours => $5::INTEGER)

AND s.starts_at <= statement_timestamp()
    + make_interval(hours => $2::INTEGER * 24)

AND date_trunc('minute', s.starts_at) = s.starts_at

            AND NOT EXISTS (

                SELECT 1

                FROM public.booking_expert_unavailability u

                WHERE u.expert_id = s.expert_id

                AND u.starts_at < s.ends_at

                AND u.ends_at > s.starts_at

            )

            AND NOT EXISTS (

                SELECT 1

                FROM public.booking_requests b

                WHERE b.expert_id = s.expert_id

                AND b.status = ANY($4::TEXT[])

                AND b.starts_at < (
                    (s.available_date + 1)::TIMESTAMP
                    AT TIME ZONE 'Asia/Kolkata'
                )

                AND b.ends_at > (
                    s.available_date::TIMESTAMP
                    AT TIME ZONE 'Asia/Kolkata'
                )

            )

        )

        SELECT

            EXISTS (
                SELECT 1 FROM eligible_expert
            ) AS expert_exists,

            COALESCE(

                (
                    SELECT jsonb_agg(

                        jsonb_build_object(
                            'date', available_date,
                            'duration', minutes,
                            'startTime', TO_CHAR(
                                starts_at AT TIME ZONE
                                    'Asia/Kolkata',
                                'HH24:MI'
                            ),
                            'endTime', TO_CHAR(
                                ends_at AT TIME ZONE
                                    'Asia/Kolkata',
                                'HH24:MI'
                            )
                        )

                        ORDER BY
                            available_date,
                            starts_at,
                            minutes

                    )

                    FROM valid_slots
                ),

                '[]'::jsonb

            ) AS slots
        `,
      [
    expertId,
    WORKSHOP_CONFIG.availabilityWindowDays,
    WORKSHOP_CONFIG.durations,
    BLOCKING_BOOKING_STATUSES,
    WORKSHOP_CONFIG.minimumAdvanceHours
]
    );


    if (!rows[0]?.expert_exists) {

        return null;

    }


    const days = new Map();


    for (const slot of rows[0].slots) {

        if (!days.has(slot.date)) {

            days.set(slot.date, {
                date: slot.date,
                slots: []
            });

        }

        days.get(slot.date).slots.push({

            duration: slot.duration,

            startTime: slot.startTime,

            endTime: slot.endTime

        });

    }


    return {

        expertId,

        timezone: WORKSHOP_CONFIG.timezone,

        indicative: true,

        windowDays: WORKSHOP_CONFIG.availabilityWindowDays,

        days: [...days.values()]

    };

}