import expertApi from "./expertApi";

const BASE = "/booking/expert/profile";

const revisionPath = (profileId, revisionId) =>
  `${BASE}/${profileId}/revisions/${revisionId}`;


// ============================================
// PROFILE READ
// ============================================

export async function getCurrentExpertProfile() {
  const response = await expertApi.get(
    `${BASE}/current`
  );

  return response.data;
}

export async function getExpertProfile(profileId) {
  const response = await expertApi.get(
    `${BASE}/${profileId}`
  );

  return response.data;
}

export async function getExpertProfileHistory(profileId) {
  const response = await expertApi.get(
    `${BASE}/${profileId}/history`
  );

  return response.data;
}

export async function getExpertProfileRevision(
  profileId,
  revisionId
) {
  const response = await expertApi.get(
    revisionPath(profileId, revisionId)
  );

  return response.data;
}


// ============================================
// REVISION MANAGEMENT
// ============================================

export async function createExpertProfileRevision(
  profileId,
  payload
) {
  const response = await expertApi.post(
    `${BASE}/${profileId}/revisions`,
    payload
  );

  return response.data;
}

export async function updateExpertProfileInformation(
  profileId,
  revisionId,
  payload
) {
  const response = await expertApi.put(
    `${revisionPath(profileId, revisionId)}/information`,
    payload
  );

  return response.data;
}


// ============================================
// QUALIFICATIONS
// ============================================

export async function addExpertQualification(
  profileId,
  revisionId,
  payload
) {
  const response = await expertApi.post(
    `${revisionPath(profileId, revisionId)}/qualifications`,
    payload
  );

  return response.data;
}

export async function updateExpertQualification(
  profileId,
  revisionId,
  qualificationId,
  payload
) {
  const response = await expertApi.put(
    `${revisionPath(profileId, revisionId)}/qualifications/${qualificationId}`,
    payload
  );

  return response.data;
}

export async function deleteExpertQualification(
  profileId,
  revisionId,
  qualificationId
) {
  const response = await expertApi.delete(
    `${revisionPath(profileId, revisionId)}/qualifications/${qualificationId}`
  );

  return response.data;
}


// ============================================
// CREDENTIALS
// ============================================

export async function addExpertCredential(
  profileId,
  revisionId,
  payload
) {
  const response = await expertApi.post(
    `${revisionPath(profileId, revisionId)}/credentials`,
    payload
  );

  return response.data;
}

export async function updateExpertCredential(
  profileId,
  revisionId,
  credentialId,
  payload
) {
  const response = await expertApi.put(
    `${revisionPath(profileId, revisionId)}/credentials/${credentialId}`,
    payload
  );

  return response.data;
}

export async function deleteExpertCredential(
  profileId,
  revisionId,
  credentialId
) {
  const response = await expertApi.delete(
    `${revisionPath(profileId, revisionId)}/credentials/${credentialId}`
  );

  return response.data;
}


// ============================================
// PRIVATE DOCUMENTS
// ============================================

export async function uploadExpertProfileDocument(
  profileId,
  revisionId,
  formData
) {
  const response = await expertApi.post(
    `${revisionPath(profileId, revisionId)}/documents`,
    formData
  );

  return response.data;
}

export async function downloadExpertProfileDocument(
  profileId,
  revisionId,
  documentId
) {
  return expertApi.get(
    `${revisionPath(profileId, revisionId)}/documents/${documentId}`,
    {
      responseType: "blob"
    }
  );
}

export async function removeExpertProfileDocument(
  profileId,
  revisionId,
  documentId
) {
  const response = await expertApi.delete(
    `${revisionPath(profileId, revisionId)}/documents/${documentId}`
  );

  return response.data;
}


// ============================================
// READINESS AND SUBMISSION
// ============================================

export async function getExpertProfileReadiness(
  profileId,
  revisionId
) {
  const response = await expertApi.get(
    `${revisionPath(profileId, revisionId)}/readiness`
  );

  return response.data;
}

export async function submitExpertProfile(
  profileId,
  revisionId,
  declarations
) {
  const requiredDeclarations = [
    "confirmation",
    "informationAccurate",
    "credentialsAuthentic",
    "publicationConsent"
  ];

  if (
    !requiredDeclarations.every(
      field => declarations?.[field] === true
    )
  ) {
    throw new Error(
      "All submission declarations must be accepted."
    );
  }

  const response = await expertApi.post(
    `${revisionPath(profileId, revisionId)}/submit`,
    {
      confirmation: declarations.confirmation,
      informationAccurate:
        declarations.informationAccurate,
      credentialsAuthentic:
        declarations.credentialsAuthentic,
      publicationConsent:
        declarations.publicationConsent
    }
  );

  return response.data;
}