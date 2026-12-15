
import { useState } from "react";

import {
    GraduationCap,
    Plus,
    Pencil,
    Trash2,
    Save,
    X
} from "lucide-react";


const QUALIFICATION_TYPES = [
    { value: "degree", label: "Degree" },
    { value: "diploma", label: "Diploma" },
    { value: "certification", label: "Certification" },
    {
        value: "professional_registration",
        label: "Professional registration"
    },
    {
        value: "professional_license",
        label: "Professional license"
    },
    { value: "training", label: "Training" },
    { value: "other", label: "Other" }
];

const CURRENT_YEAR = new Date().getUTCFullYear();


function createForm(qualification = null) {

    return {
        qualificationType:
            qualification?.qualification_type || "degree",

        qualificationName:
            qualification?.qualification_name || "",

        institutionName:
            qualification?.institution_name || "",

        specialization:
            qualification?.specialization || "",

        completionYear:
            qualification?.completion_year ?? "",

        registrationNumber:
            qualification?.registration_number || "",

        issuingAuthority:
            qualification?.issuing_authority || "",

        issuedOn:
            qualification?.issued_on?.slice(0, 10) || "",

        expiresOn:
            qualification?.expires_on?.slice(0, 10) || "",

        description:
            qualification?.additional_details?.description || ""
    };
}


function getTypeLabel(type) {

    return QUALIFICATION_TYPES.find(
        (item) => item.value === type
    )?.label || "Qualification";
}


