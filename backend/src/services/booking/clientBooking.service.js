import {
    createHash,
    randomBytes
} from "node:crypto";

import pool from "../../config/database.js";

import AppError from "../../utils/AppError.js";

import {
    WORKSHOP_CONFIG
} from "../../config/booking/workshop.config.js";
import {
    BOOKING_POLICY_VERSION,
    BOOKING_POLICIES,
    getBookingPolicies
} from "../../config/booking/bookingPolicy.config.js";
import {
    getPublicExpertAvailability
} from "../../models/booking/publicExpertAvailability.model.js";
import {
    findAcceptedPolicyVersion
} from "../../models/booking/bookingPolicyAcceptance.model.js";
import * as model
    from "../../models/booking/clientBooking.model.js";
import {
    enqueueExpertBookingEmail
} from "../../models/booking/bookingEmailOutbox.model.js";

export async function withClientTransaction(
    userId,
    operation
) {

    const db = await pool.connect();

    try {

        await db.query("BEGIN");

        const user =
            await model.lockClientAccount(db, userId);

        if (
            !user ||
            user.account_status !== "active" ||
            !user.email_verified ||
            !["user", "admin"].includes(user.role)
        ) {

            throw new AppError(
                "An active, verified account is required",
                403
            );

        }

        await model.expireClientRequests(db, userId);

        const result = await operation(db);

        await db.query("COMMIT");

        return result;

    } catch (error) {

        await db.query("ROLLBACK");

        throw error;

    } finally {

        db.release();

    }

}


function createPayloadHash(payload) {

    return createHash("sha256")
        .update(JSON.stringify(payload))
        .digest("hex");

}


function generateBookingReference(year) {

    const alphabet =
        "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

    const suffix = Array.from(
        randomBytes(8),
        byte => alphabet[byte % 32]
    ).join("");

    return `UW-BK-${year}-${suffix}`;

}


function getSessionKind(organizationType) {

    if (organizationType === "college") {

        return "college";

    }

    if (organizationType === "other") {

        return "group";

    }

    return "institutional";

}


function convertSlot(slot, duration) {

    const startsAt = new Date(
        `${slot.date}T${slot.startTime}:00+05:30`
    );

    const endsAt = new Date(
        startsAt.getTime() + duration * 60 * 1000
    );

    return {
        startsAt,
        endsAt
    };

}


