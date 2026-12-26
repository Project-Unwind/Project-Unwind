import {
    PENDING_BOOKING_STATUSES
} from "../../config/booking/workshop.config.js";


export async function lockClientAccount(db, userId) {

    const { rows } = await db.query(
        `
        SELECT
            user_id,
            role,
            account_status,
            email_verified

        FROM public.users

        WHERE user_id = $1

        FOR UPDATE
        `,
        [userId]
    );

    return rows[0] ?? null;

}


export async function expireClientRequests(db, userId) {

    await db.query(
        `
        WITH candidates AS (

            SELECT
                booking_id,
                status AS previous_status

            FROM public.booking_requests

            WHERE client_user_id = $1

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
        `,
        [userId, PENDING_BOOKING_STATUSES]
    );

}


export async function findIdempotentRequest(
    db,
    userId,
    key
) {

    const { rows } = await db.query(
        `
        SELECT
            booking_reference,
            request_payload_hash,
            status

        FROM public.booking_requests

        WHERE client_user_id = $1
        AND idempotency_key = $2
        `,
        [userId, key]
    );

    return rows[0] ?? null;

}


export async function countPendingRequests(
    db,
    userId
) {

    const { rows } = await db.query(
        `
        SELECT COUNT(*)::INTEGER AS total

        FROM public.booking_requests

        WHERE client_user_id = $1

        AND status = ANY($2::VARCHAR[])

        AND expires_at > clock_timestamp()
        `,
        [userId, PENDING_BOOKING_STATUSES]
    );

    return rows[0].total;

}


const requestColumns = [

    "booking_reference",
    "client_user_id",
    "expert_id",
    "session_kind",
    "delivery_mode",
    "starts_at",
    "ends_at",
    "venue_name",
    "participant_count",
    "organization_type",
    "organization_name",
    "organization_website",
    "organization_address",
    "contact_name",
    "contact_designation",
    "contact_email",
    "contact_phone",
    "workshop_topic",
    "workshop_objective",
    "audience",
    "preferred_language",
    "specific_requirements",
    "additional_information",
    "venue_address",
    "venue_city",
    "venue_state",
    "venue_postal_code",
    "venue_maps_url",
    "venue_type",
    "venue_facilities",
    "logistics_notes",
    "indicative_price_paise",
    "indicative_price_type",
    "idempotency_key",
    "request_payload_hash",
    "expires_at"

];


export async function insertBookingRequest(db, request) {

    const values = requestColumns.map(
        column => request[column]
    );

    const placeholders = requestColumns.map(
        (_, index) => `$${index + 1}`
    );

    const { rows } = await db.query(
        `
        INSERT INTO public.booking_requests (

            ${requestColumns.join(", ")},

            acknowledged_at

        )

        VALUES (

            ${placeholders.join(", ")},

            NOW()

        )

        ON CONFLICT (booking_reference)
        DO NOTHING

        RETURNING
            booking_id,
            booking_reference,
            status
        `,
        values
    );

    return rows[0] ?? null;

}


export async function insertAlternative(
    db,
    bookingId,
    preferenceOrder,
    startsAt,
    endsAt
) {

    await db.query(
        `
        INSERT INTO public.booking_request_alternatives (
            booking_id,
            preference_order,
            starts_at,
            ends_at
        )

        VALUES ($1, $2, $3, $4)
        `,
        [
            bookingId,
            preferenceOrder,
            startsAt,
            endsAt
        ]
    );

}


export async function insertStatusEvent(db, event) {

    await db.query(
        `
        INSERT INTO public.booking_status_events (
            booking_id,
            actor_user_id,
            actor_type,
            previous_status,
            next_status,
            reason
        )

        VALUES ($1, $2, $3, $4, $5, $6)
        `,
        [
            event.bookingId,
            event.actorUserId,
            event.actorType,
            event.previousStatus,
            event.nextStatus,
            event.reason
        ]
    );

}


const summaryColumns = `
    b.booking_reference,
    b.expert_id,
    p.display_name AS expert_name,
    b.organization_type,
    b.organization_name,
    b.workshop_topic,
    b.starts_at,
    b.ends_at,
    b.status,
    b.indicative_price_paise,
    b.indicative_price_type,
    b.final_price_paise,
    b.currency,
    b.expires_at,
    b.created_at,
    b.updated_at
`;


