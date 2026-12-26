import { useState } from "react";

import {
    useExpertAvailability,
    useExpertAvailabilityMutation
} from "../../../hooks/booking/useExpertBooking";

import {
    BookingPageHeader,
    BookingLoading,
    BookingError,
    BookingEmpty
} from "./ExpertBookingShared";


const REASONS = {
    leave: "Leave",
    holiday: "Holiday",
    personal: "Personal commitment",
    professional: "Professional commitment",
    other: "Other"
};


export function getTodayIST() {

    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date());

}


export default function ExpertAvailabilityPage() {

    const resource = useExpertAvailability();

    const mutation = useExpertAvailabilityMutation();

    const [startDate, setStartDate] = useState("");

    const [endDate, setEndDate] = useState("");

    const [reasonCode, setReasonCode] = useState("");

    const [removeId, setRemoveId] = useState("");

    const today = getTodayIST();

    const maximum = new Date(`${today}T00:00:00Z`);

    maximum.setUTCDate(maximum.getUTCDate() + 365);

    const maxDate = maximum.toISOString().slice(0, 10);

    async function createBlock(event) {

        event.preventDefault();

        const result = await mutation.createBlock({
            startDate,
            endDate: endDate || startDate,
            reasonCode
        });

        if (result) {

            setStartDate("");
            setEndDate("");
            setReasonCode("");

            resource.retry();

        }

    }

    async function removeBlock(id) {

        const result = await mutation.removeBlock(id);

        if (result) {

            setRemoveId("");

            resource.retry();

        }

    }

    return (
        <div className="eb-page">

            <BookingPageHeader
                title="Availability"
                description="Manage your workshop availability and planned absences."
                onRefresh={resource.retry}
                loading={resource.loading}
            />

            <BookingError
                message={resource.error}
                onRetry={resource.retry}
            />

            <BookingError message={mutation.error} />

            {resource.loading ? (
                <BookingLoading />
            ) : resource.data && (
                <>

                    <section className="eb-panel">

                        <h2>Standard working schedule</h2>

                        <div className="eb-weekdays">

                            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
                                .map((day, index) => (
                                    <div
                                        key={day}
                                        className={
                                            index < 5
                                                ? "eb-working-day"
                                                : "eb-nonworking-day"
                                        }
                                    >
                                        <strong>{day}</strong>

                                        <small>
                                            {index < 5 ? "11 AM – 5 PM" : "Closed"}
                                        </small>
                                    </div>
                                ))}

                        </div>

                        <p>
                            All timings are in IST. Maximum one confirmed
                            workshop per working day.
                        </p>

                    </section>

                    <section className="eb-panel">

                        <h2>Block dates</h2>

                        <form
                            className="eb-form"
                            onSubmit={createBlock}
                        >

                            <label>
                                Start date

                                <input
                                    type="date"
                                    required
                                    min={today}
                                    max={maxDate}
                                    value={startDate}
                                    onChange={event => {

                                        setStartDate(event.target.value);

                                        if (endDate < event.target.value) {
                                            setEndDate(event.target.value);
                                        }

                                    }}
                                />
                            </label>

                            <label>
                                End date

                                <input
                                    type="date"
                                    required
                                    min={startDate || today}
                                    max={maxDate}
                                    value={endDate}
                                    onChange={event =>
                                        setEndDate(event.target.value)
                                    }
                                />
                            </label>

                            <label>
                                Reason (optional)

                                <select
                                    value={reasonCode}
                                    onChange={event =>
                                        setReasonCode(event.target.value)
                                    }
                                >
                                    <option value="">Select reason</option>

                                    {Object.entries(REASONS)
                                        .map(([code, label]) => (
                                            <option key={code} value={code}>
                                                {label}
                                            </option>
                                        ))}

                                </select>
                            </label>

                            <p>
                                Both selected dates are included.
                                Existing confirmed workshops cannot be blocked.
                            </p>

                            <button
                                type="submit"
                                className="eb-primary-button"
                                disabled={mutation.pending}
                            >
                                {mutation.pending
                                    ? "Saving..."
                                    : "Block selected dates"}
                            </button>

                        </form>

                    </section>

                    <section className="eb-panel">

                        <h2>Blocked dates</h2>

                        {resource.data.unavailability.length === 0 ? (
                            <BookingEmpty
                                title="No blocked dates"
                                description="Your standard workshop schedule remains available."
                            />
                        ) : (
                            <div className="eb-list">

                                {resource.data.unavailability.map(block => (
                                    <article
                                        className="eb-list-row"
                                        key={block.unavailability_id}
                                    >

                                        <div>

                                            <strong>
                                                {block.start_date} — {block.end_date}
                                            </strong>

                                            <p>
                                                {REASONS[block.reason_code] ||
                                                    "No reason specified"}
                                            </p>

                                        </div>

                                        {removeId === block.unavailability_id ? (
                                            <div className="eb-actions">

                                                <button
                                                    type="button"
                                                    className="eb-danger-button"
                                                    disabled={mutation.pending}
                                                    onClick={() =>
                                                        removeBlock(block.unavailability_id)
                                                    }
                                                >
                                                    Confirm removal
                                                </button>

                                                <button
                                                    type="button"
                                                    disabled={mutation.pending}
                                                    onClick={() => setRemoveId("")}
                                                >
                                                    Cancel
                                                </button>

                                            </div>
                                        ) : (
                                            <button
                                                type="button"
                                                disabled={mutation.pending}
                                                onClick={() =>
                                                    setRemoveId(block.unavailability_id)
                                                }
                                            >
                                                Remove block
                                            </button>
                                        )}

                                    </article>
                                ))}

                            </div>
                        )}

                    </section>

                </>
            )}

        </div>
    );

}