export default function QualificationManager({
    qualifications = [],
    documents = [],
    disabled = false,
    busy = false,
    onAdd,
    onEdit,
    onRemove
}) {

    const [form, setForm] =
        useState(() => createForm());

    const [formOpen, setFormOpen] =
        useState(false);

    const [editingId, setEditingId] =
        useState(null);

    const [error, setError] =
        useState(null);


    const requiresRegistration = [
        "professional_registration",
        "professional_license"
    ].includes(form.qualificationType);


    function handleChange(event) {

        const { name, value } = event.target;

        setForm((current) => ({
            ...current,
            [name]: value
        }));

        setError(null);
    }


    function openCreateForm() {

        setEditingId(null);
        setForm(createForm());
        setError(null);
        setFormOpen(true);
    }


    function openEditForm(qualification) {

        setEditingId(
            qualification.qualification_id
        );

        setForm(createForm(qualification));
        setError(null);
        setFormOpen(true);
    }


    function closeForm() {

        setFormOpen(false);
        setEditingId(null);
        setForm(createForm());
        setError(null);
    }


    async function handleSubmit(event) {

        event.preventDefault();

        if (disabled || busy) {
            return;
        }

        const completionYear =
            form.completionYear === ""
                ? null
                : Number(form.completionYear);

        const payload = {
            qualificationType:
                form.qualificationType,

            qualificationName:
                form.qualificationName.trim(),

            institutionName:
                form.institutionName.trim(),

            specialization:
                form.specialization.trim() || null,

            completionYear,

            registrationNumber:
                form.registrationNumber.trim() || null,

            issuingAuthority:
                form.issuingAuthority.trim() || null,

            issuedOn:
                form.issuedOn || null,

            expiresOn:
                form.expiresOn || null,

            additionalDetails: {
                description:
                    form.description.trim() || null
            }
        };

        if (
            payload.qualificationName.length < 2 ||
            payload.institutionName.length < 2
        ) {
            setError(
                "Qualification and institution names are required."
            );
            return;
        }

        if (
            completionYear !== null &&
            (
                !Number.isInteger(completionYear) ||
                completionYear < 1900 ||
                completionYear > CURRENT_YEAR
            )
        ) {
            setError("Enter a valid completion year.");
            return;
        }

        if (
            requiresRegistration &&
            (
                !payload.registrationNumber ||
                !payload.issuingAuthority
            )
        ) {
            setError(
                "Registration number and issuing authority are required."
            );
            return;
        }

        if (
            payload.issuedOn &&
            payload.expiresOn &&
            payload.expiresOn < payload.issuedOn
        ) {
            setError(
                "Expiry date cannot precede the issue date."
            );
            return;
        }

        setError(null);

        const result = editingId
            ? await onEdit(editingId, payload)
            : await onAdd(payload);

        if (result) {
            closeForm();
        }
    }


    async function handleRemove(qualification) {

        if (disabled || busy) {
            return;
        }

        const hasDocuments = documents.some(
            (document) =>
                document.qualification_id ===
                qualification.qualification_id
        );

        if (hasDocuments) {
            setError(
                "Remove the supporting documents before removing this qualification."
            );
            return;
        }

        const confirmed = window.confirm(
            `Remove "${qualification.qualification_name}"?`
        );

        if (!confirmed) {
            return;
        }

        setError(null);

        const result = await onRemove(
            qualification.qualification_id
        );

        if (
            result &&
            editingId === qualification.qualification_id
        ) {
            closeForm();
        }
    }


    return (
        <section className="expert-panel">

            <div className="expert-section-heading">

                <h2>
                    <GraduationCap size={20} />
                    Qualifications and credentials
                </h2>

                <small>
                    {qualifications.length}/30
                </small>

            </div>

            <p>
                Add your academic qualifications,
                professional registrations, licenses
                and relevant certifications.
            </p>

            {qualifications.length === 0 && (
                <div className="expert-empty">
                    No qualifications added yet.
                </div>
            )}

            <div className="expert-record-list">

                {qualifications.map((qualification) => {

                    const documentCount =
                        documents.filter(
                            (document) =>
                                document.qualification_id ===
                                qualification.qualification_id
                        ).length;

                    return (
                        <article
                            className="expert-record"
                            key={qualification.qualification_id}
                        >

                            <div className="expert-record-content">

                                <small>
                                    {getTypeLabel(
                                        qualification.qualification_type
                                    )}
                                </small>

                                <h3>
                                    {qualification.qualification_name}
                                </h3>

                                <p>
                                    {qualification.institution_name}
                                </p>

                                {qualification.specialization && (
                                    <p>
                                        Specialization:{" "}
                                        {qualification.specialization}
                                    </p>
                                )}

                                {qualification.completion_year && (
                                    <p>
                                        Completed:{" "}
                                        {qualification.completion_year}
                                    </p>
                                )}

                                {qualification.registration_number && (
                                    <p>
                                        Registration:{" "}
                                        {qualification.registration_number}
                                    </p>
                                )}

                                {qualification.issuing_authority && (
                                    <p>
                                        Authority:{" "}
                                        {qualification.issuing_authority}
                                    </p>
                                )}

                                {qualification.issued_on && (
                                    <p>
                                        Issued:{" "}
                                        {qualification.issued_on.slice(0, 10)}
                                    </p>
                                )}

                                {qualification.expires_on && (
                                    <p>
                                        Expires:{" "}
                                        {qualification.expires_on.slice(0, 10)}
                                    </p>
                                )}

                                <small>
                                    {documentCount} supporting document(s)
                                </small>

                            </div>

                            {!disabled && (
                                <div className="expert-record-actions">

                                    <button
                                        type="button"
                                        className="expert-button"
                                        disabled={busy}
                                        onClick={() =>
                                            openEditForm(qualification)
                                        }
                                    >
                                        <Pencil size={15} />
                                        Edit
                                    </button>

                                    <button
                                        type="button"
                                        className="expert-button expert-button-danger"
                                        disabled={busy}
                                        onClick={() =>
                                            handleRemove(qualification)
                                        }
                                    >
                                        <Trash2 size={15} />
                                        Remove
                                    </button>

                                </div>
                            )}

                        </article>
                    );
                })}

            </div>

            {error && (
                <div
                    className="expert-message expert-message-error"
                    role="alert"
                >
                    {error}
                </div>
            )}

            {!disabled && !formOpen && (
                <button
                    type="button"
                    className="expert-button expert-button-primary"
                    disabled={
                        busy ||
                        qualifications.length >= 30
                    }
                    onClick={openCreateForm}
                >
                    <Plus size={17} />
                    Add qualification
                </button>
            )}

            {!disabled && formOpen && (

                <form
                    className="expert-subform"
                    onSubmit={handleSubmit}
                >

                    <h3>
                        {editingId
                            ? "Edit qualification"
                            : "Add qualification"
                        }
                    </h3>

                    <fieldset
                        className="expert-fieldset"
                        disabled={busy}
                    >

                        <div className="expert-form-grid">

                            <label className="expert-field">

                                <span>Qualification type *</span>

                                <select
                                    name="qualificationType"
                                    value={form.qualificationType}
                                    onChange={handleChange}
                                    required
                                >
                                    {QUALIFICATION_TYPES.map(
                                        (type) => (
                                            <option
                                                key={type.value}
                                                value={type.value}
                                            >
                                                {type.label}
                                            </option>
                                        )
                                    )}
                                </select>

                            </label>

                            <label className="expert-field">

                                <span>Qualification name *</span>

                                <input
                                    name="qualificationName"
                                    value={form.qualificationName}
                                    onChange={handleChange}
                                    minLength={2}
                                    maxLength={200}
                                    required
                                />

                            </label>

                            <label className="expert-field">

                                <span>Institution name *</span>

                                <input
                                    name="institutionName"
                                    value={form.institutionName}
                                    onChange={handleChange}
                                    minLength={2}
                                    maxLength={250}
                                    required
                                />

                            </label>

                            <label className="expert-field">

                                <span>Specialization</span>

                                <input
                                    name="specialization"
                                    value={form.specialization}
                                    onChange={handleChange}
                                    maxLength={200}
                                />

                            </label>

                            <label className="expert-field">

                                <span>Completion year</span>

                                <input
                                    type="number"
                                    name="completionYear"
                                    value={form.completionYear}
                                    onChange={handleChange}
                                    min={1900}
                                    max={CURRENT_YEAR}
                                    step={1}
                                />

                            </label>

                            <label className="expert-field">

                                <span>
                                    Registration number
                                    {requiresRegistration && " *"}
                                </span>

                                <input
                                    name="registrationNumber"
                                    value={form.registrationNumber}
                                    onChange={handleChange}
                                    maxLength={150}
                                    required={requiresRegistration}
                                />

                            </label>

                            <label className="expert-field">

                                <span>
                                    Issuing authority
                                    {requiresRegistration && " *"}
                                </span>

                                <input
                                    name="issuingAuthority"
                                    value={form.issuingAuthority}
                                    onChange={handleChange}
                                    maxLength={250}
                                    required={requiresRegistration}
                                />

                            </label>

                            <label className="expert-field">

                                <span>Issue date</span>

                                <input
                                    type="date"
                                    name="issuedOn"
                                    value={form.issuedOn}
                                    onChange={handleChange}
                                />

                            </label>

                            <label className="expert-field">

                                <span>Expiry date</span>

                                <input
                                    type="date"
                                    name="expiresOn"
                                    value={form.expiresOn}
                                    onChange={handleChange}
                                    min={form.issuedOn || undefined}
                                />

                            </label>

                            <label className="expert-field expert-field-full">

                                <span>Additional details</span>

                                <textarea
                                    name="description"
                                    value={form.description}
                                    onChange={handleChange}
                                    maxLength={2000}
                                    rows={3}
                                />

                            </label>

                        </div>

                        <div className="expert-form-actions">

                            <button
                                type="button"
                                className="expert-button"
                                onClick={closeForm}
                            >
                                <X size={16} />
                                Cancel
                            </button>

                            <button
                                type="submit"
                                className="expert-button expert-button-primary"
                            >
                                <Save size={16} />

                                {busy
                                    ? "Saving..."
                                    : "Save qualification"
                                }

                            </button>

                        </div>

                    </fieldset>

                </form>

            )}

        </section>
    );
}
