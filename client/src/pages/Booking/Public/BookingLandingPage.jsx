import { useState } from "react";
import { Link } from "react-router-dom";

import {
    ArrowRight, CalendarDays, Clock3, GraduationCap, Building2,
    HeartHandshake, UsersRound, ShieldCheck, MapPin
} from "lucide-react";

import { getWorkshopConfig } from "../../../services/booking/publicBooking.service";
import { useTheme } from "../../../context/ThemeContext";
import { BookingShell, BookingState, EXPERTS_PATH } from "./PublicBookingShared";
import { useBookingResource, useBookingTitle } from "../../../hooks/booking/usePublicBooking";
import BookingScene from "./BookingScene";
import "./BookingLandingPage.css";

const organizations = [
    { icon: GraduationCap, title: "Colleges", description: "Support student wellbeing and emotional awareness." },
    { icon: Building2, title: "Organizations", description: "Encourage healthier and more supportive workplaces." },
    { icon: HeartHandshake, title: "NGOs", description: "Make wellness education accessible to communities." },
    { icon: UsersRound, title: "Institutions and groups", description: "Explore structured educational wellness workshops." }
];

const steps = [
    ["1", "Discover", "Browse published professional profiles."],
    ["2", "Explore", "Check expertise and indicative availability."],
    ["3", "Request", "Coming soon: workshop requests are not open yet."]
];

export default function BookingLandingPage() {

    useBookingTitle(
        "Book a Session — Wellness Workshops",
        "Explore in-person educational wellness workshops for colleges, institutions, organizations and NGOs with Unwind."
    );

    const config = useBookingResource(getWorkshopConfig);
    const { isDark } = useTheme();
    const [audience, setAudience] = useState(0);

    const facts = config.data && [
        { icon: CalendarDays, title: "Monday–Friday", description: "Weekends are unavailable." },
        { icon: Clock3, title: `${config.data.workingHours.start} – ${config.data.workingHours.end} IST`, description: "Standard workshop hours." },
        { icon: UsersRound, title: `${config.data.durations.join(" / ")} min`, description: "Flexible workshop durations." },
        { icon: MapPin, title: "In person", description: "Offline educational workshops only." }
    ];

    const cards = (items) => (
        <div className="wl-grid">
            {items.map(({ icon: Icon, title, description }) => (
                <article className="wl-card" key={title}>
                    <Icon size={28} aria-hidden="true" />
                    <h3>{title}</h3>
                    <p>{description}</p>
                </article>
            ))}
        </div>
    );

    return (
        <BookingShell>
            <div className="wl" data-mode={isDark ? "dark" : "light"}>

                <section className="wl-hero">
                    <div>
                        <h1>Make space for <em>collective wellbeing.</em></h1>
                        <p>
                            In-person wellness workshops led by professionals
                            you can get to know first.
                        </p>

                        <strong id="wl-who">Who is it for?</strong>
                        <div className="wl-chips" role="group" aria-labelledby="wl-who">
                            {organizations.map(({ icon: Icon, title }, index) => (
                                <button
                                    type="button"
                                    key={title}
                                    aria-pressed={audience === index}
                                    onClick={() => setAudience(index)}
                                >
                                    <Icon size={17} aria-hidden="true" />
                                    {title}
                                </button>
                            ))}
                        </div>
                        <p className="wl-pick" aria-live="polite">{organizations[audience].description}</p>

                        <div className="wl-actions">
                            <Link to={EXPERTS_PATH} className="wl-btn">
                                Explore experts <ArrowRight size={19} />
                            </Link>
                            <a href="#workshop-details" className="wl-btn wl-btn-ghost">
                                Times and format
                            </a>
                        </div>
                    </div>

                    <div className="wl-visual">
                        <BookingScene dark={isDark} />
                        {facts && [facts[3], facts[0], facts[2]].map(({ icon: Icon, title }, index) => (
                            <span className={`wl-float wl-float-${index}`} key={title}>
                                <Icon size={18} aria-hidden="true" />
                                {title}
                            </span>
                        ))}
                    </div>
                </section>

                <section>
                    <h2>Three simple steps</h2>
                    <ol className="wl-steps">
                        {steps.map(([number, title, description]) => (
                            <li key={number}>
                                <span aria-hidden="true">{number}</span>
                                <h3>{title}</h3>
                                <p>{description}</p>
                            </li>
                        ))}
                    </ol>
                </section>

                <section id="workshop-details">
                    <h2>What to expect</h2>
                    <BookingState {...config}>
                        {facts && cards(facts)}
                    </BookingState>
                </section>

                <section className="wl-notice">
                    <ShieldCheck size={30} aria-hidden="true" />
                    <div>
                        <h3>Education, not clinical treatment.</h3>
                        <p>
                            Unwind workshops support general wellness education and
                            awareness. They do not provide therapy, diagnosis,
                            treatment or emergency care.
                        </p>
                    </div>
                </section>

                <section className="wl-end">
                    <h2>Find the right expert for your community.</h2>
                    <Link to={EXPERTS_PATH} className="wl-btn">
                        Explore experts <ArrowRight size={18} />
                    </Link>
                </section>

            </div>
        </BookingShell>
    );
}