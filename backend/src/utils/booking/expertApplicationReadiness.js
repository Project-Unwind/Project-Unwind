import {
    APPLICATION_DECLARATION_VERSION,
    MAX_APPLICATION_DOCUMENTS,
    PROFESSIONAL_REQUIREMENTS,
    QUALIFICATION_EVIDENCE_TYPES,
    getApplicationDocumentSlot
} from "../../config/booking/expertApplicationPolicy.js";

import {
    personalInformationSchema,
    professionalInformationSchema
} from "../../validators/booking/expertApplication.validator.js";


export function evaluateApplicationReadiness({
    revision,
    qualifications,
    documents
}) {
    const issues = [];

    const addIssue = (code, message, section) => {
        issues.push({
            code,
            message,
            section
        });
    };

    // ========================================
    // PERSONAL INFORMATION
    // ========================================

    const personalResult =
        personalInformationSchema.safeParse({
            fullName: revision.full_name,
            contactPhone: revision.contact_phone,
            country: revision.country,
            state: revision.state,
            city: revision.city,
            languages: revision.languages
        });

    if (!personalResult.success) {
        addIssue(
            "PERSONAL_INFORMATION_INCOMPLETE",
            "Complete your personal information",
            "personal"
        );
    }

    // ========================================
    // PROFESSIONAL INFORMATION
    // ========================================

    const professionalResult =
        professionalInformationSchema.safeParse({
            professionalCategory:
                revision.professional_category,

            professionalTitle:
                revision.professional_title,

            specialization:
                revision.specialization,

            yearsOfExperience:
                revision.years_of_experience,

            professionalSummary:
                revision.professional_summary,

            motivation:
                revision.motivation,

            professionalDetails:
                revision.professional_details
        });

    if (!professionalResult.success) {
        addIssue(
            "PROFESSIONAL_INFORMATION_INCOMPLETE",
            "Complete your professional information",
            "professional"
        );
    }

    // ========================================
    // VERIFIED EMAIL
    // ========================================

    if (
        !revision.contact_email ||
        !revision.email_identity_version
    ) {
        addIssue(
            "EMAIL_IDENTITY_REQUIRED",
            "A verified email identity is required",
            "personal"
        );
    }

    // ========================================
    // PROFESSIONAL REQUIREMENTS
    // ========================================

    const category = revision.professional_category;

    const requirements =
        Object.hasOwn(PROFESSIONAL_REQUIREMENTS, category)
            ? PROFESSIONAL_REQUIREMENTS[category]
            : null;

    if (!requirements) {
        addIssue(
            "INVALID_PROFESSIONAL_CATEGORY",
            "Select a valid professional category",
            "professional"
        );
    }

    if (qualifications.length === 0) {
        addIssue(
            "QUALIFICATION_REQUIRED",
            "Add at least one professional qualification",
            "qualifications"
        );
    }

    const degrees = qualifications.filter(
        (qualification) =>
            qualification.qualification_type === "degree"
    );

    const registrations = qualifications.filter(
        (qualification) =>
            [
                "professional_registration",
                "professional_license"
            ].includes(
                qualification.qualification_type
            )
    );

    if (
        requirements?.requiresDegree &&
        degrees.length === 0
    ) {
        addIssue(
            "DEGREE_REQUIRED",
            "This category requires an academic degree",
            "qualifications"
        );
    }

    const today = new Date()
        .toISOString()
        .slice(0, 10);

    const validRegistrations = registrations.filter(
        (qualification) => {
            const expiry = qualification.expires_on
                ? new Date(qualification.expires_on)
                    .toISOString()
                    .slice(0, 10)
                : null;

            return (
                qualification.registration_number &&
                qualification.issuing_authority &&
                (!expiry || expiry >= today)
            );
        }
    );

    if (
        requirements?.requiresRegistration &&
        validRegistrations.length === 0
    ) {
        addIssue(
            "REGISTRATION_REQUIRED",
            "A current professional registration or licence is required",
            "credentials"
        );
    }

 // ========================================
// DOCUMENT REQUIREMENTS
// ========================================

if (documents.length > MAX_APPLICATION_DOCUMENTS) {
    addIssue(
        "DOCUMENT_LIMIT_EXCEEDED",
        "Upload a maximum of five supporting documents",
        "documents"
    );
}

const occupiedSlots = new Set();

for (const document of documents) {

    const slot = getApplicationDocumentSlot(
        document.document_type
    );

    if (!slot) {
        addIssue(
            "INVALID_DOCUMENT_TYPE",
            "An unsupported document type was uploaded",
            "documents"
        );

        continue;
    }

    if (occupiedSlots.has(slot)) {
        addIssue(
            "DUPLICATE_DOCUMENT_SLOT",
            "Upload only one document per document category",
            "documents"
        );
    }

    occupiedSlots.add(slot);
}

const availableDocuments = documents.filter(
    document =>
        ["pending", "clean"].includes(
            document.scan_status
        )
);

if (availableDocuments.length !== documents.length) {
    addIssue(
        "UNAVAILABLE_DOCUMENT",
        "Remove or replace unavailable supporting documents",
        "documents"
    );
}

const hasIdentityProof = availableDocuments.some(
    document =>
        document.document_type === "identity_proof"
);

if (!hasIdentityProof) {
    addIssue(
        "IDENTITY_PROOF_REQUIRED",
        "Upload your identity proof",
        "documents"
    );
}

function hasQualificationEvidence(qualification) {

    const allowedTypes =
        QUALIFICATION_EVIDENCE_TYPES[
            qualification.qualification_type
        ] || [];

    return availableDocuments.some(
        document =>
            document.qualification_id ===
                qualification.qualification_id &&
            allowedTypes.includes(
                document.document_type
            )
    );
}

if (
    requirements?.requiresDegree &&
    !degrees.some(hasQualificationEvidence)
) {
    addIssue(
        "DEGREE_EVIDENCE_REQUIRED",
        "Upload evidence of your academic degree",
        "documents"
    );
}

if (
    requirements?.requiresRegistration &&
    !validRegistrations.some(hasQualificationEvidence)
) {
    addIssue(
        "REGISTRATION_EVIDENCE_REQUIRED",
        "Upload evidence of your current professional registration or licence",
        "documents"
    );
}

if (
    qualifications.length > 0 &&
    !qualifications.some(hasQualificationEvidence)
) {
    addIssue(
        "QUALIFICATION_EVIDENCE_REQUIRED",
        "Upload evidence of at least one professional qualification",
        "documents"
    );
}
    // ========================================
    // DECLARATION
    // ========================================

    if (
        revision.declaration_accepted !== true ||
        revision.declaration_version !==
            APPLICATION_DECLARATION_VERSION ||
        !revision.declaration_accepted_at
    ) {
        addIssue(
            "DECLARATION_REQUIRED",
            "Accept the current application declaration",
            "declaration"
        );
    }

    return {
        ready: issues.length === 0,
        issues
    };
}