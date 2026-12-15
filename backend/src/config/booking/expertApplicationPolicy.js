export const APPLICATION_DECLARATION_VERSION = "1.0";

export const MAX_APPLICATION_DOCUMENTS = 30;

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