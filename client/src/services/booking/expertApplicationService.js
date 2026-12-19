
import api from "../api";


// ============================================
// CONFIGURATION
// ============================================

const BASE_PATH =
    "/booking/expert/applications";

const MAX_DOCUMENT_SIZE =
    10 * 1024 * 1024;

const ALLOWED_DOCUMENT_TYPES = new Set([
    "application/pdf",
    "image/jpeg",
    "image/png"
]);

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


// ============================================
// INTERNAL HELPERS
// ============================================

function requireIdentifier(value, label) {
    if (
        typeof value !== "string" ||
        !UUID_PATTERN.test(value)
    ) {
        throw new Error(`Invalid ${label}.`);
    }

    return value;
}


function applicationPath(applicationId) {
    return `${BASE_PATH}/${requireIdentifier(
        applicationId,
        "application ID"
    )}`;
}


function revisionPath(applicationId, revisionId) {
    return `${applicationPath(applicationId)}/revisions/${requireIdentifier(
        revisionId,
        "revision ID"
    )}`;
}


function qualificationPath(
    applicationId,
    revisionId,
    qualificationId
) {
    return `${revisionPath(
        applicationId,
        revisionId
    )}/qualifications/${requireIdentifier(
        qualificationId,
        "qualification ID"
    )}`;
}


function documentPath(documentId) {
    return `${BASE_PATH}/documents/${requireIdentifier(
        documentId,
        "document ID"
    )}`;
}


function unwrapResponse(response) {
    if (
        response.data?.success !== true ||
        !Object.prototype.hasOwnProperty.call(
            response.data,
            "data"
        )
    ) {
        throw new Error(
            "Invalid application response."
        );
    }

    return response.data.data;
}


// ============================================
// START OR RESUME APPLICATION
// ============================================

export async function startExpertApplication() {
    const response = await api.post(
        BASE_PATH,
        {}
    );

    return unwrapResponse(response);
}


// ============================================
// CURRENT APPLICATION
// ============================================

export async function getCurrentExpertApplication(
    signal
) {
    const response = await api.get(
        `${BASE_PATH}/current`,
        { signal }
    );

    return unwrapResponse(response);
}


// ============================================
// APPLICATION HISTORY
// ============================================

export async function getExpertApplicationHistory(
    signal
) {
    const response = await api.get(
        `${BASE_PATH}/history`,
        { signal }
    );

    return unwrapResponse(response);
}


// ============================================
// APPLICATION DETAILS
// ============================================

export async function getExpertApplication(
    applicationId,
    signal
) {
    const response = await api.get(
        applicationPath(applicationId),
        { signal }
    );

    return unwrapResponse(response);
}


// ============================================
// PERSONAL INFORMATION
// ============================================

export async function saveApplicationPersonalInformation(
    applicationId,
    revisionId,
    input
) {
    const response = await api.put(
        `${revisionPath(
            applicationId,
            revisionId
        )}/personal`,
        {
            fullName: input.fullName,

            contactPhone:
                input.contactPhone || null,

            country: input.country,

            state:
                input.state || null,

            city: input.city,

            languages: input.languages
        }
    );

    return unwrapResponse(response);
}


// ============================================
// PROFESSIONAL INFORMATION
// ============================================

export async function saveApplicationProfessionalInformation(
    applicationId,
    revisionId,
    input
) {
    const response = await api.put(
        `${revisionPath(
            applicationId,
            revisionId
        )}/professional`,
        {
            professionalCategory:
                input.professionalCategory,

            professionalTitle:
                input.professionalTitle,

            specialization:
                input.specialization || null,

            yearsOfExperience:
                input.yearsOfExperience,

            professionalSummary:
                input.professionalSummary,

            motivation:
                input.motivation,

            professionalDetails: {
                areasOfPractice:
                    input.professionalDetails
                        ?.areasOfPractice || [],

                professionalMemberships:
                    input.professionalDetails
                        ?.professionalMemberships || [],

                additionalInformation:
                    input.professionalDetails
                        ?.additionalInformation || null
            }
        }
    );

    return unwrapResponse(response);
}


// ============================================
// QUALIFICATION PAYLOAD
// ============================================

function createQualificationPayload(input) {
    return {
        qualificationType:
            input.qualificationType,

        qualificationName:
            input.qualificationName,

        institutionName:
            input.institutionName,

        specialization:
            input.specialization || null,

        completionYear:
            input.completionYear ?? null,

        registrationNumber:
            input.registrationNumber || null,

        issuingAuthority:
            input.issuingAuthority || null,

        issuedOn:
            input.issuedOn || null,

        expiresOn:
            input.expiresOn || null,

        additionalDetails: {
            description:
                input.additionalDetails
                    ?.description || null
        }
    };
}


