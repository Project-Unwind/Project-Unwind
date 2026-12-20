export const APPLICATION_DECLARATION_VERSION = "2.0";

export const MAX_APPLICATION_DOCUMENTS = 5;

export const APPLICATION_DOCUMENT_SLOTS = Object.freeze({
    identity: Object.freeze([
        "identity_proof"
    ]),

    academic: Object.freeze([
        "degree_certificate",
        "diploma_certificate"
    ]),

    registration: Object.freeze([
        "registration_certificate",
        "professional_license"
    ]),

    experience: Object.freeze([
        "experience_certificate"
    ]),

    additional: Object.freeze([
        "training_certificate",
        "other"
    ])
});

export const QUALIFICATION_EVIDENCE_TYPES = Object.freeze({
    degree: ["degree_certificate"],
    diploma: ["diploma_certificate"],
    certification: ["training_certificate", "other"],
    professional_registration: ["registration_certificate"],
    professional_license: ["professional_license"],
    training: ["training_certificate"],
    other: ["other"]
});

export function getApplicationDocumentSlot(documentType) {
    return Object.keys(APPLICATION_DOCUMENT_SLOTS)
        .find(slot =>
            APPLICATION_DOCUMENT_SLOTS[slot]
                .includes(documentType)
        ) || null;
}

export const PROFESSIONAL_REQUIREMENTS = Object.freeze({
    psychiatrist: {
        requiresDegree: true,
        requiresRegistration: true
    },

    clinical_psychologist: {
        requiresDegree: true,
        requiresRegistration: true
    },

    counselling_psychologist: {
        requiresDegree: true,
        requiresRegistration: false
    },

    mental_health_counsellor: {
        requiresDegree: true,
        requiresRegistration: false
    },

    psychotherapist: {
        requiresDegree: true,
        requiresRegistration: false
    },

    wellness_coach: {
        requiresDegree: false,
        requiresRegistration: false
    },

    other: {
        requiresDegree: false,
        requiresRegistration: false
    }
});