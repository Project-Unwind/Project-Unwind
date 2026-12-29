import { useState } from "react";

import {
    ShieldCheck,
    FileText,
    ArrowRight,
    CheckCircle
} from "lucide-react";
import useBookingClock from "../../../hooks/booking/useBookingClock";
import {
    BookingError,
    RecordList,
    formatPrice,
    formatBookingDate
} from "./ClientBookingShared";


export default function BookingConsentPanel({
    booking,
    pending,
    error,
    onConfirm,
    onCancel
}) {

    const [accepted, setAccepted] = useState({});
const now = useBookingClock();
    const policies = booking.policies;

    if (
        !policies?.version ||
        !policies?.consents?.length ||
        !policies?.cancellation?.brackets?.length
    ) {

        return (
            <section className="cb-panel">
                <BookingError
                    message="Booking policies are unavailable. Refresh and try again."
                />
            </section>
        );

    }

    const price = Number(booking.final_price_paise);

    const advance = Math.round(
        price * Number(booking.advance_percent) / 100
    );

    const balance = price - advance;

    const deadline = new Date(
        booking.payment_deadline_at
    ).getTime();

    const allAccepted = policies.consents.every(
        policy => accepted[policy.key] === true
    );

    const canSubmit =
        allAccepted &&
        !pending &&
        booking.canConfirm &&
        Number.isFinite(deadline) &&
        deadline > now;


    function updateConsent(key, checked) {

        setAccepted(previous => ({

            ...previous,

            [key]: checked

        }));

    }


    async function handleSubmit(event) {

        event.preventDefault();

        if (!canSubmit || deadline <= Date.now()) {
            return;
        }

        await onConfirm({

            policyVersion: policies.version,

            consents: Object.fromEntries(
                policies.consents.map(policy => [
                    policy.key,
                    accepted[policy.key] === true
                ])
            )

        });

    }


    return (

        <form
            className="cb-panel cb-consent-panel"
            onSubmit={handleSubmit}
        >

            <div className="cb-consent-heading">

                <ShieldCheck size={26} />

                <div>

                    <span className="cb-consent-step">
                        Step 1 of 2
                    </span>

                    <h2>Review and confirm</h2>

                    <p>
                        Review your workshop and accept
                        the booking policies before
                        proceeding to payment.
                    </p>

                </div>

            </div>

            <section className="cb-consent-section">

                <h3>Workshop summary</h3>

                <RecordList records={[

                    ["Booking reference",
                        booking.booking_reference],

                    ["Organization",
                        booking.organization_name],

                    ["Expert",
                        booking.expert_name],

                    ["Workshop",
                        booking.workshop_topic],

                    ["Participants",
                        booking.participant_count],

                    ["Venue",
                        booking.venue_name],

                    ["Venue address",
                        booking.venue_address],

                    ["Starts",
                        formatBookingDate(
                            booking.starts_at
                        )],

                    ["Ends",
                        formatBookingDate(
                            booking.ends_at
                        )]

                ]} />

            </section>

            <section className="cb-consent-section">

                <h3>Payment summary</h3>

                <RecordList records={[

                    ["Total workshop fee",
                        formatPrice(price)],

                    ["Advance payable to Unwind",
                        formatPrice(advance)],

                    ["Balance payable to expert",
                        formatPrice(balance)],

                    ["Payment deadline",
                        formatBookingDate(
                            booking.payment_deadline_at
                        )]

                ]} />

            </section>

            <section className="cb-consent-section">

                <h3>
                    Cancellation and refund policy
                </h3>

                <p>
                    Refunds are calculated on the
                    verified advance payment received
                    by Unwind.
                </p>

                <div className="cb-policy-table-wrap">

                    <table className="cb-policy-table">

                        <thead>
                            <tr>
                                <th>Cancellation period</th>
                                <th>Refund</th>
                                <th>Amount</th>
                            </tr>
                        </thead>

                        <tbody>

                            {policies.cancellation.brackets.map(
                                bracket => (

                                    <tr key={bracket.refundPercent}>

                                        <td>{bracket.label}</td>

                                        <td>
                                            {bracket.refundPercent}%
                                        </td>

                                        <td>
                                            {formatPrice(
                                                Math.round(
                                                    advance *
                                                    bracket.refundPercent /
                                                    100
                                                )
                                            )}
                                        </td>

                                    </tr>

                                )
                            )}

                            <tr>
                                <td>Expert cancellation</td>
                                <td>
                                    {policies.cancellation
                                        .expertCancellationRefundPercent}%
                                </td>
                                <td>
                                    {formatPrice(
                                        Math.round(
                                            advance *
                                            policies.cancellation
                                                .expertCancellationRefundPercent /
                                            100
                                        )
                                    )}
                                </td>
                            </tr>

                        </tbody>

                    </table>

                </div>

                <p className="cb-note">
                    If the client cancels after the
                    expert arrives at the venue,
                    no refund is applicable.
                </p>

                <p className="cb-note">
                    Refunds are processed within {
                        policies.cancellation
                            .refundProcessingBusinessDays
                    } business days.
                </p>

            </section>

            <section className="cb-consent-section">

                <h3>
                    <FileText size={18} />
                    Booking terms and conditions
                </h3>

                <ul className="cb-policy-terms">

                    {policies.terms.map((term, index) => (
                        <li key={index}>{term}</li>
                    ))}

                </ul>

            </section>

            <fieldset
                className="cb-consent-fieldset"
                disabled={pending}
            >

                <legend>
                    Mandatory acknowledgements
                </legend>

                {policies.consents.map(policy => (

                    <label
                        className={
                            `cb-consent-option ${
                                accepted[policy.key]
                                    ? "cb-consent-checked"
                                    : ""
                            }`
                        }
                        key={policy.key}
                    >

                        <input
                            type="checkbox"
                            required
                            checked={
                                accepted[policy.key] === true
                            }
                            onChange={event =>
                                updateConsent(
                                    policy.key,
                                    event.target.checked
                                )
                            }
                        />

                        <span>

                            <strong>{policy.title}</strong>

                            <small>
                                {policy.description}
                            </small>

                        </span>

                    </label>

                ))}

            </fieldset>

            <div className="cb-consent-progress">

                <CheckCircle size={16} />

                {
                    policies.consents.filter(
                        policy =>
                            accepted[policy.key] === true
                    ).length
                }

                {" of "}

                {policies.consents.length}

                {" acknowledgements accepted"}

            </div>

            <BookingError message={error} />

            <p className="cb-note">
                Policy version: {policies.version}.
                Your acceptance will be recorded
                against this booking.
            </p>

            <div className="cb-actions">

                <button
                    type="button"
                    className="pb-button pb-button-outline"
                    disabled={pending}
                    onClick={onCancel}
                >
                    Back
                </button>

                <button
                    type="submit"
                    className="pb-button pb-button-primary"
                    disabled={!canSubmit}
                >

                    {pending
                        ? "Recording acceptance..."
                        : "Accept & Proceed to Payment"}

                    <ArrowRight size={17} />

                </button>

            </div>

        </form>

    );

}