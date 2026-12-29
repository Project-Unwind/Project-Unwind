import pool from "../../config/database.js";


export async function enqueueExpertBookingEmail(
    db,
    bookingId
) {

    await db.query(`
        INSERT INTO public.booking_email_outbox (
            booking_id,
            event_type
        )
        VALUES (
            $1,
            'expert_new_request'
        )
        ON CONFLICT (
            booking_id,
            event_type
        )
        DO NOTHING
    `, [bookingId]);

}


export async function claimNextBookingEmail(
    db = pool
) {

    const { rows } = await db.query(`
        WITH candidate AS (

            SELECT outbox_id

            FROM public.booking_email_outbox

            WHERE status = 'pending'
              AND attempt_count < 5
              AND next_attempt_at <= clock_timestamp()

            ORDER BY next_attempt_at, created_at

            LIMIT 1

            FOR UPDATE SKIP LOCKED

        )

        UPDATE public.booking_email_outbox o

        SET
            status = 'processing',
            attempt_count = attempt_count + 1,
            claimed_at = clock_timestamp(),
            claim_token = gen_random_uuid(),
            next_attempt_at = NULL,
            updated_at = clock_timestamp()

        FROM candidate c

        WHERE o.outbox_id = c.outbox_id

RETURNING
    o.outbox_id,
    o.booking_id,
    o.event_type,
    o.claim_token,
    o.attempt_count
    `);

    return rows[0] || null;

}


export async function getBookingEmailRecipient(
    bookingId,
    db = pool
) {

    const { rows } = await db.query(`
        SELECT
            b.booking_reference,
            b.organization_name,
            e.display_name,
            u.user_id,
            b.organization_type,
b.workshop_topic,
b.participant_count,
b.venue_city,
b.venue_state,
b.starts_at,
b.ends_at,
            u.email

        FROM public.booking_requests b

        JOIN public.booking_experts e
            ON e.expert_id = b.expert_id

        JOIN public.users u
            ON u.user_id = e.user_id

        WHERE b.booking_id = $1

          AND b.status = 'requested'

          AND b.expires_at > clock_timestamp()

          AND e.onboarding_status = 'active'

          AND u.account_status = 'active'

          AND u.email_verified = TRUE

          AND u.role IN ('user', 'admin')

          AND e.verified_email_version =
              u.email_identity_version

        LIMIT 1
    `, [bookingId]);

    return rows[0] || null;

}


export async function markBookingEmailSent(
    job,
    messageId,
    db = pool
) {

    const result = await db.query(`
        UPDATE public.booking_email_outbox

        SET
            status = 'sent',
            sent_at = clock_timestamp(),
            provider_message_id = $3,
            claimed_at = NULL,
            claim_token = NULL,
            next_attempt_at = NULL,
            last_error_code = NULL,
            updated_at = clock_timestamp()

        WHERE outbox_id = $1
          AND claim_token = $2
          AND status = 'processing'
    `, [
        job.outbox_id,
        job.claim_token,
        messageId
    ]);

    return result.rowCount === 1;

}


export async function finishBookingEmail(
    job,
    status,
    errorCode = null,
    db = pool
) {

    if (![
        "failed",
        "unknown",
        "cancelled"
    ].includes(status)) {

        throw new Error(
            "Invalid terminal email status"
        );

    }

    const result = await db.query(`
        UPDATE public.booking_email_outbox

        SET
            status = $3,
            last_error_code = $4,
            claimed_at = NULL,
            claim_token = NULL,
            next_attempt_at = NULL,
            updated_at = clock_timestamp()

        WHERE outbox_id = $1
          AND claim_token = $2
          AND status = 'processing'
    `, [
        job.outbox_id,
        job.claim_token,
        status,
        errorCode
    ]);

    return result.rowCount === 1;

}


export async function retryBookingEmail(
    job,
    errorCode,
    db = pool
) {

    const retryDelays = [
        60,
        300,
        900,
        3600
    ];

    if (job.attempt_count >= 5) {

        return finishBookingEmail(
            job,
            "failed",
            errorCode,
            db
        );

    }

    const delay =
        retryDelays[job.attempt_count - 1];

    const result = await db.query(`
        UPDATE public.booking_email_outbox

        SET
            status = 'pending',
            next_attempt_at =
                clock_timestamp()
                + make_interval(secs => $3::integer),
            claimed_at = NULL,
            claim_token = NULL,
            last_error_code = $4,
            updated_at = clock_timestamp()

        WHERE outbox_id = $1
          AND claim_token = $2
          AND status = 'processing'
          AND attempt_count < 5
    `, [
        job.outbox_id,
        job.claim_token,
        delay,
        errorCode
    ]);

    return result.rowCount === 1;

}


export async function recoverInterruptedBookingEmails(
    db = pool
) {

    await db.query(`
        UPDATE public.booking_email_outbox

        SET
            status = 'unknown',
            claimed_at = NULL,
            claim_token = NULL,
            next_attempt_at = NULL,
            last_error_code =
                'EMAIL_PROCESSING_INTERRUPTED',
            updated_at = clock_timestamp()

        WHERE status = 'processing'

          AND claimed_at <=
              clock_timestamp()
              - INTERVAL '10 minutes'
    `);

}

export async function enqueueClientAcceptanceEmail(
    db,
    bookingId
) {

    await db.query(`

        INSERT INTO public.booking_email_outbox (

            booking_id,

            event_type

        )

        VALUES (

            $1,

            'client_expert_accepted'

        )

        ON CONFLICT (

            booking_id,

            event_type

        )

        DO NOTHING

    `, [bookingId]);

}

export async function getClientAcceptanceEmailRecipient(
    bookingId,
    db = pool
) {

    const { rows } = await db.query(`

        SELECT

            b.booking_reference,

            b.organization_name,

            b.contact_name,

            b.workshop_topic,

            b.organization_type,

            b.starts_at,

            b.ends_at,

            b.final_price_paise,

            b.advance_percent,

            b.payment_deadline_at,

            e.display_name AS expert_name,

            u.user_id,

            u.email

        FROM public.booking_requests b

        JOIN public.booking_experts e

            ON e.expert_id = b.expert_id

        JOIN public.users u

            ON u.user_id = b.client_user_id

        WHERE b.booking_id = $1

          AND b.status IN (

              'awaiting_confirmation',

              'awaiting_payment'

          )

          AND b.payment_deadline_at
              > clock_timestamp()

          AND b.expires_at
              > clock_timestamp()

          AND b.final_price_paise IS NOT NULL

          AND e.onboarding_status = 'active'

          AND u.account_status = 'active'

          AND u.email_verified = TRUE

          AND u.role IN ('user', 'admin')

        LIMIT 1

    `, [bookingId]);

    return rows[0] ?? null;

}