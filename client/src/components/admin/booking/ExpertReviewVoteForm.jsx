import { useState } from "react";
import { LoaderCircle, Vote } from "lucide-react";

const APPLICATION_FIELDS = [
  {
    key: "identityVerified",
    label: "Identity verified",
    required: true
  },
  {
    key: "qualificationsVerified",
    label: "Qualifications verified",
    required: true
  },
  {
    key: "credentialsVerified",
    label: "Professional credentials verified",
    required: true
  },
  {
    key: "experienceVerified",
    label: "Professional experience verified",
    required: false
  }
];

const PROFILE_FIELDS = [
  {
    key: "qualificationsVerified",
    label: "Qualifications verified",
    required: true
  },
  {
    key: "credentialsVerified",
    label: "Professional credentials verified",
    required: true
  },
  {
    key: "professionalDetailsVerified",
    label: "Professional details verified",
    required: true
  }
];

export default function ExpertReviewVoteForm({
  type,
  revisionHash,
  onVote,
  busy = false
}) {
  const isApplication = type === "application";

  const fields = isApplication
    ? APPLICATION_FIELDS
    : PROFILE_FIELDS;

  const correctionDecision = isApplication
    ? "information_requested"
    : "changes_requested";

  const [decision, setDecision] = useState("");
  const [verification, setVerification] = useState({});
  const [internalNotes, setInternalNotes] = useState("");
  const [feedback, setFeedback] = useState("");
  const [confirmation, setConfirmation] = useState(false);

  const allRequiredVerified = fields
    .filter(field => field.required)
    .every(field => verification[field.key] === true);

  const validHash =
    typeof revisionHash === "string" &&
    /^[a-f0-9]{64}$/.test(revisionHash);

  const canSubmit =
    !busy &&
    validHash &&
    confirmation &&
    Boolean(decision) &&
    (
      decision === "approve"
        ? allRequiredVerified
        : Boolean(feedback.trim())
    );

  async function handleSubmit(event) {
    event.preventDefault();

    if (!canSubmit) return;

    const payload = {
      decision,
      revisionHash,
      confirmation: true
    };

    for (const field of fields) {
      payload[field.key] =
        verification[field.key] === true;
    }

    if (internalNotes.trim()) {
      payload.internalNotes = internalNotes.trim();
    }

    if (isApplication) {
      payload.verificationDetails = {};

      if (feedback.trim()) {
        payload.applicantFeedback = feedback.trim();
      }
    } else if (feedback.trim()) {
      payload.expertFeedback = feedback.trim();
    }

    await onVote(payload);
  }

  return (
    <form
      className="expert-review-form"
      onSubmit={handleSubmit}
    >
      <div className="expert-review-heading">
        <Vote size={18} />
        <h3>Administrator Verification & Vote</h3>
      </div>

      <fieldset disabled={busy}>
        <legend>Verification checklist</legend>

        {fields.map(field => (
          <label
            key={field.key}
            className="expert-review-checkbox"
          >
            <input
              type="checkbox"
              checked={verification[field.key] === true}
              onChange={event => {
                setVerification(current => ({
                  ...current,
                  [field.key]: event.target.checked
                }));

                setConfirmation(false);
              }}
            />

            <span>
              {field.label}
              {field.required ? " *" : " (optional)"}
            </span>
          </label>
        ))}
      </fieldset>

      <label className="expert-review-field">
        Decision

        <select
          value={decision}
          disabled={busy}
          onChange={event => {
            setDecision(event.target.value);
            setConfirmation(false);
          }}
          required
        >
          <option value="">Select your decision</option>

          <option value="approve">
            Approve
          </option>

          <option value="reject">
            Reject
          </option>

          <option value={correctionDecision}>
            {isApplication
              ? "Request Additional Information"
              : "Request Profile Changes"}
          </option>
        </select>
      </label>

      <label className="expert-review-field">
        Internal administrator notes

        <textarea
          rows={3}
          maxLength={5000}
          value={internalNotes}
          disabled={busy}
          onChange={event => {
            setInternalNotes(event.target.value);
            setConfirmation(false);
          }}
          placeholder="Private verification notes..."
        />
      </label>

      <label className="expert-review-field">
        {isApplication
          ? "Applicant feedback"
          : "Expert feedback"}

        <textarea
          rows={3}
          maxLength={5000}
          value={feedback}
          disabled={busy}
          required={
            Boolean(decision) &&
            decision !== "approve"
          }
          onChange={event => {
            setFeedback(event.target.value);
            setConfirmation(false);
          }}
          placeholder="Feedback visible to the recipient..."
        />
      </label>

      {decision === "approve" &&
        !allRequiredVerified && (
          <p className="expert-review-warning">
            Complete all required verification checks
            before approving.
          </p>
        )}

      {!validHash && (
        <p className="expert-review-warning">
          A valid voting revision is unavailable.
          Refresh the review before voting.
        </p>
      )}

      <label className="expert-review-checkbox">
        <input
          type="checkbox"
          checked={confirmation}
          disabled={busy}
          onChange={event =>
            setConfirmation(event.target.checked)
          }
        />

        <span>
          I confirm that I have reviewed this revision
          and understand that my vote will be recorded
          permanently.
        </span>
      </label>

      <button
        type="submit"
        className="expert-review-submit"
        disabled={!canSubmit}
      >
        {busy ? (
          <LoaderCircle
            size={16}
            className="admin-decision-spin"
          />
        ) : (
          <Vote size={16} />
        )}

        {busy ? "Recording vote..." : "Confirm & Submit Vote"}
      </button>
    </form>
  );
}