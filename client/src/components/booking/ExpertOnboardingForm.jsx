import { useState } from "react";

import {
  Mail,
  ShieldCheck,
  LockKeyhole,
  CheckCircle2,
  ArrowRight
} from "lucide-react";

import {
  verifyExpertInvitation,
  setupExpertPassword
} from "../../services/booking/expertAuth.service";

import ExpertOtpInput from "./ExpertOtpInput";

import ExpertPasswordFields, {
  isExpertPasswordValid
} from "./ExpertPasswordFields";

export default function ExpertOnboardingForm({
  membership,
  initialInvitationId = "",
  initialSetupToken = "",
  onCompleted
}) {
  const [invitationId, setInvitationId] =
    useState(initialInvitationId);

  const [otp, setOtp] = useState("");

  const [setupToken, setSetupToken] =
    useState(initialSetupToken);

  const [expertUsername, setExpertUsername] =
    useState("");

  const [password, setPassword] = useState("");

  const [confirmPassword, setConfirmPassword] =
    useState("");

  const [stage, setStage] = useState(
    initialSetupToken ? "password" : "verify"
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const validInvitation =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      .test(invitationId.trim());

  const passwordReady =
    isExpertPasswordValid(password) &&
    password === confirmPassword;

  async function handleVerification(event) {
    event.preventDefault();

    if (
      busy ||
      !validInvitation ||
      otp.length !== 6
    ) return;

    setBusy(true);
    setError("");

    try {
      const result = await verifyExpertInvitation({
        invitationId: invitationId.trim(),
        otp
      });

      const data = result.data;

      if (
        data?.verified !== true ||
        !data.expertUsername ||
        !data.setupToken
      ) {
        throw new Error(
          "The server did not return valid setup authorization."
        );
      }

      setExpertUsername(data.expertUsername);
      setSetupToken(data.setupToken);
      setOtp("");
      setStage("password");

    } catch (err) {
      setError(
        err?.response?.data?.message ||
        err.message ||
        "Verification failed."
      );

      setOtp("");
    } finally {
      setBusy(false);
    }
  }

  async function handlePasswordSetup(event) {
    event.preventDefault();

    if (
      busy ||
      !passwordReady ||
      !setupToken
    ) return;

    setBusy(true);
    setError("");

    try {
      const result = await setupExpertPassword({
        setupToken,
        password,
        confirmPassword
      });

      if (
        result.data?.onboardingStatus !== "active" ||
        !result.data?.expertUsername
      ) {
        throw new Error(
          "Account activation was not completed."
        );
      }

      setExpertUsername(result.data.expertUsername);

      setSetupToken("");
      setPassword("");
      setConfirmPassword("");

      setStage("complete");

    } catch (err) {
      setError(
        err?.response?.data?.message ||
        err.message ||
        "Account activation failed."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="expert-dashboard-card expert-onboarding-card">

      <div className="expert-onboarding-progress">
        {[
          ["verify", "Verification"],
          ["password", "Password"],
          ["complete", "Activated"]
        ].map(([id, label], index) => {
          const stages = [
            "verify",
            "password",
            "complete"
          ];

          const completed =
            stages.indexOf(stage) > index;

          return (
            <div
              key={id}
              className={`expert-onboarding-step ${
                stage === id ? "active" : ""
              } ${completed ? "completed" : ""}`}
            >
              <span>
                {completed
                  ? <CheckCircle2 size={18} />
                  : index + 1}
              </span>

              <small>{label}</small>
            </div>
          );
        })}
      </div>

      {error && (
        <p className="expert-auth-error" role="alert">
          {error}
        </p>
      )}

      {stage === "verify" && (
        <div
          key="verify"
          className="expert-onboarding-stage"
        >
          <div className="expert-onboarding-heading">
            <Mail size={32} />

            <h2>Verify your email</h2>

            <p>
              Enter the verification code sent to
              your registered email address.
            </p>
          </div>

          {membership?.status === "otp_verified" && (
            <p role="status">
              Your email was previously verified.
              If you no longer have your setup authorization,
              contact the UNWIND team to restart credential setup.
            </p>
          )}

          <form
            className="expert-auth-form"
            onSubmit={handleVerification}
          >
            {!initialInvitationId && (
              <label>
                Invitation ID

                <input
                  value={invitationId}
                  onChange={event =>
                    setInvitationId(event.target.value)
                  }
                  maxLength={36}
                  required
                  disabled={busy}
                />

                <small>
                  Open the verification link in your email
                  to fill this automatically.
                </small>
              </label>
            )}

            <ExpertOtpInput
              value={otp}
              onChange={setOtp}
              disabled={busy}
            />

            <button
              type="submit"
              disabled={
                busy ||
                !validInvitation ||
                otp.length !== 6
              }
            >
              {busy
                ? "Verifying..."
                : "Verify and continue"}

              <ArrowRight size={16} />
            </button>
          </form>
        </div>
      )}

      {stage === "password" && (
        <div
          key="password"
          className="expert-onboarding-stage"
        >
          <div className="expert-onboarding-heading">
            <LockKeyhole size={32} />

            <h2>Secure your account</h2>

            <p>
              Create a password for your
              professional workspace.
            </p>
          </div>

          <form
            className="expert-auth-form"
            onSubmit={handlePasswordSetup}
          >
            {expertUsername && (
              <label>
                Expert username

                <input
                  value={expertUsername}
                  autoComplete="username"
                  readOnly
                />

                <small>
                  You can change this later in
                  Expert Account Settings.
                </small>
              </label>
            )}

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
              disabled={
                busy ||
                !passwordReady ||
                !setupToken
              }
            >
              <ShieldCheck size={18} />

              {busy
                ? "Activating account..."
                : "Activate expert account"}
            </button>
          </form>
        </div>
      )}

      {stage === "complete" && (
        <div
          key="complete"
          className="expert-onboarding-stage expert-activation-success"
        >
          <div className="expert-success-icon">
            <CheckCircle2 size={48} />
          </div>

          <h2>Welcome to UNWIND Experts</h2>

          <p>
            Your expert account has been
            successfully activated.
          </p>

          <div className="expert-username-card">
            <small>YOUR EXPERT USERNAME</small>
            <strong>{expertUsername}</strong>
          </div>

          <p>
            Your professional profile remains private
            until publication approval.
          </p>

          <button
            type="button"
            onClick={() => onCompleted?.()}
          >
            Continue to Expert Dashboard
            <ArrowRight size={18} />
          </button>
        </div>
      )}

    </section>
  );
}