// ============================================
// ADD QUALIFICATION
// ============================================

export async function addExpertApplicationQualification(
    applicationId,
    revisionId,
    input
) {
    const response = await api.post(
        `${revisionPath(
            applicationId,
            revisionId
        )}/qualifications`,
        createQualificationPayload(input)
    );

    return unwrapResponse(response);
}


// ============================================
// EDIT QUALIFICATION
// ============================================

export async function editExpertApplicationQualification(
    applicationId,
    revisionId,
    qualificationId,
    input
) {
    const response = await api.put(
        qualificationPath(
            applicationId,
            revisionId,
            qualificationId
        ),
        createQualificationPayload(input)
    );

    return unwrapResponse(response);
}


// ============================================
// REMOVE QUALIFICATION
// ============================================

export async function removeExpertApplicationQualification(
    applicationId,
    revisionId,
    qualificationId
) {
    const response = await api.delete(
        qualificationPath(
            applicationId,
            revisionId,
            qualificationId
        )
    );

    return unwrapResponse(response);
}


// ============================================
// DOCUMENT VALIDATION
// ============================================

export function validateExpertApplicationDocument(file) {
    if (!(file instanceof File)) {
        throw new Error(
            "Choose a document to upload."
        );
    }

    if (!ALLOWED_DOCUMENT_TYPES.has(file.type)) {
        throw new Error(
            "Only PDF, JPEG and PNG documents are supported."
        );
    }

    if (file.size <= 0) {
        throw new Error(
            "The selected document is empty."
        );
    }

    if (file.size > MAX_DOCUMENT_SIZE) {
        throw new Error(
            "Document size cannot exceed 10 MB."
        );
    }

    return true;
}


// ============================================
// UPLOAD DOCUMENT
// ============================================

export async function uploadExpertApplicationDocument(
    applicationId,
    revisionId,
    file,
    metadata,
    onUploadProgress,
    signal
) {
    validateExpertApplicationDocument(file);

    if (
        typeof metadata?.documentType !== "string" ||
        !metadata.documentType.trim()
    ) {
        throw new Error(
            "Document type is required."
        );
    }

    const formData = new FormData();

    formData.append(
        "document",
        file
    );

    formData.append(
        "documentType",
        metadata.documentType
    );

    if (metadata.qualificationId) {
        formData.append(
            "qualificationId",
            requireIdentifier(
                metadata.qualificationId,
                "qualification ID"
            )
        );
    }

    const response = await api.post(
        `${revisionPath(
            applicationId,
            revisionId
        )}/documents`,
        formData,
        {
            signal,

            onUploadProgress(event) {
                if (
                    typeof onUploadProgress !== "function" ||
                    !event.total
                ) {
                    return;
                }

                const progress = Math.min(
                    100,
                    Math.round(
                        (event.loaded / event.total) * 100
                    )
                );

                onUploadProgress(progress);
            }
        }
    );

    return unwrapResponse(response);
}


// ============================================
// SECURE DOCUMENT RETRIEVAL
// ============================================

export async function getExpertApplicationDocument(
    documentId,
    signal
) {
    const response = await api.get(
        documentPath(documentId),
        {
            responseType: "blob",
            signal
        }
    );

    const blob = response.data;

    if (
        !(blob instanceof Blob) ||
        !ALLOWED_DOCUMENT_TYPES.has(blob.type) ||
        blob.size <= 0 ||
        blob.size > MAX_DOCUMENT_SIZE
    ) {
        throw new Error(
            "Invalid document response."
        );
    }

    return blob;
}


// ============================================
// SECURE DOCUMENT DOWNLOAD
// ============================================

