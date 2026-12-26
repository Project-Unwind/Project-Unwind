import { useState } from "react";

import {
    Search,
    MapPin,
    Users,
    CalendarDays,
    ChevronLeft,
    ChevronRight
} from "lucide-react";

import {
    useExpertBookings
} from "../../../hooks/booking/useExpertBooking";

import {
    STATUS_LABELS,
    BookingPageHeader,
    BookingLoading,
    BookingError,
    BookingEmpty,
    BookingStatus,
    BookingDetailsLink,
    formatBookingDate,
    formatBookingPrice
} from "./ExpertBookingShared";


export function ExpertBookingList({
    title,
    description,
    statuses,
    initialSort = "newest"
}) {

    const [status, setStatus] = useState(statuses[0]);

    const [searchInput, setSearchInput] = useState("");

    const [search, setSearch] = useState("");

    const [page, setPage] = useState(1);

    const [sort, setSort] = useState(initialSort);

    const resource = useExpertBookings({
        status,
        search,
        page,
        sort,
        limit: 10
    });

    const bookings = resource.data?.bookings ?? [];

    const pagination = resource.data?.pagination;

    function submitSearch(event) {

        event.preventDefault();

        setPage(1);
        setSearch(searchInput.trim());

    }

    return (
        <div className="eb-page">

            <BookingPageHeader
                title={title}
                description={description}
                onRefresh={resource.retry}
                loading={resource.loading}
            />

            <section className="eb-panel">

                <div className="eb-filters">

                    <form
                        className="eb-search"
                        onSubmit={submitSearch}
                    >
                        <input
                            value={searchInput}
                            onChange={event =>
                                setSearchInput(event.target.value)
                            }
                            maxLength={100}
                            placeholder="Search organization, topic or reference"
                            aria-label="Search bookings"
                        />

                        <button type="submit">
                            <Search size={17} />
                            Search
                        </button>
                    </form>

                    <select
                        aria-label="Booking status"
                        value={status}
                        onChange={event => {
                            setStatus(event.target.value);
                            setPage(1);
                        }}
                    >
                        {statuses.map(item => (
                            <option key={item} value={item}>
                                {STATUS_LABELS[item]}
                            </option>
                        ))}
                    </select>

                    <select
                        aria-label="Sort bookings"
                        value={sort}
                        onChange={event => {
                            setSort(event.target.value);
                            setPage(1);
                        }}
                    >
                        <option value="newest">Newest first</option>
                        <option value="oldest">Oldest first</option>
                        <option value="upcoming">Workshop date</option>
                    </select>

                </div>

                {resource.loading ? (
                    <BookingLoading />
                ) : resource.error ? (
                    <BookingError
                        message={resource.error}
                        onRetry={resource.retry}
                    />
                ) : bookings.length === 0 ? (
                    <BookingEmpty
                        description="No bookings match the selected filters."
                    />
                ) : (
                    <div className="eb-list">

                        {bookings.map(booking => (
                            <ExpertBookingCard
                                key={booking.booking_reference}
                                booking={booking}
                            />
                        ))}

                    </div>
                )}

                {pagination && (
                    <div className="eb-pagination">

                        <button
                            type="button"
                            disabled={page <= 1}
                            onClick={() => setPage(value => value - 1)}
                        >
                            <ChevronLeft size={17} />
                            Previous
                        </button>

                        <span>
                            Page {pagination.page} of{" "}
                            {Math.max(1, pagination.totalPages)}
                        </span>

                        <button
                            type="button"
                            disabled={page >= pagination.totalPages}
                            onClick={() => setPage(value => value + 1)}
                        >
                            Next
                            <ChevronRight size={17} />
                        </button>

                    </div>
                )}

            </section>

        </div>
    );

}


export function ExpertBookingCard({ booking }) {

    return (
        <article className="eb-booking-card">

            <div className="eb-card-heading">

                <div>
                    <small>{booking.booking_reference}</small>
                    <h3>{booking.organization_name}</h3>
                    <p>{booking.workshop_topic}</p>
                </div>

                <BookingStatus status={booking.status} />

            </div>

            <div className="eb-card-information">

                <span>
                    <CalendarDays size={16} />
                    {formatBookingDate(booking.starts_at)}
                </span>

                <span>
                    <MapPin size={16} />
                    {booking.venue_city}, {booking.venue_state}
                </span>

                <span>
                    <Users size={16} />
                    {booking.participant_count} participants
                </span>

            </div>

            <div className="eb-card-footer">

                <span>
                    {booking.final_price_paise != null
                        ? "Final price: "
                        : "Indicative price: "}

                    <strong>
                        {formatBookingPrice(
                            booking.final_price_paise ??
                            booking.indicative_price_paise
                        )}
                    </strong>
                </span>

                <BookingDetailsLink
                    reference={booking.booking_reference}
                />

            </div>

        </article>
    );

}


export default function ExpertBookingRequestsPage() {

    return (
        <ExpertBookingList
            title="Booking requests"
            description="Review incoming workshop requests and decide whether to proceed."
            statuses={["requested", "under_review"]}
        />
    );

}