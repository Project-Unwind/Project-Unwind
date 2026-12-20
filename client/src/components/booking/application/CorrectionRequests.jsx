import { useState } from "react";

import {
    AlertCircle,
    ClipboardList,
    Pencil,
    Send
} from "lucide-react";


const REQUEST_TYPE_LABELS = {
    personal_information: "Personal information",
    professional_information: "Professional information",
    qualification: "Qualification",
    credential: "Professional credential",
    document: "Supporting document",
    clarification: "Clarification",
    other: "Additional information"
};


export default function CorrectionRequests({
    requests = [],
    isEditable = false,
    busy = false,
    canSubmit = false,
    onStart,
    onResubmit
}) {

    const [response, setResponse] =
        useState("");

    const [confirmed, setConfirmed] =
        useState(false);

    const [error, setError] =
        useState(null);


    async function handleResubmit(event) {

        event.preventDefault();

        if (
            busy ||
            !canSubmit ||
            !confirmed ||
            !isEditable ||
            requests.length === 0
        ) {
            return;
        }

        const message = response.trim();

        if (
            message.length < 10 ||
            message.length > 3000
        ) {

            setError(
                "Provide a correction response between 10 and 3000 characters."
            );

            return;
        }

        setError(null);

        const result = await onResubmit(
            message,
            true
        );

        if (result) {

            setResponse("");
            setConfirmed(false);
        }
    }


    return (
        <section className="expert-panel">

            <h2>
                <AlertCircle size={20} />
                Requested corrections
            </h2>

            <div className="expert-message expert-message-info">

                The verification team has requested changes
                to your application. Your previously submitted
                revision will remain preserved.

            </div>

            {requests.length === 0 ? (

                <>

                    <p>
                        Open your correction revision to view
                        the requested changes and continue
                        editing your application.
                    </p>

                    <button
                        type="button"
                        className="expert-button expert-button-primary"
                        disabled={busy}
                        onClick={onStart}
                    >
                        <Pencil size={17} />

                        {busy
                            ? "Loading corrections..."
                            : isEditable
                                ? "Resume corrections"
                                : "Start corrections"
                        }

                    </button>

                </>

            ) : (

                <>

                    <div className="expert-record-list">

                        {requests.map((request) => (

                            <article
                                className="expert-record"
                                key={request.request_id}
                            >

                                <ClipboardList size={20} />

                                <div className="expert-record-content">

                                    <h3>
                                        {
                                            REQUEST_TYPE_LABELS[
                                                request.request_type
                                            ] || "Requested correction"
                                        }
                                    </h3>

                                    <p className="expert-request-message">
                                        {request.request_message}
                                    </p>

                                    {Array.isArray(
                                        request.requested_fields
                                    ) &&
                                    request.requested_fields.length > 0 && (

                                        <ul className="expert-requirements">

                                            {request.requested_fields
                                                .filter(
                                                    (field) =>
                                                        typeof field === "string"
                                                )
                                                .map((field, index) => (

                                                    <li key={index}>
                                                        {field.replace(/_/g, " ")}
                                                    </li>

                                                ))}

                                        </ul>

                                    )}

                                    <small>
                                        Status:{" "}
                                        {request.status || "Open"}
                                    </small>

                                </div>

                            </article>

                        ))}

                    </div>

                    <p>
                        Update the relevant application sections,
                        save your changes, accept the declaration
                        and run the readiness check.
                    </p>

                    {isEditable && (

                        <form
                            className="expert-subform"
                            onSubmit={handleResubmit}
                        >

                            <h3>Respond to verification team</h3>

                            <fieldset
                                className="expert-fieldset"
                                disabled={busy}
                            >

                                <label className="expert-field">

                                    <span>Correction response *</span>

                                    <textarea
                                        value={response}
                                        onChange={(event) => {

                                            setResponse(
                                                event.target.value
                                            );

                                            setError(null);
                                        }}
                                        placeholder="Explain the changes you have made and address the requested information."
                                        minLength={10}
                                        maxLength={3000}
                                        rows={5}
                                        required
                                    />

                                    <small>
                                        {response.length}/3000 characters
                                    </small>

                                </label>

                                <label className="expert-checkbox-field">

                                    <input
                                        type="checkbox"
                                        checked={confirmed}
                                        onChange={(event) =>
                                            setConfirmed(
                                                event.target.checked
                                            )
                                        }
                                        required
                                    />

                                    <span>
                                        I confirm that I have addressed
                                        the requested corrections and
                                        wish to resubmit my application.
                                    </span>

                                </label>

                                {!canSubmit && (

                                    <div className="expert-message expert-message-info">

                                        Complete the declaration and
                                        application readiness check
                                        before resubmitting.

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
                                        disabled={
                                            busy ||
                                            !canSubmit ||
                                            !confirmed ||
                                            response.trim().length < 10
                                        }
                                    >
                                        <Send size={17} />
                                        Resubmit application
                                    </button>

                                </div>

                            </fieldset>

                        </form>

                    )}

                </>

            )}

        </section>
    );
}