export async function downloadExpertApplicationDocument(
    documentId,
    originalFilename,
    signal
) {
    const blob =
        await getExpertApplicationDocument(
            documentId,
            signal
        );

    const extension = {
        "application/pdf": "pdf",
        "image/jpeg": "jpg",
        "image/png": "png"
    }[blob.type];

    const baseFilename = String(
        originalFilename || "expert-document"
    )
        .replace(/[/\\:*?"<>|]/g, "_")
.replace(/[\s\S]/g, (character) => {
    const code = character.charCodeAt(0);
    return code <= 31 || code === 127
        ? "_"
        : character;
})
        .replace(/\.[^.]+$/, "")
        .replace(/^\.+/, "")
        .trim()
        .slice(0, 180);

    const filename =
        `${baseFilename || "expert-document"}.${extension}`;

    const objectUrl =
        URL.createObjectURL(blob);

    const link =
        document.createElement("a");

    try {
        link.href = objectUrl;

        link.download = filename;

        link.rel = "noopener noreferrer";

        document.body.appendChild(link);

        link.click();
    } finally {
        link.remove();

        window.setTimeout(() => {
            URL.revokeObjectURL(objectUrl);
        }, 1000);
    }
}


// ============================================
// REMOVE DOCUMENT
// ============================================

export async function removeExpertApplicationDocument(
    documentId
) {
    const response = await api.delete(
        documentPath(documentId)
    );

    return unwrapResponse(response);
}


// ============================================
// APPLICATION READINESS
// ============================================

export async function getExpertApplicationReadiness(
    applicationId,
    revisionId,
    signal
) {
    const response = await api.get(
        `${revisionPath(
            applicationId,
            revisionId
        )}/readiness`,
        { signal }
    );

    return unwrapResponse(response);
}


// ============================================
// APPLICATION DECLARATION
// ============================================

export async function saveExpertApplicationDeclaration(
    applicationId,
    revisionId,
    declarationVersion
) {
    const response = await api.put(
        `${revisionPath(
            applicationId,
            revisionId
        )}/declaration`,
        {
            accepted: true,
            declarationVersion
        }
    );

    return unwrapResponse(response);
}


// ============================================
// SUBMIT APPLICATION
// ============================================

export async function submitExpertApplication(
    applicationId,
    revisionId
) {
    const response = await api.post(
        `${applicationPath(applicationId)}/submit`,
        {
            revisionId: requireIdentifier(
                revisionId,
                "revision ID"
            ),

            confirmation: true
        }
    );

    return unwrapResponse(response);
}


// ============================================
// START OR RESUME CORRECTION
// ============================================

export async function startExpertApplicationCorrection(
    applicationId
) {
    const response = await api.post(
        `${applicationPath(applicationId)}/corrections`,
        {}
    );

    return unwrapResponse(response);
}


// ============================================
// RESUBMIT APPLICATION
// ============================================

export async function resubmitExpertApplication(
    applicationId,
    revisionId,
    correctionResponse
) {
    const response = await api.post(
        `${applicationPath(applicationId)}/resubmit`,
        {
            revisionId: requireIdentifier(
                revisionId,
                "revision ID"
            ),

            response: correctionResponse,

            confirmation: true
        }
    );

    return unwrapResponse(response);
}


// ============================================
// WITHDRAW APPLICATION
// ============================================

export async function withdrawExpertApplication(
    applicationId,
    reason = null
) {
    const response = await api.post(
        `${applicationPath(applicationId)}/withdraw`,
        {
            confirmation: true,

            reason:
                reason?.trim() || null
        }
    );

    return unwrapResponse(response);
}


// ============================================
// ERROR HANDLING
// ============================================

export async function getExpertApplicationError(
    error,
    fallback = "Unable to process your application."
) {
    const status =
        error?.response?.status;

    if (status === 429) {
        return "Too many requests. Please wait and try again.";
    }

    if (status === 413) {
        return "The selected document is too large.";
    }

    if (status === 415) {
        return "This document type is not supported.";
    }

    if (status >= 500) {
        return "The service is temporarily unavailable. Please try again.";
    }

    let responseData =
        error?.response?.data;

    // Download endpoints may return JSON errors
    // as Blob objects.

    if (responseData instanceof Blob) {
        try {
            responseData = JSON.parse(
                await responseData.text()
            );
        } catch {
            responseData = null;
        }
    }

    const issues =
        responseData?.errors;

    if (Array.isArray(issues)) {
        const message =
            issues.find(
                (issue) =>
                    typeof issue?.message === "string"
            )?.message;

        if (message) {
            return message;
        }
    }

    if (
        typeof responseData?.message === "string"
    ) {
        return responseData.message;
    }

    if (status === 401) {
        return "Your session has expired. Please sign in again.";
    }

    if (status === 403) {
        return "You are not authorized to perform this action.";
    }

    if (status === 404) {
        return "The requested application resource was not found.";
    }

    if (status === 409) {
        return "The application state has changed. Refresh and try again.";
    }

    if (
        !error?.response &&
        typeof error?.message === "string"
    ) {
        return error.message;
    }

    return fallback;
}
