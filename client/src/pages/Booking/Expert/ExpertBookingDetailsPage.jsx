import { useState } from "react";
import ExpertExecutionPanel from "./ExpertExecutionPanel";
import {
    Link,
    useParams
} from "react-router-dom";
import ExpertCancellationPanel from "./ExpertCancellationPanel";
import {
    useExpertBooking,
    useExpertBookingMutation
} from "../../../hooks/booking/useExpertBooking";

import {
    EXPERT_BOOKINGS_PATH,
    BookingPageHeader,
    BookingLoading,
    BookingError,
    BookingStatus,
    BookingRecordList,
    STATUS_LABELS,
    formatBookingDate,
    formatBookingPrice
} from "./ExpertBookingShared";


const REJECTION_REASONS = {
    schedule_unavailable: "Schedule unavailable",
    outside_expertise: "Outside professional expertise",
    venue_unavailable: "Venue unavailable",
    logistical_constraints: "Logistical constraints",
    requirements_mismatch: "Requirements mismatch",
    other: "Other reason"
};


export default function ExpertBookingDetailsPage() {

    const { reference } = useParams();

    return (
        <BookingDetails
            key={reference}
            reference={reference}
        />
    );

}


function BookingDetails({ reference }) {

    const resource = useExpertBooking(reference);

    const mutation = useExpertBookingMutation();

    const [confirmation, setConfirmation] = useState("");

    const [reasonCode, setReasonCode] = useState("");

    const [explanation, setExplanation] = useState("");

    const booking = resource.data;

    async function performAction(event) {

        event.preventDefault();

        let result;

        if (confirmation === "review") {

            result = await mutation.review(reference);

        } else if (confirmation === "accept") {

            result = await mutation.accept(reference);

        } else if (confirmation === "reject") {

            result = await mutation.reject(reference, {
                reasonCode,
                explanation
            });

        }

        if (result) {

            setConfirmation("");
            setReasonCode("");
            setExplanation("");

            resource.retry();

        } else {

    resource.retry();

}

    }

    return (
        <div className="eb-page">

            <Link
                className="eb-details-link"
                to={EXPERT_BOOKINGS_PATH}
            >
                ← Back to booking requests
            </Link>

            <BookingPageHeader
                title="Workshop request"
                description={reference}
                onRefresh={resource.retry}
                loading={resource.loading}
            />

            <BookingError
                message={resource.error}
                onRetry={resource.retry}
            />

            {resource.loading ? (
                <BookingLoading />
            ) : booking && (
                <>

                    <section className="eb-panel">

                        <div className="eb-card-heading">
                            <h2>{booking.organization_name}</h2>
                            <BookingStatus status={booking.status} />
                        </div>

                        <BookingRecordList records={[
                            ["Workshop", booking.workshop_topic],
                            ["Organization type", booking.organization_type],
                            ["Participants", booking.participant_count],
                           ["Workshop fee", formatBookingPrice(
    booking.final_price_paise ??
    booking.indicative_price_paise
)],

...(booking.final_price_paise != null &&
    booking.expert_accepted_at ? [

    ["Advance payable to Unwind",
        formatBookingPrice(
            Math.round(
                Number(booking.final_price_paise) * 0.30
            )
        )
    ],

    ["Amount payable directly at venue",
        formatBookingPrice(
            Math.round(
                Number(booking.final_price_paise) * 0.70
            )
        )
    ],

    ["Expected settlement from Unwind",
        formatBookingPrice(
            Math.round(
                Number(booking.final_price_paise) * 0.10
            )
        )
    ],

    ["Total expected expert earnings",
        formatBookingPrice(
            Math.round(
                Number(booking.final_price_paise) * 0.80
            )
        )
    ],

    ["Expert accepted on",
        formatBookingDate(booking.expert_accepted_at)
    ],

    ["Advance payment deadline",
        formatBookingDate(booking.payment_deadline_at)
    ]

] : []),
                        ]} />

                    </section>

                    <section className="eb-panel">

                        <h2>Organization and contact</h2>

                        <BookingRecordList records={[
                            ["Organization", booking.organization_name],
                            ["Website", booking.organization_website],
                            ["Organization address", booking.organization_address],
                            ["Contact person", booking.contact_name],
                            ["Designation", booking.contact_designation],
                            ["Email", booking.contact_email],
                            ["Phone", booking.contact_phone]
                        ]} />

                    </section>

                    <section className="eb-panel">

                        <h2>Workshop requirements</h2>

                        <BookingRecordList records={[
                            ["Objective", booking.workshop_objective],
                            ["Audience", booking.audience],
                            ["Preferred language", booking.preferred_language],
                            ["Specific requirements", booking.specific_requirements],
                            ["Additional information", booking.additional_information]
                        ]} />

                    </section>

                    <section className="eb-panel">

                        <h2>Venue and logistics</h2>

                        <BookingRecordList records={[
                            ["Venue", booking.venue_name],
                            ["Address", booking.venue_address],
                            ["City", booking.venue_city],
                            ["State", booking.venue_state],
                            ["Postal code", booking.venue_postal_code],
                            ["Venue type", booking.venue_type],
                            ["Facilities", booking.venue_facilities],
                            ["Logistics", booking.logistics_notes],
                            ["Maps URL", booking.venue_maps_url]
                        ]} />

                    </section>

                    <section className="eb-panel">

                        <h2>Workshop schedules</h2>

                        <p>
                            The requested date is temporarily reserved
once the expert accepts the booking.
Final confirmation requires verification
of the client's advance payment.

                        </p>

                        <div className="eb-list">

                            {(booking.proposedSlots ?? []).map(slot => (
                                <article
                                    className="eb-list-row"
                                    key={slot.preference_order}
                                >
                                    <div>

                                        <strong>
                                            {slot.preference_order === 0
                                                ? "Primary preference"
                                                : `Alternative ${slot.preference_order}`}
                                        </strong>

                                        <p>
                                            {formatBookingDate(slot.starts_at)}
                                        </p>

                                        <small>
                                            Ends: {formatBookingDate(slot.ends_at)}
                                        </small>

                                    </div>

                                    {["requested", "under_review", "negotiating"]
                                        .includes(booking.status) && (
                                        <span className={
                                            slot.available
                                                ? "eb-available"
                                                : "eb-unavailable"
                                        }>
                                            {slot.available
                                                ? "Available"
                                                : "Unavailable"}
                                        </span>
                                    )}

                                </article>
                            ))}

                        </div>

                    </section>

                    {booking.status === "rejected" && (
                        <section className="eb-panel">

                            <h2>Rejection details</h2>

                            <BookingRecordList records={[
                                [
                                    "Reason",
                                    REJECTION_REASONS[
                                        booking.rejection_reason_code
                                    ]
                                ],
                                ["Explanation", booking.rejection_explanation],
                                ["Rejected on", formatBookingDate(
                                    booking.rejected_at
                                )]
                            ]} />

                        </section>
                    )}
<ExpertExecutionPanel

    booking={booking}

    reference={reference}

    onUpdated={resource.retry}

/>

<ExpertCancellationPanel
    booking={booking}
    reference={reference}
    onUpdated={resource.retry}
/>
                    <section className="eb-panel">

                        <h2>Booking actions</h2>

                        <BookingError
                            message={mutation.error}
                        />

                        <div className="eb-actions">

                            {booking.actions?.canStartReview && (
                                <button
                                    type="button"
                                    className="eb-primary-button"
                                    disabled={mutation.pending}
                                    onClick={() => {
                                        mutation.clearError();
                                        setConfirmation("review");
                                    }}
                                >
                                    Start review
                                </button>
                            )}

                            {booking.actions?.canAccept && (
                                <button
                                    type="button"
                                    className="eb-primary-button"
                                    disabled={mutation.pending}
                                    onClick={() => {
                                        mutation.clearError();
                                        setConfirmation("accept");
                                    }}
                                >
                                    Accept request
                                </button>
                            )}

                            {booking.actions?.canReject && (
                                <button
                                    type="button"
                                    className="eb-danger-button"
                                    disabled={mutation.pending}
                                    onClick={() => {
                                        mutation.clearError();
                                        setConfirmation("reject");
                                    }}
                                >
                                    Reject request
                                </button>
                            )}

                        </div>

                        {!booking.actions?.canStartReview &&
                         !booking.actions?.canAccept &&
                         !booking.actions?.canReject && (
                            <p>
                                No booking actions are currently available.
                            </p>
                        )}

                        {booking.status === "under_review" &&
                         !booking.actions?.canAccept && (
                            <p className="eb-unavailable">
                                The requested workshop schedule is
no longer available.
                            </p>
                        )}

                        {confirmation && (
                            <form
                                className="eb-action-confirmation"
                                onSubmit={performAction}
                            >

                                <h3>
                                    {confirmation === "review"
                                        ? "Start reviewing this request?"
                                        : confirmation === "accept"
                                            ? "Accept this workshop request?"
                                            : "Reject this workshop request?"}
                                </h3>

                                {confirmation === "review" && (
                                    <p>
                                        The client will no longer be able
                                        to withdraw this request directly.
                                    </p>
                                )}

                                {confirmation === "accept" && (
                                    <p>
                                       Accepting this request locks the workshop fee
and temporarily reserves the requested date.
The client will receive an email to review
and confirm the booking.
                                    </p>
                                )}

                                {confirmation === "reject" && (
                                    <>

                                        <p>
                                            The reason and explanation
                                            will be visible to the client.
                                        </p>

                                        <label>
                                            Rejection reason

                                            <select
                                                required
                                                value={reasonCode}
                                                onChange={event =>
                                                    setReasonCode(event.target.value)
                                                }
                                            >
                                                <option value="">
                                                    Select reason
                                                </option>

                                                {Object.entries(
                                                    REJECTION_REASONS
                                                ).map(([code, label]) => (
                                                    <option key={code} value={code}>
                                                        {label}
                                                    </option>
                                                ))}

                                            </select>
                                        </label>

                                        <label>
                                            Explanation

                                            <textarea
                                                required
                                                maxLength={1000}
                                                rows={5}
                                                value={explanation}
                                                onChange={event =>
                                                    setExplanation(event.target.value)
                                                }
                                            />
                                        </label>

                                        <small>
                                            {explanation.length}/1000 characters
                                        </small>

                                    </>
                                )}

                                <div className="eb-actions">

                                    <button
                                        type="submit"
                                        disabled={
                                            mutation.pending ||
                                            (
                                                confirmation === "reject" &&
                                                (!reasonCode || !explanation.trim())
                                            )
                                        }
                                        className={
                                            confirmation === "reject"
                                                ? "eb-danger-button"
                                                : "eb-primary-button"
                                        }
                                    >
                                        {mutation.pending
                                            ? "Processing..."
                                            : "Confirm"}
                                    </button>

                                    <button
                                        type="button"
                                        disabled={mutation.pending}
                                        onClick={() => setConfirmation("")}
                                    >
                                        Cancel
                                    </button>

                                </div>

                            </form>
                        )}

                    </section>

                    <section className="eb-panel">

                        <h2>Booking timeline</h2>

                        <div className="eb-timeline">

                            {(booking.timeline ?? []).map((event, index) => (
                                <article key={`${event.created_at}-${index}`}>

                                    <strong>
                                        {STATUS_LABELS[event.next_status] ||
                                            event.next_status}
                                    </strong>

                                    <p>
                                        Updated by {event.actor_type}
                                    </p>

                                    <small>
                                        {formatBookingDate(event.created_at)}
                                    </small>

                                </article>
                            ))}

                        </div>

                    </section>

                </>
            )}

        </div>
    );

}
