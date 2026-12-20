import expertApi from "./expertApi";

const BASE = "/booking/expert/deletion";

export async function getDeletionEligibility() {
  const response = await expertApi.get(
    `${BASE}/eligibility`
  );

  return response.data.data;
}

export async function createDeletionRequest(payload) {
  const response = await expertApi.post(
    `${BASE}/requests`,
    payload
  );

  return response.data.data;
}

export async function cancelDeletionRequest(requestId) {
  const response = await expertApi.post(
    `${BASE}/requests/${requestId}/cancel`,
    {}
  );

  return response.data.data;
}

export async function generateDeletionVerification(
  requestId,
  confirmation
) {
  const response = await expertApi.post(
    `${BASE}/requests/${requestId}/verification/options`,
    { confirmation }
  );

  return response.data.data;
}

export async function completeDeletionRequest(
  requestId,
  confirmation,
  response
) {
  const result = await expertApi.post(
    `${BASE}/requests/${requestId}/verification/complete`,
    {
      confirmation,
      response
    }
  );

  return result.data.data;
}