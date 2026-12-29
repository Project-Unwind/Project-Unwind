import { useState } from "react";

import {
    ChevronLeft,
    ChevronRight,
    CalendarDays
} from "lucide-react";

import { Link } from "react-router-dom";

import {
    useExpertCalendar
} from "../../../hooks/booking/useExpertBooking";

import {
    EXPERT_WORKSPACE,
    BookingPageHeader,
    BookingLoading,
    BookingError,
    BookingStatus,
    BookingDetailsLink,
    formatBookingDate
} from "./ExpertBookingShared";

import {
    getTodayIST
} from "./ExpertAvailabilityPage";


const WEEKDAYS = [
    "Mon", "Tue", "Wed", "Thu",
    "Fri", "Sat", "Sun"
];

const RESERVED_STATUSES = [
    "awaiting_confirmation",
    "awaiting_payment"
];

function isTemporaryReservation(workshop) {
    return RESERVED_STATUSES.includes(workshop.status);
}
function getMonthDays(month) {

    const [year, number] = month.split("-").map(Number);

    const first = new Date(
        Date.UTC(year, number - 1, 1)
    );

    const offset = (first.getUTCDay() + 6) % 7;

    const count = new Date(
        Date.UTC(year, number, 0)
    ).getUTCDate();

    const cells = Math.ceil(
        (offset + count) / 7
    ) * 7;

    return Array.from(
        { length: cells },
        (_, index) => {

            const day = index - offset + 1;

            if (day < 1 || day > count) {

                return null;

            }

            return {
                day,
                date: `${month}-${String(day).padStart(2, "0")}`,
                weekend: index % 7 >= 5
            };

        }
    );

}


