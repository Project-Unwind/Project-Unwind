import { useState, useId } from "react";

import {
    getCountries,
    getCountryCallingCode,
    parsePhoneNumberFromString
} from "libphonenumber-js";

import SearchableSelect from "./SearchableSelect";

const regionNames = new Intl.DisplayNames(
    ["en"],
    { type: "region" }
);

function getFlag(code) {
    return String.fromCodePoint(
        ...[...code].map(
            char => 127397 + char.charCodeAt(0)
        )
    );
}

const COUNTRY_OPTIONS = getCountries()
    .map(code => ({
        value: code,
        dialCode: `+${getCountryCallingCode(code)}`,
        label: `${getFlag(code)} ${regionNames.of(code)} +${getCountryCallingCode(code)}`
    }))
    .sort((a, b) => a.label.localeCompare(b.label));

export default function PhoneNumberInput({
    value = "",
    onChange,
    disabled = false
}) {
    const inputId = useId();

    const [initial] = useState(() =>
        parsePhoneNumberFromString(value || "")
    );

    const [country, setCountry] = useState(
        initial?.country || "IN"
    );

    const [digits, setDigits] = useState(
        initial?.nationalNumber || ""
    );

    const [focused, setFocused] = useState(false);

    const selectedCountry = COUNTRY_OPTIONS.find(
        option => option.value === country
    );

    const isIndia = country === "IN";

    function updateNumber(nextDigits, nextCountry = country) {
        const limit = nextCountry === "IN"
            ? 10
            : 15 - getCountryCallingCode(nextCountry).length;

        const sanitized = nextDigits
            .replace(/\D/g, "")
            .slice(0, limit);

        setDigits(sanitized);

        onChange(
            sanitized
                ? `+${getCountryCallingCode(nextCountry)}${sanitized}`
                : ""
        );
    }

    function handlePaste(event) {
        const pasted = event.clipboardData
            .getData("text")
            .trim();

        if (!pasted.startsWith("+")) {
            return;
        }

        const parsed = parsePhoneNumberFromString(pasted);

        if (parsed?.country) {
            event.preventDefault();

            setCountry(parsed.country);

            updateNumber(
                parsed.nationalNumber,
                parsed.country
            );
        }
    }

    return (
        <div className="expert-phone-field">

            <label htmlFor={inputId}>
                Contact phone
            </label>

            <div className="expert-phone-row">

                <div className="expert-phone-country">

                    <SearchableSelect
                        options={COUNTRY_OPTIONS}
                        value={selectedCountry}
                        disabled={disabled}
                        onChange={option => {
                            if (!option) return;

                            setCountry(option.value);

                            updateNumber("", option.value);
                        }}
                        placeholder="Country code"
                    />

                </div>

                <div
                    className={
                        isIndia
                            ? "expert-phone-segmented"
                            : "expert-phone-standard"
                    }
                >

                    {isIndia && (
                        <div
                            className="expert-phone-digits"
                            aria-hidden="true"
                        >
                            {Array.from(
                                { length: 10 },
                                (_, index) => (
                                    <span
                                        key={index}
                                        className={
                                            focused &&
                                            index === Math.min(
                                                digits.length,
                                                9
                                            )
                                                ? "active"
                                                : ""
                                        }
                                    >
                                        {digits[index] || "–"}
                                    </span>
                                )
                            )}
                        </div>
                    )}

                    <input
                        id={inputId}
                        type="tel"
                        inputMode="numeric"
                        autoComplete="tel-national"
                        aria-label="National phone number"
                        className={
                            isIndia
                                ? "expert-phone-overlay"
                                : ""
                        }
                        value={digits}
                        disabled={disabled}
                        onFocus={() => setFocused(true)}
                        onBlur={() => setFocused(false)}
                        onPaste={handlePaste}
                        onChange={event =>
                            updateNumber(event.target.value)
                        }
                        placeholder={
                            isIndia
                                ? ""
                                : "Phone number"
                        }
                    />

                </div>

            </div>

            <small>
                Enter your number without the country code.
            </small>

        </div>
    );
}