export async function createBookingRequest(
    userId,
    input
) {

    return withClientTransaction(
        userId,
        async db => {

            const {
                idempotencyKey,
                ...payload
            } = input;

            const payloadHash =
                createPayloadHash(payload);

            const existing =
                await model.findIdempotentRequest(
                    db,
                    userId,
                    idempotencyKey
                );

            if (existing) {

                if (
                    existing.request_payload_hash !==
                    payloadHash
                ) {

                    throw new AppError(
                        "Request identifier already used for different booking information",
                        409
                    );

                }

                return {
                    bookingReference:
                        existing.booking_reference,
                    status: existing.status,
                    replayed: true
                };

            }

            const pendingCount =
                await model.countPendingRequests(
                    db,
                    userId
                );

            if (
                pendingCount >=
                WORKSHOP_CONFIG.maxPendingRequests
            ) {

                throw new AppError(
                    "Maximum active pending booking requests reached",
                    409
                );

            }

            const availability =
                await getPublicExpertAvailability(
                    input.expertId,
                    db
                );

            if (!availability) {

                throw new AppError(
                    "Expert not found or unavailable",
                    404
                );

            }

            const preferredSlots = [
                input.preferredSlot,
                ...input.alternatives
            ];

            for (const preferred of preferredSlots) {

                const availableDay =
                    availability.days.find(
                        day => day.date === preferred.date
                    );

                const validSlot =
                    availableDay?.slots.some(
                        slot =>
                            slot.startTime ===
                                preferred.startTime &&
                            slot.duration ===
                                input.duration
                    );

                if (!validSlot) {

                    throw new AppError(
                        "One or more preferred workshop times are no longer available",
                        409
                    );

                }

            }

            const schedules = preferredSlots.map(
                slot =>
                    convertSlot(slot, input.duration)
            );

            const timeResult = await db.query(
                `
                SELECT

                    clock_timestamp() AS current_time,

                    TO_CHAR(
                        clock_timestamp()
                            AT TIME ZONE 'Asia/Kolkata',
                        'YYYY'
                    ) AS reference_year
                `
            );

            const currentTime =
                new Date(
                    timeResult.rows[0].current_time
                ).getTime();

            const minimumTime =
                currentTime +
                WORKSHOP_CONFIG.minimumAdvanceHours *
                60 * 60 * 1000;

            const maximumTime =
                currentTime +
                WORKSHOP_CONFIG.availabilityWindowDays *
                24 * 60 * 60 * 1000;

            const invalidSchedule = schedules.some(
                schedule =>
                    schedule.startsAt.getTime() <
                        minimumTime ||
                    schedule.startsAt.getTime() >
                        maximumTime
            );

            if (invalidSchedule) {

                throw new AppError(
                    "Workshop dates must be between 72 hours and 30 days in advance",
                    400
                );

            }

            const primary = schedules[0];

            const expiresAt = new Date(
                Math.max(
                    ...schedules.map(
                        schedule =>
                            schedule.startsAt.getTime()
                    )
                )
            );

            const indicativePrice =
                input.organizationType === "ngo"
                    ? WORKSHOP_CONFIG.pricing
                        .ngoStartingPricePaise
                    : WORKSHOP_CONFIG.pricing
                        .standardPricePaise;

            const record = {

                client_user_id: userId,

                expert_id: input.expertId,

                session_kind:
                    getSessionKind(
                        input.organizationType
                    ),

                delivery_mode:
                    WORKSHOP_CONFIG.deliveryMode,

                starts_at: primary.startsAt,

                ends_at: primary.endsAt,

                venue_name: input.venueName,

                participant_count:
                    input.participantCount,

                organization_type:
                    input.organizationType,

                organization_name:
                    input.organizationName,

                organization_website:
                    input.organizationWebsite,

                organization_address:
                    input.organizationAddress,

                contact_name: input.contactName,

                contact_designation:
                    input.contactDesignation,

                contact_email: input.contactEmail,

                contact_phone: input.contactPhone,

                workshop_topic:
                    input.workshopTopic,

                workshop_objective:
                    input.workshopObjective,

                audience: input.audience,

                preferred_language:
                    input.preferredLanguage,

                specific_requirements:
                    input.specificRequirements,

                additional_information:
                    input.additionalInformation,

                venue_address: input.venueAddress,

                venue_city: input.venueCity,

                venue_state: input.venueState,

                venue_postal_code:
                    input.venuePostalCode,

                venue_maps_url: input.venueMapsUrl,

                venue_type: input.venueType,

                venue_facilities:
                    input.venueFacilities,

                logistics_notes:
                    input.logisticsNotes,

                indicative_price_paise:
                    indicativePrice,

                indicative_price_type:
                    "per_workshop",

                idempotency_key:
                    idempotencyKey,

                request_payload_hash:
                    payloadHash,

                expires_at: expiresAt

            };

            let booking = null;

            for (let attempt = 0; attempt < 5; attempt++) {

                booking = await model.insertBookingRequest(

                    db,

                    {
                        ...record,

                        booking_reference:
                            generateBookingReference(
                                timeResult.rows[0]
                                    .reference_year
                            )
                    }

                );

                if (booking) break;

            }

            if (!booking) {

                throw new AppError(
                    "Unable to generate booking reference. Please try again.",
                    503
                );

            }

            for (
                let index = 1;
                index < schedules.length;
                index++
            ) {

                await model.insertAlternative(
                    db,
                    booking.booking_id,
                    index,
                    schedules[index].startsAt,
                    schedules[index].endsAt
                );

            }

            await model.insertStatusEvent(
                db,
                {
                    bookingId: booking.booking_id,
                    actorUserId: userId,
                    actorType: "client",
                    previousStatus: null,
                    nextStatus: "requested",
                    reason: "Client submitted request"
                }
            );
await enqueueExpertBookingEmail(
    db,
    booking.booking_id
);
            return {

                bookingReference:
                    booking.booking_reference,

                status: booking.status,

                replayed: false

            };

        }
    );

}


export async function listBookings(
    userId,
    filters
) {

    return withClientTransaction(
        userId,
        db =>
            model.listClientBookings(
                db,
                userId,
                filters
            )
    );

}


export async function getBookingDetails(
    userId,
    reference
) {

    return withClientTransaction(
        userId,
        async db => {

            const booking =
                await model.findClientBooking(
                    db,
                    userId,
                    reference
                );

            if (!booking) {

                throw new AppError(
                    "Booking request not found",
                    404
                );

            }

            const {
                booking_id,
                ...details
            } = booking;

            const alternatives =
                await model.getBookingAlternatives(
                    db,
                    userId,
                    booking_id
                );

            const timeline =
                await model.getBookingTimeline(
                    db,
                    userId,
                    booking_id
                );
const policyAcceptances =
    await model.getPolicyAcceptances(
        db,
        userId,
        booking_id
    );
         return {

    ...details,

    alternatives,

    timeline,

    policyAcceptances,

    policies: getBookingPolicies(),

    canConfirm:
        details.status === "awaiting_confirmation" &&
        details.expert_accepted_at != null &&
        details.final_price_paise != null &&
        new Date(details.payment_deadline_at).getTime() >
            Date.now(),

    canWithdraw:
        details.status === "requested"

};

        }
    );

}


