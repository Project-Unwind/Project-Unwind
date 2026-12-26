import {
    PENDING_BOOKING_STATUSES
} from "../../config/booking/workshop.config.js";


const SUMMARY_COLUMNS = `
    b.booking_reference,
    b.organization_type,
    b.organization_name,
    b.workshop_topic,
    b.participant_count,
    b.venue_city,
    b.venue_state,
    b.starts_at,
    b.ends_at,
    b.status,
    b.indicative_price_paise,
    b.final_price_paise,
    b.currency,
    b.expires_at,
    b.created_at,
    b.updated_at
`;


// ============================================
// EXPERT ACCOUNT LOCK
// ============================================

export async function lockExpertAccount(db, expertId) {

    const { rows } = await db.query(`
        SELECT
            e.expert_id,
            e.user_id,
            e.onboarding_status,
            u.account_status,
            u.email_verified,
            u.role,
            (
                e.verified_email_version =
                u.email_identity_version
            ) AS email_version_matches

        FROM public.booking_experts e

        JOIN public.users u
            ON u.user_id = e.user_id

        WHERE e.expert_id = $1

        FOR UPDATE OF e
    `, [expertId]);

    return rows[0] ?? null;

}


// ============================================
// EXPIRE PENDING REQUESTS
// ============================================

export async function expireExpertRequests(db, expertId) {

    await db.query(`
        WITH candidates AS (

            SELECT
                booking_id,
                status AS previous_status

            FROM public.booking_requests

            WHERE expert_id = $1

              AND status = ANY($2::VARCHAR[])

              AND expires_at <= clock_timestamp()

            FOR UPDATE

        ), expired AS (

            UPDATE public.booking_requests b

            SET
                status = 'expired',
                updated_at = clock_timestamp()

            FROM candidates c

            WHERE b.booking_id = c.booking_id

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
            'Latest proposed workshop start time passed'

        FROM expired
    `, [
        expertId,
        PENDING_BOOKING_STATUSES
    ]);

}


// ============================================
// EXPERT DASHBOARD METRICS
// ============================================

export async function getExpertBookingMetrics(
    db,
    expertId
) {

    const { rows } = await db.query(`
        SELECT

            COUNT(*)::INTEGER AS total,

            COUNT(*) FILTER (
                WHERE status = 'requested'
            )::INTEGER AS requested,

            COUNT(*) FILTER (
                WHERE status = 'under_review'
            )::INTEGER AS under_review,

            COUNT(*) FILTER (
                WHERE status = 'negotiating'
            )::INTEGER AS negotiating,

            COUNT(*) FILTER (
                WHERE status = 'confirmed'
                  AND starts_at > clock_timestamp()
            )::INTEGER AS upcoming,

            COUNT(*) FILTER (
                WHERE status = 'completed'
            )::INTEGER AS completed,

            COUNT(*) FILTER (
                WHERE status = 'rejected'
            )::INTEGER AS rejected,

            COUNT(*) FILTER (
                WHERE status = 'cancelled'
            )::INTEGER AS cancelled,

            COUNT(*) FILTER (
                WHERE status = 'expired'
            )::INTEGER AS expired

        FROM public.booking_requests

        WHERE expert_id = $1
    `, [expertId]);

    return rows[0];

}


// ============================================
// LIST ASSIGNED REQUESTS
// ============================================

export async function listExpertBookings(
    db,
    expertId,
    filters
) {

    const {
        page,
        limit,
        status,
        search,
        sort
    } = filters;

    const parameters = [
        expertId,
        status ?? null,
        search ?? null
    ];

    const condition = `
        b.expert_id = $1

       AND (
    $2::VARCHAR IS NULL
    OR b.status = $2::VARCHAR
)

        AND (
            $3::TEXT IS NULL

            OR STRPOS(
                LOWER(b.booking_reference),
                LOWER($3::TEXT)
            ) > 0

            OR STRPOS(
                LOWER(b.organization_name),
                LOWER($3::TEXT)
            ) > 0

            OR STRPOS(
                LOWER(b.workshop_topic),
                LOWER($3::TEXT)
            ) > 0
        )
    `;

    const orderBy = {
        newest: "b.created_at DESC, b.booking_id DESC",
        oldest: "b.created_at ASC, b.booking_id ASC",
        upcoming: "b.starts_at ASC, b.booking_id ASC"
    }[sort] || "b.created_at DESC, b.booking_id DESC";

    const { rows } = await db.query(`
        SELECT ${SUMMARY_COLUMNS}

        FROM public.booking_requests b

        WHERE ${condition}

        ORDER BY ${orderBy}

        LIMIT $4 OFFSET $5
    `, [
        ...parameters,
        limit,
        (page - 1) * limit
    ]);

    const count = await db.query(`
        SELECT COUNT(*)::INTEGER AS total

        FROM public.booking_requests b

        WHERE ${condition}
    `, parameters);

    const total = count.rows[0].total;

    return {

        bookings: rows,

        metrics: await getExpertBookingMetrics(
            db,
            expertId
        ),

        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit)
        }

    };

}


