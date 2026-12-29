import { useState } from "react";
import BookingPaymentPanel from "./BookingPaymentPanel";
import {
    Link,
    useParams
} from "react-router-dom";
import BookingConsentPanel from "./BookingConsentPanel";
import {
    useClientBooking,
    useBookingMutation
} from "../../../hooks/booking/useClientBooking";
import BookingCancellationPanel from "./BookingCancellationPanel";
import {
    useBookingTitle
} from "../../../hooks/booking/usePublicBooking";
import useBookingClock from "../../../hooks/booking/useBookingClock";
import {
    BookingState
} from "../Public/PublicBookingShared";

import {
    ClientBookingShell,
    CLIENT_BOOKINGS_PATH,
    BookingStatus,
    BookingError,
    RecordList,
    formatBookingDate,
    formatPrice,
    STATUS_LABELS
} from "./ClientBookingShared";

const REJECTION_REASONS = Object.freeze({

    schedule_unavailable:
        "Schedule unavailable",

    outside_expertise:
        "Outside professional expertise",

    venue_unavailable:
        "Venue unavailable",

    logistical_constraints:
        "Logistical constraints",

    requirements_mismatch:
        "Requirements mismatch",

    other:
        "Other reason"

});
function SafeExternalLink({ value }) {

    if (!value) return "Not provided";

    let url;

    try {

        url = new URL(value);

    } catch {

        return "Link unavailable";

    }

    if (
        url.protocol !== "https:" ||
        url.username ||
        url.password
    ) {
        return "Link unavailable";
    }

    return (
        <a
            href={url.href}
            target="_blank"
            rel="noopener noreferrer"
        >
            Open external link
        </a>
    );

}

