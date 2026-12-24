import { Link } from "react-router-dom";

import {
    Field,
    RecordList,
    formatPrice
} from "./ClientBookingShared";

export const FORM_STEPS = [
    "Expert",
    "Organization",
    "Requirements",
    "Venue",
    "Schedule",
    "Review"
];

const ORGANIZATIONS = [
    { value: "institution", label: "Institution" },
    { value: "college", label: "College" },
    { value: "organization", label: "Organization" },
    { value: "ngo", label: "NGO" },
    { value: "other", label: "Other" }
];

const FACILITIES = [
    "Projector",
    "Microphone",
    "Speakers",
    "Seating",
    "Whiteboard",
    "Internet",
    "Accessibility"
];


export function ExpertStep({ expert }) {

    return (
        <section className="cb-panel">

            <span className="pb-eyebrow">
                Selected expert
            </span>

            <h2>{expert.display_name}</h2>

            <p>{expert.professional_title}</p>

            <p>{expert.specialization}</p>

            <p>{expert.professional_summary}</p>

            <Link
                className="pb-button pb-button-outline"
                to="/book-a-session/experts"
            >
                Change expert
            </Link>

        </section>
    );

}


export function OrganizationStep({ data, update }) {

    const field = {
        onChange: update
    };

    return (
        <div className="cb-fields">

            <Field
                {...field}
                name="organizationType"
                label="Organization type"
                value={data.organizationType}
                options={ORGANIZATIONS}
                required
            />

            <Field
                {...field}
                name="organizationName"
                label="Organization name"
                value={data.organizationName}
                maxLength={200}
                required
            />

            <Field
                {...field}
                name="contactName"
                label="Contact person"
                value={data.contactName}
                maxLength={150}
                required
            />

            <Field
                {...field}
                name="contactDesignation"
                label="Designation"
                value={data.contactDesignation}
                maxLength={100}
            />

            <Field
                {...field}
                name="contactEmail"
                label="Contact email"
                type="email"
                value={data.contactEmail}
                maxLength={255}
                required
            />

            <Field
                {...field}
                name="contactPhone"
                label="Contact phone"
                type="tel"
                value={data.contactPhone}
                pattern="[+]?[0-9]{7,15}"
                placeholder="+919876543210"
                required
            />

            <Field
                {...field}
                name="organizationWebsite"
                label="Organization website"
                type="url"
                value={data.organizationWebsite}
                maxLength={500}
                placeholder="https://"
            />

            <Field
                {...field}
                name="organizationAddress"
                label="Organization address"
                value={data.organizationAddress}
                maxLength={1000}
                multiline
            />

        </div>
    );

}


export function RequirementsStep({ data, update }) {

    return (
        <div className="cb-fields">

            <Field
                name="workshopTopic"
                label="Workshop topic"
                value={data.workshopTopic}
                onChange={update}
                maxLength={200}
                placeholder="e.g. Stress management"
                required
            />

            <Field
                name="participantCount"
                label="Expected participants"
                type="number"
                min={1}
                max={10000}
                step={1}
                value={data.participantCount}
                onChange={update}
                required
            />

            <Field
                name="workshopObjective"
                label="Workshop objective"
                value={data.workshopObjective}
                onChange={update}
                maxLength={2000}
                multiline
                required
            />

            <Field
                name="audience"
                label="Target audience"
                value={data.audience}
                onChange={update}
                maxLength={200}
                required
            />

            <Field
                name="preferredLanguage"
                label="Preferred language"
                value={data.preferredLanguage}
                onChange={update}
                maxLength={50}
                required
            />

            <Field
                name="duration"
                label="Workshop duration"
                value={data.duration}
                onChange={update}
                options={[
                    { value: "60", label: "60 minutes" },
                    { value: "90", label: "90 minutes" },
                    { value: "180", label: "180 minutes" }
                ]}
                required
            />

            <Field
                name="specificRequirements"
                label="Specific requirements"
                value={data.specificRequirements}
                onChange={update}
                maxLength={2000}
                multiline
            />

            <Field
                name="additionalInformation"
                label="Additional information"
                value={data.additionalInformation}
                onChange={update}
                maxLength={2000}
                multiline
            />

            <p className="cb-note">
                Do not include medical records,
                diagnoses or sensitive participant information.
            </p>

        </div>
    );

}


export function VenueStep({ data, update }) {

    const selected = data.venueFacilities || [];

    return (
        <div className="cb-fields">

            {[
                ["venueName", "Venue name", 200],
                ["venueAddress", "Venue address", 1000],
                ["venueCity", "City", 100],
                ["venueState", "State", 100],
                ["venuePostalCode", "Postal code", 12]
            ].map(([name, label, maxLength]) => (
                <Field
                    key={name}
                    name={name}
                    label={label}
                    value={data[name]}
                    onChange={update}
                    maxLength={maxLength}
                    required
                />
            ))}

            <Field
                name="venueMapsUrl"
                label="Google Maps link"
                type="url"
                value={data.venueMapsUrl}
                onChange={update}
                maxLength={1000}
            />

            <Field
                name="venueType"
                label="Venue type"
                value={data.venueType}
                onChange={update}
                maxLength={50}
                placeholder="Auditorium, classroom, conference hall"
            />

            <fieldset className="cb-facilities">

                <legend>Available facilities</legend>

                {FACILITIES.map(facility => (
                    <label key={facility}>

                        <input
                            type="checkbox"
                            checked={selected.includes(facility)}
                            onChange={event => {

                                update(
                                    "venueFacilities",
                                    event.target.checked
                                        ? [...selected, facility]
                                        : selected.filter(
                                            item => item !== facility
                                        )
                                );

                            }}
                        />

                        {facility}

                    </label>
                ))}

            </fieldset>

            <Field
                name="logisticsNotes"
                label="Logistics and accessibility notes"
                value={data.logisticsNotes}
                onChange={update}
                maxLength={2000}
                multiline
            />

        </div>
    );

}


