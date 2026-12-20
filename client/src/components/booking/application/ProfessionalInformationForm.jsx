
import {
    useState
} from "react";

import {
    BriefcaseBusiness,
    LoaderCircle,
    Save
} from "lucide-react";


// ============================================
// PROFESSIONAL CATEGORIES
// ============================================

const PROFESSIONAL_CATEGORIES = [
    {
        value: "psychiatrist",
        label: "Psychiatrist"
    },
    {
        value: "clinical_psychologist",
        label: "Clinical psychologist"
    },
    {
        value: "counselling_psychologist",
        label: "Counselling psychologist"
    },
    {
        value: "mental_health_counsellor",
        label: "Mental health counsellor"
    },
    {
        value: "psychotherapist",
        label: "Psychotherapist"
    },
    {
        value: "wellness_coach",
        label: "Wellness coach"
    },
    {
        value: "other",
        label: "Other professional"
    }
];


function joinValues(values) {

    return Array.isArray(values)
        ? values.join(", ")
        : "";
}


function splitValues(value) {

    return value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
}


function createProfessionalForm(revision) {

    const details =
        revision?.professional_details || {};

    return {
        professionalCategory:
            revision?.professional_category || "",

        professionalTitle:
            revision?.professional_title || "",

        specialization:
            revision?.specialization || "",

        yearsOfExperience:
            revision?.years_of_experience ?? "",

        professionalSummary:
            revision?.professional_summary || "",

        motivation:
            revision?.motivation || "",

        areasOfPractice:
            joinValues(details.areasOfPractice),

        professionalMemberships:
            joinValues(
                details.professionalMemberships
            ),

        additionalInformation:
            details.additionalInformation || ""
    };
}


