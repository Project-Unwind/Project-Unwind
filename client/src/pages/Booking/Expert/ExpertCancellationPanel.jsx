import { useState } from "react";

import {
    useExpertBookingMutation
} from "../../../hooks/booking/useExpertBooking";
import useBookingClock from "../../../hooks/booking/useBookingClock";
import {
    BookingError,
    formatBookingPrice
} from "./ExpertBookingShared";

const REASONS = {
    schedule_conflict: "Schedule conflict",
    health_emergency: "Health emergency",
    personal_emergency: "Personal emergency",
    travel_issue: "Travel issue",
    venue_safety_concern: "Venue safety concern",
    other: "Other reason"
};

export default function ExpertCancellationPanel({
    booking,
    reference,
    onUpdated
}) {

    const mutation = useExpertBookingMutation();

    const [expanded, setExpanded] = useState(false);
    const [reason, setReason] = useState("");
    const [confirmed, setConfirmed] = useState(false);
    const [result, setResult] = useState(null);
const now = useBookingClock();
    const eligible = [
        "under_review",
        "negotiating",
        "awaiting_confirmation",
        "awaiting_payment",
        "confirmed"
    ].includes(booking.status) &&
        !booking.payment_review_started_at &&
        !booking.balance_received_at &&
        !booking.workshop_started_at &&
        new Date(booking.starts_at).getTime() > now;

    async function submit(event) {

        event.preventDefault();

        if (
            !eligible ||
            !confirmed ||
            !reason ||
            mutation.pending
        ) return;

        const response = await mutation.cancel(
            reference,
            {
                reasonCode: reason,
                confirmCancellation: true
            }
        );

        if (response) {

            setResult(response);
            setExpanded(false);
            onUpdated?.();

        }

    }

    if (result) {

        return (
            <section className="eb-panel">

                <h2>Workshop cancelled</h2>

                <p>
                    Client refund: {
                        formatBookingPrice(
                            result.refundAmountPaise
                        )
                    }
                </p>

                <p>
                    Cancellation recorded successfully.
                </p>

            </section>
        );

    }

    if (!eligible) return null;

    return (

        <section className="eb-panel">

            <h2>Cancel workshop</h2>

            <p>
                Expert-initiated cancellations result in
                a full refund of any verified client advance.
                No cancellation earnings are payable to you.
            </p>

            {!expanded ? (

                <button
                    type="button"
                    className="eb-danger-button"
                    onClick={() => setExpanded(true)}
                >
                    Cancel workshop
                </button>

            ) : (

                <form
                    className="eb-action-confirmation"
                    onSubmit={submit}
                >

                    <label>

                        Cancellation reason

                        <select
                            required
                            value={reason}
                            disabled={mutation.pending}
                            onChange={event =>
                                setReason(event.target.value)
                            }
                        >

                            <option value="">
                                Select reason
                            </option>

                            {Object.entries(REASONS).map(
                                ([code, label]) => (
                                    <option
                                        key={code}
                                        value={code}
                                    >
                                        {label}
                                    </option>
                                )
                            )}

                        </select>

                    </label>

                    <label className="eb-execution-checkbox">

                        <input
                            type="checkbox"
                            checked={confirmed}
                            disabled={mutation.pending}
                            onChange={event =>
                                setConfirmed(event.target.checked)
                            }
                        />

                        <span>
                            I understand that cancellation
                            is irreversible and the client
                            will receive the applicable
                            full advance refund.
                        </span>

                    </label>

                    <BookingError message={mutation.error} />

                    <div className="eb-actions">

                        <button
                            type="submit"
                            className="eb-danger-button"
                            disabled={
                                mutation.pending ||
                                !reason ||
                                !confirmed
                            }
                        >
                            {mutation.pending
                                ? "Cancelling..."
                                : "Confirm cancellation"}
                        </button>

                        <button
                            type="button"
                            disabled={mutation.pending}
                            onClick={() => {
                                setExpanded(false);
                                setConfirmed(false);
                                setReason("");
                                mutation.clearError();
                            }}
                        >
                            Keep workshop
                        </button>

                    </div>

                </form>

            )}

        </section>

    );

}