export async function listClientBookings(
    db,
    userId,
    { page, limit, status, search, sort }
) {

    const parameters = [
        userId,
        status ?? null,
        search ?? null
    ];

    const condition = `
        b.client_user_id = $1

        AND ($2::VARCHAR IS NULL OR b.status = $2)

        AND (
            $3::TEXT IS NULL
            OR STRPOS(
                LOWER(b.booking_reference),
                LOWER($3::TEXT)
            ) > 0
        )
    `;

    const direction =
        sort === "oldest" ? "ASC" : "DESC";

    const { rows } = await db.query(
        `
        SELECT ${summaryColumns}

        FROM public.booking_requests b

        LEFT JOIN public.booking_public_expert_profiles p
            ON p.expert_id = b.expert_id

        WHERE ${condition}

        ORDER BY
            b.created_at ${direction},
            b.booking_id ${direction}

        LIMIT $4 OFFSET $5
        `,
        [
            ...parameters,
            limit,
            (page - 1) * limit
        ]
    );

    const count = await db.query(
        `
        SELECT COUNT(*)::INTEGER AS total

        FROM public.booking_requests b

        WHERE ${condition}
        `,
        parameters
    );

    const metrics = await db.query(
        `
        SELECT

            COUNT(*)::INTEGER AS total,

            COUNT(*) FILTER (
                WHERE status = ANY($2::VARCHAR[])
            )::INTEGER AS pending,

            COUNT(*) FILTER (
                WHERE status = 'confirmed'
                AND starts_at > clock_timestamp()
            )::INTEGER AS upcoming,

            COUNT(*) FILTER (
                WHERE status = 'completed'
            )::INTEGER AS completed,

            COUNT(*) FILTER (
                WHERE status = 'cancelled'
            )::INTEGER AS cancelled

        FROM public.booking_requests

        WHERE client_user_id = $1
        `,
        [userId, PENDING_BOOKING_STATUSES]
    );

    const total = count.rows[0].total;

    return {

        bookings: rows,

        metrics: metrics.rows[0],

        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit)
        }

    };

}


export async function findClientBooking(
    db,
    userId,
    reference
) {

    const { rows } = await db.query(
        `
        SELECT

            b.booking_id,

            ${summaryColumns},

            b.organization_website,
            b.organization_address,
            b.contact_name,
            b.contact_designation,
            b.contact_email,
            b.contact_phone,
            b.workshop_objective,
            b.audience,
            b.preferred_language,
            b.participant_count,
            b.specific_requirements,
            b.additional_information,
            b.venue_name,
            b.venue_address,
            b.venue_city,
            b.venue_state,
            b.venue_postal_code,
            b.venue_maps_url,
            b.venue_type,
            b.venue_facilities,
            b.logistics_notes,
            b.acknowledged_at,
b.cancelled_at,
b.rejection_reason_code,
b.rejection_explanation,
b.rejected_at

        FROM public.booking_requests b

        LEFT JOIN public.booking_public_expert_profiles p
            ON p.expert_id = b.expert_id

        WHERE b.client_user_id = $1
        AND b.booking_reference = $2
        `,
        [userId, reference]
    );

    return rows[0] ?? null;

}


export async function getBookingAlternatives(
    db,
    userId,
    bookingId
) {

    const { rows } = await db.query(
        `
        SELECT
            a.preference_order,
            a.starts_at,
            a.ends_at

        FROM public.booking_request_alternatives a

        JOIN public.booking_requests b
            ON b.booking_id = a.booking_id

        WHERE a.booking_id = $1
        AND b.client_user_id = $2

        ORDER BY a.preference_order
        `,
        [bookingId, userId]
    );

    return rows;

}


export async function getBookingTimeline(
    db,
    userId,
    bookingId
) {

    const { rows } = await db.query(
        `
        SELECT
            e.previous_status,
            e.next_status,
            e.actor_type,
            e.created_at

        FROM public.booking_status_events e

        JOIN public.booking_requests b
            ON b.booking_id = e.booking_id

        WHERE e.booking_id = $1
        AND b.client_user_id = $2

        ORDER BY e.created_at, e.event_id
        `,
        [bookingId, userId]
    );

    return rows;

}


export async function withdrawClientBooking(
    db,
    userId,
    reference
) {

    const { rows } = await db.query(
        `
        UPDATE public.booking_requests

        SET
            status = 'cancelled',
            cancelled_at = clock_timestamp(),
            updated_at = clock_timestamp()

        WHERE client_user_id = $1

        AND booking_reference = $2

        AND status = 'requested'

        AND expires_at > clock_timestamp()

        RETURNING
            booking_id,
            booking_reference,
            status
        `,
        [userId, reference]
    );

    return rows[0] ?? null;

}