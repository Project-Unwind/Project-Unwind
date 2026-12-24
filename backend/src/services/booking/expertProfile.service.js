import pool from "../../config/database.js";
import AppError from "../../utils/AppError.js";

import {
    lockExpertById,
    lockUserIdentityById
} from "../../models/booking/expert.model.js";
import {
    lockValidExpertSession
} from "../../models/booking/expertSession.model.js";
import {
    assertExpertProvisioningAuthorization
} from "./expertProvisioning.service.js";
import {
    listProfileDocumentsForExpert
} from "../../models/booking/expertDocument.model.js";
import {
    EXPERT_PROFILE_LIMITS,
    expertProfileInformationBodySchema,
    expertProfileQualificationBodySchema,
    expertProfileCredentialBodySchema
} from "../../validators/booking/expertProfile.validator.js";

import {
    findCurrentExpertProfile,
    findOwnedExpertProfile,
    lockOwnedExpertProfile,
    findLatestProfileRevision,
    findOwnedProfileRevision,
    lockEditableProfileRevision,
    findProfileDraft,
    findLatestProfileReview,
    listProfileRevisionHistory,
    createNextProfileRevision,
    copyProfileRevisionEvidence,
    updateProfileInformation,
    getProfileEvidenceSummary,
    markProfileRevisionSubmitted
} from "../../models/booking/expertProfile.model.js";

import {
    listProfileQualifications,
    listProfileCredentials,
    createProfileQualification,
    updateProfileQualification,
    deleteProfileQualification,
    createProfileCredential,
    updateProfileCredential,
    deleteProfileCredential,
    getProfileProfessionalEvidence
} from "../../models/booking/expertProfileQualification.model.js";


// ============================================
// PROFILE POLICY
// ============================================

