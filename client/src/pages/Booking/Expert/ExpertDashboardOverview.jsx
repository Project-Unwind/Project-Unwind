import {
    Inbox,
    ClipboardList,
    MessagesSquare,
    CalendarCheck,
    CheckCircle,
    Archive
} from "lucide-react";
import useBookingClock from "../../../hooks/booking/useBookingClock";
import { Link } from "react-router-dom";

import {
    useExpertDashboard,
    useExpertBookings
} from "../../../hooks/booking/useExpertBooking";

import {
    EXPERT_WORKSPACE,
    BookingPageHeader,
    BookingLoading,
    BookingError,
    BookingEmpty,
    BookingStatus,
    BookingDetailsLink,
    formatBookingDate
} from "./ExpertBookingShared";


export default function ExpertDashboardOverview() {

    const dashboard = useExpertDashboard();

    const requests = useExpertBookings({
        status: "requested",
        limit: 5
    });

    const upcoming = useExpertBookings({
        status: "confirmed",
        sort: "upcoming",
        limit: 5
    });

    const metrics = dashboard.data;
const now = useBookingClock();
    const cards = [
        ["New requests", metrics?.requested, Inbox, "bookings"],
        ["Under review", metrics?.under_review, ClipboardList, "bookings"],
        [
    "Awaiting confirmation",
    metrics?.awaiting_confirmation,
    MessagesSquare,
    "active-bookings"
],
        ["Upcoming workshops", metrics?.upcoming, CalendarCheck, "calendar"],
        ["Completed", metrics?.completed, CheckCircle, "history"],
        [
            "Closed requests",
            metrics
                ? metrics.rejected + metrics.cancelled + metrics.expired
                : null,
            Archive,
            "history"
        ]
    ];

    function refresh() {

        dashboard.retry();
        requests.retry();
        upcoming.retry();

    }

    return (
        <div className="eb-page">

            <BookingPageHeader
                title="Workshop overview"
                description="Manage your workshop requests, schedules and professional engagements."
                onRefresh={refresh}
                loading={dashboard.loading}
            />

            <BookingError
                message={dashboard.error}
                onRetry={dashboard.retry}
            />

            {dashboard.loading ? (
                <BookingLoading />
            ) : metrics && (
                <div className="eb-metrics">

                    {cards.map(([label, value, Icon, path]) => (
                        <Link
                            key={label}
                            to={`${EXPERT_WORKSPACE}/${path}`}
                            className="eb-metric eb-metric-link"
                        >
                            <Icon size={23} />
                            <strong>{value ?? "—"}</strong>
                            <span>{label}</span>
                        </Link>
                    ))}

                </div>
            )}

            <DashboardSection
                title="Recent incoming requests"
                resource={requests}
                emptyTitle="No new requests"
            />

            <DashboardSection
                title="Upcoming workshops"
                resource={upcoming}
                emptyTitle="No upcoming workshops"
                futureOnly
            />

        </div>
    );

}


function DashboardSection({
    title,
    resource,
    emptyTitle,
    futureOnly = false
}) {

    const bookings = (resource.data?.bookings ?? [])
        .filter(item =>
            !futureOnly ||
           new Date(item.starts_at).getTime() > now
        );
const now = useBookingClock();
    return (
        <section className="eb-panel">

            <h2>{title}</h2>

            {resource.loading ? (
                <BookingLoading />
            ) : resource.error ? (
                <BookingError
                    message={resource.error}
                    onRetry={resource.retry}
                />
            ) : bookings.length === 0 ? (
                <BookingEmpty title={emptyTitle} />
            ) : (
                <div className="eb-list">

                    {bookings.map(booking => (
                        <article
                            className="eb-list-row"
                            key={booking.booking_reference}
                        >
                            <div>
                                <strong>{booking.organization_name}</strong>
                                <p>{booking.workshop_topic}</p>
                                <small>
                                    {formatBookingDate(booking.starts_at)}
                                </small>
                            </div>

                            <BookingStatus status={booking.status} />

                            <BookingDetailsLink
                                reference={booking.booking_reference}
                            />
                        </article>
                    ))}

                </div>
            )}

        </section>
    );

}