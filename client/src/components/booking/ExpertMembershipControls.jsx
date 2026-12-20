import { useState } from "react";

import {
  ShieldAlert,
  PauseCircle,
  PlayCircle,
  Trash2,
  Fingerprint
} from "lucide-react";

import {
  startAuthentication,
  browserSupportsWebAuthn
} from "@simplewebauthn/browser";

import {
  deactivateExpertMembership,
  reactivateExpertMembership
} from "../../services/booking/expertMembership.service";

import {
  getDeletionEligibility,
  createDeletionRequest,
  cancelDeletionRequest,
  generateDeletionVerification,
  completeDeletionRequest
} from "../../services/booking/expertDeletion.service";

import {
  clearExpertAccessToken
} from "../../services/booking/expertApi";


export default function ExpertMembershipControls({
  membership,
  authenticated,
  onMembershipChanged,
  onSessionEnded
}) {
  const [action, setAction] = useState(null);

  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [accepted, setAccepted] = useState(false);

  const [eligibility, setEligibility] = useState(null);
  const [requestId, setRequestId] = useState(null);
  const [blockers, setBlockers] = useState([]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const isActive =
    membership.status === "active";

  const canReactivate =
    membership.canReactivate === true &&
    membership.restrictionType === "voluntary";

  function resetAction(nextAction = null) {
    setAction(nextAction);
    setPassword("");
    setConfirmation("");
    setAccepted(false);
    setEligibility(null);
    setBlockers([]);
    setError("");
    setSuccess("");
  }

  async function runAction(callback) {
    if (busy) return;

    setBusy(true);
    setError("");
    setSuccess("");
    setBlockers([]);

    try {
      await callback();
    } catch (err) {
      const result = err?.response?.data?.data;

      if (Array.isArray(result?.blockers)) {
        setBlockers(result.blockers);
      }

      setError(
        err?.response?.data?.message ||
        (
          result?.blockers?.length
            ? "Outstanding obligations prevent this action."
            : err?.message ||
              "Unable to complete membership action."
        )
      );
    } finally {
      setBusy(false);
      setPassword("");
    }
  }

  function endExpertSession() {
    clearExpertAccessToken();
    onSessionEnded?.();
    onMembershipChanged?.();
  }

  function handleDeactivate() {
    if (!accepted || !authenticated) return;

    runAction(async () => {
      const result =
        await deactivateExpertMembership();

      if (!result.deactivated) {
        setBlockers(result.blockers || []);

        setError(
          "Membership cannot be deactivated at this time."
        );

        return;
      }

      resetAction();

      setSuccess(
        "Expert membership temporarily deactivated."
      );

      endExpertSession();
    });
  }

  function handleReactivate(event) {
    event.preventDefault();

    if (!password || !accepted || !canReactivate) {
      return;
    }

    runAction(async () => {
      const result =
        await reactivateExpertMembership(password);

      if (!result.reactivated) {
        throw new Error(
          "Membership reactivation was not completed."
        );
      }

      resetAction();

      setSuccess(
        "Membership reactivated. Sign in as an expert again."
      );

      endExpertSession();
    });
  }

 function checkEligibility() {
  runAction(async () => {
    const result =
      await getDeletionEligibility();

    setEligibility(result);

    setRequestId(
      result.activeRequest?.requestId || null
    );

    setBlockers(result.blockers || []);

    if (!result.hasUsablePasskey) {
      setError(
        "Register a passkey in your expert workspace before permanently leaving the program."
      );

      return;
    }

    if (!result.eligible) {
      setError(
        "Outstanding obligations prevent permanent exit."
      );
    }
  });
}

 function handlePermanentExit() {
  if (
    !authenticated ||
    !eligibility?.eligible ||
    !accepted ||
    confirmation !== "DELETE"
  ) {
    return;
  }

  runAction(async () => {
    if (!browserSupportsWebAuthn()) {
      throw new Error(
        "This browser does not support passkey verification."
      );
    }

    const requestResult =
      await createDeletionRequest({});

    if (!requestResult.eligible) {
      setBlockers(requestResult.blockers || []);

      throw new Error(
        "Permanent exit is currently blocked."
      );
    }

    const activeRequestId =
      requestResult.request?.requestId;

    if (!activeRequestId) {
      throw new Error(
        "Invalid deletion request response."
      );
    }

    setRequestId(activeRequestId);

    const verification =
      await generateDeletionVerification(
        activeRequestId,
        confirmation
      );

    if (
      !verification.eligible ||
      !verification.options
    ) {
      setBlockers(
        verification.blockers || []
      );

      throw new Error(
        "Passkey verification is unavailable."
      );
    }

    const response =
      await startAuthentication({
        optionsJSON: verification.options
      });

    const deletionResult =
      await completeDeletionRequest(
        activeRequestId,
        confirmation,
        response
      );

    if (!deletionResult.completed) {
      setBlockers(deletionResult.blockers || []);

      throw new Error(
        "Permanent exit was not completed."
      );
    }

    setRequestId(null);
    resetAction();

    endExpertSession();
  });
}

  function handleCancel() {
    runAction(async () => {
      if (requestId) {
        await cancelDeletionRequest(requestId);
        setRequestId(null);
      }

      resetAction();
    });
  }

  function formatBlocker(blocker) {
    if (typeof blocker === "string") {
      return blocker.replaceAll("_", " ");
    }

    return (
      blocker.message ||
      blocker.reason ||
      blocker.code ||
      blocker.type ||
      JSON.stringify(blocker)
    );
  }

  return (
    <section className="expert-dashboard-card expert-membership-controls">

      <ShieldAlert size={26} />

      <h3>Manage expert membership</h3>

      <p>
        These actions affect your professional
        membership only. Your regular UNWIND
        account remains separate.
      </p>

      {error && (
        <p className="expert-auth-error" role="alert">
          {error}
        </p>
      )}

      {success && (
        <p className="expert-auth-success" role="status">
          {success}
        </p>
      )}

      {blockers.length > 0 && (
        <div className="expert-membership-warning">
          <strong>Outstanding requirements</strong>

          <ul>
            {blockers.map((blocker, index) => (
              <li key={index}>
                {formatBlocker(blocker)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!action && (
        <>
          {isActive && !authenticated && (
            <p>
              Sign in as an expert to manage
              deactivation or permanent exit.
            </p>
          )}

          {isActive && authenticated && (
            <div className="expert-auth-actions">

              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  resetAction("deactivate")
                }
              >
                <PauseCircle size={17} />
                Temporarily deactivate
              </button>

              <button
                type="button"
                className="expert-danger-button"
                disabled={busy}
                onClick={() =>
                  resetAction("delete")
                }
              >
                <Trash2 size={17} />
                Permanently leave expert program
              </button>

            </div>
          )}

          {canReactivate && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                resetAction("reactivate")
              }
            >
              <PlayCircle size={17} />
              Reactivate membership
            </button>
          )}

          {membership.status === "suspended" &&
            !canReactivate && (
              <p>
                Administrator restrictions cannot
                be removed through self-reactivation.
              </p>
          )}
        </>
      )}

      {action === "deactivate" && (
        <div className="expert-auth-form">

          <h3>Temporarily deactivate membership</h3>

          <p>
            Your profile will be unlisted and your
            expert sessions will be revoked.
            You may reactivate your membership later.
          </p>

          <label className="expert-profile-checkbox">
            <input
              type="checkbox"
              checked={accepted}
              disabled={busy}
              onChange={event =>
                setAccepted(event.target.checked)
              }
            />

            I confirm temporary deactivation.
          </label>

          <button
            type="button"
            disabled={busy || !accepted}
            onClick={handleDeactivate}
          >
            Confirm deactivation
          </button>

        </div>
      )}

      {action === "reactivate" && (
        <form
          className="expert-auth-form"
          onSubmit={handleReactivate}
        >

          <h3>Reactivate expert membership</h3>

          <label>
            Expert password

            <input
              type="password"
              value={password}
              autoComplete="current-password"
              maxLength={72}
              required
              disabled={busy}
              onChange={event =>
                setPassword(event.target.value)
              }
            />
          </label>

          <label className="expert-profile-checkbox">
            <input
              type="checkbox"
              checked={accepted}
              disabled={busy}
              onChange={event =>
                setAccepted(event.target.checked)
              }
            />

            I confirm membership reactivation.
          </label>

          <button
            type="submit"
            disabled={
              busy ||
              !password ||
              !accepted
            }
          >
            Reactivate membership
          </button>

        </form>
      )}

      {action === "delete" && (
        <div className="expert-auth-form">

          <h3>Permanently leave expert program</h3>

          <div className="expert-membership-warning">
            <strong>This action is irreversible.</strong>

            <p>
              Your expert membership will be revoked,
              your professional profile archived,
              and your expert credentials and sessions
              invalidated.
            </p>

            <p>
              Your regular account, journal and other
              wellness features will remain unaffected.
              Required historical records may be retained.
            </p>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={checkEligibility}
          >
            Check exit eligibility
          </button>

          {eligibility?.eligible && (
            <>
              <p className="expert-auth-success">
                Eligibility requirements satisfied.
                Fresh passkey verification is required.
              </p>

              <label className="expert-profile-checkbox">
                <input
                  type="checkbox"
                  checked={accepted}
                  disabled={busy}
                  onChange={event =>
                    setAccepted(event.target.checked)
                  }
                />

                I understand that permanent exit
                cannot be undone.
              </label>

              <label>
                Type DELETE to confirm

                <input
                  value={confirmation}
                  autoComplete="off"
                  maxLength={6}
                  disabled={busy}
                  onChange={event =>
                    setConfirmation(event.target.value)
                  }
                />
              </label>

              <button
                type="button"
                className="expert-danger-button"
                disabled={
                  busy ||
                  !accepted ||
                  confirmation !== "DELETE"
                }
                onClick={handlePermanentExit}
              >
                <Fingerprint size={17} />
                Verify passkey and permanently exit
              </button>
            </>
          )}

        </div>
      )}

      {action && (
        <button
          type="button"
          disabled={busy}
          onClick={handleCancel}
        >
          Cancel
        </button>
      )}

      {busy && (
        <p role="status">
          Processing membership request...
        </p>
      )}

    </section>
  );
}