import { Link } from "react-router-dom";

import {
    RefreshCw,
    Inbox,
    AlertCircle,
    ArrowRight
} from "lucide-react";

import "./ExpertBooking.css";

export const EXPERT_WORKSPACE =
    "/expert/workspace";

export const EXPERT_BOOKINGS_PATH =
    `${EXPERT_WORKSPACE}/bookings`;

export const STATUS_LABELS = Object.freeze({
    requested: "New request",
    under_review: "Under review",
    negotiating: "Accepted — Awaiting quotation",
    awaiting_confirmation: "Awaiting confirmation",
    awaiting_payment: "Awaiting payment",
    confirmed: "Confirmed",
    in_progress: "In progress",
    completed: "Completed",
    rejected: "Rejected",
    cancelled: "Cancelled",
    expired: "Expired",
    reschedule_requested: "Reschedule requested"
});

export const ACTIVE_STATUSES = Object.freeze([
    "negotiating",
    "awaiting_confirmation",
    "awaiting_payment",
    "confirmed",
    "in_progress",
    "reschedule_requested"
]);

export const CLOSED_STATUSES = Object.freeze([
    "completed",
    "rejected",
    "cancelled",
    "expired"
]);

export function formatBookingDate(value) {
    if (!value) return "Not available";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "Not available";
    }

    return new Intl.DateTimeFormat("en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Kolkata"
    }).format(date) + " IST";
}

export function formatBookingPrice(paise) {
    if (paise == null) {
        return "Quotation pending";
    }

    return new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 2
    }).format(Number(paise) / 100);
}

export function BookingStatus({ status }) {
    return (
        <span
            className={`eb-status eb-status-${status}`}
        >
            {STATUS_LABELS[status] || "Unknown"}
        </span>
    );
}

export function BookingPageHeader({
    title,
    description,
    onRefresh,
    loading = false
}) {
    return (
        <header className="eb-page-header">
            <div>
                <span className="eb-eyebrow">
                    WORKSHOP MANAGEMENT
                </span>

                <h1>{title}</h1>

                {description && (
                    <p>{description}</p>
                )}
            </div>

            {onRefresh && (
                <button
                    type="button"
                    onClick={onRefresh}
                    disabled={loading}
                >
                    <RefreshCw
                        size={16}
                        className={
                            loading ? "eb-spinning" : ""
                        }
                    />

                    Refresh
                </button>
            )}
        </header>
    );
}

export function BookingLoading() {
    return (
        <div
            className="eb-loading"
            role="status"
            aria-label="Loading booking information"
        >
            {[1, 2, 3].map(item => (
                <div
                    key={item}
                    className="eb-skeleton"
                />
            ))}
        </div>
    );
}

export function BookingError({
    message,
    onRetry
}) {
    if (!message) return null;

    return (
        <section
            className="eb-error"
            role="alert"
        >
            <AlertCircle size={22} />

            <div>
                <strong>Unable to complete request</strong>
                <p>{message}</p>
            </div>

            {onRetry && (
                <button
                    type="button"
                    onClick={onRetry}
                >
                    Try again
                </button>
            )}
        </section>
    );
}

export function BookingEmpty({
    title = "No bookings found",
    description = "There are no bookings to display."
}) {
    return (
        <section className="eb-empty">
            <Inbox size={36} />

            <h3>{title}</h3>

            <p>{description}</p>
        </section>
    );
}

export function BookingRecordList({ records }) {
    return (
        <dl className="eb-records">
            {records.map(([label, value]) => (
                <div key={label}>
                    <dt>{label}</dt>
                    <dd>
                        {value == null || value === ""
                            ? "Not provided"
                            : value}
                    </dd>
                </div>
            ))}
        </dl>
    );
}

export function BookingDetailsLink({ reference }) {
    return (
        <Link
            className="eb-details-link"
            to={
                `${EXPERT_BOOKINGS_PATH}/` +
                encodeURIComponent(reference)
            }
        >
            View details
            <ArrowRight size={16} />
        </Link>
    );
}