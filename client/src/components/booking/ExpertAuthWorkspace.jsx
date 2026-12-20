import {
  useEffect,
  useRef,
  useState
} from "react";

import {
  startAuthentication,
  startRegistration,
  browserSupportsWebAuthn
} from "@simplewebauthn/browser";

import {
  LockKeyhole,
  Fingerprint,
  ShieldCheck,
  LogOut,
  LoaderCircle
} from "lucide-react";

import * as auth
  from "../../services/booking/expertAuth.service";

import {
  setExpertAccessToken,
  clearExpertAccessToken
} from "../../services/booking/expertApi";


export default function ExpertAuthWorkspace({
  membership,
  onAuthenticated,
  onLoggedOut,
  hideWhenAuthenticated = false
}) {
  const [expert, setExpert] = useState(null);
const mountedRef = useRef(false);
const authenticationAttemptRef = useRef(0);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  const [deviceName, setDeviceName] =
    useState("");

  const [registrationPassword, setRegistrationPassword] =
    useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [showRegistration, setShowRegistration] =
    useState(false);

  const supportsPasskeys =
    browserSupportsWebAuthn();

  useEffect(() => {
  function handleExpertSessionExpired() {
    authenticationAttemptRef.current++;
    setExpert(null);
    setPassword("");
    setRegistrationPassword("");
    setShowRegistration(false);
    setSuccess("");

    setError(
      "Your expert session has expired. Please sign in again."
    );

    onLoggedOut?.();
  }

  window.addEventListener(
    "unwind:expert-session-expired",
    handleExpertSessionExpired
  );

  return () => {
    window.removeEventListener(
      "unwind:expert-session-expired",
      handleExpertSessionExpired
    );
  };
}, [onLoggedOut]);

useEffect(() => {
  mountedRef.current = true;

  return () => {
    mountedRef.current = false;
    authenticationAttemptRef.current++;
  };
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
        err?.response?.data?.message ||
        err?.message ||
        "Unable to complete the request."
      );
    } finally {
      setBusy(false);
      setPassword("");
      setRegistrationPassword("");
    }
  }

 async function establishSession(result, attempt) {
  const isCurrentAttempt = () =>
    mountedRef.current &&
    authenticationAttemptRef.current === attempt;

  if (!isCurrentAttempt()) {
    return;
  }

  const accessToken =
    result?.data?.accessToken;

  const authenticatedExpertId =
    result?.data?.expert?.expertId;

  if (
    typeof accessToken !== "string" ||
    !accessToken
  ) {
    throw new Error(
      "Expert authentication response is invalid."
    );
  }

  if (
    authenticatedExpertId !== membership.expertId
  ) {
    throw new Error(
      "These expert credentials do not belong to your membership."
    );
  }

  setExpertAccessToken(accessToken);

  try {
    const response =
      await auth.getExpertIdentity();

    if (!isCurrentAttempt()) {
      return;
    }

    const identity = response.data;

    const identityId =
      identity?.expertId ||
      identity?.expert_id ||
      identity?.expert?.expertId;

    if (identityId !== membership.expertId) {
      throw new Error(
        "Expert membership verification failed."
      );
    }

    setExpert(identity);
    onAuthenticated?.(identity);

    setSuccess(
      "Expert authentication successful."
    );

  } catch (err) {
    if (isCurrentAttempt()) {
      try {
        await auth.logoutExpert();
      } catch {
        // Local authentication is cleared below.
      }

      clearExpertAccessToken();
      setExpert(null);
      onLoggedOut?.();
    }

    throw err;
  }
}

function handleLogin(event) {
  event.preventDefault();

  if (busy) return;

  const attempt =
    ++authenticationAttemptRef.current;

  runAction(async () => {
    const result = await auth.loginExpert(
      username.trim(),
      password
    );

    await establishSession(
      result,
      attempt
    );
  });
}