export default function ExpertWorkshopCalendar() {

    const today = getTodayIST();

    const [month, setMonth] = useState(
        today.slice(0, 7)
    );

    const [selectedDate, setSelectedDate] =
        useState(today);

    const resource = useExpertCalendar(month);

    const workshops = resource.data?.workshops ?? [];

    const blocks = resource.data?.unavailability ?? [];

    const days = getMonthDays(month);

    const monthLabel = new Intl.DateTimeFormat(
        "en-IN",
        {
            month: "long",
            year: "numeric",
            timeZone: "UTC"
        }
    ).format(
        new Date(`${month}-01T00:00:00Z`)
    );


    function changeMonth(direction) {

        const date = new Date(
            `${month}-01T00:00:00Z`
        );

        date.setUTCMonth(
            date.getUTCMonth() + direction
        );

        const next = date.toISOString().slice(0, 7);

        if (next < "2000-01" || next > "2100-12") {

            return;

        }

        setMonth(next);

        setSelectedDate(`${next}-01`);

    }


    function getDayWorkshops(date) {

        return workshops.filter(
            workshop => workshop.workshop_date === date
        );

    }


    function getDayBlocks(date) {

        return blocks.filter(
            block =>
                block.start_date <= date &&
                block.end_date >= date
        );

    }


    const selectedWorkshops =
        getDayWorkshops(selectedDate);

    const selectedBlocks =
        getDayBlocks(selectedDate);


    return (
        <div className="eb-page">

            <BookingPageHeader
                title="Workshop calendar"
                description="View temporary reservations, scheduled workshops and blocked dates."
                onRefresh={resource.retry}
                loading={resource.loading}
            />

            <BookingError
                message={resource.error}
                onRetry={resource.retry}
            />

            <section className="eb-panel">

                <div className="eb-calendar-toolbar">

                    <button
                        type="button"
                        aria-label="Previous month"
                        onClick={() => changeMonth(-1)}
                    >
                        <ChevronLeft size={20} />
                    </button>

                    <h2>{monthLabel}</h2>

                    <button
                        type="button"
                        aria-label="Next month"
                        onClick={() => changeMonth(1)}
                    >
                        <ChevronRight size={20} />
                    </button>

                </div>

                <div className="eb-calendar-controls">

                    <button
                        type="button"
                        onClick={() => {
                            setMonth(today.slice(0, 7));
                            setSelectedDate(today);
                        }}
                    >
                        <CalendarDays size={16} />
                        Today
                    </button>

                    <Link
                        className="eb-details-link"
                        to={`${EXPERT_WORKSPACE}/availability`}
                    >
                        Manage availability
                    </Link>

                </div>

                {resource.loading ? (
                    <BookingLoading />
                ) : resource.data && (
                    <>

                        <div className="eb-calendar-grid">

                            {WEEKDAYS.map(day => (
                                <div
                                    key={day}
                                    className="eb-calendar-weekday"
                                >
                                    {day}
                                </div>
                            ))}

                            {days.map((day, index) => {

                                if (!day) {

                                    return (
                                        <div
                                            key={`empty-${index}`}
                                            aria-hidden="true"
                                        />
                                    );

                                }

                                const scheduled =
                                    getDayWorkshops(day.date);

                                const blocked =
                                    getDayBlocks(day.date);

                                    const reserved = scheduled.some(
    isTemporaryReservation
);

const confirmed = scheduled.some(
    workshop => !isTemporaryReservation(workshop)
);

                                const classes = [
                                    "eb-calendar-day",

                                    day.weekend
                                        ? "eb-calendar-weekend"
                                        : "",

                                    blocked.length
                                        ? "eb-calendar-blocked"
                                        : "",

                                   reserved
    ? "eb-calendar-reserved"
    : "",

confirmed
    ? "eb-calendar-workshop"
    : "",

                                    selectedDate === day.date
                                        ? "eb-calendar-selected"
                                        : "",

                                    today === day.date
                                        ? "eb-calendar-today"
                                        : ""
                                ].filter(Boolean).join(" ");

                                return (
                                    <button
                                        key={day.date}
                                        type="button"
                                        className={classes}
                                        aria-pressed={
                                            selectedDate === day.date
                                        }
                                        aria-label={
                                            `${day.date}, ` +
                                            `${scheduled.length} workshops` +
(reserved ? ", temporarily reserved" : "") +
                                            (blocked.length
                                                ? ", blocked"
                                                : "")
                                        }
                                        onClick={() =>
                                            setSelectedDate(day.date)
                                        }
                                    >

                                        <strong>{day.day}</strong>

                                     {reserved && (
    <span
        className="eb-calendar-dot eb-reserved-dot"
        aria-label="Temporarily reserved"
    />
)}

{confirmed && (
    <span
        className="eb-calendar-dot"
        aria-label="Scheduled workshop"
    />
)}

                                        {blocked.length > 0 && (
                                            <small>Blocked</small>
                                        )}

                                    </button>
                                );

                            })}

                        </div>

                        <div className="eb-calendar-legend">

                            <span>
                                <i className="eb-legend-workshop" />
                                Scheduled workshop
                            </span>

                            <span>
                                <i className="eb-legend-blocked" />
                                Blocked date
                            </span>
<span>
    <i className="eb-legend-reserved" />
    Temporarily reserved
</span>
                            <span>
                                <i className="eb-legend-weekend" />
                                Weekend
                            </span>

                        </div>

                    </>
                )}

            </section>

            {resource.data && !resource.loading && (
                <section className="eb-panel">

                    <h2>
                        {new Intl.DateTimeFormat("en-IN", {
                            dateStyle: "full",
                            timeZone: "UTC"
                        }).format(
                            new Date(`${selectedDate}T00:00:00Z`)
                        )}
                    </h2>

                    {selectedBlocks.length > 0 && (
                        <p className="eb-unavailable">
                            You have blocked this date.
                        </p>
                    )}

                    {selectedWorkshops.length === 0 ? (
                        <p>No scheduled workshops for this date.</p>
                    ) : (
                        <div className="eb-list">

                            {selectedWorkshops.map(workshop => (
                                <article
                                    className="eb-list-row"
                                    key={workshop.booking_reference}
                                >

                                    <div>

                                        <strong>
                                            {workshop.organization_name}
                                        </strong>

                                        <p>{workshop.workshop_topic}</p>

                                        <p>
                                            {formatBookingDate(workshop.starts_at)}
                                        </p>

                                        <small>
                                            {workshop.venue_city},
                                            {" "}
                                            {workshop.venue_state}
                                        </small>

                                    </div>

                                    <BookingStatus
                                        status={workshop.status}
                                    />

                                    <BookingDetailsLink
                                        reference={workshop.booking_reference}
                                    />

                                </article>
                            ))}

                        </div>
                    )}

                </section>
            )}

        </div>
    );

}