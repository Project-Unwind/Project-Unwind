import {
  useState,
  useEffect
} from "react";

import {
  UserRound,
  LockKeyhole,
  Fingerprint,
  Monitor,
  ShieldCheck,
  RefreshCw
} from "lucide-react";

import {
  startAuthentication,
  startRegistration,
  browserSupportsWebAuthn
} from "@simplewebauthn/browser";

import * as auth
  from "../../services/booking/expertAuth.service";

import {
  clearExpertAccessToken
} from "../../services/booking/expertApi";

import ExpertPasswordFields, {
  isExpertPasswordValid
} from "./ExpertPasswordFields";

import ExpertMembershipControls
  from "./ExpertMembershipControls";

const USERNAME_PATTERN =
  /^[A-Za-z][A-Za-z0-9_]{2,79}$/;

function formatDate(value) {
  if (!value) return "Not available";

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? "Not available"
    : date.toLocaleString();
}

function CurrentPassword({
  value,
  onChange,
  disabled
}) {
  return (
    <label>
      Current expert password

      <input
        type="password"
        autoComplete="current-password"
        required
        maxLength={72}
        value={value}
        disabled={disabled}
        onChange={event =>
          onChange(event.target.value)
        }
      />
    </label>
  );
}

export default function ExpertAccountSettings({
  expert,
  membership,
  onMembershipChanged,
  onSessionEnded
}) {
  const identity = expert?.expert || expert;

  const currentUsername =
    identity?.expertUsername ||
    identity?.expert_username ||
    "";

  const [section, setSection] = useState("general");

  const [username, setUsername] =
    useState(currentUsername);

  const [currentPassword, setCurrentPassword] =
    useState("");

  const [newPassword, setNewPassword] =
    useState("");

  const [confirmPassword, setConfirmPassword] =
    useState("");

  const [availability, setAvailability] =
    useState(null);

  const [passkeys, setPasskeys] = useState([]);
  const [sessions, setSessions] = useState([]);

  const [deviceName, setDeviceName] =
    useState("");

  const [editingPasskey, setEditingPasskey] =
    useState(null);

  const [renameValue, setRenameValue] =
    useState("");

  const [revokingPasskey, setRevokingPasskey] =
    useState(null);

  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const supportsPasskeys =
    browserSupportsWebAuthn();

  function clearPasswords() {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
  }

  function selectSection(value) {
    clearPasswords();

    setError("");
    setSuccess("");
    setEditingPasskey(null);
    setRevokingPasskey(null);
    setSection(value);
  }

  async function loadSecurity() {
    setLoading(true);

    try {
      const [passkeyResult, sessionResult] =
        await Promise.all([
          auth.getExpertPasskeys(),
          auth.getExpertSessions()
        ]);

      const passkeyData = passkeyResult.data;
      const sessionData = sessionResult.data;

      const passkeyList = Array.isArray(passkeyData)
        ? passkeyData
        : passkeyData?.passkeys;

      const sessionList = Array.isArray(sessionData)
        ? sessionData
        : sessionData?.sessions;

      if (
        !Array.isArray(passkeyList) ||
        !Array.isArray(sessionList)
      ) {
        throw new Error(
          "Invalid security information response."
        );
      }

      setPasskeys(passkeyList);
      setSessions(sessionList);

    } catch (err) {
      setError(
        err.response?.data?.message ||
        err.message ||
        "Unable to load security information."
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSecurity();
  }, []);

  async function runAction(action) {
    if (busy) return;

    setBusy(true);
    setError("");
    setSuccess("");

    try {
      await action();
    } catch (err) {
      setError(
        err.response?.data?.message ||
        err.message ||
        "Unable to complete request."
      );
    } finally {
      setBusy(false);
      clearPasswords();
    }
  }

  function endSession(message) {
    clearExpertAccessToken();
    clearPasswords();
    onSessionEnded?.(message);
  }

  async function verifyCredentialChange(purpose) {
    const result =
      await auth.getCredentialVerificationOptions({
        purpose,
        currentPassword
      });

    if (result.data?.passkeyRequired === false) {
      return {};
    }

    if (
      result.data?.passkeyRequired !== true ||
      !result.data?.options
    ) {
      throw new Error(
        "Invalid verification response."
      );
    }

    if (!supportsPasskeys) {
      throw new Error(
        "Use a browser that supports your registered passkey."
      );
    }

    const response = await startAuthentication({
      optionsJSON: result.data.options
    });

    return {
      passkeyResponse: response
    };
  }

  function handleAvailability() {
    const candidate = username.trim();

    if (!USERNAME_PATTERN.test(candidate)) return;

    runAction(async () => {
      const result =
        await auth.checkExpertUsernameAvailability(
          candidate
        );

      setAvailability(result.data);
    });
  }

  function handleUsernameChange(event) {
    event.preventDefault();

    runAction(async () => {
      const verification =
        await verifyCredentialChange("username_change");

      const result = await auth.changeExpertUsername({
        newUsername: username.trim(),
        currentPassword,
        ...verification
      });

      if (!result.data?.usernameChanged) {
        throw new Error(
          "Username change could not be confirmed."
        );
      }

      endSession(
        "Username changed successfully. Sign in with your new username."
      );
    });
  }

  function handlePasswordChange(event) {
    event.preventDefault();

    if (
      !isExpertPasswordValid(newPassword) ||
      newPassword !== confirmPassword
    ) {
      return;
    }

    runAction(async () => {
      const verification =
        await verifyCredentialChange("password_change");

      const result = await auth.changeExpertPassword({
        currentPassword,
        newPassword,
        confirmPassword,
        ...verification
      });

      if (!result.data?.passwordChanged) {
        throw new Error(
          "Password change could not be confirmed."
        );
      }

      endSession(
        "Password changed successfully. Please sign in again."
      );
    });
  }

  function handleRegisterPasskey(event) {
    event.preventDefault();

    runAction(async () => {
      const result =
        await auth.getPasskeyRegistrationOptions({
          password: currentPassword
        });

      const response = await startRegistration({
        optionsJSON:
          result.data.options || result.data
      });

      await auth.verifyPasskeyRegistration({
        response,
        ...(deviceName.trim()
          ? { deviceName: deviceName.trim() }
          : {})
      });

      setDeviceName("");
      setSuccess("Passkey registered successfully.");

      await loadSecurity();
    });
  }

  function handleRenamePasskey(event) {
    event.preventDefault();

    runAction(async () => {
      await auth.renameExpertPasskey(
        editingPasskey,
        {
          deviceName: renameValue.trim()
        }
      );

      setEditingPasskey(null);
      setRenameValue("");
      setSuccess("Passkey renamed.");

      await loadSecurity();
    });
  }

  function handleRevokePasskey(event) {
    event.preventDefault();

    runAction(async () => {
      await auth.revokeExpertPasskey(
        revokingPasskey,
        {
          password: currentPassword
        }
      );

      setRevokingPasskey(null);
      setSuccess("Passkey revoked.");

      // Revoking the credential used for the current
      // session may also revoke that session.
      await loadSecurity();
    });
  }

  function handleRevokeSession(session) {
    if (!window.confirm("Sign out this device?")) {
      return;
    }

    const sessionId =
      session.sessionId || session.session_id;

    const currentSessionId =
      identity?.sessionId ||
      identity?.session_id;

    runAction(async () => {
      await auth.revokeExpertSession(sessionId);

      if (
        session.isCurrent ||
        session.is_current ||
        sessionId === currentSessionId
      ) {
        endSession("Expert session signed out.");
        return;
      }

      setSuccess("Device signed out.");
      await loadSecurity();
    });
  }

  function handleLogoutAll() {
    if (
      !window.confirm(
        "Sign out all expert sessions, including this device?"
      )
    ) {
      return;
    }

    runAction(async () => {
      try {
        await auth.logoutAllExpertSessions();

        endSession(
          "All expert sessions have been signed out."
        );
      } catch {
        endSession(
          "Local session cleared. Server logout could not be confirmed."
        );
      }
    });
  }

  const sections = [
    { id: "general", label: "General", icon: UserRound },
    { id: "password", label: "Password", icon: LockKeyhole },
    { id: "passkeys", label: "Passkeys", icon: Fingerprint },
    { id: "sessions", label: "Active sessions", icon: Monitor },
    { id: "membership", label: "Membership", icon: ShieldCheck }
  ];

  return (
    <div className="expert-settings">

      <header className="expert-dashboard-header">
        <div>
          <span>ACCOUNT MANAGEMENT</span>
          <h2>Expert Account Settings</h2>
          <p>
            Manage your expert identity and security.
          </p>
        </div>
      </header>

      <nav
        className="expert-settings-tabs"
        aria-label="Account settings sections"
      >
        {sections.map(item => {
          const Icon = item.icon;

          return (
            <button
              key={item.id}
              type="button"
              disabled={busy}
              aria-pressed={section === item.id}
              className={
                section === item.id ? "active" : ""
              }
              onClick={() => selectSection(item.id)}
            >
              <Icon size={17} />
              {item.label}
            </button>
          );
        })}
      </nav>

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

      {section === "general" && (
        <section className="expert-dashboard-card">
          <UserRound size={24} />
          <h3>Expert username</h3>

          <p>
            Current username: {currentUsername || "Unavailable"}
          </p>

          <p>
            Changing your username signs you out of all
            expert sessions.
          </p>

          <form
            className="expert-auth-form"
            onSubmit={handleUsernameChange}
          >
            <label>
              New username

              <input
                value={username}
                maxLength={80}
                disabled={busy}
                autoComplete="off"
                onChange={event => {
                  setUsername(event.target.value);
                  setAvailability(null);
                }}
                required
              />
            </label>

            <div className="expert-password-checklist">
  {[
    {
      label: "Between 3 and 80 characters",
      valid:
        username.trim().length >= 3 &&
        username.trim().length <= 80
    },
    {
      label: "Starts with a letter",
      valid: /^[A-Za-z]/.test(username.trim())
    },
    {
      label: "Only letters, numbers and underscores",
      valid: /^[A-Za-z0-9_]+$/.test(username.trim())
    }
  ].map(rule => (
    <p
      key={rule.label}
      style={{
        color: rule.valid ? "#22c55e" : "#ef4444",
        fontSize: "13px"
      }}
    >
      {rule.valid ? "✓" : "✕"} {rule.label}
    </p>
  ))}
</div>

            <button
              type="button"
              disabled={
                busy ||
                !USERNAME_PATTERN.test(username.trim())
              }
              onClick={handleAvailability}
            >
              Check availability
            </button>

            {availability && (
              <p className={
                availability.available &&
                !availability.unchanged
                  ? "expert-auth-success"
                  : "expert-auth-error"
              }>
                {availability.unchanged
                  ? "This is your current username."
                  : availability.available
                    ? "Username is available."
                    : "Username is unavailable."}
              </p>
            )}

            <CurrentPassword
              value={currentPassword}
              onChange={setCurrentPassword}
              disabled={busy}
            />

            <button
              type="submit"
              disabled={
                busy ||
                !currentPassword ||
                !USERNAME_PATTERN.test(username.trim()) ||
                username.trim().toLowerCase() ===
                  currentUsername.toLowerCase()
              }
            >
              {busy ? "Verifying..." : "Change username"}
            </button>
          </form>
        </section>
      )}

      {section === "password" && (
        <section className="expert-dashboard-card">
          <LockKeyhole size={24} />
          <h3>Change expert password</h3>

          <p>
            Your regular UNWIND password will not change.
          </p>

          <form
            className="expert-auth-form"
            onSubmit={handlePasswordChange}
          >
            <CurrentPassword
              value={currentPassword}
              onChange={setCurrentPassword}
              disabled={busy}
            />

            <ExpertPasswordFields
              password={newPassword}
              confirmPassword={confirmPassword}
              onPasswordChange={setNewPassword}
              onConfirmPasswordChange={setConfirmPassword}
              disabled={busy}
            />

            <button
              type="submit"
              disabled={
                busy ||
                !currentPassword ||
                !isExpertPasswordValid(newPassword) ||
                newPassword !== confirmPassword ||
                newPassword === currentPassword
              }
            >
              {busy ? "Verifying..." : "Change password"}
            </button>
          </form>
        </section>
      )}

      {section === "passkeys" && (
        <>
          <section className="expert-dashboard-card">
            <Fingerprint size={24} />
            <h3>Registered passkeys</h3>

            <button
              type="button"
              disabled={busy || loading}
              onClick={loadSecurity}
            >
              <RefreshCw size={16} />
              Refresh
            </button>

            {loading ? (
              <p>Loading passkeys...</p>
            ) : passkeys.length === 0 ? (
              <p>No registered passkeys.</p>
            ) : passkeys.map(passkey => {
              const id =
                passkey.passkeyId || passkey.passkey_id;

              return (
                <div
                  className="expert-profile-record"
                  key={id}
                >
                  <strong>
                    {passkey.deviceName ||
                     passkey.device_name ||
                     "Unnamed passkey"}
                  </strong>

                  <p>
                    Registered: {formatDate(
                      passkey.createdAt || passkey.created_at
                    )}
                  </p>

                  <p>
                    Last used: {formatDate(
                      passkey.lastUsedAt || passkey.last_used_at
                    )}
                  </p>

                  <div className="expert-auth-actions">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        clearPasswords();
                        setRevokingPasskey(null);
                        setEditingPasskey(id);

                        setRenameValue(
                          passkey.deviceName ||
                          passkey.device_name ||
                          ""
                        );
                      }}
                    >
                      Rename
                    </button>

                    <button
                      type="button"
                      className="expert-danger-button"
                      disabled={busy}
                      onClick={() => {
                        clearPasswords();
                        setEditingPasskey(null);
                        setRevokingPasskey(id);
                      }}
                    >
                      Revoke
                    </button>
                  </div>

                  {editingPasskey === id && (
                    <form
                      className="expert-auth-form"
                      onSubmit={handleRenamePasskey}
                    >
                      <label>
                        Device name
                        <input
                          value={renameValue}
                          maxLength={150}
                          required
                          disabled={busy}
                          onChange={event =>
                            setRenameValue(event.target.value)
                          }
                        />
                      </label>

                      <button
                        type="submit"
                        disabled={busy || !renameValue.trim()}
                      >
                        Save name
                      </button>
                    </form>
                  )}

                  {revokingPasskey === id && (
                    <form
                      className="expert-auth-form"
                      onSubmit={handleRevokePasskey}
                    >
                      <p>
                        This passkey will no longer be usable.
                      </p>

                      <CurrentPassword
                        value={currentPassword}
                        onChange={setCurrentPassword}
                        disabled={busy}
                      />

                      <button
                        type="submit"
                        disabled={busy || !currentPassword}
                      >
                        Confirm revocation
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setRevokingPasskey(null);
                          clearPasswords();
                        }}
                      >
                        Cancel
                      </button>
                    </form>
                  )}
                </div>
              );
            })}
          </section>

          {supportsPasskeys && (
            <section className="expert-dashboard-card">
              <h3>Register a new passkey</h3>

              <form
                className="expert-auth-form"
                onSubmit={handleRegisterPasskey}
              >
                <label>
                  Device name

                  <input
                    value={deviceName}
                    maxLength={150}
                    disabled={busy}
                    placeholder="My laptop"
                    onChange={event =>
                      setDeviceName(event.target.value)
                    }
                  />
                </label>

                <CurrentPassword
                  value={
                    revokingPasskey
                      ? ""
                      : currentPassword
                  }
                  onChange={setCurrentPassword}
                  disabled={busy || Boolean(revokingPasskey)}
                />

                <button
                  type="submit"
                  disabled={
                    busy ||
                    !currentPassword ||
                    Boolean(revokingPasskey)
                  }
                >
                  <Fingerprint size={17} />
                  Register passkey
                </button>
              </form>
            </section>
          )}
        </>
      )}

      {section === "sessions" && (
        <section className="expert-dashboard-card">
          <Monitor size={24} />
          <h3>Active expert sessions</h3>

          <p>
            Review devices signed into your expert account.
          </p>

          <button
            type="button"
            disabled={busy || loading}
            onClick={loadSecurity}
          >
            <RefreshCw size={16} />
            Refresh sessions
          </button>

          {loading ? (
            <p>Loading sessions...</p>
          ) : sessions.length === 0 ? (
            <p>No active sessions returned.</p>
          ) : sessions.map(session => {
            const id =
              session.sessionId || session.session_id;

            const isCurrent =
              session.isCurrent ||
              session.is_current ||
              id === (
                identity?.sessionId ||
                identity?.session_id
              );

            return (
              <div
                key={id}
                className="expert-profile-record"
              >
                <strong>
                  {session.deviceName ||
                   session.device_name ||
                   session.browser ||
                   "Unknown device"}

                  {isCurrent ? " — Current device" : ""}
                </strong>

                <p>
                  {session.operatingSystem ||
                   session.operating_system ||
                   "Unknown operating system"}
                </p>

                <p>
                  Authentication: {
                    session.authenticationMethod ||
                    session.authentication_method ||
                    "Unknown"
                  }
                </p>

                <p>
                  Last active: {formatDate(
                    session.lastUsedAt ||
                    session.last_used_at
                  )}
                </p>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    handleRevokeSession(session)
                  }
                >
                  Sign out device
                </button>
              </div>
            );
          })}

          <button
            type="button"
            className="expert-danger-button"
            disabled={busy}
            onClick={handleLogoutAll}
          >
            Sign out all expert sessions
          </button>
        </section>
      )}

      {section === "membership" && (
        <ExpertMembershipControls
          membership={membership}
          authenticated
          onMembershipChanged={onMembershipChanged}
          onSessionEnded={onSessionEnded}
        />
      )}

    </div>
  );
}