import {
  BriefcaseBusiness,
  ShieldCheck,
  ShieldAlert,
  UserRound,
  RefreshCw,
LockKeyhole
} from "lucide-react";
import ExpertProfileWorkspace
  from "../../components/booking/ExpertProfileWorkspace";
import {
  Link,
  Routes,
  Route,
  Navigate,
  useNavigate
} from "react-router-dom";

import ExpertWorkspaceSidebar
  from "../../components/booking/ExpertWorkspaceSidebar";

import ExpertAccountSettings
  from "../../components/booking/ExpertAccountSettings";

import {
  endExpertSessionIfPresent
} from "../../services/booking/expertAuth.service";
import {
  useState,
  useCallback,
  useEffect
} from "react";
import {
  clearExpertAccessToken
} from "../../services/booking/expertApi";
import {
  resendExpertConfirmation
} from "../../services/booking/expertMembership.service";
import ExpertAuthWorkspace
  from "../../components/booking/ExpertAuthWorkspace";
import ExpertMembershipControls
  from "../../components/booking/ExpertMembershipControls";
import ExpertOnboardingForm
  from "../../components/booking/ExpertOnboardingForm";
import useExpertMembership
  from "../../hooks/booking/useExpertMembership";

import "./ExpertDashboard.css";

const STATUS_LABELS = {
  invited: "Onboarding required",
  otp_verified: "Credential setup required",
  active: "Active",
  suspended: "Suspended",
  revoked: "Membership ended"
};

const RESTRICTION_LABELS = {
  voluntary: "Voluntarily deactivated",
  admin_suspension: "Administrator suspension",
  admin_ban: "Administrator ban"
};

