import { useState } from "react";

import {
    ClipboardList,
    Clock,
    CheckCircle,
    AlertCircle,
    XCircle,
    History,
    RefreshCw
} from "lucide-react";


const APPLICATION_STATUSES = {

    draft: {
        label: "Draft",
        description:
            "Complete your application and submit it for verification.",
        icon: ClipboardList
    },

    submitted: {
        label: "Submitted",
        description:
            "Your application has been submitted and is awaiting review.",
        icon: Clock
    },

    under_review: {
        label: "Under review",
        description:
            "The verification team is reviewing your information and supporting documents.",
        icon: Clock
    },

    information_requested: {
        label: "Corrections requested",
        description:
            "The verification team requires additional information or corrections.",
        icon: AlertCircle
    },

    approved: {
        label: "Approved",
        description:
            "Your application has been approved. Expert access authorization is still pending.",
        icon: CheckCircle
    },

    rejected: {
        label: "Rejected",
        description:
            "Your application was not approved by the verification team.",
        icon: XCircle
    },

    withdrawn: {
        label: "Withdrawn",
        description:
            "You have withdrawn this application.",
        icon: XCircle
    },

    provisioned: {
        label: "Expert account provisioned",
        description:
            "Your expert account has been provisioned. Follow the onboarding instructions sent to your verified email address. Your professional profile requires separate approval before publication.",
        icon: CheckCircle
    }
};


function getStatus(status) {

    return APPLICATION_STATUSES[status] || {
        label: "Unknown status",
        description: "Application status unavailable.",
        icon: AlertCircle
    };
}


function formatDate(value) {

    if (!value) {
        return null;
    }

    const date = new Date(value);

    return Number.isNaN(date.getTime())
        ? null
        : date.toLocaleString();
}


