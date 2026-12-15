
import {
    useRef,
    useState
} from "react";

import {
    FileText,
    Upload,
    Download,
    Trash2,
    ShieldCheck,
    Clock,
    AlertTriangle
} from "lucide-react";

import {
    validateExpertApplicationDocument
} from "../../../services/booking/expertApplicationService";


const DOCUMENT_TYPES = [
    { value: "identity_proof", label: "Identity proof" },
    { value: "degree_certificate", label: "Degree certificate" },
    { value: "diploma_certificate", label: "Diploma certificate" },
    { value: "professional_license", label: "Professional license" },
    { value: "registration_certificate", label: "Registration certificate" },
    { value: "experience_certificate", label: "Experience certificate" },
    { value: "training_certificate", label: "Training certificate" },
    { value: "other", label: "Other supporting document" }
];


const SCAN_STATUSES = {
    pending: {
        label: "Awaiting security scan",
        icon: Clock
    },

    clean: {
        label: "Security scan passed",
        icon: ShieldCheck
    },

    infected: {
        label: "Unsafe document",
        icon: AlertTriangle
    },

    failed: {
        label: "Security scan failed",
        icon: AlertTriangle
    }
};


function formatFileSize(value) {

    const bytes = Number(value);

    if (!Number.isFinite(bytes) || bytes < 0) {
        return "Unknown size";
    }

    if (bytes < 1024) {
        return `${bytes} B`;
    }

    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} KB`;
    }

    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}


function getDocumentTypeLabel(type) {

    return DOCUMENT_TYPES.find(
        (item) => item.value === type
    )?.label || "Supporting document";
}


function DocumentScanStatus({ status }) {

    const scan = SCAN_STATUSES[status] || {
        label: "Scan status unavailable",
        icon: AlertTriangle
    };

    const Icon = scan.icon;

    return (
        <span className="expert-scan-status">

            <Icon size={15} />

            {scan.label}

        </span>
    );
}


export default function DocumentManager({
    documents = [],
    qualifications = [],
    disabled = false,
    busy = false,
    pendingAction = null,
    uploadProgress = null,
    onUpload,
    onDownload,
    onRemove
}) {

    const fileInputRef = useRef(null);

    const [file, setFile] =
        useState(null);

    const [documentType, setDocumentType] =
        useState("identity_proof");

    const [qualificationId, setQualificationId] =
        useState("");

    const [error, setError] =
        useState(null);


    const uploading =
        pendingAction === "upload_document";

    const isIdentityProof =
        documentType === "identity_proof";


    function handleDocumentTypeChange(event) {

        const value = event.target.value;

        setDocumentType(value);

        if (value === "identity_proof") {
            setQualificationId("");
        }

        setError(null);
    }


    function handleFileChange(event) {

        const selectedFile =
            event.target.files?.[0];

        setFile(null);
        setError(null);

        if (!selectedFile) {
            return;
        }

        try {

            validateExpertApplicationDocument(
                selectedFile
            );

            setFile(selectedFile);

        } catch (validationError) {

            setError(validationError.message);

            event.target.value = "";
        }
    }


    function clearFile() {

        setFile(null);

        if (fileInputRef.current) {
            fileInputRef.current.value = "";
        }
    }


    async function handleUpload(event) {

        event.preventDefault();

        if (disabled || busy) {
            return;
        }

        try {

            validateExpertApplicationDocument(file);

            if (documents.length >= 30) {
                throw new Error(
                    "Maximum document limit reached."
                );
            }

            if (
                qualificationId &&
                !qualifications.some(
                    (qualification) =>
                        qualification.qualification_id ===
                        qualificationId
                )
            ) {
                throw new Error(
                    "Select an existing qualification."
                );
            }

        } catch (validationError) {

            setError(validationError.message);
            return;
        }

        setError(null);

        const result = await onUpload(
            file,
            {
                documentType,

                qualificationId:
                    isIdentityProof
                        ? null
                        : qualificationId || null
            }
        );

        if (result) {

            clearFile();

            setDocumentType("identity_proof");

            setQualificationId("");
        }
    }


    async function handleRemove(document) {

        if (disabled || busy) {
            return;
        }

        const confirmed = window.confirm(
            `Remove "${document.original_filename}"?`
        );

        if (!confirmed) {
            return;
        }

        setError(null);

        await onRemove(document.document_id);
    }


    return (
        <section className="expert-panel">

            <div className="expert-section-heading">

                <h2>
                    <FileText size={20} />
                    Supporting documents
                </h2>

                <small>{documents.length}/30</small>

            </div>

            <p>
                Upload your identity proof and supporting
                evidence for professional verification.
                Documents are private and are not published
                on your expert profile.
            </p>

            <div className="expert-message expert-message-info">

                <ShieldCheck size={17} />

                {" "}Only documents that pass security scanning
                can be downloaded or included in a submitted
                application.

            </div>

            {documents.length === 0 && (
                <div className="expert-empty">
                    No supporting documents uploaded.
                </div>
            )}

            <div className="expert-record-list">

                {documents.map((document) => {

                    const qualification =
                        qualifications.find(
                            (item) =>
                                item.qualification_id ===
                                document.qualification_id
                        );

                    const canDownload =
                        document.scan_status === "clean";

                    return (
                        <article
                            className="expert-record"
                            key={document.document_id}
                        >

                            <div className="expert-record-content">

                                <small>
                                    {getDocumentTypeLabel(
                                        document.document_type
                                    )}
                                </small>

                                <h3>
                                    {document.original_filename}
                                </h3>

                                <p>
                                    {formatFileSize(
                                        document.file_size_bytes
                                    )}
                                </p>

                                {qualification && (
                                    <p>
                                        Linked qualification:{" "}
                                        {qualification.qualification_name}
                                    </p>
                                )}

                                <DocumentScanStatus
                                    status={document.scan_status}
                                />

                            </div>

                            <div className="expert-record-actions">

                                <button
                                    type="button"
                                    className="expert-button"
                                    disabled={busy || !canDownload}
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
                                        onClick={() =>
                                            handleRemove(document)
                                        }
                                    >
                                        <Trash2 size={16} />
                                        Remove
                                    </button>
                                )}

                            </div>

                        </article>
                    );
                })}

            </div>

            {!disabled && documents.length < 30 && (

                <form
                    className="expert-subform"
                    onSubmit={handleUpload}
                >

                    <h3>Upload supporting document</h3>

                    <fieldset
                        className="expert-fieldset"
                        disabled={busy}
                    >

                        <div className="expert-form-grid">

                            <label className="expert-field">

                                <span>Document type *</span>

                                <select
                                    value={documentType}
                                    onChange={
                                        handleDocumentTypeChange
                                    }
                                    required
                                >
                                    {DOCUMENT_TYPES.map(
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

                            {!isIdentityProof && (
                                <label className="expert-field">

                                    <span>Linked qualification</span>

                                    <select
                                        value={qualificationId}
                                        onChange={(event) =>
                                            setQualificationId(
                                                event.target.value
                                            )
                                        }
                                    >

                                        <option value="">
                                            No linked qualification
                                        </option>

                                        {qualifications.map(
                                            (qualification) => (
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

                                    <small>
                                        Link certificates and licenses
                                        to their corresponding qualification.
                                    </small>

                                </label>
                            )}

                            <label className="expert-field expert-field-full">

                                <span>Choose document *</span>

                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                                    onChange={handleFileChange}
                                    required
                                />

                                <small>
                                    PDF, JPEG or PNG. Maximum 10 MB.
                                </small>

                            </label>

                        </div>

                        {file && (
                            <div className="expert-selected-file">

                                <FileText size={18} />

                                <span>{file.name}</span>

                                <small>
                                    {formatFileSize(file.size)}
                                </small>

                                <button
                                    type="button"
                                    className="expert-button"
                                    onClick={clearFile}
                                >
                                    Clear
                                </button>

                            </div>
                        )}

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
                                disabled={!file || busy}
                            >
                                <Upload size={17} />

                                {uploading
                                    ? "Uploading..."
                                    : "Upload document"
                                }

                            </button>

                        </div>

                    </fieldset>

                    {uploading && (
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
                                    ? "Processing document on server..."
                                    : `Uploading: ${uploadProgress ?? 0}%`
                                }
                            </small>

                        </div>
                    )}

                </form>

            )}

        </section>
    );
}
