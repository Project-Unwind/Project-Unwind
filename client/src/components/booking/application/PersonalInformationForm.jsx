import { useMemo, useState } from "react";

import {
    LoaderCircle,
    Save,
    UserRound
} from "lucide-react";

import {
    Country,
    State,
    City
} from "country-state-city";

import ISO6391 from "iso-639-1";

import {
    parsePhoneNumberFromString
} from "libphonenumber-js";

import PhoneNumberInput
    from "../shared/PhoneNumberInput";

import SearchableSelect
    from "../shared/SearchableSelect";

const COUNTRY_OPTIONS = Country.getAllCountries()
    .map(country => ({
        value: country.isoCode,
        label: country.name
    }));

const LANGUAGE_OPTIONS = ISO6391.getAllNames()
    .map(language => ({
        value: language,
        label: language
    }))
    .sort((a, b) => a.label.localeCompare(b.label));

function createPersonalForm(revision) {
    return {
        fullName: revision?.full_name || "",
        contactPhone: revision?.contact_phone || "",
        country: revision?.country || "India",
        state: revision?.state || "",
        city: revision?.city || "",
        languages: Array.isArray(revision?.languages)
            ? revision.languages
            : []
    };
}

function findOption(options, name) {
    return options.find(
        option =>
            option.label.toLowerCase() ===
            String(name || "").toLowerCase()
    ) || null;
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

    const [error, setError] = useState(null);

    const selectedCountry = findOption(
        COUNTRY_OPTIONS,
        form.country
    );

    const stateOptions = useMemo(() => {
        if (!selectedCountry) return [];

        return State.getStatesOfCountry(
            selectedCountry.value
        ).map(state => ({
            value: state.isoCode,
            label: state.name
        }));
    }, [selectedCountry]);

    const selectedState = findOption(
        stateOptions,
        form.state
    );

    const cityOptions = useMemo(() => {
        if (!selectedCountry) return [];

        const cities = selectedState
            ? City.getCitiesOfState(
                selectedCountry.value,
                selectedState.value
            )
            : stateOptions.length === 0
                ? City.getCitiesOfCountry(
                    selectedCountry.value
                )
                : [];

        return [...new Set(
            (cities || []).map(city => city.name)
        )].map(name => ({
            value: name,
            label: name
        }));
    }, [selectedCountry, selectedState, stateOptions]);

    const selectedLanguages = form.languages.map(
        language =>
            findOption(LANGUAGE_OPTIONS, language) || {
                value: language,
                label: language
            }
    );

    function updateForm(changes) {
        setForm(current => ({
            ...current,
            ...changes
        }));

        setError(null);
    }

    async function handleSubmit(event) {
        event.preventDefault();

        if (disabled || saving) return;

        const phone = form.contactPhone
            ? parsePhoneNumberFromString(form.contactPhone)
            : null;

        if (
            form.contactPhone &&
            (!phone || !phone.isValid())
        ) {
            setError("Please enter a valid contact number.");
            return;
        }

        const payload = {
            fullName: form.fullName.trim(),
            contactPhone: phone?.number || null,
            country: form.country.trim(),
            state: form.state.trim() || null,
            city: form.city.trim(),
            languages: form.languages
        };

        if (
            payload.fullName.length < 2 ||
            !payload.country ||
            !payload.city
        ) {
            setError("Please complete your name and location.");
            return;
        }

        if (
            payload.languages.length < 1 ||
            payload.languages.length > 15
        ) {
            setError("Select between 1 and 15 languages.");
            return;
        }

        setError(null);

        await onSave(payload);
    }

    return (
        <section className="expert-panel">

            <h2>
                <UserRound size={20} />
                Tell us about yourself
            </h2>

            <p>
                Let's start with your basic information.
            </p>

            <form onSubmit={handleSubmit}>

                <fieldset
                    className="expert-fieldset"
                    disabled={disabled || saving}
                >

                    <div className="expert-form-grid">

                        <label className="expert-field">
                            <span>Full legal name *</span>

                            <input
                                value={form.fullName}
                                onChange={event =>
                                    updateForm({
                                        fullName: event.target.value
                                    })
                                }
                                autoComplete="name"
                                minLength={2}
                                maxLength={150}
                                required
                            />
                        </label>

                        <label className="expert-field">
                            <span>Verified email</span>

                            <input
                                type="email"
                                value={revision?.contact_email || ""}
                                readOnly
                            />

                            <small>
                                Linked to your Unwind account.
                            </small>
                        </label>

                        <div className="expert-field expert-field-full">

                            <PhoneNumberInput
                                value={form.contactPhone}
                                disabled={disabled || saving}
                                onChange={contactPhone =>
                                    updateForm({ contactPhone })
                                }
                            />

                        </div>

                        <div className="expert-field">
                            <label htmlFor="expert-country">
                                Country *
                            </label>

                            <SearchableSelect
                                inputId="expert-country"
                                options={COUNTRY_OPTIONS}
                                value={selectedCountry}
                                disabled={disabled || saving}
                                placeholder="Search country..."
                                onChange={option =>
                                    updateForm({
                                        country: option?.label || "",
                                        state: "",
                                        city: ""
                                    })
                                }
                            />
                        </div>

                        <div className="expert-field">
                            <label htmlFor="expert-state">
                                State or region
                            </label>

                            {stateOptions.length > 0 ? (
                                <SearchableSelect
                                    inputId="expert-state"
                                    options={stateOptions}
                                    value={selectedState}
                                    disabled={
                                        disabled ||
                                        saving ||
                                        !selectedCountry
                                    }
                                    placeholder="Search state..."
                                    onChange={option =>
                                        updateForm({
                                            state: option?.label || "",
                                            city: ""
                                        })
                                    }
                                />
                            ) : (
                                <input
                                    id="expert-state"
                                    value={form.state}
                                    disabled={!selectedCountry}
                                    maxLength={100}
                                    onChange={event =>
                                        updateForm({
                                            state: event.target.value
                                        })
                                    }
                                    placeholder="State or region"
                                />
                            )}
                        </div>

                        <div className="expert-field">
                            <label htmlFor="expert-city">
                                City *
                            </label>

                            <SearchableSelect
                                inputId="expert-city"
                                options={cityOptions}
                                value={
                                    findOption(
                                        cityOptions,
                                        form.city
                                    ) || (
                                        form.city
                                            ? {
                                                value: form.city,
                                                label: form.city
                                            }
                                            : null
                                    )
                                }
                                disabled={
                                    disabled ||
                                    saving ||
                                    !selectedCountry ||
                                    (
                                        stateOptions.length > 0 &&
                                        !selectedState
                                    )
                                }
                                placeholder="Search city..."
                                onChange={option =>
                                    updateForm({
                                        city: option?.label || ""
                                    })
                                }
                            />

                            <input
                                aria-label="Enter city manually"
                                value={form.city}
                                maxLength={100}
                                disabled={!selectedCountry}
                                placeholder="City not listed? Enter here"
                                onChange={event =>
                                    updateForm({
                                        city: event.target.value
                                    })
                                }
                            />
                        </div>

                        <div className="expert-field expert-field-full">
                            <label htmlFor="expert-languages">
                                Languages spoken *
                            </label>

                            <SearchableSelect
                                inputId="expert-languages"
                                options={LANGUAGE_OPTIONS}
                                value={selectedLanguages}
                                multiple
                                disabled={disabled || saving}
                                placeholder="Search languages..."
                                onChange={options =>
                                    updateForm({
                                        languages: options.map(
                                            option => option.value
                                        )
                                    })
                                }
                            />

                            <small>
                                Select languages you can comfortably
                                communicate in.
                            </small>
                        </div>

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
                                    : "Save & continue"
                                }
                            </button>

                        </div>
                    )}

                </fieldset>

            </form>

        </section>
    );
}