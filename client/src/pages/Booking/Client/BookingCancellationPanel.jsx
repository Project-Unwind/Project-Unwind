import { useState } from "react";

import {
    useBookingMutation
} from "../../../hooks/booking/useClientBooking";
import useBookingClock from "../../../hooks/booking/useBookingClock";
import {
    formatPrice,
    formatBookingDate
} from "./ClientBookingShared";


const REASONS = Object.freeze({

    schedule_conflict: "Schedule conflict",

    organization_decision: "Organization decision",

    venue_unavailable: "Venue unavailable",

    budget_constraints: "Budget constraints",

    personal_emergency: "Personal emergency",

    other: "Other reason"

});


const ELIGIBLE_STATUSES = [

    "under_review",
    "negotiating",
    "awaiting_confirmation",
    "awaiting_payment",
    "confirmed"

];


export default function BookingCancellationPanel({

    booking,
    reference,
    onUpdated

}) {

    const mutation = useBookingMutation();

    const [expanded, setExpanded] = useState(false);

    const [reason, setReason] = useState("");

    const [confirmed, setConfirmed] = useState(false);

    const [result, setResult] = useState(null);

const now = useBookingClock();
    const eligible = Boolean(

        booking &&

        ELIGIBLE_STATUSES.includes(booking.status) &&

        !booking.payment_review_started_at &&

        !booking.balance_received_at &&

        !booking.workshop_started_at &&

        new Date(booking.starts_at).getTime() > now

    );


    async function handleCancellation(event) {

        event.preventDefault();

        if (
            !eligible ||
            !confirmed ||
            !reason ||
            mutation.pending
        ) {
            return;
        }

        const response = await mutation.cancel(

            reference,

            {

                reasonCode: reason,

                confirmCancellation: true

            }

        );

        if (!response) return;

        setResult(response);

        setExpanded(false);

        onUpdated?.();

    }


    if (result) {

        return (

            <section className="cb-panel cb-cancellation-panel">

                <h2>Booking cancelled</h2>

                <p>
                    Your cancellation has been recorded.
                </p>

                <div className="cb-cancellation-summary">

                    <div>

                        <span>Advance paid</span>

                        <strong>
                            {formatPrice(
                                result.advancePaidPaise
                            )}
                        </strong>

                    </div>

                    <div>

                        <span>Applicable refund</span>

                        <strong>
                            {formatPrice(
                                result.refundAmountPaise
                            )}
                        </strong>

                    </div>

                    <div>

                        <span>Cancellation charge</span>

                        <strong>
                            {formatPrice(
                                result.retainedAmountPaise
                            )}
                        </strong>

                    </div>

                </div>

                {result.refundAmountPaise > 0 && (

                    <div className="cb-payment-review">

                        <strong>Refund processing pending</strong>

                        <p>
                            Your applicable refund will be
                            processed within five business days.
                        </p>

                        {result.refund?.dueAt && (

                            <p>
                                Refund deadline: {
                                    formatBookingDate(
                                        result.refund.dueAt
                                    )
                                }
                            </p>

                        )}

                    </div>

                )}

                <small>
                    Cancellation reference: {
                        result.cancellationId
                    }
                </small>

            </section>

        );

    }


    if (!eligible) return null;


    return (

        <section className="cb-panel cb-cancellation-panel">

            <h2>Cancel booking</h2>

            <p>
                You may cancel this workshop subject
                to your accepted cancellation policy.
            </p>

            {!expanded ? (

                <button

                    type="button"

                    className="cb-danger-button"

                    onClick={() => {

                        mutation.clearError();

                        setExpanded(true);

                    }}

                >

                    Cancel booking

                </button>

            ) : (

                <form

                    className="cb-cancellation-form"

                    onSubmit={handleCancellation}

                >

                    <div className="cb-payment-warning">

                        <strong>
                            Cancellation is irreversible
                        </strong>

                        <p>
                            Any applicable refund will be
                            calculated by the server using
                            your accepted policy and actual
                            cancellation time.
                        </p>

                    </div>

                    <label htmlFor="cb-cancellation-reason">

                        Reason for cancellation

                    </label>

                    <select

                        id="cb-cancellation-reason"

                        value={reason}

                        disabled={mutation.pending}

                        onChange={event =>
                            setReason(event.target.value)
                        }

                        required

                    >

                        <option value="">
                            Select a reason
                        </option>

                        {Object.entries(REASONS).map(
                            ([value, label]) => (

                                <option
                                    key={value}
                                    value={value}
                                >
                                    {label}
                                </option>

                            )
                        )}

                    </select>

                    <label className="cb-payment-checkbox">

                        <input

                            type="checkbox"

                            checked={confirmed}

                            disabled={mutation.pending}

                            onChange={event =>
                                setConfirmed(
                                    event.target.checked
                                )
                            }

                        />

                        <span>

                            I understand that this booking
                            will be cancelled and that
                            applicable cancellation charges
                            may be deducted from my advance.

                        </span>

                    </label>

                    {mutation.error && (

                        <p

                            className="cb-payment-error"

                            role="alert"

                        >

                            {mutation.error}

                        </p>

                    )}

                    <div className="cb-actions">

                        <button

                            type="button"

                            className="pb-button pb-button-outline"

                            disabled={mutation.pending}

                            onClick={() => {

                                setExpanded(false);

                                setConfirmed(false);

                                setReason("");

                                mutation.clearError();

                            }}

                        >

                            Keep booking

                        </button>

                        <button

                            type="submit"

                            className="cb-danger-button"

                            disabled={

                                mutation.pending ||

                                !confirmed ||

                                !reason

                            }

                        >

                            {mutation.pending

                                ? "Cancelling..."

                                : "Confirm cancellation"}

                        </button>

                    </div>

                </form>

            )}

        </section>

    );

}