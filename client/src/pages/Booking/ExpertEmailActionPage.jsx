import { useEffect, useState } from "react";

import {
  Link,
  useLocation,
  useNavigate
} from "react-router-dom";

import {
  Mail,
  ShieldCheck,
  LockKeyhole,
  ArrowRight
} from "lucide-react";

import {
  resetExpertPassword,
  confirmExpertParticipation
} from "../../services/booking/expertAuth.service";

import {
  clearExpertAccessToken
} from "../../services/booking/expertApi";

import ExpertOnboardingForm
  from "../../components/booking/ExpertOnboardingForm";

import ExpertPasswordFields, {
  isExpertPasswordValid
} from "../../components/booking/ExpertPasswordFields";

import "./ExpertDashboard.css";

function ExpertEmailActionContent() {
  const location = useLocation();
  const navigate = useNavigate();

  const mode =
    location.pathname === "/expert/confirm-participation"
      ? "confirm"
      : location.pathname === "/expert/verify-invitation"
        ? "verify"
        : location.pathname === "/expert/setup-password"
          ? "setup"
          : "reset";

  const [invitationId] = useState(() =>
    new URLSearchParams(location.search)
      .get("invitationId") || ""
  );

  const [token, setToken] = useState(() =>
    new URLSearchParams(location.hash.slice(1))
      .get("token") || ""
  );

  const [confirmation, setConfirmation] =
    useState(null);

  const [password, setPassword] = useState("");

  const [confirmPassword, setConfirmPassword] =
    useState("");

  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (location.hash) {
      window.history.replaceState(
        window.history.state,
        "",
        location.pathname + location.search
      );
    }
  }, [
    location.pathname,
    location.search,
    location.hash
  ]);

  const validToken =
    /^[A-Za-z0-9_-]{43}$/.test(token);

  const validInvitation =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      .test(invitationId);

  const passwordReady =
    isExpertPasswordValid(password) &&
    password === confirmPassword;

  function openDashboard() {
    navigate(
      "/dashboard/expert-dashboard",
      { replace: true }
    );
  }

  async function handleConfirmation(event) {
    event.preventDefault();

    if (busy || !validToken) return;

    setBusy(true);
    setError("");

    try {
      const result =
        await confirmExpertParticipation(token);

      if (result.data?.confirmed !== true) {
        throw new Error(
          "Participation confirmation failed."
        );
      }

      setConfirmation(result.data);
      setToken("");

    } catch (err) {
      setError(
        err?.response?.data?.message ||
        err.message ||
        "Unable to confirm participation."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleReset(event) {
    event.preventDefault();

    if (
      busy ||
      !validToken ||
      !passwordReady
    ) return;

    setBusy(true);
    setError("");

    try {
      await resetExpertPassword(token, password);

      clearExpertAccessToken();

      window.dispatchEvent(
        new Event("unwind:expert-session-expired")
      );

      setToken("");
      setPassword("");
      setConfirmPassword("");
      setCompleted(true);

    } catch (err) {
      setError(
        err?.response?.data?.message ||
        err.message ||
        "Unable to reset password."
      );
    } finally {
      setBusy(false);
    }
  }

  const invalidLink =
    mode === "verify"
      ? !validInvitation
      : !validToken &&
        !confirmation &&
        !completed;

  return (
    <main className="expert-dashboard expert-email-page">

      <div className="expert-email-brand">
        <strong>unwind.</strong>
        <small>EXPERT NETWORK</small>
      </div>

      {invalidLink ? (
        <section className="expert-dashboard-card">
          <LockKeyhole size={32} />

          <h2>Invalid or incomplete link</h2>

          <p>
            Reopen the original email or request
            assistance from the UNWIND team.
          </p>

          <Link to="/dashboard/expert-dashboard">
            Open Expert Dashboard
          </Link>
        </section>

      ) : mode === "verify" ? (

        <ExpertOnboardingForm
          initialInvitationId={invitationId}
          onCompleted={openDashboard}
        />

      ) : mode === "setup" ? (

        <ExpertOnboardingForm
          initialSetupToken={token}
          onCompleted={openDashboard}
        />

      ) : mode === "confirm" ? (

        confirmation?.invitationId ? (

          <ExpertOnboardingForm
            initialInvitationId={
              confirmation.invitationId
            }
            onCompleted={openDashboard}
          />

        ) : (

          <section className="expert-dashboard-card">

            <div className="expert-onboarding-heading">
              <ShieldCheck size={36} />

              <h2>
                {confirmation
                  ? "Participation confirmed"
                  : "Congratulations!"}
              </h2>
            </div>

            {error && (
              <p
                className="expert-auth-error"
                role="alert"
              >
                {error}
              </p>
            )}

            {confirmation ? (
              <>
                <p>
                  Your participation has been confirmed.
                  Your username and verification code
                  will be sent to your registered email.
                </p>

                <p>
                  Open the verification link in that
                  email to continue.
                </p>

                <Link to="/dashboard/expert-dashboard">
                  Open Expert Dashboard
                </Link>
              </>
            ) : (
              <form
                className="expert-auth-form"
                onSubmit={handleConfirmation}
              >
                <p>
                  Your application to become an
                  UNWIND Expert has been approved.
                </p>

                <p>
                  Confirm your participation to receive
                  your expert username and one-time
                  verification code.
                </p>

                <p>
                  Your professional profile will require
                  separate approval before public listing.
                </p>

                <button
                  type="submit"
                  disabled={busy}
                >
                  <Mail size={18} />

                  {busy
                    ? "Confirming participation..."
                    : "Confirm and send OTP"}
                </button>
              </form>
            )}

          </section>
        )

      ) : (

        <section className="expert-dashboard-card">

          <div className="expert-onboarding-heading">
            <LockKeyhole size={32} />

            <h2>Reset expert password</h2>
          </div>

          {error && (
            <p
              className="expert-auth-error"
              role="alert"
            >
              {error}
            </p>
          )}

          {completed ? (
            <>
              <p
                className="expert-auth-success"
                role="status"
              >
                Password reset successfully.
              </p>

              <button
                type="button"
                onClick={openDashboard}
              >
                Continue to expert login
                <ArrowRight size={16} />
              </button>
            </>
          ) : (
            <form
              className="expert-auth-form"
              onSubmit={handleReset}
            >
              <ExpertPasswordFields
                password={password}
                confirmPassword={confirmPassword}
                onPasswordChange={setPassword}
                onConfirmPasswordChange={
                  setConfirmPassword
                }
                disabled={busy}
              />

              <button
                type="submit"
                disabled={busy || !passwordReady}
              >
                {busy
                  ? "Resetting password..."
                  : "Reset password"}
              </button>
            </form>
          )}

        </section>
      )}

    </main>
  );
}

export default function ExpertEmailActionPage() {
  const location = useLocation();

  return (
    <ExpertEmailActionContent
      key={location.key}
    />
  );
}