const PROFILE_POLICY = Object.freeze({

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


// ============================================
// DATABASE ERROR HANDLING
// ============================================

function mapProfileError(error) {

    if (error instanceof AppError) {
        return error;
    }

    switch (error?.code) {

        case "23505":
            return new AppError(
                "A conflicting profile record already exists",
                409
            );

        case "23503":
            return new AppError(
                "A related professional record is missing or still referenced",
                409
            );

        case "23514":
        case "55000":
            return new AppError(
                "The requested profile operation violates its current lifecycle state",
                409
            );

        case "40001":
        case "40P01":
        case "55P03":
            return new AppError(
                "Professional profile is temporarily busy. Please try again.",
                503
            );

        default:
            return error;

    }

}


// ============================================
// TRANSACTION MANAGEMENT
// ============================================

async function withTransaction(callback) {

    const db = await pool.connect();

    try {

        await db.query("BEGIN");

        const result = await callback(db);

        await db.query("COMMIT");

        return result;

    } catch (error) {

        try {

            await db.query("ROLLBACK");

        } catch {

            console.error(
                "[BOOKING] Profile transaction rollback failed"
            );

        }

        throw mapProfileError(error);

    } finally {

        db.release();

    }

}


// ============================================
// INPUT VALIDATION
// ============================================

function validateInput(schema, input) {

    const result = schema.safeParse(input);

    if (!result.success) {

        throw new AppError(
            result.error.issues[0]?.message ||
            "Invalid professional profile information",
            400
        );

    }

    return result.data;

}


// ============================================
// ACTIVE EXPERT AUTHORIZATION
// ============================================

// ============================================
// ACTIVE EXPERT AUTHORIZATION
// ============================================

export async function authorizeActiveProfileExpert(
    expertId,
    db,
    sessionId
) {
    if (!db || db === pool) {
        throw new Error(
            "Profile authorization requires a transaction client"
        );
    }

    if (!expertId || !sessionId) {
        throw new AppError(
            "Expert authentication required",
            401
        );
    }

    const expert =
        await lockExpertById(expertId, db);

    if (!expert) {
        throw new AppError(
            "Expert account not found",
            404
        );
    }

    if (expert.onboarding_status !== "active") {
        throw new AppError(
            "An active expert account is required",
            403
        );
    }

    const user =
        await lockUserIdentityById(
            expert.user_id,
            db
        );

    const accountStatus =
        user?.user_account_status ??
        user?.account_status;

    if (
        !user ||
        accountStatus !== "active" ||
        user.email_verified !== true
    ) {
        throw new AppError(
            "An active and verified Unwind account is required",
            403
        );
    }

    if (
        !expert.verified_email_version ||
        !user.email_identity_version ||
        String(expert.verified_email_version) !==
        String(user.email_identity_version)
    ) {
        throw new AppError(
            "Expert email identity verification is no longer current",
            403
        );
    }

    await assertExpertProvisioningAuthorization(
        expertId,
        db
    );

    const session =
        await lockValidExpertSession(
            {
                expertId,
                sessionId,
                emailIdentityVersion:
                    user.email_identity_version
            },
            db
        );

    if (!session) {
        throw new AppError(
            "Invalid or expired expert session",
            401
        );
    }

    return {
        expert,
        user,
        session
    };
}


// ============================================
// AUTHORIZE OWNED PROFILE
// ============================================

async function authorizeOwnedProfile(
    context,
    db
) {

   const identity =
    await authorizeActiveProfileExpert(
        context.expertId,
        db,
        context.sessionId
    );

    const profile =
        await lockOwnedExpertProfile(
            {
                profileId: context.profileId,
                expertId: context.expertId
            },
            db
        );

    if (!profile) {

        throw new AppError(
            "Professional profile not found",
            404
        );

    }

    return {
        ...identity,
        profile
    };

}


// ============================================
// AUTHORIZE EDITABLE PROFILE REVISION
// ============================================

export async function authorizeEditableProfile(
    context,
    db
) {

    const authorization =
        await authorizeOwnedProfile(
            context,
            db
        );

    if (
        !["unpublished", "published"].includes(
            authorization.profile.publication_status
        )
    ) {

        throw new AppError(
            "Professional profile is not currently editable",
            409
        );

    }

    const revision =
        await lockEditableProfileRevision(
            context,
            db
        );

    if (!revision) {

        throw new AppError(
            "Professional profile revision is not editable",
            409
        );

    }

    return {
        ...authorization,
        revision
    };

}


// ============================================
// PROFILE REVISION STATUS
// ============================================

function resolveRevisionStatus(
    profile,
    revision,
    review
) {

    if (!revision) {
        return "unavailable";
    }

    if (!revision.submitted_at) {
        return "draft";
    }

    if (
        profile.publication_status === "published" &&
        profile.published_revision_id ===
        revision.revision_id
    ) {
        return "published";
    }

    if (!review) {
        return "pending_review";
    }

    switch (review.decision) {

        case "approved":
            return "approved";

        case "rejected":
            return "rejected";

        case "changes_requested":
            return "changes_requested";

        default:
            return "pending_review";

    }

}


// ============================================
// BUILD EXPERT PROFILE RESPONSE
// ============================================

async function buildProfileResponse(
    profile,
    revision,
    expertId,
    db
) {

    if (!revision) {

        throw new AppError(
            "Professional profile revision is unavailable",
            409
        );

    }

    const context = {

        profileId:
            profile.profile_id,

        revisionId:
            revision.revision_id,

        expertId

    };

    const qualifications =
        await listProfileQualifications(
            context,
            db
        );

    const credentials =
        await listProfileCredentials(
            context,
            db
        );

        const documents =
    await listProfileDocumentsForExpert(
        revision.revision_id,
        expertId,
        db
    );

    const review =
        await findLatestProfileReview(
            context,
            db
        );

    const evidenceSummary =
        await getProfileEvidenceSummary(
            context,
            db
        );

    const revisionStatus =
        resolveRevisionStatus(
            profile,
            revision,
            review
        );

    const profileEditable =
        ["unpublished", "published"].includes(
            profile.publication_status
        );

    return {

        profile,

        revision,

        revisionStatus,

        qualifications,

credentials,

documents,

review,

        evidenceSummary,

        permissions: {

            canEdit:
                profileEditable &&
                revisionStatus === "draft",

            canCreateRevision:
                profileEditable &&
                Boolean(revision.submitted_at) &&
                Boolean(review),

            canSubmit:
                profileEditable &&
                revisionStatus === "draft",

            canPublish:
                false

        },

        publication: {

            status:
                profile.publication_status,

            publishedRevisionId:
                profile.published_revision_id,

            hasPublishedRevision:
                Boolean(
                    profile.published_revision_id
                ),

            requiresAdminApproval:
                true

        }

    };

}


// ============================================
// GET CURRENT PROFESSIONAL PROFILE
// ============================================

export async function getCurrentExpertProfile(
    { expertId, sessionId }
) {

    return withTransaction(async db => {

        await authorizeActiveProfileExpert(
            expertId,
            db,
            sessionId
        );

        const profile =
            await findCurrentExpertProfile(
                expertId,
                db
            );

        if (!profile) {

            throw new AppError(
                "Professional profile has not been initialized",
                409
            );

        }

        const revision =
            await findLatestProfileRevision(
                {
                    profileId: profile.profile_id,
                    expertId
                },
                db
            );

        return buildProfileResponse(
            profile,
            revision,
            expertId,
            db
        );

    });

}


// ============================================
// GET SPECIFIC PROFESSIONAL PROFILE
// ============================================

export async function getExpertProfile(
    context
) {

    return withTransaction(async db => {

        const { profile } =
            await authorizeOwnedProfile(
                context,
                db
            );

        const revision =
            await findLatestProfileRevision(
                context,
                db
            );

        return buildProfileResponse(
            profile,
            revision,
            context.expertId,
            db
        );

    });

}


// ============================================
// GET SPECIFIC PROFILE REVISION
// ============================================

export async function getExpertProfileRevision(
    context
) {

    return withTransaction(async db => {

        const { profile } =
            await authorizeOwnedProfile(
                context,
                db
            );

        const revision =
            await findOwnedProfileRevision(
                context,
                db
            );

        if (!revision) {

            throw new AppError(
                "Professional profile revision not found",
                404
            );

        }

        const result =
            await buildProfileResponse(
                profile,
                revision,
                context.expertId,
                db
            );

        const latestRevision =
            await findLatestProfileRevision(
                context,
                db
            );

        const isLatestRevision =
            latestRevision?.revision_id ===
            revision.revision_id;

        return {

            ...result,

            isLatestRevision,

            permissions: {

                ...result.permissions,

                canEdit:
                    isLatestRevision &&
                    result.permissions.canEdit,

                canSubmit:
                    isLatestRevision &&
                    result.permissions.canSubmit,

                canCreateRevision:
                    isLatestRevision &&
                    result.permissions.canCreateRevision

            }

        };

    });

}


// ============================================
// GET PROFILE REVISION HISTORY
// ============================================

export async function getExpertProfileHistory(
    context
) {

    return withTransaction(async db => {

        await authorizeOwnedProfile(
            context,
            db
        );

        return listProfileRevisionHistory(
            context,
            db
        );

    });

}


// ============================================
// CREATE OR RETURN PROFILE DRAFT
// ============================================

export async function startExpertProfileRevision(
    context
) {

    if (context.confirmation !== true) {

        throw new AppError(
            "Profile revision confirmation is required",
            400
        );

    }

    return withTransaction(async db => {

        const { profile } =
            await authorizeOwnedProfile(
                context,
                db
            );

        if (
            !["unpublished", "published"].includes(
                profile.publication_status
            )
        ) {

            throw new AppError(
                "Professional profile is not currently editable",
                409
            );

        }

        const existingDraft =
            await findProfileDraft(
                context,
                db
            );

        if (existingDraft) {

            return {

                created: false,

                ...await buildProfileResponse(
                    profile,
                    existingDraft,
                    context.expertId,
                    db
                )

            };

        }

        const sourceRevision =
            await findLatestProfileRevision(
                context,
                db
            );

        if (!sourceRevision?.submitted_at) {

            throw new AppError(
                "No submitted professional profile revision is available",
                409
            );

        }

        const review =
            await findLatestProfileReview(
                {
                    ...context,

                    revisionId:
                        sourceRevision.revision_id
                },
                db
            );

        if (!review) {

            throw new AppError(
                "The current professional profile is awaiting administrator review",
                409
            );

        }

        const draft =
            await createNextProfileRevision(
                {
                    ...context,

                    sourceRevisionId:
                        sourceRevision.revision_id
                },
                db
            );

        if (!draft) {

            throw new AppError(
                "Unable to create a professional profile revision",
                409
            );

        }

        const inheritedEvidence =
            await copyProfileRevisionEvidence(
                {
                    ...context,

                    sourceRevisionId:
                        sourceRevision.revision_id,

                    targetRevisionId:
                        draft.revision_id
                },
                db
            );

        const revision =
            await findOwnedProfileRevision(
                {
                    ...context,

                    revisionId:
                        draft.revision_id
                },
                db
            );

        return {

            created: true,

            inheritedEvidence,

            ...await buildProfileResponse(
                profile,
                revision,
                context.expertId,
                db
            )

        };

    });

}


// ============================================
// SAVE PROFESSIONAL INFORMATION
// ============================================

export async function saveExpertProfileInformation(
    context,
    input
) {

    const information =
        validateInput(
            expertProfileInformationBodySchema,
            input
        );

    return withTransaction(async db => {

        await authorizeEditableProfile(
            context,
            db
        );

        const revision =
            await updateProfileInformation(
                {
                    ...context,
                    information
                },
                db
            );

        if (!revision) {

            throw new AppError(
                "Unable to update professional profile",
                409
            );

        }

        return {

            updated: true,

            revision

        };

    });

}


// ============================================
// SHARED EVIDENCE MUTATION HANDLER
// ============================================

async function mutateProfileEvidence(
    context,
    operation,
    input,
    schema
) {

    const data =
        schema
            ? validateInput(schema, input)
            : null;

    return withTransaction(async db => {

        await authorizeEditableProfile(
            context,
            db
        );

        const record =
            schema
                ? await operation(
                    context,
                    data,
                    db
                )
                : await operation(
                    context,
                    db
                );

        if (!record) {

            throw new AppError(
                "Unable to modify professional evidence",
                409
            );

        }

        return record;

    });

}


// ============================================
// QUALIFICATION MANAGEMENT
// ============================================

export async function addExpertProfileQualification(
    context,
    input
) {

    const qualification =
        await mutateProfileEvidence(
            context,
            createProfileQualification,
            input,
            expertProfileQualificationBodySchema
        );

    return {

        created: true,

        qualification

    };

}


export async function editExpertProfileQualification(
    context,
    input
) {

    const qualification =
        await mutateProfileEvidence(
            context,
            updateProfileQualification,
            input,
            expertProfileQualificationBodySchema
        );

    return {

        updated: true,

        qualification

    };

}


export async function removeExpertProfileQualification(
    context
) {

    const qualification =
        await mutateProfileEvidence(
            context,
            deleteProfileQualification
        );

    return {

        deleted: true,

        qualificationId:
            qualification.qualification_id

    };

}


// ============================================
// CREDENTIAL MANAGEMENT
// ============================================

export async function addExpertProfileCredential(
    context,
    input
) {

    const credential =
        await mutateProfileEvidence(
            context,
            createProfileCredential,
            input,
            expertProfileCredentialBodySchema
        );

    return {

        created: true,

        credential

    };

}


export async function editExpertProfileCredential(
    context,
    input
) {

    const credential =
        await mutateProfileEvidence(
            context,
            updateProfileCredential,
            input,
            expertProfileCredentialBodySchema
        );

    return {

        updated: true,

        credential

    };

}


export async function removeExpertProfileCredential(
    context
) {

    const credential =
        await mutateProfileEvidence(
            context,
            deleteProfileCredential
        );

    return {

        deleted: true,

        credentialId:
            credential.credential_id

    };

}


// ============================================
// NORMALIZE STORED PROFILE INFORMATION
// ============================================

function getProfileValidationInput(revision) {

    return {

        displayName:
            revision.display_name,

        professionalCategory:
            revision.professional_category,

        professionalTitle:
            revision.professional_title,

        specialization:
            revision.specialization,

        professionalSummary:
            revision.professional_summary,

        biography:
            revision.biography,

        yearsOfExperience:
            revision.years_of_experience,

        country:
            revision.country,

        state:
            revision.state,

        city:
            revision.city,

        languages:
            revision.languages,

        professionalDetails:
            revision.professional_details ?? {}

    };

}


// ============================================
// NORMALIZE DATABASE DATE
// ============================================

function normalizeDate(value) {

    if (value === null || value === undefined) {
        return null;
    }

    if (value instanceof Date) {

        return Number.isFinite(value.getTime())
            ? value.toISOString().slice(0, 10)
            : "";

    }

    return String(value);

}


// ============================================
// PROFILE READINESS EVALUATION
// ============================================

export function evaluateExpertProfileReadiness({
    revision,
    evidence,
    summary
}) {
const validCount = value =>
    Number.isSafeInteger(value) &&
    value >= 0;

const requiredSummaryFields = [
    "document_count",
    "available_document_count",
    "unsafe_document_count",
    "expired_credential_count"
];

if (
    !revision ||
    !Array.isArray(evidence?.qualifications) ||
    !Array.isArray(evidence?.credentials) ||
    !summary ||
    !requiredSummaryFields.every(
        field => validCount(summary[field])
    ) ||
    summary.available_document_count +
        summary.unsafe_document_count !==
        summary.document_count ||
    ![
        ...evidence.qualifications,
        ...evidence.credentials
    ].every(
        item => validCount(item.available_document_count)
    )
) {
    throw new AppError(
        "Professional profile evidence is incomplete or inconsistent",
        409
    );
}
    const issues = [];

    const addIssue = (
        code,
        message,
        field = null,
        recordId = null
    ) => {

        issues.push({

            code,

            message,

            field,

            recordId

        });

    };


    // ========================================
    // PROFESSIONAL INFORMATION
    // ========================================

    const informationResult =
        expertProfileInformationBodySchema.safeParse(
            getProfileValidationInput(revision)
        );

    if (!informationResult.success) {

        for (
            const issue of informationResult.error.issues
        ) {

            addIssue(
                "INVALID_PROFILE_INFORMATION",
                issue.message,
                issue.path.join(".")
            );

        }

    }


    // ========================================
    // CATEGORY POLICY
    // ========================================

    const category =
        revision.professional_category;

    const policy =
        Object.hasOwn(PROFILE_POLICY, category)
            ? PROFILE_POLICY[category]
            : null;

    if (!policy) {

        addIssue(
            "INVALID_PROFESSIONAL_CATEGORY",
            "A valid professional category is required",
            "professionalCategory"
        );

    }

    const qualifications =
        evidence.qualifications;

    const credentials =
        evidence.credentials;


    // ========================================
    // VALIDATE STORED QUALIFICATIONS
    // ========================================

    for (const item of qualifications) {

        const result =
            expertProfileQualificationBodySchema.safeParse({

                qualificationType:
                    item.qualification_type,

                qualificationName:
                    item.qualification_name,

                institutionName:
                    item.institution_name,

                specialization:
                    item.specialization,

                completionYear:
                    item.completion_year

            });

        if (!result.success) {

            addIssue(
                "INVALID_QUALIFICATION",
                "A qualification contains incomplete or invalid information",
                "qualifications",
                item.qualification_id
            );

        }

        if (item.available_document_count === 0) {

            addIssue(
                "QUALIFICATION_EVIDENCE_REQUIRED",
                "Supporting evidence is required for this qualification",
                "qualifications",
                item.qualification_id
            );

        }

    }


    // ========================================
    // VALIDATE STORED CREDENTIALS
    // ========================================

    for (const item of credentials) {

        const result =
            expertProfileCredentialBodySchema.safeParse({

                credentialType:
                    item.credential_type,

                credentialName:
                    item.credential_name,

                issuingAuthority:
                    item.issuing_authority,

                registrationNumber:
                    item.registration_number,

                issuedOn:
                    normalizeDate(item.issued_on),

                expiresOn:
                    normalizeDate(item.expires_on)

            });

        if (!result.success) {

            addIssue(
                "INVALID_CREDENTIAL",
                "A credential contains incomplete or invalid information",
                "credentials",
                item.credential_id
            );

        }

        if (item.available_document_count === 0) {

            addIssue(
                "CREDENTIAL_EVIDENCE_REQUIRED",
                "Supporting evidence is required for this credential",
                "credentials",
                item.credential_id
            );

        }

    }


    // ========================================
    // REQUIRED PROFESSIONAL QUALIFICATIONS
    // ========================================

    if (
        policy?.requiresDegree &&
        !qualifications.some(
            item =>
                item.qualification_type === "degree" &&
                item.available_document_count > 0
        )
    ) {

        addIssue(
            "DEGREE_REQUIRED",
            "This professional category requires a supported degree",
            "qualifications"
        );

    }


    if (
        policy?.requiresRegistration &&
        !credentials.some(
            item =>
                [
                    "professional_registration",
                    "professional_license"
                ].includes(item.credential_type) &&
                Boolean(item.registration_number) &&
                item.available_document_count > 0
        )
    ) {

        addIssue(
            "REGISTRATION_REQUIRED",
            "This professional category requires a supported registration or license",
            "credentials"
        );

    }


    // ========================================
    // EVIDENCE LIMITS
    // ========================================

    if (
        qualifications.length >
        EXPERT_PROFILE_LIMITS.MAX_QUALIFICATIONS
    ) {

        addIssue(
            "QUALIFICATION_LIMIT_EXCEEDED",
            "The qualification limit has been exceeded",
            "qualifications"
        );

    }

    if (
        credentials.length >
        EXPERT_PROFILE_LIMITS.MAX_CREDENTIALS
    ) {

        addIssue(
            "CREDENTIAL_LIMIT_EXCEEDED",
            "The credential limit has been exceeded",
            "credentials"
        );

    }

    if (
        summary.document_count >
        EXPERT_PROFILE_LIMITS.MAX_DOCUMENTS
    ) {

        addIssue(
            "DOCUMENT_LIMIT_EXCEEDED",
            "The supporting document limit has been exceeded",
            "documents"
        );

    }


    // ========================================
    // DOCUMENT SECURITY
    // ========================================
if (summary.unsafe_document_count > 0) {
    addIssue(
        "DOCUMENT_REPLACEMENT_REQUIRED",
        "Remove or replace unavailable supporting documents",
        "documents"
    );
}


    // ========================================
    // CREDENTIAL EXPIRY
    // ========================================

    if (summary.expired_credential_count > 0) {

        addIssue(
            "EXPIRED_CREDENTIALS",
            "Expired professional credentials must be renewed or removed",
            "credentials"
        );

    }


    return {

        ready:
            issues.length === 0,

        issueCount:
            issues.length,

        issues,

        counts: {

            qualifications:
                qualifications.length,

            credentials:
                credentials.length,

            documents:
                summary.document_count,

            availableDocuments:
                summary.available_document_count,

            unsafeDocuments:
                summary.unsafe_document_count,

            expiredCredentials:
                summary.expired_credential_count

        }

    };

}


// ============================================
// LOAD PROFILE READINESS
// ============================================

async function loadProfileReadiness(
    context,
    revision,
    db
) {

    const evidence =
        await getProfileProfessionalEvidence(
            context,
            db
        );

    const summary =
        await getProfileEvidenceSummary(
            context,
            db
        );

    if (!summary) {

        throw new AppError(
            "Professional profile evidence is unavailable",
            409
        );

    }

    return evaluateExpertProfileReadiness({

        revision,

        evidence,

        summary

    });

}


// ============================================
// GET PROFILE SUBMISSION READINESS
// ============================================

export async function getExpertProfileReadiness(
    context
) {

    return withTransaction(async db => {

        const { revision } =
            await authorizeEditableProfile(
                context,
                db
            );

        return loadProfileReadiness(
            context,
            revision,
            db
        );

    });

}


// ============================================
// VALIDATE SUBMISSION CONFIRMATIONS
// ============================================

function assertSubmissionConfirmation(input) {

    if (
        input?.confirmation !== true ||
        input?.informationAccurate !== true ||
        input?.credentialsAuthentic !== true ||
        input?.publicationConsent !== true
    ) {

        throw new AppError(
            "All professional profile declarations must be accepted",
            400
        );

    }

}


// ============================================
// SUBMIT PROFESSIONAL PROFILE
// ============================================

export async function submitExpertProfile(
    context,
    input
) {

    assertSubmissionConfirmation(input);

    return withTransaction(async db => {

        const {
            profile,
            revision
        } = await authorizeEditableProfile(
            context,
            db
        );

        const readiness =
            await loadProfileReadiness(
                context,
                revision,
                db
            );

        if (!readiness.ready) {

            throw new AppError(
                "Complete all professional profile readiness requirements before submission",
                409
            );

        }

        const submittedRevision =
            await markProfileRevisionSubmitted(
                context,
                db
            );

        if (!submittedRevision) {

            throw new AppError(
                "Professional profile could not be submitted",
                409
            );

        }

        // Submission does not modify the current
        // published revision or expert listing status.

        return {

            submitted: true,

            profileId:
                profile.profile_id,

            revisionId:
                submittedRevision.revision_id,

            revisionNumber:
                submittedRevision.revision_number,

            submittedAt:
                submittedRevision.submitted_at,

            revisionStatus:
                "pending_review",

            publicationStatus:
                profile.publication_status,

            publishedRevisionId:
                profile.published_revision_id,

            requiresAdminApproval:
                true,

            message:
                "Professional profile submitted for administrator review"

        };

    });

}