import api from "../api";

const APPLICATIONS =
  "/admin/booking/expert-applications";

const PROFILES =
  "/admin/booking/expert-profiles";

const MODERATION =
  "/admin/moderation-decisions";


// ============================================
// EXPERT APPLICATIONS
// ============================================

export async function getApplicationStatistics() {
  const response = await api.get(
    `${APPLICATIONS}/statistics`
  );

  return response.data;
}


export async function getExpertApplications(params = {}) {
  const response = await api.get(
    APPLICATIONS,
    { params }
  );

  return response.data;
}


export async function getExpertApplication(applicationId) {
  const response = await api.get(
    `${APPLICATIONS}/${applicationId}`
  );

  return response.data;
}


export async function getApplicationRevisions(applicationId) {
  const response = await api.get(
    `${APPLICATIONS}/${applicationId}/revisions`
  );

  return response.data;
}


export async function getApplicationRevision(
  applicationId,
  revisionId
) {
  const response = await api.get(
    `${APPLICATIONS}/${applicationId}/revisions/${revisionId}`
  );

  return response.data;
}


export async function getApplicationEvents(applicationId) {
  const response = await api.get(
    `${APPLICATIONS}/${applicationId}/events`
  );

  return response.data;
}


export async function getApplicationVoting(applicationId) {
  const response = await api.get(
    `${APPLICATIONS}/${applicationId}/voting`
  );

  return response.data;
}


export async function startApplicationReview(
  applicationId,
  payload
) {
  const response = await api.post(
    `${APPLICATIONS}/${applicationId}/review`,
    payload
  );

  return response.data;
}


export async function submitApplicationVote(
  applicationId,
  roundId,
  payload
) {
  const response = await api.post(
    `${APPLICATIONS}/${applicationId}/rounds/${roundId}/vote`,
    payload
  );

  return response.data;
}


export async function downloadApplicationDocument(documentId) {
  return api.get(
    `${APPLICATIONS}/documents/${documentId}`,
    {
      responseType: "blob"
    }
  );
}


// ============================================
// EXPERT PROFILES
// ============================================

export async function getProfileStatistics() {
  const response = await api.get(
    `${PROFILES}/statistics`
  );

  return response.data;
}


export async function getExpertProfiles(params = {}) {
  const response = await api.get(
    PROFILES,
    { params }
  );

  return response.data;
}


export async function getExpertProfile(profileId) {
  const response = await api.get(
    `${PROFILES}/${profileId}`
  );

  return response.data;
}


export async function getExpertProfileRevision(
  profileId,
  revisionId
) {
  const response = await api.get(
    `${PROFILES}/${profileId}/revisions/${revisionId}`
  );

  return response.data;
}


export async function startProfileReview(
  profileId,
  revisionId,
  payload
) {
  const response = await api.post(
    `${PROFILES}/${profileId}/revisions/${revisionId}/review`,
    payload
  );

  return response.data;
}


export async function getProfileVoting(
  profileId,
  roundId
) {
  const response = await api.get(
    `${PROFILES}/${profileId}/voting/${roundId}`
  );

  return response.data;
}


export async function submitProfileVote(
  profileId,
  roundId,
  payload
) {
  const response = await api.post(
    `${PROFILES}/${profileId}/voting/${roundId}/vote`,
    payload
  );

  return response.data;
}


export async function downloadProfileDocument(
  profileId,
  revisionId,
  documentId
) {
  return api.get(
    `${PROFILES}/${profileId}/revisions/${revisionId}/documents/${documentId}`,
    {
      responseType: "blob"
    }
  );
}


// ============================================
// EXPERT MODERATION
// ============================================

export async function createExpertModerationProposal(
  expertId,
  {
    actionType,
    reason,
    durationMinutes
  }
) {
  const payload = {
    actionType,
    reason
  };

  if (actionType === "expert_suspension") {
    payload.durationMinutes = durationMinutes;
  }

  const response = await api.post(
    `${MODERATION}/experts/${expertId}/proposals`,
    payload
  );

  return response.data;
}


// ============================================
// PRIVATE DOCUMENT DOWNLOAD
// ============================================

const ALLOWED_DOCUMENT_TYPES = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png"
};


export function savePrivateExpertDocument(
  response,
  filename = "expert-document"
) {
  const blob = response?.data;

  if (!(blob instanceof Blob) || blob.size === 0) {
    throw new Error("Invalid document response.");
  }

  const mimeType = String(
    response.headers?.["content-type"] ||
    blob.type ||
    ""
  )
    .split(";")[0]
    .trim()
    .toLowerCase();

  const extension =
    ALLOWED_DOCUMENT_TYPES[mimeType];

  if (!extension) {
    throw new Error("Unsupported document format.");
  }

  const safeFilename = String(filename)
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 150);

  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");

  link.href = url;

  link.download =
    `${safeFilename || "expert-document"}.${extension}`;

  document.body.appendChild(link);

  try {
    link.click();
  } finally {
    link.remove();

    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  }
}