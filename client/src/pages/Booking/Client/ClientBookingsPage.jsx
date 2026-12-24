import { useState } from "react";

import { Link } from "react-router-dom";

import {
    useClientBookings
} from "../../../hooks/booking/useClientBooking";

import {
    useBookingTitle
} from "../../../hooks/booking/usePublicBooking";

import {
    BookingState
} from "../Public/PublicBookingShared";

import {
    ClientBookingShell,
    CLIENT_BOOKINGS_PATH,
    STATUS_LABELS,
    BookingStatus,
    formatBookingDate,
    formatPrice
} from "./ClientBookingShared";


export default function ClientBookingsPage() {

    useBookingTitle("My bookings");

    const [search, setSearch] = useState("");

    const [filters, setFilters] = useState({
        page: 1,
        limit: 10,
        search: "",
        status: "",
        sort: "newest"
    });

    const resource = useClientBookings(filters);

    const data = resource.data;

    function updateFilter(name, value) {

        setFilters(current => ({
            ...current,
            [name]: value,
            page: 1
        }));

    }

    return (
        <ClientBookingShell>

            <header className="cb-page-heading">

                <h1>My bookings</h1>

                <p>
                    Manage and track your workshop requests.
                </p>

                <Link
                    className="pb-button"
                    to="/book-a-session/experts"
                >
                    Request a workshop
                </Link>

            </header>

            <BookingState
                loading={resource.loading}
                error={resource.error}
                retry={resource.retry}
            >

                {data && (
                    <div className="cb-metrics">

                        {[
                            ["Total requests", "total"],
                            ["Pending", "pending"],
                            ["Upcoming", "upcoming"],
                            ["Completed", "completed"],
                            ["Cancelled", "cancelled"]
                        ].map(([label, key]) => (
                            <div className="cb-metric" key={key}>
                                <span>{label}</span>
                                <strong>
                                    {data.metrics?.[key] ?? "—"}
                                </strong>
                            </div>
                        ))}

                    </div>
                )}

            </BookingState>

            <form
                className="cb-filters"
                onSubmit={event => {

                    event.preventDefault();
                    updateFilter("search", search.trim());

                }}
            >

                <input
                    aria-label="Booking reference"
                    placeholder="Search booking reference"
                    maxLength={40}
                    value={search}
                    onChange={event => setSearch(event.target.value)}
                />

                <select
                    aria-label="Filter booking status"
                    value={filters.status}
                    onChange={event =>
                        updateFilter("status", event.target.value)
                    }
                >

                    <option value="">All statuses</option>

                    {Object.entries(STATUS_LABELS)
                        .map(([value, label]) => (
                            <option key={value} value={value}>
                                {label}
                            </option>
                        ))}

                </select>

                <select
                    aria-label="Sort bookings"
                    value={filters.sort}
                    onChange={event =>
                        updateFilter("sort", event.target.value)
                    }
                >
                    <option value="newest">Newest first</option>
                    <option value="oldest">Oldest first</option>
                </select>

                <button className="pb-button" type="submit">
                    Search
                </button>

            </form>

            {data && (
                <section className="cb-booking-list">

                    {!data.bookings.length && (
                        <div className="cb-panel">
                            <h2>No bookings found</h2>
                            <p>
                                Submit a workshop request
                                or adjust your filters.
                            </p>
                        </div>
                    )}

                    {data.bookings.map(booking => (
                        <article
                            className="cb-panel"
                            key={booking.booking_reference}
                        >

                            <div className="cb-card-header">

                                <span className="cb-reference-small">
                                    {booking.booking_reference}
                                </span>

                                <BookingStatus
                                    status={booking.status}
                                />

                            </div>

                            <h2>{booking.workshop_topic}</h2>

                            <p>
                                {booking.expert_name ||
                                    "Expert profile unavailable"}
                            </p>

                            <p>{booking.organization_name}</p>

                            <p>
                                {formatBookingDate(booking.starts_at)}
                            </p>

                            <p>
                                {Math.round(
                                    (new Date(booking.ends_at) -
                                        new Date(booking.starts_at)) / 60000
                                )} minutes
                            </p>

                            <p>
                                Submitted:{" "}
                                {formatBookingDate(booking.created_at)}
                            </p>

                            <p>
                                {booking.final_price_paise != null
                                    ? "Final price: "
                                    : "Indicative starting price: "}

                                {formatPrice(
                                    booking.final_price_paise ??
                                    booking.indicative_price_paise
                                )}
                            </p>

                            <Link
                                className="pb-button pb-button-outline"
                                to={`${CLIENT_BOOKINGS_PATH}/${booking.booking_reference}`}
                            >
                                View details
                            </Link>

                        </article>
                    ))}

                    {data.pagination.totalPages > 1 && (
                        <div className="cb-pagination">

                            <button
                                className="pb-button pb-button-outline"
                                disabled={filters.page <= 1}
                                onClick={() =>
                                    setFilters(current => ({
                                        ...current,
                                        page: current.page - 1
                                    }))
                                }
                            >
                                Previous
                            </button>

                            <span>
                                Page {filters.page} of{" "}
                                {data.pagination.totalPages}
                            </span>

                            <button
                                className="pb-button pb-button-outline"
                                disabled={
                                    filters.page >=
                                    data.pagination.totalPages
                                }
                                onClick={() =>
                                    setFilters(current => ({
                                        ...current,
                                        page: current.page + 1
                                    }))
                                }
                            >
                                Next
                            </button>

                        </div>
                    )}

                </section>
            )}

        </ClientBookingShell>
    );

}