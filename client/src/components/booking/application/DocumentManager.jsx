import { useState } from "react";

import {
    FileText,
    Upload,
    Download,
    Trash2,
    ShieldCheck,
    CheckCircle2,
    AlertTriangle
} from "lucide-react";

import {
    validateExpertApplicationDocument
} from "../../../services/booking/expertApplicationService";

const MAX_DOCUMENTS = 5;

const DOCUMENT_SLOTS = [
    {
        id: "identity",
        title: "Identity proof",
        description: "Government-issued identity document.",
        types: [
            {
                value: "identity_proof",
                label: "Identity proof"
            }
        ]
    },
    {
        id: "academic",
        title: "Academic qualification",
        description: "Your relevant degree or diploma.",
        types: [
            {
                value: "degree_certificate",
                label: "Degree certificate",
                qualifications: ["degree"]
            },
            {
                value: "diploma_certificate",
                label: "Diploma certificate",
                qualifications: ["diploma"]
            }
        ]
    },
    {
        id: "registration",
        title: "Professional registration",
        description: "Your current registration or professional licence.",
        types: [
            {
                value: "registration_certificate",
                label: "Registration certificate",
                qualifications: ["professional_registration"]
            },
            {
                value: "professional_license",
                label: "Professional licence",
                qualifications: ["professional_license"]
            }
        ]
    },
    {
        id: "experience",
        title: "Experience certificate",
        description: "Evidence of previous professional experience.",
        types: [
            {
                value: "experience_certificate",
                label: "Experience certificate"
            }
        ]
    },
    {
        id: "additional",
        title: "Additional certification",
        description: "Relevant training or professional certification.",
        types: [
            {
                value: "training_certificate",
                label: "Training certificate",
                qualifications: ["training", "certification"]
            },
            {
                value: "other",
                label: "Other certification",
                qualifications: ["other", "certification"]
            }
        ]
    }
];

const DEGREE_CATEGORIES = new Set([
    "psychiatrist",
    "clinical_psychologist",
    "counselling_psychologist",
    "mental_health_counsellor",
    "psychotherapist"
]);

const REGISTRATION_CATEGORIES = new Set([
    "psychiatrist",
    "clinical_psychologist"
]);

function formatFileSize(bytes) {
    return `${(Number(bytes) / 1024 / 1024).toFixed(2)} MB`;
}