// ============================================
// GET ASSIGNED BOOKING DETAILS
// ============================================

export async function findExpertBooking(
    db,
    expertId,
    reference,
    lock = false
) {

    const { rows } = await db.query(`
        SELECT

            b.booking_id,

            ${SUMMARY_COLUMNS},

            b.organization_website,
            b.organization_address,
            b.contact_name,
            b.contact_designation,
            b.contact_email,
            b.contact_phone,
            b.workshop_objective,
            b.audience,
            b.preferred_language,
            b.specific_requirements,
            b.additional_information,
            b.venue_name,
            b.venue_address,
            b.venue_postal_code,
            b.venue_maps_url,
            b.venue_type,
            b.venue_facilities,
            b.logistics_notes,
            b.acknowledged_at,
            b.rejection_reason_code,
            b.rejection_explanation,
            b.rejected_at,
            b.cancelled_at

        FROM public.booking_requests b

        WHERE b.expert_id = $1

          AND b.booking_reference = $2

        ${lock ? "FOR UPDATE OF b" : ""}
    `, [
        expertId,
        reference
    ]);

    return rows[0] ?? null;

}


// ============================================
// ALTERNATIVE SCHEDULES
// ============================================

export async function getExpertBookingAlternatives(
    db,
    expertId,
    bookingId
) {

    const { rows } = await db.query(`
        SELECT
            a.preference_order,
            a.starts_at,
            a.ends_at

        FROM public.booking_request_alternatives a

        JOIN public.booking_requests b
            ON b.booking_id = a.booking_id

        WHERE b.expert_id = $1

          AND a.booking_id = $2

        ORDER BY a.preference_order
    `, [
        expertId,
        bookingId
    ]);

    return rows;

}


// ============================================
// BOOKING TIMELINE
// ============================================

export async function getExpertBookingTimeline(
    db,
    expertId,
    bookingId
) {

    const { rows } = await db.query(`
        SELECT
            e.previous_status,
            e.next_status,
            e.actor_type,
            e.created_at

        FROM public.booking_status_events e

        JOIN public.booking_requests b
            ON b.booking_id = e.booking_id

        WHERE b.expert_id = $1

          AND e.booking_id = $2

        ORDER BY e.created_at, e.event_id
    `, [
        expertId,
        bookingId
    ]);

    return rows;

}


// ============================================
// ATOMIC STATUS TRANSITION
// ============================================

export async function transitionExpertBooking(
    db,
    {
        expertId,
        reference,
        previousStatus,
        nextStatus,
        reasonCode = null,
        explanation = null
    }
) {

    const { rows } = await db.query(`
        UPDATE public.booking_requests

        SET
            status = $4::VARCHAR,

            updated_at = clock_timestamp(),

            rejection_reason_code = $5::VARCHAR,

            rejection_explanation = $6::VARCHAR,

            rejected_at = CASE
                WHEN $4::VARCHAR = 'rejected'
                    THEN clock_timestamp()
                ELSE NULL
            END

        WHERE expert_id = $1::UUID

          AND booking_reference = $2::VARCHAR

          AND status = $3::VARCHAR

          AND expires_at > clock_timestamp()

        RETURNING
            booking_id,
            booking_reference,
            status,
            updated_at

    `, [
        expertId,
        reference,
        previousStatus,
        nextStatus,
        reasonCode,
        explanation
    ]);

    return rows[0] ?? null;

}

export async function getExpertCalendar(
    db,
    expertId,
    month
) {

    const { rows } = await db.query(`
        WITH month_range AS (

            SELECT

                (
                    ($2 || '-01')::DATE::TIMESTAMP
                    AT TIME ZONE 'Asia/Kolkata'
                ) AS starts_at,

                (
                    (
                        ($2 || '-01')::DATE
                        + INTERVAL '1 month'
                    ) AT TIME ZONE 'Asia/Kolkata'
                ) AS ends_at

        )

        SELECT

            b.booking_reference,
            b.organization_name,
            b.workshop_topic,
            b.venue_city,
            b.venue_state,
            b.starts_at,
            b.ends_at,
            b.status,

            TO_CHAR(
                b.starts_at AT TIME ZONE 'Asia/Kolkata',
                'YYYY-MM-DD'
            ) AS workshop_date

        FROM public.booking_requests b

        CROSS JOIN month_range m

        WHERE b.expert_id = $1

          AND b.status IN (
              'confirmed',
              'in_progress',
              'completed',
              'reschedule_requested'
          )

          AND b.starts_at < m.ends_at

          AND b.ends_at > m.starts_at

        ORDER BY b.starts_at

    `, [
        expertId,
        month
    ]);

    return rows;

}