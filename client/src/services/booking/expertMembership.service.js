import api from "../api";
import expertApi from "./expertApi";

const BASE = "/booking/expert/membership";

export async function getExpertMembershipStatus({
  signal
} = {}) {
  const response = await api.get(
    `${BASE}/status`,
    { signal }
  );

  return response.data.data;
}

export async function deactivateExpertMembership() {
  const response = await expertApi.post(
    `${BASE}/deactivate`,
    { confirmation: true }
  );

  return response.data.data;
}

export async function reactivateExpertMembership(password) {
  const response = await api.post(
    `${BASE}/reactivate`,
    {
      password,
      confirmation: true
    }
  );

  return response.data.data;
}

export async function resendExpertConfirmation() {
    const response = await api.post(
        "/booking/expert/membership/resend-confirmation",
        {}
    );

    return response.data.data;
}