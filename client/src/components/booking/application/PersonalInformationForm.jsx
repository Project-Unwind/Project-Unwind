
import {
    useState
} from "react";

import {
    LoaderCircle,
    Save,
    UserRound
} from "lucide-react";


// ============================================
// FORM INITIALIZATION
// ============================================

function createPersonalForm(revision) {

    return {
        fullName:
            revision?.full_name || "",

        contactPhone:
            revision?.contact_phone || "",

        country:
            revision?.country || "",

        state:
            revision?.state || "",

        city:
            revision?.city || "",

        languages:
            Array.isArray(revision?.languages)
                ? revision.languages.join(", ")
                : ""
    };
}


export default function PersonalInformationForm({
    revision,
    disabled = false,
    saving = false,
    onSave
}) {

    const [form, setForm] = useState(
        () => createPersonalForm(revision)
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

        const languages = [
            ...new Map(
                form.languages
                    .split(",")
                    .map((value) => value.trim())
                    .filter(Boolean)
                    .map((value) => [
                        value.toLowerCase(),
                        value
                    ])
            ).values()
        ];

        const payload = {
            fullName: form.fullName.trim(),

            contactPhone:
                form.contactPhone.trim() || null,

            country: form.country.trim(),

            state:
                form.state.trim() || null,

            city: form.city.trim(),

            languages
        };

        if (
            payload.fullName.length < 2 ||
            !payload.country ||
            !payload.city
        ) {

            setError(
                "Full name, country and city are required."
            );

            return;
        }

        if (
            payload.contactPhone &&
            !/^\+[1-9]\d{7,14}$/.test(
                payload.contactPhone
            )
        ) {

            setError(
                "Enter your phone number in international format."
            );

            return;
        }

        if (
            languages.length < 1 ||
            languages.length > 15 ||
            languages.some(
                (language) => language.length > 60
            )
        ) {

            setError(
                "Enter between 1 and 15 valid languages."
            );

            return;
        }

        setError(null);

        await onSave(payload);
    }


    return (
        <section className="expert-panel">

            <h2>
                <UserRound size={20} />
                Personal information
            </h2>

            <form onSubmit={handleSubmit}>

                <fieldset
                    className="expert-fieldset"
                    disabled={disabled || saving}
                >

                    <div className="expert-form-grid">

                        <label className="expert-field">

                            <span>Full legal name *</span>

                            <input
                                name="fullName"
                                value={form.fullName}
                                onChange={handleChange}
                                minLength={2}
                                maxLength={150}
                                autoComplete="name"
                                required
                            />

                        </label>

                        <label className="expert-field">

                            <span>Verified email address</span>

                            <input
                                type="email"
                                value={
                                    revision?.contact_email || ""
                                }
                                readOnly
                            />

                            <small>
                                Linked to your Unwind account.
                            </small>

                        </label>

                        <label className="expert-field">

                            <span>Contact phone</span>

                            <input
                                type="tel"
                                name="contactPhone"
                                value={form.contactPhone}
                                onChange={handleChange}
                                placeholder="+91XXXXXXXXXX"
                                maxLength={16}
                                autoComplete="tel"
                            />

                        </label>

                        <label className="expert-field">

                            <span>Country *</span>

                            <input
                                name="country"
                                value={form.country}
                                onChange={handleChange}
                                maxLength={100}
                                autoComplete="country-name"
                                required
                            />

                        </label>

                        <label className="expert-field">

                            <span>State or region</span>

                            <input
                                name="state"
                                value={form.state}
                                onChange={handleChange}
                                maxLength={100}
                                autoComplete="address-level1"
                            />

                        </label>

                        <label className="expert-field">

                            <span>City *</span>

                            <input
                                name="city"
                                value={form.city}
                                onChange={handleChange}
                                maxLength={100}
                                autoComplete="address-level2"
                                required
                            />

                        </label>

                        <label className="expert-field expert-field-full">

                            <span>Languages spoken *</span>

                            <input
                                name="languages"
                                value={form.languages}
                                onChange={handleChange}
                                placeholder="English, Hindi, Marathi"
                                maxLength={930}
                                required
                            />

                            <small>
                                Separate languages using commas.
                            </small>

                        </label>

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
                                    : "Save personal information"
                                }

                            </button>

                        </div>
                    )}

                </fieldset>

            </form>

        </section>
    );
}