export default function ApplicationStatus({
    application,
    revision,
    history = [],
    historyLoading = false,
    canWithdraw = false,
    busy = false,
    onLoadHistory,
    onWithdraw
}) {

    const [historyOpen, setHistoryOpen] =
        useState(false);

    const [withdrawOpen, setWithdrawOpen] =
        useState(false);

    const [withdrawReason, setWithdrawReason] =
        useState("");

    const [withdrawConfirmed, setWithdrawConfirmed] =
        useState(false);


    const status = getStatus(application?.status);

    const StatusIcon = status.icon;


    async function toggleHistory() {

        if (historyOpen) {
            setHistoryOpen(false);
            return;
        }

        setHistoryOpen(true);

        await onLoadHistory();
    }


    async function handleWithdraw(event) {

        event.preventDefault();

        if (
            busy ||
            !canWithdraw ||
            !withdrawConfirmed
        ) {
            return;
        }

        const result = await onWithdraw(
            withdrawReason.trim() || null,
            true
        );

        if (result) {

            setWithdrawOpen(false);
            setWithdrawConfirmed(false);
            setWithdrawReason("");

            if (historyOpen) {
                await onLoadHistory();
            }
        }
    }


    const timeline = [
        {
            label: "Application created",
            date: application?.created_at
        },
        {
            label: "Application submitted",
            date: application?.submitted_at
        },
        {
            label: "Application reviewed",
            date: application?.reviewed_at
        },
        {
            label: "Application approved",
            date: application?.approved_at
        },
        {
            label: "Application rejected",
            date: application?.rejected_at
        },
        {
            label: "Expert account provisioned",
            date: application?.provisioned_at
        },
        {
            label: "Application withdrawn",
            date: application?.withdrawn_at
        }
    ]
        .filter((item) => formatDate(item.date))
        .sort(
            (first, second) =>
                new Date(first.date) -
                new Date(second.date)
        );


    return (
        <section className="expert-panel">

            <h2>
                <ClipboardList size={20} />
                Application status
            </h2>

            {application ? (

                <>

                    <div className="expert-record">

                        <StatusIcon size={24} />

                        <div className="expert-record-content">

                            <h3>{status.label}</h3>

                            <p>{status.description}</p>

                            <small>
                                Revision{" "}
                                {revision?.revision_number ?? 1}
                            </small>

                        </div>

                    </div>

                    {timeline.length > 0 && (

                        <div className="expert-timeline">

                            {timeline.map((item) => (

                                <div
                                    className="expert-timeline-item"
                                    key={item.label}
                                >

                                    <CheckCircle size={17} />

                                    <div>

                                        <strong>
                                            {item.label}
                                        </strong>

                                        <small>
                                            {formatDate(item.date)}
                                        </small>

                                    </div>

                                </div>

                            ))}

                        </div>

                    )}

                </>

            ) : (

                <p>No active application.</p>

            )}

            <div className="expert-record-actions">

                <button
                    type="button"
                    className="expert-button"
                    disabled={busy || historyLoading}
                    onClick={toggleHistory}
                >
                    <History size={17} />

                    {historyOpen
                        ? "Hide application history"
                        : "View application history"
                    }

                </button>

                {canWithdraw && (

                    <button
                        type="button"
                        className="expert-button expert-button-danger"
                        disabled={busy}
                        onClick={() =>
                            setWithdrawOpen(
                                (current) => !current
                            )
                        }
                    >
                        Withdraw application
                    </button>

                )}

            </div>

            {historyOpen && (

                <div className="expert-subform">

                    <div className="expert-section-heading">

                        <h3>Application history</h3>

                        <button
                            type="button"
                            className="expert-button"
                            disabled={historyLoading || busy}
                            onClick={onLoadHistory}
                        >
                            <RefreshCw size={15} />
                            Refresh
                        </button>

                    </div>

                    {historyLoading ? (

                        <p>Loading application history...</p>

                    ) : history.length === 0 ? (

                        <p>No previous applications found.</p>

                    ) : (

                        <div className="expert-record-list">

                            {history.map((item) => (

                                <article
                                    className="expert-record"
                                    key={item.application_id}
                                >

                                    <div className="expert-record-content">

                                        <h3>
                                            {getStatus(item.status).label}
                                        </h3>

                                        <p>
                                            Created:{" "}
                                            {formatDate(item.created_at)
                                                || "Unavailable"}
                                        </p>

                                        {item.submitted_at && (
                                            <p>
                                                Submitted:{" "}
                                                {formatDate(item.submitted_at)}
                                            </p>
                                        )}

                                        <small>
                                            Reference: {item.application_id}
                                        </small>

                                    </div>

                                </article>

                            ))}

                        </div>

                    )}

                </div>

            )}

            {withdrawOpen && canWithdraw && (

                <form
                    className="expert-subform"
                    onSubmit={handleWithdraw}
                >

                    <h3>Withdraw application</h3>

                    <div className="expert-message expert-message-error">

                        Withdrawing your application will
                        stop the current verification process.
                        This action cannot be undone.

                    </div>

                    <fieldset
                        className="expert-fieldset"
                        disabled={busy}
                    >

                        <label className="expert-field">

                            <span>Reason (optional)</span>

                            <textarea
                                value={withdrawReason}
                                onChange={(event) =>
                                    setWithdrawReason(
                                        event.target.value
                                    )
                                }
                                maxLength={1000}
                                rows={3}
                            />

                        </label>

                        <label className="expert-checkbox-field">

                            <input
                                type="checkbox"
                                checked={withdrawConfirmed}
                                onChange={(event) =>
                                    setWithdrawConfirmed(
                                        event.target.checked
                                    )
                                }
                                required
                            />

                            <span>
                                I understand and confirm that
                                I want to withdraw my application.
                            </span>

                        </label>

                        <div className="expert-form-actions">

                            <button
                                type="button"
                                className="expert-button"
                                onClick={() => {

                                    setWithdrawOpen(false);
                                    setWithdrawConfirmed(false);

                                }}
                            >
                                Cancel
                            </button>

                            <button
                                type="submit"
                                className="expert-button expert-button-danger"
                                disabled={!withdrawConfirmed || busy}
                            >
                                Confirm withdrawal
                            </button>

                        </div>

                    </fieldset>

                </form>

            )}

        </section>
    );
}