function DocumentSlot({
    slot,
    documents,
    qualifications,
    required,
    disabled,
    busy,
    limitReached,
    onUpload,
    onDownload,
    onRemove
}) {
    const [documentType, setDocumentType] = useState(
        slot.types[0].value
    );

    const [qualificationId, setQualificationId] =
        useState("");

    const [file, setFile] = useState(null);

    const [error, setError] = useState(null);

    const [uploading, setUploading] = useState(false);

    const selectedType = slot.types.find(
        type => type.value === documentType
    );

    const requiresQualification =
        Boolean(selectedType?.qualifications);

    const matchingQualifications =
        qualifications.filter(qualification =>
            selectedType?.qualifications?.includes(
                qualification.qualification_type
            )
        );

    const existingDocuments = documents.filter(
        document =>
            slot.types.some(
                type => type.value === document.document_type
            )
    );

    async function handleUpload(event) {
        event.preventDefault();

        if (
            disabled ||
            busy ||
            uploading ||
            limitReached ||
            existingDocuments.length
        ) {
            return;
        }

        try {
            validateExpertApplicationDocument(file);

            if (
                requiresQualification &&
                !matchingQualifications.some(
                    item =>
                        item.qualification_id === qualificationId
                )
            ) {
                throw new Error(
                    "Select the corresponding qualification."
                );
            }

            setError(null);
            setUploading(true);

            const result = await onUpload(file, {
                documentType,
                qualificationId: requiresQualification
                    ? qualificationId
                    : null
            });

            if (result) {
                setFile(null);
                setQualificationId("");
            }

        } catch (uploadError) {
            setError(
                uploadError.message ||
                "Unable to upload document."
            );
        } finally {
            setUploading(false);
        }
    }

    return (
        <article className="expert-document-slot">

            <div className="expert-section-heading">

                <h3>
                    <FileText size={18} />
                    {" "}{slot.title}
                </h3>

                <small>
                    {required ? "Required" : "If applicable"}
                </small>

            </div>

            <p>{slot.description}</p>

            {existingDocuments.map(document => {

                const unavailable = ![
                    "pending",
                    "clean"
                ].includes(document.scan_status);

                return (
                    <div
                        className="expert-record"
                        key={document.document_id}
                    >

                        <div className="expert-record-content">

                            <strong>
                                {document.original_filename}
                            </strong>

                            <small>
                                {formatFileSize(
                                    document.file_size_bytes
                                )}
                            </small>

                            <span className="expert-scan-status">

                                {unavailable
                                    ? <AlertTriangle size={16} />
                                    : <CheckCircle2 size={16} />
                                }

                                {unavailable
                                    ? "Unavailable — replace document"
                                    : "Uploaded for manual verification"
                                }

                            </span>

                        </div>

                        <div className="expert-record-actions">

                            <button
                                type="button"
                                className="expert-button"
                                disabled={busy || unavailable}
                                onClick={() =>
                                    onDownload(
                                        document.document_id,
                                        document.original_filename
                                    )
                                }
                            >
                                <Download size={16} />
                                Download
                            </button>

                            {!disabled && (
                                <button
                                    type="button"
                                    className="expert-button expert-button-danger"
                                    disabled={busy}
                                    onClick={() => {
                                        if (
                                            window.confirm(
                                                "Remove this document?"
                                            )
                                        ) {
                                            onRemove(
                                                document.document_id
                                            );
                                        }
                                    }}
                                >
                                    <Trash2 size={16} />
                                    Remove
                                </button>
                            )}

                        </div>

                    </div>
                );
            })}

            {!disabled &&
                !existingDocuments.length &&
                !limitReached && (

                <form onSubmit={handleUpload}>

                    <fieldset
                        className="expert-fieldset"
                        disabled={busy || uploading}
                    >

                        <div className="expert-form-grid">

                            {slot.types.length > 1 && (
                                <label className="expert-field">

                                    <span>Document type</span>

                                    <select
                                        value={documentType}
                                        onChange={event => {
                                            setDocumentType(
                                                event.target.value
                                            );
                                            setQualificationId("");
                                            setError(null);
                                        }}
                                    >
                                        {slot.types.map(type => (
                                            <option
                                                key={type.value}
                                                value={type.value}
                                            >
                                                {type.label}
                                            </option>
                                        ))}
                                    </select>

                                </label>
                            )}

                            {requiresQualification && (
                                <label className="expert-field">

                                    <span>Qualification *</span>

                                    <select
                                        value={qualificationId}
                                        required
                                        onChange={event =>
                                            setQualificationId(
                                                event.target.value
                                            )
                                        }
                                    >

                                        <option value="">
                                            Select qualification
                                        </option>

                                        {matchingQualifications.map(
                                            qualification => (
                                                <option
                                                    key={
                                                        qualification.qualification_id
                                                    }
                                                    value={
                                                        qualification.qualification_id
                                                    }
                                                >
                                                    {
                                                        qualification.qualification_name
                                                    }
                                                </option>
                                            )
                                        )}

                                    </select>

                                    {!matchingQualifications.length && (
                                        <small>
                                            Add the corresponding
                                            qualification in Step 2 first.
                                        </small>
                                    )}

                                </label>
                            )}

                            <label className="expert-field expert-field-full">

                                <span>Select document</span>

                                <input
                                    type="file"
                                    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                                    required
                                    onChange={event => {
                                        setFile(null);
                                        setError(null);

                                        const selected =
                                            event.target.files?.[0];

                                        if (!selected) return;

                                        try {
                                            validateExpertApplicationDocument(
                                                selected
                                            );

                                            setFile(selected);

                                        } catch (validationError) {
                                            setError(
                                                validationError.message
                                            );

                                            event.target.value = "";
                                        }
                                    }}
                                />

                                <small>
                                    PDF, JPEG or PNG. Up to 10 MB.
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

                        <div className="expert-form-actions">

                            <button
                                type="submit"
                                className="expert-button expert-button-primary"
                                disabled={
                                    !file ||
                                    busy ||
                                    uploading ||
                                    (
                                        requiresQualification &&
                                        !qualificationId
                                    )
                                }
                            >
                                <Upload size={16} />

                                {uploading
                                    ? "Uploading..."
                                    : "Upload document"
                                }
                            </button>

                        </div>

                    </fieldset>

                </form>
            )}

        </article>
    );
}

