import { Link } from "react-router-dom";

import {
    BookingShell
} from "../Public/PublicBookingShared";

import "./ClientBooking.css";

export const CLIENT_BOOKINGS_PATH =
    "/book-a-session/my-bookings";

export const REQUEST_PATH =
    "/book-a-session/request";

export const STATUS_LABELS = {
    requested: "Requested",
    under_review: "Under review",
   negotiating: "Legacy booking request",
awaiting_confirmation: "Accepted — Awaiting your confirmation",
awaiting_payment: "Awaiting advance payment",
    confirmed: "Confirmed",
    in_progress: "In progress",
    completed: "Completed",
    rejected: "Rejected",
    cancelled: "Cancelled",
    expired: "Expired",
    reschedule_requested: "Reschedule requested"
};

export function formatBookingDate(value) {
    if (!value) return "Not available";

    return new Intl.DateTimeFormat("en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Kolkata"
    }).format(new Date(value)) + " IST";
}

export function formatPrice(paise) {
   if (paise == null) return "Not available";

    return new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 2
    }).format(Number(paise) / 100);
}

export function BookingStatus({ status }) {
    return (
        <span className={`cb-status cb-status-${status}`}>
            {STATUS_LABELS[status] || status}
        </span>
    );
}

export function ClientBookingShell({ children }) {
    return (
        <BookingShell>
            <nav className="cb-navigation">
                <Link to="/book-a-session/experts">
                    Explore experts
                </Link>

                <Link to={CLIENT_BOOKINGS_PATH}>
                    My bookings
                </Link>
            </nav>

            {children}
        </BookingShell>
    );
}

export function BookingError({ message }) {
    if (!message) return null;

    return (
        <div className="cb-error" role="alert">
            {message}
        </div>
    );
}

export function Field({
    label,
    name,
    value,
    onChange,
    options,
    multiline = false,
    required = false,
    type = "text",
    ...props
}) {
    const attributes = {
        ...props,
        name,
        value: value ?? "",
        required,
        onChange: event =>
            onChange(name, event.target.value)
    };

    return (
        <label className="cb-field">
            <span>
                {label}{required ? " *" : ""}
            </span>

            {options ? (
                <select {...attributes}>
                    <option value="">Select an option</option>

                    {options.map(option => (
                        <option
                            key={option.value}
                            value={option.value}
                        >
                            {option.label}
                        </option>
                    ))}
                </select>
            ) : multiline ? (
                <textarea {...attributes} rows={4} />
            ) : (
                <input {...attributes} type={type} />
            )}
        </label>
    );
}

export function RecordList({ records }) {
    return (
        <dl className="cb-records">
            {records.map(([label, value]) => (
                <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value || "Not provided"}</dd>
                </div>
            ))}
        </dl>
    );
}