export function ScheduleStep({
    data,
    update,
    availability
}) {

    const slots = (availability?.days || [])
        .flatMap(day =>
            day.slots
                .filter(slot =>
                    Number(slot.duration) === Number(data.duration)
                )
                .map(slot => ({
                    date: day.date,
                    startTime: slot.startTime,
                    endTime: slot.endTime
                }))
        );

    const preferences = [
        data.preferredSlot,
        ...(data.alternatives || [])
    ];

    function slotKey(slot) {
        return slot
            ? `${slot.date}|${slot.startTime}`
            : "";
    }

    function selectSlot(index, value) {

        const slot = slots.find(
            item => slotKey(item) === value
        );

        const normalized = slot
            ? {
                date: slot.date,
                startTime: slot.startTime
            }
            : null;

        if (index === 0) {

            update("preferredSlot", normalized);
            update("alternatives", []);

        } else {

            const next = [...(data.alternatives || [])];

            if (normalized) {
                next[index - 1] = normalized;
            } else {
                next.splice(index - 1);
            }

            update("alternatives", next.filter(Boolean));

        }

    }

    return (
        <section className="cb-panel">

            <h2>Preferred workshop schedule</h2>

            <p>
                Monday to Friday, 11 AM to 5 PM IST.
                Requests require at least 72 hours' notice
                and can be made up to 30 days in advance.
            </p>

            {!slots.length && (
                <p role="status">
                    No available slots for this duration.
                    Choose another duration or expert.
                </p>
            )}

            {[0, 1, 2].map(index => {

                if (index > 0 && !preferences[index - 1]) {
                    return null;
                }

                const excludedDates = preferences
                    .filter((_, position) => position !== index)
                    .filter(Boolean)
                    .map(slot => slot.date);

                const options = slots
                    .filter(slot =>
                        !excludedDates.includes(slot.date)
                    )
                    .map(slot => ({
                        value: slotKey(slot),
                        label:
                            `${slot.date} · ${slot.startTime}–${slot.endTime} IST`
                    }));

                return (
                    <Field
                        key={index}
                        name={`slot-${index}`}
                        label={
                            index === 0
                                ? "Primary preferred slot"
                                : `Alternative date ${index}`
                        }
                        value={slotKey(preferences[index])}
                        options={options}
                        required={index === 0}
                        onChange={(_, value) =>
                            selectSlot(index, value)
                        }
                    />
                );

            })}

            <p className="cb-note">
                Availability is indicative. Submitting a
                request does not reserve the selected date.
            </p>

        </section>
    );

}


export function ReviewStep({
    data,
    expert,
    update,
    config
}) {

    const price = data.organizationType === "ngo"
        ? config?.pricing?.ngoStartingPricePaise
        : config?.pricing?.standardPricePaise;

    const schedule = slot =>
        slot ? `${slot.date} · ${slot.startTime} IST` : "";

    return (
        <section className="cb-panel">

            <h2>Review your request</h2>

            <RecordList records={[
                ["Expert", expert.display_name],
                ["Organization type", data.organizationType],
                ["Organization", data.organizationName],
                ["Website", data.organizationWebsite],
                ["Organization address", data.organizationAddress],
                ["Contact person", data.contactName],
                ["Designation", data.contactDesignation],
                ["Email", data.contactEmail],
                ["Phone", data.contactPhone],
                ["Topic", data.workshopTopic],
                ["Objective", data.workshopObjective],
                ["Participants", data.participantCount],
                ["Audience", data.audience],
                ["Language", data.preferredLanguage],
                ["Duration", `${data.duration} minutes`],
                ["Requirements", data.specificRequirements],
                ["Additional information", data.additionalInformation],
                ["Venue", data.venueName],
                ["Address", data.venueAddress],
                ["City", data.venueCity],
                ["State", data.venueState],
                ["Postal code", data.venuePostalCode],
                ["Maps link", data.venueMapsUrl],
                ["Venue type", data.venueType],
                ["Facilities", data.venueFacilities?.join(", ")],
                ["Logistics", data.logisticsNotes],
                ["Primary slot", schedule(data.preferredSlot)],
                ...data.alternatives.map((slot, index) => [
                    `Alternative ${index + 1}`,
                    schedule(slot)
                ]),
                ["Indicative starting price", formatPrice(price)]
            ]} />

            <p className="cb-note">
                Starting prices are non-binding and apply
                per workshop. The expert will provide
                the final quotation.
            </p>

            <label className="cb-acknowledgement">

                <input
                    type="checkbox"
                    checked={data.acknowledged}
                    required
                    onChange={event =>
                        update("acknowledged", event.target.checked)
                    }
                />

                <span>
                    I confirm that the information provided
                    is accurate. I understand that this
                    request is subject to expert review,
                    availability and quotation. No booking
                    is confirmed and no payment is collected
                    at this stage.
                </span>

            </label>

        </section>
    );

}