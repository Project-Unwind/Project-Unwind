
import {
    ArrowLeft,
    ClipboardList,
    LoaderCircle,
    RefreshCw
} from "lucide-react";
import { useState } from "react";
import {
    useNavigate
} from "react-router-dom";

import useExpertApplication
    from "../../hooks/booking/useExpertApplication";

import PersonalInformationForm
    from "../../components/booking/application/PersonalInformationForm";

import ProfessionalInformationForm
    from "../../components/booking/application/ProfessionalInformationForm";

import QualificationManager
    from "../../components/booking/application/QualificationManager";

import DocumentManager
    from "../../components/booking/application/DocumentManager";

import ApplicationDeclaration
    from "../../components/booking/application/ApplicationDeclaration";

import ApplicationReadiness
    from "../../components/booking/application/ApplicationReadiness";

import ApplicationStatus
    from "../../components/booking/application/ApplicationStatus";

import CorrectionRequests
    from "../../components/booking/application/CorrectionRequests";

import "./ExpertApplication.css";


// ============================================
// APPLICATION STATUS
// ============================================
const APPLICATION_STEPS = [
    {
        title: "Personal",
        description: "Basic information"
    },
    {
        title: "Professional",
        description: "Experience and qualifications"
    },
    {
        title: "Documents",
        description: "Supporting evidence"
    },
    {
        title: "Review",
        description: "Review and submit"
    }
];
const STATUS_LABELS = {
    draft: "Draft",
    submitted: "Submitted",
    under_review: "Under review",
    information_requested: "Corrections requested",
    approved: "Approved — awaiting provisioning",
    rejected: "Rejected",
    withdrawn: "Withdrawn",
    provisioned: "Expert account provisioned"
};


