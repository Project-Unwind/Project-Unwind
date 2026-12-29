import {
    useCallback,
    useRef,
    useState
} from "react";

import {
    useNavigate,
    useParams
} from "react-router-dom";

import { useAuth } from "../../../context/AuthContext";

import {
    getPublicExpert,
    getPublicExpertAvailability,
    getWorkshopConfig
} from "../../../services/booking/publicBooking.service";

import {
    useBookingResource,
    useBookingTitle
} from "../../../hooks/booking/usePublicBooking";

import {
    useBookingMutation
} from "../../../hooks/booking/useClientBooking";

import {
    BookingState
} from "../Public/PublicBookingShared";

import {
    ClientBookingShell,
    BookingError,
    REQUEST_PATH
} from "./ClientBookingShared";

import {
    FORM_STEPS,
    ExpertStep,
    OrganizationStep,
    RequirementsStep,
    VenueStep,
    ScheduleStep,
    ReviewStep
} from "./BookingFormSteps";


function BookingForm({ expertId, expert, availability, config }) {

    const { user } = useAuth();

    const navigate = useNavigate();

    const [step, setStep] = useState(0);

    const [validationError, setValidationError] =
        useState("");

    const mutation = useBookingMutation();

    const submission = useRef(null);

    const [data, setData] = useState(() => ({
        organizationType: "",
        organizationName: "",
        organizationWebsite: "",
        organizationAddress: "",
        contactName:
            user?.display_name ||
            user?.displayName ||
            user?.full_name ||
            user?.fullName ||
            user?.username ||
            "",
        contactDesignation: "",
        contactEmail: user?.email || "",
        contactPhone: "",
        workshopTopic: "",
        workshopObjective: "",
        participantCount: "",
        audience: "",
        preferredLanguage: "",
        specificRequirements: "",
        additionalInformation: "",
        duration: "60",
        venueName: "",
        venueAddress: "",
        venueCity: "",
        venueState: "",
        venuePostalCode: "",
        venueMapsUrl: "",
        venueType: "",
        venueFacilities: [],
        logisticsNotes: "",
        preferredSlot: null,
        alternatives: [],
        acknowledged: false
    }));

    function update(name, value) {

        setValidationError("");
        mutation.clearError();

        setData(current => ({
            ...current,
            [name]: value,

            ...(name === "duration"
                ? {
                    preferredSlot: null,
                    alternatives: []
                }
                : {}),

            ...(name !== "acknowledged"
                ? { acknowledged: false }
                : {})
        }));

    }

    async function handleSubmit(event) {

        event.preventDefault();

        if (mutation.pending) return;

        setValidationError("");

        if (step === 4 && !data.preferredSlot) {

            setValidationError(
                "Select your preferred workshop slot."
            );

            return;

        }

        if (step < FORM_STEPS.length - 1) {

            setStep(current => current + 1);

            return;

        }

        if (!data.acknowledged || !data.preferredSlot) {

            setValidationError(
                "Complete the schedule and acknowledgement."
            );

            return;

        }

        const payload = {
            ...data,
            expertId,
            participantCount: Number(data.participantCount),
            duration: Number(data.duration),
            venueFacilities: data.venueFacilities.join(", ")
        };

        for (const key of Object.keys(payload)) {

            if (typeof payload[key] === "string") {
                payload[key] = payload[key].trim();
            }

            if (payload[key] === "") {
                delete payload[key];
            }

        }

        const fingerprint = JSON.stringify(payload);

        if (submission.current?.fingerprint !== fingerprint) {

            submission.current = {
                fingerprint,
                key: crypto.randomUUID()
            };

        }

        const result = await mutation.submit({
            ...payload,
            idempotencyKey: submission.current.key
        });

        if (result?.bookingReference) {

            navigate(
                `${REQUEST_PATH}/success/${result.bookingReference}`,
                { replace: true }
            );

        }

    }

    const stepProps = { data, update };

    return (
        <div className="cb-layout">

            <header className="cb-page-heading">

                <span className="pb-eyebrow">
                    Educational wellness workshops
                </span>

                <h1>Request a workshop</h1>

                <p>
                    Step {step + 1} of {FORM_STEPS.length}
                    {" · "}{FORM_STEPS[step]}
                </p>

            </header>

            <ol className="cb-progress">

                {FORM_STEPS.map((label, index) => (
                    <li
                        key={label}
                        className={
                            index === step
                                ? "cb-step-current"
                                : index < step
                                    ? "cb-step-complete"
                                    : ""
                        }
                        aria-current={
                            index === step ? "step" : undefined
                        }
                    >
                        <span>{index + 1}</span>
                        {label}
                    </li>
                ))}

            </ol>

            <form
                className="cb-panel"
                onSubmit={handleSubmit}
                aria-busy={mutation.pending}
            >

                <fieldset
                    className="cb-form-content"
                    disabled={mutation.pending}
                >

                    {step === 0 && (
                        <ExpertStep expert={expert} />
                    )}

                    {step === 1 && (
                        <OrganizationStep {...stepProps} />
                    )}

                    {step === 2 && (
                        <RequirementsStep {...stepProps} />
                    )}

                    {step === 3 && (
                        <VenueStep {...stepProps} />
                    )}

                    {step === 4 && (
                        <ScheduleStep
                            {...stepProps}
                            availability={availability}
                        />
                    )}

                    {step === 5 && (
                        <ReviewStep
                            {...stepProps}
                            expert={expert}
                            config={config}
                        />
                    )}

                </fieldset>

                <BookingError
                    message={validationError || mutation.error}
                />

                <div className="cb-actions">

                    {step > 0 && (
                        <button
                            type="button"
                            className="pb-button pb-button-outline"
                            disabled={mutation.pending}
                            onClick={() => {

                                setStep(current => current - 1);
                                setValidationError("");
                                mutation.clearError();

                            }}
                        >
                            Back
                        </button>
                    )}

                    <button
                        type="submit"
                        className="pb-button"
                        disabled={mutation.pending}
                    >
                        {mutation.pending
                            ? "Submitting securely..."
                            : step === FORM_STEPS.length - 1
                                ? "Submit workshop request"
                                : "Continue"}
                    </button>

                </div>

            </form>

        </div>
    );

}


export default function BookingRequestPage() {

    const { expertId } = useParams();

    useBookingTitle(
        "Request a workshop",
        "Submit an educational wellness workshop request."
    );

    const loader = useCallback(
        async signal => {

            const [expert, availability, config] =
                await Promise.all([
                    getPublicExpert(expertId, signal),
                    getPublicExpertAvailability(expertId, signal),
                    getWorkshopConfig(signal)
                ]);

            return { expert, availability, config };

        },
        [expertId]
    );

    const resource = useBookingResource(loader);

    return (
        <ClientBookingShell>

            <BookingState
                loading={resource.loading}
                error={resource.error}
                retry={resource.retry}
            >

                {resource.data && (
                    <BookingForm
                        key={expertId}
                        expertId={expertId}
                        {...resource.data}
                    />
                )}

            </BookingState>

        </ClientBookingShell>
    );

}