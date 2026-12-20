import axios from "axios";

const config = {
  baseURL: import.meta.env.PROD
    ? "/api"
    : import.meta.env.VITE_API_URL ||
      "http://localhost:5000/api",

  withCredentials: true,
  timeout: 30000
};

const expertApi = axios.create(config);

// Separate client prevents recursive refresh attempts.
const refreshClient = axios.create(config);

let expertAccessToken = null;
let refreshPromise = null;
let sessionGeneration = 0;

export function setExpertAccessToken(token) {
  sessionGeneration++;
  expertAccessToken = token || null;
  refreshPromise = null;
}

export function getExpertAccessToken() {
  return expertAccessToken;
}

export function clearExpertAccessToken() {
  sessionGeneration++;
  expertAccessToken = null;
  refreshPromise = null;
}

function notifySessionExpired() {
  clearExpertAccessToken();

  window.dispatchEvent(
    new Event("unwind:expert-session-expired")
  );
}

const PUBLIC_ENDPOINTS = new Set([
  "/booking/expert/verify-invitation",
  "/booking/expert/setup-password",
  "/booking/expert/auth/login",
  "/booking/expert/auth/refresh",
  "/booking/expert/auth/forgot-password",
  "/booking/expert/auth/reset-password",
  "/booking/expert/auth/passkeys/authenticate/options",
  "/booking/expert/confirm-participation",
  "/booking/expert/auth/passkeys/authenticate/verify"
]);

function isPublicRequest(config) {
  return PUBLIC_ENDPOINTS.has(config.url);
}

export async function refreshExpertAccessToken() {
  if (!expertAccessToken) {
    throw new Error("No active expert session.");
  }

  if (refreshPromise) {
    return refreshPromise;
  }

  const generation = sessionGeneration;

  const pending = refreshClient.post(
    "/booking/expert/auth/refresh"
  ).then(response => {
    const token = response.data?.data?.accessToken;

    if (generation !== sessionGeneration) {
      throw new Error("Expert session has changed.");
    }

    if (typeof token !== "string" || !token) {
      throw new Error("Invalid expert refresh response.");
    }

    expertAccessToken = token;

    return token;
  }).catch(error => {
    if (
      generation === sessionGeneration &&
      [401, 403].includes(error.response?.status)
    ) {
      notifySessionExpired();
    }

    throw error;
  }).finally(() => {
    if (refreshPromise === pending) {
      refreshPromise = null;
    }
  });

  refreshPromise = pending;

  return pending;
}

expertApi.interceptors.request.use(config => {
  config._expertGeneration = sessionGeneration;

  if (
    expertAccessToken &&
    !isPublicRequest(config)
  ) {
    config.headers.Authorization =
      `Bearer ${expertAccessToken}`;
  }

  return config;
});

expertApi.interceptors.response.use(
  response => response,

  async error => {
    const original = error.config;

    if (
      !original ||
      error.response?.status !== 401 ||
      isPublicRequest(original) ||
      original._expertGeneration !== sessionGeneration ||
      !expertAccessToken
    ) {
      return Promise.reject(error);
    }

    if (original._expertRetry) {
      notifySessionExpired();
      return Promise.reject(error);
    }

    original._expertRetry = true;

    const generation = sessionGeneration;

    try {
      const previousAuthorization =
        original.headers?.Authorization;

      const token =
        previousAuthorization ===
        `Bearer ${expertAccessToken}`
          ? await refreshExpertAccessToken()
          : expertAccessToken;

      if (
        generation !== sessionGeneration ||
        !token
      ) {
        throw new Error("Expert session has changed.");
      }

      original.headers.Authorization =
        `Bearer ${token}`;

      return expertApi(original);

    } catch (refreshError) {
      return Promise.reject(refreshError);
    }
  }
);

export default expertApi;