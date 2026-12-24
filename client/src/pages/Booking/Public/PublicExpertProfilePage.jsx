import {
    useCallback,
    useState
} from "react";

import {
    Link,
    useParams
} from "react-router-dom";

import {
    ArrowLeft,
    UserRound,
    MapPin,
    GraduationCap,
    Award,
    CalendarDays,
    Clock3,
    Info
} from "lucide-react";

import {
    getPublicExpert,
    getPublicExpertAvailability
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


function formatDate(date) {

    return new Intl.DateTimeFormat("en-IN", {

        weekday: "short",

        day: "numeric",

        month: "short",

        timeZone: "Asia/Kolkata"

    }).format(new Date(`${date}T00:00:00+05:30`));

}


function Availability({ expertId }) {

    const [duration, setDuration] = useState(60);

    const [selectedDate, setSelectedDate] = useState("");


    const loadAvailability = useCallback(

        signal => getPublicExpertAvailability(
            expertId,
            signal
        ),

        [expertId]

    );


    const resource = useBookingResource(loadAvailability);


    const days = (resource.data?.days ?? [])

        .map(day => ({

            ...day,

            slots: day.slots.filter(
                slot => slot.duration === duration
            )

        }))

        .filter(day => day.slots.length > 0);


    const activeDay = days.find(
        day => day.date === selectedDate
    ) ?? days[0];


    return (

        <section className="pb-profile-section">

            <h2>

                <CalendarDays size={23} />

                Workshop availability

            </h2>

            <p className="pb-muted">

                Indicative availability for the next 30 days.
                All times are in IST.

            </p>


            <div className="pb-duration-options">

                {[60, 90, 180].map(minutes => (

                    <button
                        key={minutes}
                        type="button"
                        aria-pressed={duration === minutes}
                        className={`pb-chip ${
                            duration === minutes
                                ? "pb-chip-active"
                                : ""
                        }`}
                        onClick={() => {

                            setDuration(minutes);

                            setSelectedDate("");

                        }}
                    >

                        {minutes} min

                    </button>

                ))}

            </div>


            <BookingState {...resource}>

                {resource.data && (

                    days.length === 0 ? (

                        <div className="pb-state">

                            <CalendarDays size={32} />

                            <p>

                                No indicative availability for
                                this duration.

                            </p>

                        </div>

                    ) : (

                        <>

                            <div className="pb-date-options">

                                {days.map(day => (

                                    <button
                                        key={day.date}
                                        type="button"
                                        aria-pressed={
                                            activeDay?.date === day.date
                                        }
                                        className={`pb-chip ${
                                            activeDay?.date === day.date
                                                ? "pb-chip-active"
                                                : ""
                                        }`}
                                        onClick={() => setSelectedDate(day.date)}
                                    >

                                        {formatDate(day.date)}

                                    </button>

                                ))}

                            </div>

                            <div className="pb-time-grid">

                                {activeDay?.slots.map(slot => (

                                    <div
                                        className="pb-time-slot"
                                        key={`${slot.startTime}-${slot.endTime}`}
                                    >

                                        <Clock3 size={15} />

                                        {slot.startTime} – {slot.endTime}

                                    </div>

                                ))}

                            </div>

                        </>

                    )

                )}

            </BookingState>

            <div className="pb-inline-notice">

                <Info size={18} />

                <span>

                    Displayed times are informational.
                    Selecting a date does not reserve a workshop.

                </span>

            </div>

        </section>

    );

}


export default function PublicExpertProfilePage() {

    const { expertId } = useParams();


    const loadExpert = useCallback(

        signal => getPublicExpert(expertId, signal),

        [expertId]

    );


    const resource = useBookingResource(loadExpert);

    const expert = resource.data;


   useBookingTitle(

    expert?.display_name

        ? `${expert.display_name} — Expert Profile`

        : "Expert Profile",

    expert?.professional_summary?.slice(0, 160) ||

        "Explore professional qualifications, expertise and educational workshop availability on Unwind."

);


    return (

        <BookingShell>

            <Link
                to={EXPERTS_PATH}
                className="pb-back pb-profile-back"
            >

                <ArrowLeft size={17} />

                Back to experts

            </Link>


            {resource.status === 404 ? (

                <div className="pb-state">

                    <h1>Expert not available</h1>

                    <p>

                        This profile is not currently published.

                    </p>

                    <Link
                        className="pb-button"
                        to={EXPERTS_PATH}
                    >

                        Explore other experts

                    </Link>

                </div>

            ) : (

                <BookingState {...resource}>

                    {expert && (

                        <>

                            <section className="pb-profile-hero">

                                <div className="pb-profile-avatar">

                                    <UserRound size={60} />

                                </div>

                                <div>

                                    <span className="pb-eyebrow">

                                        {expert.professional_category}

                                    </span>

                                    <h1>{expert.display_name}</h1>

                                    <h2>{expert.professional_title}</h2>

                                    <div className="pb-expert-meta">

                                        <span>

                                            <MapPin size={17} />

                                            {[

                                                expert.city,

                                                expert.state,

                                                expert.country

                                            ].filter(Boolean).join(", ")}

                                        </span>

                                        {expert.years_of_experience != null && (

                                            <span>

                                                {expert.years_of_experience}

                                                {" years of experience"}

                                            </span>

                                        )}

                                    </div>

                                </div>

                            </section>


                            <div className="pb-profile-layout">

                                <div className="pb-profile-content">

                                    <section className="pb-profile-section">

                                        <h2>About the expert</h2>

                                        <p>

                                            {

                                                expert.biography ||

                                                expert.professional_summary ||

                                                "No biography provided."

                                            }

                                        </p>

                                    </section>


                                    <section className="pb-profile-section">

                                        <h2>Specialization</h2>

                                        <p>

                                            {

                                                expert.specialization ||

                                                "Not specified."

                                            }

                                        </p>

                                        <h3>Languages</h3>

                                        <div className="pb-duration-options">

                                            {(expert.languages ?? [])

                                                .filter(
                                                    language =>
                                                        typeof language === "string"
                                                )

                                                .map(language => (

                                                    <span
                                                        className="pb-chip"
                                                        key={language}
                                                    >

                                                        {language}

                                                    </span>

                                                ))}

                                        </div>

                                    </section>


                                    <section className="pb-profile-section">

                                        <h2>

                                            <GraduationCap size={23} />

                                            Qualifications

                                        </h2>

                                        {(expert.qualifications ?? []).length === 0 && (

                                            <p>No public qualifications listed.</p>

                                        )}

                                        {(expert.qualifications ?? []).map((item, index) => (

                                            <div
                                                className="pb-record"
                                                key={index}
                                            >

                                                <strong>

                                                    {item.qualificationName}

                                                </strong>

                                                <p>{item.institutionName}</p>

                                                <span>

                                                    {[

                                                        item.specialization,

                                                        item.completionYear

                                                    ].filter(Boolean).join(" · ")}

                                                </span>

                                            </div>

                                        ))}

                                    </section>


                                    <section className="pb-profile-section">

                                        <h2>

                                            <Award size={23} />

                                            Credentials

                                        </h2>

                                        {(expert.credentials ?? []).length === 0 && (

                                            <p>No public credentials listed.</p>

                                        )}

                                        {(expert.credentials ?? []).map((item, index) => (

                                            <div
                                                className="pb-record"
                                                key={index}
                                            >

                                                <strong>{item.credentialName}</strong>

                                                <p>{item.issuingAuthority}</p>

                                            </div>

                                        ))}

                                    </section>


                                    <Availability
                                        key={expertId}
                                        expertId={expertId}
                                    />

                                </div>


                                <aside className="pb-request-panel">

                                    <span className="pb-eyebrow">

                                        UNWIND WORKSHOPS

                                    </span>

                                    <h2>Request a workshop</h2>

                                    <p>

                                        Offline educational workshops
                                        for organizations and communities.

                                    </p>

                                    <div className="pb-record">

                                        <strong>Duration</strong>

                                        <p>60, 90 or 180 minutes</p>

                                    </div>

                                    <div className="pb-record">

                                        <strong>Pricing</strong>

                                        <p>Quotation based</p>

                                    </div>

                                    <button
                                        className="pb-button"
                                        disabled
                                    >

                                        Request workshop — coming soon

                                    </button>

                                    <p className="pb-muted">

                                        Workshop requests are not yet enabled.

                                    </p>

                                </aside>

                            </div>

                        </>

                    )}

                </BookingState>

            )}

        </BookingShell>

    );

}