function BookingAcceptanceCard({
    booking,
    onReview
}) {

    const now = useBookingClock();

    if (
        !["awaiting_confirmation", "awaiting_payment"]
            .includes(booking.status) ||
        booking.final_price_paise == null ||
        !booking.payment_deadline_at
    ) {
        return null;
    }

    const price = Number(booking.final_price_paise);

    const advance = Math.round(
    price * Number(booking.advance_percent) / 100
);

    const balance = price - advance;

    const deadline = new Date(
        booking.payment_deadline_at
    ).getTime();

    const expired = deadline <= now;

    return (
        <section
            className="cb-panel cb-acceptance-card"
            aria-labelledby="cb-acceptance-heading"
        >

            <span className="cb-acceptance-badge">
                Expert accepted
            </span>

            <h2 id="cb-acceptance-heading">
                Your workshop has been accepted
            </h2>

            <p>
                Your selected expert has accepted
                your workshop request.
            </p>

            <div className="cb-payment-total">

                <span>Fixed workshop fee</span>

                <strong>{formatPrice(price)}</strong>

            </div>

            <div
                className="cb-payment-bar"
                aria-hidden="true"
            >
                <span />
                <span />
            </div>

            <div className="cb-payment-breakdown">

                <div>
                    <span>30% advance to Unwind</span>
                    <strong>{formatPrice(advance)}</strong>
                </div>

                <div>
                    <span>70% payable at venue</span>
                    <strong>{formatPrice(balance)}</strong>
                </div>

            </div>

            <div className="cb-reservation-notice">

                <strong>
                    {expired
                        ? "Reservation deadline passed"
                        : "Temporary reservation"}
                </strong>

                <p>
                    Payment deadline: {
                        formatBookingDate(
                            booking.payment_deadline_at
                        )
                    }
                </p>

            </div>

          {expired ? (

    <p className="cb-note">
        Refresh your booking to check its
        latest reservation status.
    </p>

) : booking.status === "awaiting_confirmation" ? (

    <button
        type="button"
        className="pb-button pb-button-primary"
        disabled={!booking.canConfirm}
        onClick={onReview}
    >
        Review &amp; Confirm
    </button>

) : (

    <div className="cb-consent-success">

        <strong>
            Booking policies accepted
        </strong>

        <p>
            Your booking is awaiting the
            advance payment.
        </p>

      <a
    href="#booking-payment"
    className="pb-button pb-button-primary"
>
    Proceed to Payment
</a>

    </div>

)}

            <p className="cb-note">
                Your booking is not confirmed until
                Unwind verifies the advance payment.
            </p>

        </section>
    );

}
export default function ClientBookingDetails() {

    const { bookingReference } = useParams();

    const resource = useClientBooking(bookingReference);

    const mutation = useBookingMutation();
const [reviewOpen, setReviewOpen] =
    useState(false);
    const [confirmWithdrawal, setConfirmWithdrawal] =
        useState(false);

    useBookingTitle("Booking details");

    const booking = resource.data;
async function handleConfirm(payload) {

    const result = await mutation.confirm(
        bookingReference,
        payload
    );

    if (result) {

        setReviewOpen(false);

        resource.retry();

    }

}
    async function handleWithdraw() {

        const result = await mutation.withdraw(
            bookingReference
        );

        if (result) {

            setConfirmWithdrawal(false);
            resource.retry();

        }

    }

    return (
        <ClientBookingShell>
{booking?.status === "rejected" &&
 booking.rejection_reason_code && (

    <section
        className="client-rejection-notice"
        aria-labelledby="client-rejection-heading"
    >

        <h2 id="client-rejection-heading">
            Workshop request declined
        </h2>

        <p>
            The selected expert has declined
            your workshop request.
        </p>

        <RecordList records={[

            [
                "Reason",
                REJECTION_REASONS[
                    booking.rejection_reason_code
                ] || "Other reason"
            ],

            [
                "Expert explanation",
                booking.rejection_explanation
            ],

            [
                "Rejected on",
                formatBookingDate(
                    booking.rejected_at
                )
            ]

        ]} />

        <Link to="/book-a-session/experts">
            Explore other experts
        </Link>

    </section>

)}
            <Link to={CLIENT_BOOKINGS_PATH}>
                ← Back to my bookings
            </Link>

            <BookingState
                loading={resource.loading}
                error={resource.error}
                retry={resource.retry}
            >

                {booking && (
                    <div className="cb-layout">

                        <header className="cb-page-heading">

                            <span className="cb-reference-small">
                                {booking.booking_reference}
                            </span>

                            <h1>{booking.workshop_topic}</h1>

                            <BookingStatus status={booking.status} />

                        </header>
<BookingAcceptanceCard
    booking={booking}
    onReview={() => {
        mutation.clearError();
        setReviewOpen(true);
    }}
/>
{booking && [

    "awaiting_payment",
    "confirmed",
    "in_progress",
    "completed"

].includes(booking.status) && (

    <div id="booking-payment">

        <BookingPaymentPanel

            key={bookingReference}

            reference={bookingReference}

            onUpdated={resource.retry}

        />

    </div>

)}
{reviewOpen &&
    booking.status === "awaiting_confirmation" &&
    booking.canConfirm && (

    <BookingConsentPanel
        key={
            `${booking.booking_reference}:${
                booking.policies?.version
            }`
        }
        booking={booking}
        pending={mutation.pending}
        error={mutation.error}
        onConfirm={handleConfirm}
        onCancel={() => {
            mutation.clearError();
            setReviewOpen(false);
        }}
    />

)}
                        <section className="cb-panel">

                            <h2>Workshop overview</h2>

                            <RecordList records={[
                                ["Expert", booking.expert_name],
                                ["Topic", booking.workshop_topic],
                                ["Objective", booking.workshop_objective],
                                ["Participants", booking.participant_count],
                                ["Audience", booking.audience],
                                ["Language", booking.preferred_language],
                                ["Requirements", booking.specific_requirements],
                                ["Additional information",
                                    booking.additional_information],
                                ["Submitted",
                                    formatBookingDate(booking.created_at)],
                                ["Workshop fee", formatPrice(
    booking.final_price_paise ??
    booking.indicative_price_paise
)],
["Price locked on",
    booking.expert_accepted_at
        ? formatBookingDate(booking.expert_accepted_at)
        : "Awaiting expert acceptance"
]
                            ]} />

                        </section>

                        <section className="cb-panel">

                            <h2>Organization and contact</h2>

                            <RecordList records={[
                                ["Organization", booking.organization_name],
                                ["Type", booking.organization_type],
                                ["Address", booking.organization_address],
                                ["Website",
                                    <SafeExternalLink
                                        value={booking.organization_website}
                                    />],
                                ["Contact person", booking.contact_name],
                                ["Designation", booking.contact_designation],
                                ["Email", booking.contact_email],
                                ["Phone", booking.contact_phone]
                            ]} />

                        </section>

                        <section className="cb-panel">

                            <h2>Venue and logistics</h2>

                            <RecordList records={[
                                ["Venue", booking.venue_name],
                                ["Address", booking.venue_address],
                                ["City", booking.venue_city],
                                ["State", booking.venue_state],
                                ["Postal code", booking.venue_postal_code],
                                ["Venue type", booking.venue_type],
                                ["Facilities", booking.venue_facilities],
                                ["Logistics", booking.logistics_notes],
                                ["Map",
                                    <SafeExternalLink
                                        value={booking.venue_maps_url}
                                    />]
                            ]} />

                        </section>

                        <section className="cb-panel">

                            <h2>Workshop schedule</h2>

                            <RecordList records={[
                                ["Preferred start",
                                    formatBookingDate(booking.starts_at)],
                                ["Preferred end",
                                    formatBookingDate(booking.ends_at)],
                                ...((booking.alternatives || [])
                                    .map(slot => [
                                        `Alternative ${slot.preference_order}`,
                                        `${formatBookingDate(slot.starts_at)} — ${formatBookingDate(slot.ends_at)}`
                                    ])),
                                ["Request expiry",
                                    formatBookingDate(booking.expires_at)]
                            ]} />

                        </section>
{booking.policyAcceptances?.length > 0 && (

    <section className="cb-panel">

        <h2>Recorded policy acceptances</h2>

        <RecordList records={

            booking.policyAcceptances.map(
                acceptance => [

                    `${
                        booking.policies?.consents?.find(
                            policy =>
                                policy.key ===
                                acceptance.policy_key
                        )?.title ||
                        acceptance.policy_key
                    } (${acceptance.policy_version})`,

                    formatBookingDate(
                        acceptance.accepted_at
                    )

                ]
            )

        } />

    </section>

)}
                        <section className="cb-panel">

                            <h2>Booking timeline</h2>

                            <ol className="cb-timeline">

                                {(booking.timeline || []).map(
                                    (event, index) => (
                                        <li key={`${event.created_at}-${index}`}>

                                            <strong>
                                                {STATUS_LABELS[event.next_status] ||
                                                    event.next_status}
                                            </strong>

                                            <span>
                                                {formatBookingDate(event.created_at)}
                                            </span>

                                            <span>
                                                Updated by {event.actor_type}
                                            </span>

                                        </li>
                                    )
                                )}

                            </ol>

                        </section>
<BookingCancellationPanel

    key={bookingReference}

    booking={booking}

    reference={bookingReference}

    onUpdated={resource.retry}

/>
                        {booking.canWithdraw &&
                            booking.status === "requested" && (

                            <section className="cb-panel">

                                <h2>Withdraw request</h2>

                                <p>
                                    Withdrawal cancels this request.
                                    You can submit a new request
                                    if your requirements change.
                                </p>

                                <BookingError message={mutation.error} />

                                {!confirmWithdrawal ? (

                                    <button
                                        className="cb-danger-button"
                                        onClick={() =>
                                            setConfirmWithdrawal(true)
                                        }
                                    >
                                        Withdraw request
                                    </button>

                                ) : (

                                    <div role="group"
                                        aria-label="Confirm withdrawal">

                                        <p>
                                            Are you sure you want
                                            to withdraw this request?
                                        </p>

                                        <div className="cb-actions">

                                            <button
                                                className="pb-button pb-button-outline"
                                                disabled={mutation.pending}
                                                onClick={() =>
                                                    setConfirmWithdrawal(false)
                                                }
                                            >
                                                Keep request
                                            </button>

                                            <button
                                                className="cb-danger-button"
                                                disabled={mutation.pending}
                                                onClick={handleWithdraw}
                                            >
                                                {mutation.pending
                                                    ? "Withdrawing..."
                                                    : "Confirm withdrawal"}
                                            </button>

                                        </div>

                                    </div>

                                )}

                            </section>

                        )}

                    </div>
                )}

            </BookingState>

        </ClientBookingShell>
    );

}