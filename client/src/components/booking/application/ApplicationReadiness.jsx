
import {
    ClipboardCheck,
    CheckCircle,
    AlertCircle,
    Circle,
    RefreshCw,
    Send
} from "lucide-react";


// ============================================
// READINESS HELPERS
// ============================================

function hasText(value, minLength = 1) {

    return (
        typeof value === "string" &&
        value.trim().length >= minLength
    );
}


function buildChecklist(
    revision,
    qualifications,
    documents
) {

    const personalComplete = Boolean(
        hasText(revision?.full_name, 2) &&
        hasText(revision?.contact_email) &&
        hasText(revision?.country) &&
        hasText(revision?.city) &&
        Array.isArray(revision?.languages) &&
        revision.languages.length > 0
    );

    const professionalComplete = Boolean(
        hasText(revision?.professional_category) &&
        hasText(revision?.professional_title, 2) &&
        Number.isInteger(revision?.years_of_experience) &&
        revision.years_of_experience >= 0 &&
        revision.years_of_experience <= 80 &&
        hasText(revision?.professional_summary, 20) &&
        hasText(revision?.motivation, 20)
    );

    const identityProofComplete = documents.some(
        (document) =>
            document.document_type === "identity_proof" &&
            document.scan_status === "clean"
    );

    const allDocumentsClean =
        documents.length > 0 &&
        documents.every(
            (document) =>
                document.scan_status === "clean"
        );

    const requiresDegree = [
        "psychiatrist",
        "clinical_psychologist",
        "counselling_psychologist",
        "mental_health_counsellor",
        "psychotherapist"
    ].includes(revision?.professional_category);

    const requiresRegistration = [
        "psychiatrist",
        "clinical_psychologist"
    ].includes(revision?.professional_category);

    const hasDegree = qualifications.some(
        (qualification) =>
            qualification.qualification_type === "degree"
    );

    const hasRegistration = qualifications.some(
        (qualification) =>
            [
                "professional_registration",
                "professional_license"
            ].includes(
                qualification.qualification_type
            )
    );

    const qualificationsComplete =
        (!requiresDegree || hasDegree) &&
        (!requiresRegistration || hasRegistration);

    const evidenceComplete =
        qualifications.every(
            (qualification) =>
                documents.some(
                    (document) =>
                        document.qualification_id ===
                            qualification.qualification_id &&
                        document.scan_status === "clean"
                )
        );

    return [
        {
            label: "Personal information",
            complete: personalComplete
        },
        {
            label: "Professional information",
            complete: professionalComplete
        },
        {
            label: "Category-specific qualifications",
            complete: qualificationsComplete
        },
        {
            label: "Verified identity document",
            complete: identityProofComplete
        },
        {
            label: "Supporting qualification evidence",
            complete: evidenceComplete
        },
        {
            label: "Document security scanning",
            complete: allDocumentsClean
        },
        {
            label: "Applicant declaration",
            complete:
                revision?.declaration_accepted === true
        }
    ];
}


// ============================================
// BACKEND VALIDATION MESSAGES
// ============================================

function getReadinessMessages(readiness) {

    const candidates = [
        readiness?.issues,
        readiness?.errors,
        readiness?.missingRequirements,
        readiness?.missingFields,
        readiness?.blockers
    ];

    const messages = candidates
        .filter(Array.isArray)
        .flat()
        .map((item) => {

            if (typeof item === "string") {
                return item;
            }

            return (
                item?.message ||
                item?.reason ||
                item?.label ||
                null
            );
        })
        .filter(
            (message) =>
                typeof message === "string" &&
                message.trim()
        );

    return [...new Set(messages)];
}


// ============================================
// READINESS COMPONENT
// ============================================

export default function ApplicationReadiness({
    revision,
    qualifications = [],
    documents = [],
    readiness,
    readinessLoading = false,
    busy = false,
    canSubmit = false,
    isCorrection = false,
    onCheck,
    onSubmit
}) {

    const checklist = buildChecklist(
        revision,
        qualifications,
        documents
    );

    const completedCount =
        checklist.filter(
            (item) => item.complete
        ).length;

    const progress = Math.round(
        (completedCount / checklist.length) * 100
    );

    const messages =
        getReadinessMessages(readiness);


    async function handleSubmit() {

        if (
            busy ||
            !canSubmit ||
            isCorrection
        ) {
            return;
        }

        const confirmed = window.confirm(
            "Submit your application for verification? " +
            "You will not be able to edit this revision " +
            "after submission unless corrections are requested."
        );

        if (!confirmed) {
            return;
        }

        await onSubmit(true);
    }


    return (
        <section className="expert-panel">

            <div className="expert-section-heading">

                <h2>
                    <ClipboardCheck size={20} />
                    Application readiness
                </h2>

                <small>
                    {completedCount}/{checklist.length}
                    {" "}preliminary checks
                </small>

            </div>

            <progress
                className="expert-readiness-progress"
                max={100}
                value={progress}
                aria-label="Preliminary application completion"
            />

            <div className="expert-checklist">

                {checklist.map((item) => (

                    <div
                        className="expert-checklist-item"
                        key={item.label}
                    >

                        {item.complete
                            ? (
                                <CheckCircle
                                    size={18}
                                    className="expert-check-complete"
                                />
                            )
                            : (
                                <Circle size={18} />
                            )
                        }

                        <span>{item.label}</span>

                        <small>
                            {item.complete
                                ? "Complete"
                                : "Pending"
                            }
                        </small>

                    </div>

                ))}

            </div>

            <small className="expert-muted">

                These preliminary checks are for guidance.
                Final eligibility is determined by
                server-side validation.

            </small>

            <button
                type="button"
                className="expert-button"
                disabled={busy || readinessLoading}
                onClick={onCheck}
            >
                <RefreshCw size={17} />

                {readinessLoading
                    ? "Checking requirements..."
                    : "Check application readiness"
                }

            </button>

            {readiness?.ready === true && (

                <div
                    className="expert-message expert-message-success"
                    role="status"
                >

                    <CheckCircle size={17} />

                    {" "}Your application has passed
                    the server readiness check.

                </div>

            )}

            {readiness?.ready === false && (

                <div
                    className="expert-message expert-message-error"
                    role="alert"
                >

                    <AlertCircle size={17} />

                    {" "}Your application is not ready
                    for submission.

                    {messages.length > 0 ? (

                        <ul className="expert-readiness-errors">

                            {messages.map((message) => (
                                <li key={message}>
                                    {message}
                                </li>
                            ))}

                        </ul>

                    ) : (

                        <p>
                            Review your information,
                            qualifications, supporting
                            documents and declaration.
                        </p>

                    )}

                </div>

            )}

            {!readiness && !readinessLoading && (

                <div className="expert-message expert-message-info">

                    Run the readiness check after saving
                    all application sections.

                </div>

            )}

            {!isCorrection && (

                <div className="expert-form-actions">

                    <button
                        type="button"
                        className="expert-button expert-button-primary"
                        disabled={
                            !canSubmit ||
                            busy ||
                            readinessLoading
                        }
                        onClick={handleSubmit}
                    >

                        <Send size={17} />

                        Submit application

                    </button>

                </div>

            )}

            {isCorrection && readiness?.ready === true && (

                <p>
                    Your corrected application is ready.
                    Complete your correction response
                    before resubmitting.
                </p>

            )}

        </section>
    );
}