export default function ExpertDashboardPage() {
  const [authenticatedExpert, setAuthenticatedExpert] =
  useState(null);

const [expertSessionVersion, setExpertSessionVersion] =
  useState(0);

  const [resending, setResending] = useState(false);
const [resendMessage, setResendMessage] = useState("");

const handleResendConfirmation = async () => {
  setResending(true);
  setResendMessage("");

  try {
    const result = await resendExpertConfirmation();

    setResendMessage(
      result.emailSent
        ? "Confirmation email sent."
        : "Email delivery could not be confirmed. Please try again later."
    );

    refresh();
  } catch (error) {
    setResendMessage(
      error.response?.data?.message ||
      "Unable to resend confirmation email."
    );
  } finally {
    setResending(false);
  }
};
const handleExpertLoggedOut = useCallback(() => {
  setAuthenticatedExpert(null);
}, []);
  const {
    membership,
    loading,
    error,
    showExpertDashboard,
    refresh
  } = useExpertMembership({
  workspace: true
});
const navigate = useNavigate();

const [endingSession, setEndingSession] =
  useState(false);

const [sessionNotice, setSessionNotice] =
  useState("");

const handleSessionEnded = useCallback(
  (message = "") => {
    setAuthenticatedExpert(null);

    setExpertSessionVersion(
      current => current + 1
    );

    setSessionNotice(
      typeof message === "string" ? message : ""
    );

    navigate("/expert/workspace", {
      replace: true
    });
  },
  [navigate]
);
useEffect(() => {
  return () => {
    clearExpertAccessToken();
  };
}, []);
async function handleWorkspaceLogout(
  exitWorkspace = false
) {
  if (endingSession) return;

  setEndingSession(true);

  let notice = "Expert session signed out.";

  try {
    await endExpertSessionIfPresent();
  } catch {
    notice =
      "Local session cleared. Server logout could not be confirmed.";
  } finally {
    handleSessionEnded(notice);

    setEndingSession(false);

    if (exitWorkspace) {
      navigate("/dashboard", {
        replace: true
      });
    }
  }
}
  if (loading && !membership) {
    return (
      <main className="expert-dashboard">
        <section className="expert-dashboard-card">
          Loading expert membership...
        </section>
      </main>
    );
  }

  if (error) {
    return (
      <main className="expert-dashboard">
        <section className="expert-dashboard-card">
          <ShieldAlert size={28} />

          <h2>Unable to load membership</h2>

          <p role="alert">{error}</p>

          <button type="button" onClick={refresh}>
            Try again
          </button>
        </section>
      </main>
    );
  }

  if (!showExpertDashboard || !membership) {
    return (
      <main className="expert-dashboard">
        <section className="expert-dashboard-card">
          <LockKeyhole size={28} />

          <h2>Expert access required</h2>

          <p>
            This dashboard is available to approved
            UNWIND experts.
          </p>

          <Link to="/dashboard/expert-application">
            View expert application
          </Link>
        </section>
      </main>
    );
  }

  const statusLabel =
    RESTRICTION_LABELS[membership.restrictionType] ||
    STATUS_LABELS[membership.status] ||
    "Unknown";

  const isActive =
    membership.status === "active";

  return (
  <div className={
    isActive && authenticatedExpert
      ? "expert-workspace-layout"
      : "expert-workspace-guest"
  }>

    {isActive && authenticatedExpert && (
      <ExpertWorkspaceSidebar
        membership={membership}
        busy={endingSession}
        onLogout={() => handleWorkspaceLogout(false)}
        onExit={() => handleWorkspaceLogout(true)}
      />
    )}

    <main className="expert-dashboard">

      {sessionNotice && (
        <p role="status">{sessionNotice}</p>
      )}

      {isActive && (
        <ExpertAuthWorkspace
          key={`${membership.expertId}-${expertSessionVersion}`}
          membership={membership}
          onAuthenticated={setAuthenticatedExpert}
          onLoggedOut={handleExpertLoggedOut}
          hideWhenAuthenticated
        />
      )}

      {isActive && authenticatedExpert ? (
        <Routes>
          <Route
            index
            element={
              <>
                <header className="expert-dashboard-header">
                  <div>
                    <span>PROFESSIONAL WORKSPACE</span>
                    <h2>
                      Welcome, {membership.displayName}
                    </h2>
                    <p>
                      Manage your professional presence on UNWIND.
                    </p>
                  </div>

                  <button type="button" onClick={refresh}>
                    <RefreshCw size={16} />
                    Refresh
                  </button>
                </header>

                <div className="expert-dashboard-grid">
                  <section className="expert-dashboard-card">
                    <BriefcaseBusiness size={24} />
                    <h3>Membership</h3>
                    <strong>{statusLabel}</strong>
                  </section>

                  <section className="expert-dashboard-card">
                    <UserRound size={24} />
                    <h3>Professional profile</h3>
                    <strong>
                      {membership.publicationStatus || "Unpublished"}
                    </strong>
                  </section>

                  <section className="expert-dashboard-card">
                    <ShieldCheck size={24} />
                    <h3>Public visibility</h3>
                    <strong>
                      {membership.isListed ? "Listed" : "Not listed"}
                    </strong>
                  </section>
                </div>

                <section className="expert-dashboard-card">
                  <UserRound size={24} />
                  <h3>Your professional profile</h3>
                  <p>
                    Manage your qualifications, credentials
                    and professional information.
                  </p>
                  <Link to="/expert/workspace/profile">
                    Manage profile
                  </Link>
                </section>

                <section className="expert-dashboard-card">
                  <ShieldCheck size={24} />
                  <h3>Account security</h3>
                  <p>
                    Manage your username, password,
                    passkeys and connected devices.
                  </p>
                  <Link to="/expert/workspace/settings">
                    Account settings
                  </Link>
                </section>
              </>
            }
          />

          <Route
            path="profile"
            element={
              <ExpertProfileWorkspace
                key={membership.expertId}
                onProfileChanged={refresh}
              />
            }
          />

          <Route
            path="settings"
            element={
              <ExpertAccountSettings
                expert={authenticatedExpert}
                membership={membership}
                onMembershipChanged={refresh}
                onSessionEnded={handleSessionEnded}
              />
            }
          />

          <Route
            path="*"
            element={
              <Navigate
                to="/expert/workspace"
                replace
              />
            }
          />
       </Routes>
) : isActive ? (
  <div className="expert-auth-actions">
    <Link to="/dashboard">
      Return to UNWIND Dashboard
    </Link>
  </div>
) : (
  <>

  <header className="expert-dashboard-header">
        <div>
          <span>PROFESSIONAL WORKSPACE</span>

          <h2>
            Welcome, {membership.displayName || "Expert"}
          </h2>

          <p>
            Manage your professional presence on UNWIND.
          </p>
        </div>

        <button type="button" onClick={refresh}>
          <RefreshCw size={16} />
          Refresh
        </button>
      </header>

      <div className="expert-dashboard-grid">

        <section className="expert-dashboard-card">
          <BriefcaseBusiness size={24} />

          <h3>Expert membership</h3>

          <strong>{statusLabel}</strong>

          <p>Your regular UNWIND account remains separate.</p>
        </section>

        <section className="expert-dashboard-card">
          <UserRound size={24} />

          <h3>Professional profile</h3>

          <strong>
            {membership.publicationStatus || "Unpublished"}
          </strong>

          <p>
            Profile publication requires administrator approval.
          </p>
        </section>

        <section className="expert-dashboard-card">
          <ShieldCheck size={24} />

          <h3>Public visibility</h3>

          <strong>
            {membership.isListed ? "Listed" : "Not listed"}
          </strong>

          <p>
            Visibility in the Book a Session directory.
          </p>
        </section>

      </div>

 {membership.requiresOnboarding && (
  <>
    {membership.onboardingWorkflow && (
      <section className="expert-dashboard-card">
        <h3>Onboarding progress</h3>

        {["awaiting_confirmation", "expired"].includes(
  membership.onboardingWorkflow.status
) && (
  <>
    <button
      type="button"
      disabled={resending}
      onClick={handleResendConfirmation}
    >
      {resending
        ? "Sending..."
        : "Resend confirmation email"}
    </button>

    {resendMessage && (
      <p role="status">{resendMessage}</p>
    )}
  </>
)}

        {membership.onboardingWorkflow.status ===
          "awaiting_confirmation" && (
          <p>
            Your application has been approved.
            Check your registered email and confirm
            your participation.
          </p>
        )}

{["scheduled", "processing"].includes(
  membership.onboardingWorkflow.status
) && (
  <p role="status">
    Participation confirmed. Your expert username
    and verification code are being prepared.
    Please check your registered email.
  </p>
)}

        {membership.onboardingWorkflow.status ===
          "invitation_issued" && (
       <p>
  Your verification code and expert username
  have been generated. Open the verification
  link in your registered email to complete
  account activation.
</p>
        )}

        {["failed", "expired", "cancelled"].includes(
          membership.onboardingWorkflow.status
        ) && (
          <p>
            Onboarding requires administrator assistance.
            Please contact the UNWIND team.
          </p>
        )}

        {["failed", "unknown"].includes(
          membership.onboardingWorkflow.confirmationEmailStatus
        ) && (
          <p>
            Confirmation email delivery requires attention.
          </p>
        )}

        {["failed", "unknown"].includes(
          membership.onboardingWorkflow.invitationEmailStatus
        ) && (
          <p>
            Invitation email delivery requires attention.
          </p>
        )}
      </section>
    )}

    {(
      !membership.onboardingWorkflow ||
      membership.onboardingWorkflow.status ===
        "invitation_issued"
    ) && (
      <ExpertOnboardingForm
        key={membership.expertId}
        membership={membership}
        onCompleted={refresh}
      />
    )}
  </>
)}



      {membership.status === "suspended" && (
        <section className="expert-dashboard-card">
          <ShieldAlert size={24} />

          <h3>Expert membership restricted</h3>

          <p>{statusLabel}</p>

          {membership.restrictionExpiresAt && (
            <p>
              Restriction expires:{" "}
              {new Date(
                membership.restrictionExpiresAt
              ).toLocaleString()}
            </p>
          )}

          {membership.canReactivate ? (
            <p>
              Your membership is eligible for reactivation.
            </p>
          ) : (
            <p>
              Expert access remains restricted until
              the applicable restriction is lifted.
            </p>
          )}

          <p>
            Your regular UNWIND account is unaffected.
          </p>
        </section>
      )}

     {membership.status === "suspended" && (
        <ExpertMembershipControls
          key={membership.expertId}
          membership={membership}
          authenticated={Boolean(authenticatedExpert)}
          onMembershipChanged={refresh}
         onSessionEnded={() => {
  setAuthenticatedExpert(null);

  setExpertSessionVersion(
    current => current + 1
  );
}}
        />
      )}

        </>
      )}

    </main>
  </div>
  );
}