function handlePasskeyLogin() {
  if (busy) return;

  const attempt =
    ++authenticationAttemptRef.current;

  runAction(async () => {
    const result =
      await auth.getPasskeyAuthenticationOptions({
        username: username.trim()
      });

    if (
      !mountedRef.current ||
      authenticationAttemptRef.current !== attempt
    ) {
      return;
    }

    const response = await startAuthentication({
      optionsJSON:
        result.data.options || result.data
    });

    if (
      !mountedRef.current ||
      authenticationAttemptRef.current !== attempt
    ) {
      return;
    }

    const verification =
      await auth.verifyPasskeyAuthentication({
        response
      });

    await establishSession(
      verification,
      attempt
    );
  });
}

  function handlePasskeyRegistration(event) {
    event.preventDefault();

    runAction(async () => {
      const result =
        await auth.getPasskeyRegistrationOptions({
          password: registrationPassword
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

      setShowRegistration(false);
      setDeviceName("");

      setSuccess(
        "Passkey registered successfully."
      );
    });
  }

  function handleForgotPassword() {
    runAction(async () => {
      const result =
        await auth.forgotExpertPassword(
          username.trim()
        );

      setSuccess(
        result.message ||
        "Check your registered email for recovery instructions."
      );
    });
  }

  function handleLogout() {
    runAction(async () => {
      try {
        await auth.logoutExpert();

        setSuccess(
          "Expert session signed out."
        );
      } finally {
        clearExpertAccessToken();
        setExpert(null);
        setShowRegistration(false);
        onLoggedOut?.();
      }
    });
  }

  const validUsername =
    /^[A-Za-z][A-Za-z0-9_]{2,79}$/.test(
      username.trim()
    );

 if (expert && hideWhenAuthenticated) {
  return null;
}

return (
    <section className="expert-dashboard-card">

      {expert ? (
        <ShieldCheck size={26} />
      ) : (
        <LockKeyhole size={26} />
      )}

      <h3>
        {expert
          ? "Authenticated expert workspace"
          : "Expert authentication"}
      </h3>

      {error && (
        <p
          className="expert-auth-error"
          role="alert"
        >
          {error}
        </p>
      )}

      {success && (
        <p
          className="expert-auth-success"
          role="status"
        >
          {success}
        </p>
      )}

      {!expert ? (
        <>
          <p>
            Sign in using your separate expert
            credentials.
          </p>

          <form
            className="expert-auth-form"
            onSubmit={handleLogin}
          >
            <label>
              Expert username

              <input
                value={username}
                onChange={event =>
                  setUsername(event.target.value)
                }
                autoComplete="username"
                maxLength={80}
                required
                disabled={busy}
              />
            </label>

            <label>
              Expert password

              <input
                type="password"
                value={password}
                onChange={event =>
                  setPassword(event.target.value)
                }
                autoComplete="current-password"
                maxLength={72}
                required
                disabled={busy}
              />
            </label>

            <button
              type="submit"
              disabled={
                busy ||
                !validUsername ||
                !password
              }
            >
              {busy
                ? <LoaderCircle size={16} />
                : <LockKeyhole size={16} />}

              Sign in as expert
            </button>
          </form>

          {supportsPasskeys && (
            <button
              type="button"
              disabled={busy || !validUsername}
              onClick={handlePasskeyLogin}
            >
              <Fingerprint size={17} />
              Sign in with passkey
            </button>
          )}

          <button
            type="button"
            disabled={busy || !validUsername}
            onClick={handleForgotPassword}
          >
            Forgot expert password?
          </button>
        </>
      ) : (
        <>
          <p>
            Your expert session is authenticated.
            Your regular account remains signed in.
          </p>

          <div className="expert-auth-actions">

            {supportsPasskeys && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  setShowRegistration(
                    current => !current
                  )
                }
              >
                <Fingerprint size={17} />
                Register passkey
              </button>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={handleLogout}
            >
              <LogOut size={17} />
              Expert logout
            </button>

          </div>

          {showRegistration && (
            <form
              className="expert-auth-form"
              onSubmit={handlePasskeyRegistration}
            >
              <label>
                Device name (optional)

                <input
                  value={deviceName}
                  maxLength={150}
                  disabled={busy}
                  onChange={event =>
                    setDeviceName(event.target.value)
                  }
                  placeholder="My laptop"
                />
              </label>

              <label>
                Current expert password

                <input
                  type="password"
                  value={registrationPassword}
                  maxLength={72}
                  required
                  disabled={busy}
                  autoComplete="current-password"
                  onChange={event =>
                    setRegistrationPassword(
                      event.target.value
                    )
                  }
                />
              </label>

              <button
                type="submit"
                disabled={
                  busy || !registrationPassword
                }
              >
                <Fingerprint size={17} />
                Create passkey
              </button>
            </form>
          )}
        </>
      )}

    </section>
  );
}