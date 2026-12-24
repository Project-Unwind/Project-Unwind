

import { Link } from "react-router-dom";

import {
    ArrowLeft,
    ArrowRight,
    MapPin,
    BriefcaseBusiness,
    UserRound
} from "lucide-react";
import {
  Sun,
  Moon
} from "lucide-react";

import UnwindLogo
  from "../../../components/common/UnwindLogo";

import {
  useTheme
} from "../../../context/ThemeContext";
import "./PublicBooking.css";


export const BOOKING_PATH = "/book-a-session";

export const EXPERTS_PATH = `${BOOKING_PATH}/experts`;


export function BookingShell({ children }) {
const {
  theme,
  toggleTheme
} = useTheme();
    return (

        <div className="public-booking">

           <header className="pb-header">
  <div className="pb-container pb-header-inner">

    <Link
      to="/"
      className="pb-brand"
      aria-label="Unwind home"
    >
   <UnwindLogo
  variant="symbol"
  theme="dark"
  className="pb-brand-logo"
  alt="Unwind"
/>

      <span className="pb-brand-name">
        Unwind
      </span>
    </Link>

    <nav aria-label="Workshop navigation">
      <Link to={BOOKING_PATH}>
        Workshops
      </Link>

      <Link to={EXPERTS_PATH}>
        Explore experts
      </Link>

      <Link to="/book-a-session/my-bookings">
    My bookings
</Link>
    </nav>

    <div className="pb-header-actions">

      <button
        type="button"
        className="pb-theme-toggle"
        onClick={toggleTheme}
        aria-label={
          theme === "dark"
            ? "Switch to light mode"
            : "Switch to dark mode"
        }
        title={
          theme === "dark"
            ? "Light mode"
            : "Dark mode"
        }
      >
        {theme === "dark"
          ? <Sun size={20} />
          : <Moon size={20} />}
      </button>

      <Link
        to="/"
        className="pb-back"
      >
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

                    <Link to="/privacy">
                        Privacy
                    </Link>

                    {" · "}

                    <Link to="/terms">
                        Terms
                    </Link>

                </div>

            </footer>

        </div>

    );

}


export function BookingState({
    loading,
    error,
    retry,
    children
}) {

    if (loading) {

        return (

            <div
                className="pb-state"
                role="status"
            >

                <div className="pb-spinner" />

                <p>Loading information...</p>

            </div>

        );

    }


    if (error) {

        return (

            <div
                className="pb-state"
                role="alert"
            >

                <h2>{error}</h2>

                {retry && (

                    <button
                        className="pb-button"
                        onClick={retry}
                    >
                        Try again
                    </button>

                )}

            </div>

        );

    }


    return children;

}


export function ExpertCard({ expert }) {

    const location = [
        expert.city,
        expert.state
    ].filter(Boolean).join(", ");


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