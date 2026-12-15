
import { useState } from "react";

import {
    ShieldCheck,
    CheckCircle,
    FileCheck
} from "lucide-react";


const DECLARATION_VERSION = "1.0";

const DECLARATION_TERMS = [
    "I confirm that the personal and professional information provided in this application is accurate.",

    "I confirm that my qualifications, registrations, licenses and supporting documents are authentic.",

    "I authorize Unwind's designated verification personnel to review my application and supporting documents.",

    "I understand that misleading information may result in rejection or revocation of expert access.",

    "I understand that application approval does not automatically authorize expert access or public profile publication.",

    "I agree to provide professional services only within the scope of my qualifications and applicable legal requirements."
];


export default function ApplicationDeclaration({
    revision,
    disabled = false,
    busy = false,
    onAccept
}) {

    const [confirmed, setConfirmed] =
        useState(false);

    const accepted =
        revision?.declaration_accepted === true;

    const currentVersionAccepted =
        accepted &&
        revision?.declaration_version ===
            DECLARATION_VERSION;


    async function handleAccept(event) {

        event.preventDefault();

        if (
            disabled ||
            busy ||
            !confirmed
        ) {
            return;
        }

        const result = await onAccept(
            DECLARATION_VERSION,
            confirmed
        );

        if (result) {
            setConfirmed(false);
        }
    }


    return (
        <section className="expert-panel">

            <div className="expert-section-heading">

                <h2>
                    <ShieldCheck size={20} />
                    Applicant declaration
                </h2>

                <small>
                    Version {DECLARATION_VERSION}
                </small>

            </div>

            <ol className="expert-declaration-terms">

                {DECLARATION_TERMS.map(
                    (term, index) => (
                        <li key={index}>
                            {term}
                        </li>
                    )
                )}

            </ol>

            {accepted && (
                <div className="expert-message expert-message-success">

                    <CheckCircle size={17} />

                    {" "}Declaration accepted.

                    {revision?.declaration_accepted_at && (
                        <p>
                            Accepted on{" "}
                            {new Date(
                                revision.declaration_accepted_at
                            ).toLocaleString()}
                        </p>
                    )}

                </div>
            )}

            {!disabled && !currentVersionAccepted && (

                <form onSubmit={handleAccept}>

                    <fieldset
                        className="expert-fieldset"
                        disabled={busy}
                    >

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
                                I have read, understood and
                                accepted the declaration above.
                            </span>

                        </label>

                        <div className="expert-form-actions">

                            <button
                                type="submit"
                                className="expert-button expert-button-primary"
                                disabled={!confirmed || busy}
                            >
                                <FileCheck size={17} />

                                {busy
                                    ? "Saving..."
                                    : "Accept declaration"
                                }

                            </button>

                        </div>

                    </fieldset>

                </form>

            )}

            {!disabled && (
                <small className="expert-muted">

                    Changes to application information
                    or supporting evidence may require
                    accepting this declaration again.

                </small>
            )}

        </section>
    );
}