export async function withdrawBooking(
    userId,
    reference
) {

    return withClientTransaction(
        userId,
        async db => {

            const existing =
                await model.findClientBooking(
                    db,
                    userId,
                    reference
                );

            if (!existing) {

                throw new AppError(
                    "Booking request not found",
                    404
                );

            }

            if (existing.status !== "requested") {

                throw new AppError(
                    "Only requested bookings can be withdrawn",
                    409
                );

            }

            const booking =
                await model.withdrawClientBooking(
                    db,
                    userId,
                    reference
                );

            if (!booking) {

                throw new AppError(
                    "Booking can no longer be withdrawn",
                    409
                );

            }

            await model.insertStatusEvent(
                db,
                {
                    bookingId: booking.booking_id,
                    actorUserId: userId,
                    actorType: "client",
                    previousStatus: "requested",
                    nextStatus: "cancelled",
                    reason: "Client withdrew request"
                }
            );

            return {

                bookingReference:
                    booking.booking_reference,

                status: booking.status

            };

        }
    );

}

// ============================================
// M10 — CLIENT BOOKING CONFIRMATION
// ============================================

export async function confirmBooking(
    userId,
    reference,
    input
) {

    const policyKeys = BOOKING_POLICIES.map(
        policy => policy.key
    );

    if (
        input.policyVersion !== BOOKING_POLICY_VERSION ||
        !policyKeys.every(
            key => input.consents?.[key] === true
        )
    ) {

        throw new AppError(
            "All current booking policies must be accepted",
            400
        );

    }

    const result = await withClientTransaction(
        userId,
        async db => {

            const existing =
                await model.findClientBooking(
                    db,
                    userId,
                    reference
                );

            if (!existing) {

                throw new AppError(
                    "Booking request not found",
                    404
                );

            }

           if (existing.status === "awaiting_payment") {

    const acceptedPolicyVersion =
        await findAcceptedPolicyVersion(

            db,

            existing.booking_id,

            userId

        );

    if (acceptedPolicyVersion) {

        return {

            bookingReference:
                existing.booking_reference,

            status: existing.status,

            paymentDeadlineAt:
                existing.payment_deadline_at,

            policyVersion:
                acceptedPolicyVersion,

            replayed: true

        };

    }

}

            if (
                existing.status !==
                    "awaiting_confirmation"
            ) {

                return {
                    conflict: true
                };

            }

            const booking =
                await model.confirmClientBooking(
                    db,
                    userId,
                    reference
                );

            if (!booking) {

                return {
                    conflict: true
                };

            }

            await model.insertPolicyAcceptances(
                db,
                {

                    bookingId: booking.booking_id,

                    userId,

                    policyVersion:
                        BOOKING_POLICY_VERSION,

                    policyKeys

                }
            );

            await model.insertStatusEvent(
                db,
                {

                    bookingId: booking.booking_id,

                    actorUserId: userId,

                    actorType: "client",

                    previousStatus:
                        "awaiting_confirmation",

                    nextStatus:
                        "awaiting_payment",

                    reason:
                        `Client accepted booking policies ${BOOKING_POLICY_VERSION}`

                }
            );

            return {

                bookingReference:
                    booking.booking_reference,

                status: booking.status,

                paymentDeadlineAt:
                    booking.payment_deadline_at,

                replayed: false

            };

        }
    );

    if (result.conflict) {

        throw new AppError(
            "Booking can no longer be confirmed. Refresh to check its current status.",
            409
        );

    }

    return result;

}

export async function getBookingPayment(
    reference,
    signal
) {

    const response = await api.get(

        `${BASE_PATH}/${encodeURIComponent(reference)}/payment`,

        { signal }

    );

    return response.data.data;

}


export async function getBookingPaymentQr(
    reference,
    signal
) {

    const response = await api.get(

        `${BASE_PATH}/${encodeURIComponent(reference)}/payment/qr`,

        {
            responseType: "blob",
            signal
        }

    );

    return response.data;

}


export async function submitBookingPayment(
    reference,
    {
        paymentReference,
        paymentProof,
        idempotencyKey
    }
) {

    const formData = new FormData();

    formData.append(
        "paymentReference",
        paymentReference
    );

    formData.append(
        "idempotencyKey",
        idempotencyKey
    );

    formData.append(
        "paymentProof",
        paymentProof
    );

    const response = await api.post(

        `${BASE_PATH}/${encodeURIComponent(reference)}/payment`,

        formData

    );

    return response.data.data;

}


export async function downloadBookingReceipt(
    reference,
    signal
) {

    const response = await api.get(

        `${BASE_PATH}/${encodeURIComponent(reference)}/payment/receipt`,

        {
            responseType: "blob",
            signal
        }

    );

    return response.data;

}