export default function ExpertApplicationPage() {

    const navigate = useNavigate();
const [step, setStep] = useState(0);
    const application =
        useExpertApplication();

    const {
        revision,
        revisionId,
        status,
        hasApplication,
        isEditable,
        isBusy,
        loading,
        error,
        success,
        pendingAction
    } = application;


    return (
        <section className="expert-application-page">

            <div className="expert-page-navigation">

                <button
                    type="button"
                    className="expert-button"
                    onClick={() =>
                        navigate(
                            "/dashboard/become-an-expert"
                        )
                    }
                >
                    <ArrowLeft size={17} />
                    Back
                </button>

                <button
                    type="button"
                    className="expert-button"
                    disabled={isBusy || loading}
                    onClick={() =>
                        application.refreshApplication()
                    }
                >
                    <RefreshCw size={17} />
                    Refresh
                </button>

            </div>

            <header className="expert-application-header">

                <h1>Expert application</h1>

                <p>
                    Complete your professional application
                    for verification by the Unwind team.
                </p>

                {hasApplication && (
                    <div className="expert-status">

                        <span>Status:</span>

                        <strong>
                            {STATUS_LABELS[status] ||
                                "Unknown status"}
                        </strong>

                    </div>
                )}

            </header>

            {error && (
                <div
                    className="expert-message expert-message-error"
                    role="alert"
                >
                    {error}
                </div>
            )}

            {success && (
                <div
                    className="expert-message expert-message-success"
                    role="status"
                >
                    {success}
                </div>
            )}

            {!loading && (

    <ApplicationStatus
        key={application.applicationId || "no-application"}
        application={application.application}
        revision={revision}
        history={application.history}
        historyLoading={application.historyLoading}
        canWithdraw={application.canWithdraw}
        busy={isBusy}
        onLoadHistory={application.loadHistory}
        onWithdraw={application.withdrawApplication}
    />

)}

{loading ? (

                <div
                    className="expert-panel expert-loading"
                    role="status"
                >
                    <LoaderCircle size={24} />
                    Loading your application...
                </div>

            ) : !hasApplication ? (

                <section className="expert-panel">

                    <h2>
                        <ClipboardList size={20} />
                        {error
                            ? "Application unavailable"
                            : "Start your application"
                        }
                    </h2>

                    {error ? (

                        <button
                            type="button"
                            className="expert-button"
                            disabled={isBusy}
                            onClick={() =>
                                application.refreshApplication()
                            }
                        >
                            Retry
                        </button>

                    ) : (

                        <>
                            <p>
                                Create your application to begin
                                the expert verification process.
                                Your progress will be saved
                                on the server.
                            </p>

                            <button
                                type="button"
                                className="expert-button expert-button-primary"
                                disabled={isBusy}
                                onClick={() =>
                                    application.startApplication()
                                }
                            >
                                {isBusy
                                    ? "Creating application..."
                                    : "Create application"
                                }
                            </button>
                        </>

                    )}

                </section>

            ) : (

                <>

                    {!isEditable && (
                        <div className="expert-message expert-message-info">

                            This application is currently
                            read-only.

                        </div>
                    )}

                  {isEditable && (
    <nav
        className="expert-wizard-progress"
        aria-label="Application progress"
    >
        {APPLICATION_STEPS.map((item, index) => (
            <button
                key={item.title}
                type="button"
                disabled={isBusy}
                aria-current={
                    step === index ? "step" : undefined
                }
                className={
                    `expert-wizard-step ${
                        step === index ? "active" : ""
                    }`
                }
                onClick={() => setStep(index)}
            >
                <span className="expert-wizard-number">
                    {index + 1}
                </span>

                <strong>{item.title}</strong>

                <small>{item.description}</small>
            </button>
        ))}
    </nav>
)}

<div hidden={isEditable && step !== 0}>

    <PersonalInformationForm
        key={`${revisionId}-personal`}
        revision={revision}
        disabled={!isEditable || isBusy}
        saving={pendingAction === "save_personal"}
        onSave={async payload => {
            const result =
                await application.savePersonalInformation(
                    payload
                );

            if (result) setStep(1);

            return result;
        }}
    />

</div>

<div hidden={isEditable && step !== 1}>

    <ProfessionalInformationForm
        key={`${revisionId}-professional`}
        revision={revision}
        disabled={!isEditable || isBusy}
        saving={pendingAction === "save_professional"}
        onSave={
            application.saveProfessionalInformation
        }
    />

    <QualificationManager
        key={`${revisionId}-qualifications`}
        qualifications={application.qualifications}
        documents={application.documents}
        disabled={!isEditable}
        busy={isBusy}
        onAdd={application.addQualification}
        onEdit={application.editQualification}
        onRemove={application.removeQualification}
    />

</div>

<div hidden={isEditable && step !== 2}>

    <DocumentManager
        key={`${revisionId}-documents`}
        documents={application.documents}
        qualifications={application.qualifications}
        disabled={!isEditable}
        busy={isBusy}
        professionalCategory={revision?.professional_category}
        pendingAction={pendingAction}
        uploadProgress={application.uploadProgress}
        onUpload={application.uploadDocument}
        onDownload={application.downloadDocument}
        onRemove={application.removeDocument}
    />

</div>

<div hidden={isEditable && step !== 3}>

    {isEditable && (
        <section className="expert-panel">

            <h2>Review your application</h2>

            <p>
                Confirm that your saved information
                is correct before submitting.
            </p>

            <div className="expert-review-grid">

                <article>
                    <small>Full name</small>
                    <strong>
                        {revision?.full_name || "Not provided"}
                    </strong>
                </article>

                <article>
                    <small>Email</small>
                    <strong>
                        {revision?.contact_email || "Not provided"}
                    </strong>
                </article>

                <article>
                    <small>Contact number</small>
                    <strong>
                        {revision?.contact_phone || "Not provided"}
                    </strong>
                </article>

                <article>
                    <small>Location</small>
                    <strong>
                        {[
                            revision?.city,
                            revision?.state,
                            revision?.country
                        ].filter(Boolean).join(", ") ||
                            "Not provided"}
                    </strong>
                </article>

                <article>
                    <small>Professional title</small>
                    <strong>
                        {revision?.professional_title ||
                            "Not provided"}
                    </strong>
                </article>

                <article>
                    <small>Experience</small>
                    <strong>
                        {revision?.years_of_experience != null
                            ? `${revision.years_of_experience} years`
                            : "Not provided"}
                    </strong>
                </article>

                <article>
                    <small>Qualifications</small>
                    <strong>
                        {application.qualifications.length} added
                    </strong>
                </article>

                <article>
                    <small>Supporting documents</small>
                    <strong>
                        {application.documents.length} uploaded
                    </strong>
                </article>

            </div>

        </section>
    )}

    <ApplicationDeclaration
        key={`${revisionId}-declaration-${revision?.updated_at}`}
        revision={revision}
        disabled={!isEditable}
        busy={isBusy}
        onAccept={application.acceptDeclaration}
    />

    {isEditable && (
        <ApplicationReadiness
            revision={revision}
            qualifications={application.qualifications}
            documents={application.documents}
            readiness={application.readiness}
            readinessLoading={application.readinessLoading}
            busy={isBusy}
            canSubmit={application.canSubmit}
            isCorrection={application.isCorrection}
            onCheck={application.checkReadiness}
            onSubmit={application.submitApplication}
        />
    )}

</div>

{isEditable && (
    <div className="expert-wizard-navigation">

        <button
            type="button"
            className="expert-button"
            disabled={step === 0 || isBusy}
            onClick={() =>
                setStep(current => Math.max(0, current - 1))
            }
        >
            <ArrowLeft size={17} />
            Previous
        </button>

        <span>
            Step {step + 1} of {APPLICATION_STEPS.length}
        </span>

        {step < 3 && (
            <button
                type="button"
                className="expert-button expert-button-primary"
                disabled={isBusy}
                onClick={() =>
                    setStep(current => Math.min(3, current + 1))
                }
            >
                Next step
            </button>
        )}

    </div>
)}

{application.isCorrection && (
    <CorrectionRequests
        key={`${revisionId}-corrections`}
        requests={application.correctionRequests}
        isEditable={isEditable}
        busy={isBusy}
        canSubmit={application.canSubmit}
        onStart={application.startCorrection}
        onResubmit={application.resubmitApplication}
    />
)}

                   {application.isCorrection && (

    <CorrectionRequests
        key={`${revisionId}-corrections`}
        requests={application.correctionRequests}
        isEditable={isEditable}
        busy={isBusy}
        canSubmit={application.canSubmit}
        onStart={application.startCorrection}
        onResubmit={application.resubmitApplication}
    />

)}

                </>

            )}

        </section>
    );
}