export default function DocumentManager({
    documents = [],
    qualifications = [],
    professionalCategory,
    disabled = false,
    busy = false,
    pendingAction = null,
    uploadProgress = null,
    onUpload,
    onDownload,
    onRemove
}) {
    const unknownDocuments = documents.filter(
        document =>
            !DOCUMENT_SLOTS.some(
                slot => slot.types.some(
                    type => type.value === document.document_type
                )
            )
    );

    return (
        <section className="expert-panel">

            <div className="expert-section-heading">

                <h2>
                    <FileText size={20} />
                    Supporting documents
                </h2>

                <strong>
                    {documents.length}/{MAX_DOCUMENTS}
                </strong>

            </div>

            <p>
                Upload only the documents relevant to your
                professional application.
            </p>

            <div className="expert-message expert-message-info">

                <ShieldCheck size={18} />

                {" "}Your documents are stored privately
                and reviewed by authorized verification personnel.

            </div>

            {documents.length > MAX_DOCUMENTS && (
                <div className="expert-message expert-message-error">
                    Remove extra documents before submitting.
                </div>
            )}

            {pendingAction === "upload_document" && (
                <div
                    className="expert-upload-progress"
                    role="status"
                >
                    <progress
                        max={100}
                        value={uploadProgress ?? 0}
                    />

                    <small>
                        {uploadProgress === 100
                            ? "Processing document..."
                            : `Uploading: ${uploadProgress ?? 0}%`
                        }
                    </small>
                </div>
            )}

            <div className="expert-document-slots">

                {DOCUMENT_SLOTS.map(slot => {

                    const required =
                        slot.id === "identity" ||
                        (
                            slot.id === "academic" &&
                            DEGREE_CATEGORIES.has(
                                professionalCategory
                            )
                        ) ||
                        (
                            slot.id === "registration" &&
                            REGISTRATION_CATEGORIES.has(
                                professionalCategory
                            )
                        );

                    return (
                        <DocumentSlot
                            key={slot.id}
                            slot={slot}
                            documents={documents}
                            qualifications={qualifications}
                            required={required}
                            disabled={disabled}
                            busy={busy}
                            limitReached={
                                documents.length >= MAX_DOCUMENTS
                            }
                            onUpload={onUpload}
                            onDownload={onDownload}
                            onRemove={onRemove}
                        />
                    );
                })}

                {unknownDocuments.map(document => (
                    <article
                        className="expert-document-slot"
                        key={document.document_id}
                    >
                        <strong>
                            {document.original_filename}
                        </strong>

                        <p>Unsupported document category.</p>

                        {!disabled && (
                            <button
                                type="button"
                                className="expert-button expert-button-danger"
                                disabled={busy}
                                onClick={() => {
                                    if (
                                        window.confirm(
                                            "Remove this document?"
                                        )
                                    ) {
                                        onRemove(document.document_id);
                                    }
                                }}
                            >
                                <Trash2 size={16} />
                                Remove
                            </button>
                        )}
                    </article>
                ))}

            </div>

        </section>
    );
}