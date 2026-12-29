import { Link } from "react-router-dom";

import {
    ArrowRight,
    CalendarDays,
    Clock3,
    GraduationCap,
    Building2,
    HeartHandshake,
    UsersRound,
    ShieldCheck,
    MapPin
} from "lucide-react";

import {
    getWorkshopConfig
} from "../../../services/booking/publicBooking.service";

import {
    BookingShell,
    BookingState,
    EXPERTS_PATH
} from "./PublicBookingShared";

import {
    useBookingResource,
    useBookingTitle
} from "../../../hooks/booking/usePublicBooking";

const organizations = [

    {
        icon: GraduationCap,
        title: "Colleges",
        description:
            "Support student wellbeing and emotional awareness."
    },

    {
        icon: Building2,
        title: "Organizations",
        description:
            "Encourage healthier and more supportive workplaces."
    },

    {
        icon: HeartHandshake,
        title: "NGOs",
        description:
            "Make wellness education accessible to communities."
    },

    {
        icon: UsersRound,
        title: "Institutions and groups",
        description:
            "Explore structured educational wellness workshops."
    }

];


export default function BookingLandingPage() {

    useBookingTitle(
    "Book a Session — Wellness Workshops",
    "Explore in-person educational wellness workshops for colleges, institutions, organizations and NGOs with Unwind."
);

    const config = useBookingResource(getWorkshopConfig);


    return (

        <BookingShell>

            <section className="pb-hero">

                <div>

                    <span className="pb-eyebrow">

                        UNWIND WORKSHOPS

                    </span>

                    <h1>

                        Make space for

                        <em> collective wellbeing.</em>

                    </h1>

                    <p>

                        Discover wellness professionals and
                        explore in-person educational workshops
                        designed for colleges, institutions,
                        organizations and communities.

                    </p>

                    <div className="pb-actions">

                        <Link
                            to={EXPERTS_PATH}
                            className="pb-button"
                        >

                            Explore experts

                            <ArrowRight size={19} />

                        </Link>

                        <a
                            href="#workshop-details"
                            className="pb-button pb-button-outline"
                        >

                            How it works

                        </a>

                    </div>

                </div>

                <div className="pb-hero-art" aria-hidden="true">

                    <div className="pb-art-orbit pb-art-orbit-one" />

                    <div className="pb-art-orbit pb-art-orbit-two" />

                    <div className="pb-art-center">

                        <HeartHandshake size={78} strokeWidth={1.2} />

                    </div>

                    <span className="pb-art-label">

                        Learn. Connect. Grow.

                    </span>

                </div>

            </section>


            <section className="pb-section">

                <div className="pb-section-heading">

                    <span className="pb-eyebrow">
                        BUILT FOR COMMUNITIES
                    </span>

                    <h2>Wellbeing belongs everywhere.</h2>

                </div>

                <div className="pb-grid pb-grid-four">

                    {organizations.map(item => {

                        const Icon = item.icon;

                        return (

                            <article
                                className="pb-panel"
                                key={item.title}
                            >

                                <Icon size={28} />

                                <h3>{item.title}</h3>

                                <p>{item.description}</p>

                            </article>

                        );

                    })}

                </div>

            </section>


            <section
                className="pb-section"
                id="workshop-details"
            >

                <div className="pb-section-heading">

                    <span className="pb-eyebrow">
                        WORKSHOP INFORMATION
                    </span>

                    <h2>Designed around your community.</h2>

                </div>

                <BookingState {...config}>

                    {config.data && (

                        <div className="pb-grid pb-grid-four">

                            <article className="pb-panel">

                                <CalendarDays size={27} />

                                <h3>Monday–Friday</h3>

                                <p>Weekends are unavailable.</p>

                            </article>

                            <article className="pb-panel">

                                <Clock3 size={27} />

                                <h3>

                                    {config.data.workingHours.start}

                                    {" – "}

                                    {config.data.workingHours.end}

                                    {" IST"}

                                </h3>

                                <p>Standard workshop hours.</p>

                            </article>

                            <article className="pb-panel">

                                <UsersRound size={27} />

                                <h3>

                                    {config.data.durations.join(" / ")} min

                                </h3>

                                <p>Flexible workshop durations.</p>

                            </article>

                            <article className="pb-panel">

                                <MapPin size={27} />

                                <h3>In person</h3>

                                <p>Offline educational workshops only.</p>

                            </article>

                        </div>

                    )}

                </BookingState>

            </section>


            <section className="pb-section">

                <div className="pb-section-heading">

                    <h2>How it works</h2>

                </div>

                <div className="pb-grid">

                    {[

                        [
                            "01",
                            "Discover",
                            "Explore published professional profiles."
                        ],

                        [
                            "02",
                            "Explore",
                            "Review expertise and indicative availability."
                        ],

                        [
                            "03",
                            "Request",
                            "Workshop requests will become available soon."
                        ]

                    ].map(([number, title, description]) => (

                        <article
                            className="pb-panel"
                            key={number}
                        >

                            <span className="pb-step-number">
                                {number}
                            </span>

                            <h3>{title}</h3>

                            <p>{description}</p>

                        </article>

                    ))}

                </div>

            </section>


            <section className="pb-notice">

                <ShieldCheck size={30} />

                <div>

                    <h3>Education, not clinical treatment.</h3>

                    <p>

                        Unwind workshops support general wellness
                        education and awareness. They do not provide
                        therapy, diagnosis, treatment or emergency care.

                    </p>

                </div>

            </section>


            <section className="pb-final-cta">

                <h2>Find the right expert for your community.</h2>

                <Link
                    to={EXPERTS_PATH}
                    className="pb-button"
                >

                    Explore experts

                    <ArrowRight size={18} />

                </Link>

            </section>

        </BookingShell>

    );

}