import { Link, NavLink } from "react-router-dom";
import { motion } from "framer-motion";

import {
    ArrowLeft,
    ArrowRight,
    MapPin,
    BriefcaseBusiness,
    UserRound,
    Sun,
    Moon
} from "lucide-react";

import UnwindLogo from "../../../components/common/UnwindLogo";
import { useTheme } from "../../../context/ThemeContext";
import "./PublicBooking.css";
import "./BookingHeader.css";


export const BOOKING_PATH = "/book-a-session";

export const EXPERTS_PATH = `${BOOKING_PATH}/experts`;

const links = [
    { to: BOOKING_PATH, label: "Workshops", end: true },
    { to: EXPERTS_PATH, label: "Explore experts" },
    { to: `${BOOKING_PATH}/my-bookings`, label: "My bookings" }
];


export function BookingShell({ children }) {

    const { theme, toggleTheme } = useTheme();
    const isDark = theme === "dark";

    return (

        <div className="public-booking">

            <header className="bh" data-mode={isDark ? "dark" : "light"}>
                <div className="bh-bar">

                    <Link to="/" className="bh-brand" aria-label="Unwind home">
                        <UnwindLogo variant="symbol" theme="dark" className="bh-logo" alt="" />
                        <span>Unwind</span>
                    </Link>

                    <nav className="bh-nav" aria-label="Workshop navigation">
                        {links.map(({ to, label, end }) => (
                            <NavLink key={to} to={to} end={end}>
                                {({ isActive }) => (
                                    <>
                                        {isActive && (
                                            <motion.i layoutId="bh-pill" className="bh-pill" aria-hidden="true" />
                                        )}
                                        <span>{label}</span>
                                    </>
                                )}
                            </NavLink>
                        ))}
                    </nav>

                    <div className="bh-actions">
                        <button
                            type="button"
                            className="bh-theme"
                            onClick={toggleTheme}
                            aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
                            title={isDark ? "Light mode" : "Dark mode"}
                        >
                            {isDark ? <Sun size={19} /> : <Moon size={19} />}
                        </button>

                        <Link to="/" className="bh-home">
                            <ArrowLeft size={16} />
                            Home
                        </Link>
                    </div>

                </div>
            </header>

            <main className="pb-container pb-main">

                {children}

            </main>

            <footer className="pb-footer">

                <div className="pb-container">

                    <strong>Unwind</strong>

                    <p>
                        Educational wellness workshops.
                        Not therapy or clinical treatment.
                    </p>

                    <Link to="/privacy">Privacy</Link>

                    {" · "}

                    <Link to="/terms">Terms</Link>

                </div>

            </footer>

        </div>

    );

}


export function BookingState({ loading, error, retry, children }) {

    if (loading) {

        return (
            <div className="pb-state" role="status">
                <div className="pb-spinner" />
                <p>Loading information...</p>
            </div>
        );

    }

    if (error) {

        return (
            <div className="pb-state" role="alert">
                <h2>{error}</h2>
                {retry && (
                    <button className="pb-button" onClick={retry}>
                        Try again
                    </button>
                )}
            </div>
        );

    }

    return children;

}


export function ExpertCard({ expert }) {

    const location = [expert.city, expert.state].filter(Boolean).join(", ");

    return (

        <article className="pb-expert-card">

            <div className="pb-expert-avatar">
                <UserRound size={32} />
            </div>

            <span className="pb-eyebrow">
                {expert.professional_category}
            </span>

            <h2>{expert.display_name}</h2>

            <p className="pb-professional-title">
                {expert.professional_title}
            </p>

            <p className="pb-card-summary">
                {
                    expert.professional_summary ||
                    expert.specialization ||
                    "Explore this expert's professional profile."
                }
            </p>

            <div className="pb-expert-meta">

                {location && (
                    <span>
                        <MapPin size={16} />
                        {location}
                    </span>
                )}

                {expert.years_of_experience != null && (
                    <span>
                        <BriefcaseBusiness size={16} />
                        {expert.years_of_experience} years of experience
                    </span>
                )}

            </div>

            <Link
                className="pb-button pb-button-outline"
                to={`${EXPERTS_PATH}/${expert.expert_id}`}
            >
                View profile
                <ArrowRight size={17} />
            </Link>

        </article>

    );

}