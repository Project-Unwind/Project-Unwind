import expertApi, {
  refreshExpertAccessToken,
  clearExpertAccessToken,
  getExpertAccessToken
} from "./expertApi";

const AUTH = "/booking/expert/auth";
const ONBOARDING = "/booking/expert";


// ============================================
// ONBOARDING
// ============================================

export async function verifyExpertInvitation(payload) {
  const response = await expertApi.post(
    `${ONBOARDING}/verify-invitation`,
    payload
  );

  return response.data;
}

export async function setupExpertPassword(payload) {
  const response = await expertApi.post(
    `${ONBOARDING}/setup-password`,
    payload
  );

  return response.data;
}


// ============================================
// AUTHENTICATION
// ============================================

export async function loginExpert(username, password) {
  const response = await expertApi.post(
    `${AUTH}/login`,
    { username, password }
  );

  return response.data;
}

export async function refreshExpertSession() {
  const accessToken =
    await refreshExpertAccessToken();

  return {
    success: true,
    data: {
      accessToken
    }
  };
}

export async function getExpertIdentity() {
  const response = await expertApi.get(
    `${AUTH}/me`
  );

  return response.data;
}

export async function logoutExpert() {
  try {
    const response = await expertApi.post(
      `${AUTH}/logout`
    );

    return response.data;
  } finally {
    clearExpertAccessToken();
  }
}

export async function logoutAllExpertSessions() {
  try {
    const response = await expertApi.post(
      `${AUTH}/logout-all`
    );

    return response.data;
  } finally {
    clearExpertAccessToken();
  }
}

export async function endExpertSessionIfPresent({
  allSessions = false
} = {}) {
  try {
    if (getExpertAccessToken()) {
      if (allSessions) {
        await logoutAllExpertSessions();
      } else {
        await logoutExpert();
      }
    }
  } finally {
    clearExpertAccessToken();

    window.dispatchEvent(
      new Event("unwind:expert-session-expired")
    );
  }
}


// ============================================
// PASSWORD RECOVERY
// ============================================

export async function forgotExpertPassword(username) {
  const response = await expertApi.post(
    `${AUTH}/forgot-password`,
    { username }
  );

  return response.data;
}

export async function resetExpertPassword(
  token,
  newPassword
) {
  const response = await expertApi.post(
    `${AUTH}/reset-password`,
    { token, newPassword }
  );

  return response.data;
}


// ============================================
// SESSION MANAGEMENT
// ============================================

export async function getExpertSessions() {
  const response = await expertApi.get(
    `${AUTH}/sessions`
  );

  return response.data;
}

export async function revokeExpertSession(sessionId) {
  const response = await expertApi.delete(
    `${AUTH}/sessions/${sessionId}`
  );

  return response.data;
}


// ============================================
// PASSKEY AUTHENTICATION
// ============================================

export async function getPasskeyAuthenticationOptions(
  payload
) {
  const response = await expertApi.post(
    `${AUTH}/passkeys/authenticate/options`,
    payload
  );

  return response.data;
}

export async function verifyPasskeyAuthentication(
  payload
) {
  const response = await expertApi.post(
    `${AUTH}/passkeys/authenticate/verify`,
    payload
  );

  return response.data;
}


// ============================================
// PASSKEY REGISTRATION
// ============================================

export async function getPasskeyRegistrationOptions(
  payload
) {
  const response = await expertApi.post(
    `${AUTH}/passkeys/register/options`,
    payload
  );

  return response.data;
}

export async function verifyPasskeyRegistration(
  payload
) {
  const response = await expertApi.post(
    `${AUTH}/passkeys/register/verify`,
    payload
  );

  return response.data;
}


// ============================================
// PASSKEY MANAGEMENT
// ============================================

export async function getExpertPasskeys() {
  const response = await expertApi.get(
    `${AUTH}/passkeys`
  );

  return response.data;
}

export async function renameExpertPasskey(
  passkeyId,
  payload
) {
  const response = await expertApi.patch(
    `${AUTH}/passkeys/${passkeyId}`,
    payload
  );

  return response.data;
}

export async function revokeExpertPasskey(
  passkeyId,
  payload
) {
  const response = await expertApi.delete(
    `${AUTH}/passkeys/${passkeyId}`,
    { data: payload }
  );

  return response.data;
}

export const confirmExpertParticipation = async (
    token
) => {

    const response = await expertApi.post(
        "/booking/expert/confirm-participation",
        { token }
    );

    return response.data;
};

// ============================================
// EXPERT CREDENTIAL MANAGEMENT
// ============================================

export async function checkExpertUsernameAvailability(
  username
) {
  const response = await expertApi.get(
    `${AUTH}/username/availability`,
    {
      params: { username }
    }
  );

  return response.data;
}

export async function getCredentialVerificationOptions(
  payload
) {
  const response = await expertApi.post(
    `${AUTH}/credentials/verification/options`,
    payload
  );

  return response.data;
}

export async function changeExpertUsername(payload) {
  const response = await expertApi.patch(
    `${AUTH}/credentials/username`,
    payload
  );

  return response.data;
}

export async function changeExpertPassword(payload) {
  const response = await expertApi.patch(
    `${AUTH}/credentials/password`,
    payload
  );

  return response.data;
}