export default function ProfessionalInformationForm({
    revision,
    disabled = false,
    saving = false,
    onSave
}) {

    const [form, setForm] = useState(
        () => createProfessionalForm(revision)
    );

    const [error, setError] =
        useState(null);


    function handleChange(event) {

        const { name, value } =
            event.target;

        setForm((current) => ({
            ...current,
            [name]: value
        }));

        setError(null);
    }


    async function handleSubmit(event) {

        event.preventDefault();

        if (disabled || saving) {
            return;
        }

        const years =
            Number(form.yearsOfExperience);

        const areas =
            splitValues(form.areasOfPractice);

        const memberships =
            splitValues(form.professionalMemberships);

        const payload = {
            professionalCategory:
                form.professionalCategory,

            professionalTitle:
                form.professionalTitle.trim(),

            specialization:
                form.specialization.trim() || null,

            yearsOfExperience: years,

            professionalSummary:
                form.professionalSummary.trim(),

            motivation:
                form.motivation.trim(),

            professionalDetails: {

                areasOfPractice: areas,

                professionalMemberships:
                    memberships,

                additionalInformation:
                    form.additionalInformation.trim()
                        || null
            }
        };

        if (
            !PROFESSIONAL_CATEGORIES.some(
                (category) =>
                    category.value ===
                    payload.professionalCategory
            ) ||
            payload.professionalTitle.length < 2
        ) {

            setError(
                "Select a category and enter your professional title."
            );

            return;
        }

        if (
            form.yearsOfExperience === "" ||
            !Number.isInteger(years) ||
            years < 0 ||
            years > 80
        ) {

            setError(
                "Enter valid years of professional experience."
            );

            return;
        }

        if (
            payload.professionalSummary.length < 20 ||
            payload.motivation.length < 20
        ) {

            setError(
                "Summary and motivation must each contain at least 20 characters."
            );

            return;
        }

        if (
            areas.length > 20 ||
            areas.some((value) => value.length > 100)
        ) {

            setError(
                "Enter a maximum of 20 areas of practice, up to 100 characters each."
            );

            return;
        }

        if (
            memberships.length > 15 ||
            memberships.some(
                (value) => value.length > 200
            )
        ) {

            setError(
                "Enter a maximum of 15 professional memberships, up to 200 characters each."
            );

            return;
        }

        setError(null);

        await onSave(payload);
    }


    return (
        <section className="expert-panel">

            <h2>
                <BriefcaseBusiness size={20} />
                Professional information
            </h2>

            <form onSubmit={handleSubmit}>

                <fieldset
                    className="expert-fieldset"
                    disabled={disabled || saving}
                >

                    <div className="expert-form-grid">

                        <label className="expert-field">

                            <span>Professional category *</span>

                            <select
                                name="professionalCategory"
                                value={form.professionalCategory}
                                onChange={handleChange}
                                required
                            >

                                <option value="">
                                    Select category
                                </option>

                                {PROFESSIONAL_CATEGORIES.map(
                                    (category) => (
                                        <option
                                            key={category.value}
                                            value={category.value}
                                        >
                                            {category.label}
                                        </option>
                                    )
                                )}

                            </select>

                        </label>

                        <label className="expert-field">

                            <span>Professional title *</span>

                            <input
                                name="professionalTitle"
                                value={form.professionalTitle}
                                onChange={handleChange}
                                minLength={2}
                                maxLength={150}
                                required
                            />

                        </label>

                        <label className="expert-field">

                            <span>Specialization</span>

                            <input
                                name="specialization"
                                value={form.specialization}
                                onChange={handleChange}
                                maxLength={500}
                            />

                        </label>

                        <label className="expert-field">

                            <span>Years of experience *</span>

                            <input
                                type="number"
                                name="yearsOfExperience"
                                value={form.yearsOfExperience}
                                onChange={handleChange}
                                min={0}
                                max={80}
                                step={1}
                                required
                            />

                        </label>

                        <label className="expert-field expert-field-full">

                            <span>Professional summary *</span>

                            <textarea
                                name="professionalSummary"
                                value={form.professionalSummary}
                                onChange={handleChange}
                                minLength={20}
                                maxLength={3000}
                                rows={3}
                                required
                            />

                            <small>
                                {form.professionalSummary.length}
                                /3000 characters
                            </small>

                        </label>

                        <label className="expert-field expert-field-full">

                            <span>
                                Why do you want to join Unwind? *
                            </span>

                            <textarea
                                name="motivation"
                                value={form.motivation}
                                onChange={handleChange}
                                minLength={20}
                                maxLength={3000}
                                rows={3}
                                required
                            />

                            <small>
                                {form.motivation.length}
                                /3000 characters
                            </small>

                        </label>
<details className="expert-optional-fields expert-field-full">

    <summary>
        Additional professional information (optional)
    </summary>

    <div className="expert-form-grid">
                        <label className="expert-field expert-field-full">

                            <span>Areas of practice</span>

                            <textarea
                                name="areasOfPractice"
                                value={form.areasOfPractice}
                                onChange={handleChange}
                                placeholder="Stress management, emotional wellness"
                                rows={2}
                                maxLength={2040}
                            />

                            <small>
                                Separate each area using commas.
                            </small>

                        </label>

                        <label className="expert-field expert-field-full">

                            <span>Professional memberships</span>

                            <textarea
                                name="professionalMemberships"
                                value={form.professionalMemberships}
                                onChange={handleChange}
                                rows={2}
                                maxLength={3030}
                            />

                            <small>
                                Separate memberships using commas.
                            </small>

                        </label>

                        <label className="expert-field expert-field-full">

                            <span>Additional information</span>

                            <textarea
                                name="additionalInformation"
                                value={form.additionalInformation}
                                onChange={handleChange}
                                maxLength={2000}
                                rows={3}
                            />

                        </label>
    </div>

</details>
                    </div>

                    {error && (
                        <div
                            className="expert-message expert-message-error"
                            role="alert"
                        >
                            {error}
                        </div>
                    )}

                    {!disabled && (
                        <div className="expert-form-actions">

                            <button
                                type="submit"
                                className="expert-button expert-button-primary"
                                disabled={saving}
                            >

                                {saving
                                    ? <LoaderCircle size={17} />
                                    : <Save size={17} />
                                }

                                {saving
                                    ? "Saving..."
                                    : "Save professional information"
                                }

                            </button>

                        </div>
                    )}

                </fieldset>

            </form>

        </section>
    );
}
