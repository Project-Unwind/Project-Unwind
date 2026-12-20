import pool from "../../config/database.js";
import AppError from "../../utils/AppError.js";

import {
    findExpertByUserId
} from "../../models/booking/expert.model.js";

import {
    lockApplicantIdentity,
    findActiveApplication,
    createApplication,
    createInitialRevision,
    findOwnedApplication,
    lockOwnedApplication,
    findLatestApplicationRevision,
    updatePersonalInformation,
    updateProfessionalInformation,
    listOwnedApplications,
    createApplicationEvent,
    lockEditableApplicationRevision,
    invalidateApplicationDeclaration,
    refreshApplicationEmailIdentity
} from "../../models/booking/expertApplication.model.js";

import {
    listApplicationQualifications,
    createApplicationQualification,
    updateApplicationQualification,
    deleteApplicationQualification,
    qualificationHasDocuments
} from "../../models/booking/expertApplicationQualification.model.js";
import {
    acceptApplicationDeclaration,
    markApplicationRevisionSubmitted,
    markApplicationSubmitted,
    markApplicationWithdrawn
} from "../../models/booking/expertApplication.model.js";

import {
    declarationSchema,
    submitApplicationSchema,
    withdrawApplicationSchema
} from "../../validators/booking/expertApplication.validator.js";

import {
    APPLICATION_DECLARATION_VERSION
} from "../../config/booking/expertApplicationPolicy.js";

import {
    evaluateApplicationReadiness
} from "../../utils/booking/expertApplicationReadiness.js";
import {
    listApplicationDocumentsForOwner
} from "../../models/booking/expertDocument.model.js";
import {
    createCorrectionRevision,
    copyRevisionQualifications,
    copyRevisionDocuments,
    listOpenInformationRequests,
    respondToInformationRequests,
    markApplicationResubmitted,
    cancelApplicationInformationRequests
} from "../../models/booking/expertApplicationCorrection.model.js";

import {
    resubmitApplicationSchema
} from "../../validators/booking/expertApplication.validator.js";
import {
    personalInformationSchema,
    professionalInformationSchema,
    qualificationInputSchema
} from "../../validators/booking/expertApplication.validator.js";


// ============================================
// CONFIGURATION
// ============================================

const EDITABLE_STATUSES = new Set([
    "draft",
    "information_requested"
]);

const MAX_QUALIFICATIONS = 30;


// ============================================
// TRANSACTION HELPER
// ============================================

async function withTransaction(operation) {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const result = await operation(client);

        await client.query("COMMIT");

        return result;
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}


// ============================================
// APPLICANT ELIGIBILITY
// ============================================

function assertEligibleApplicant(user) {
    if (!user) {
        throw new AppError("User account not found", 404);
    }

    if (user.account_status !== "active") {
        throw new AppError(
            "An active account is required",
            403
        );
    }

    if (user.role !== "user") {
        throw new AppError(
            "This account is not eligible to apply",
            403
        );
    }

    if (!user.email_verified) {
        throw new AppError(
            "Verify your email before applying",
            403
        );
    }
}


// ============================================
// AUTHORIZE EDITABLE APPLICATION
// ============================================

export async function authorizeEditableApplication(
    {
        applicationId,
        revisionId,
        userId,
        synchronizeIdentity = true
    },
    db
) {
    // Consistent lock order:
    // Application -> User -> Revision

    const application = await lockOwnedApplication(
        applicationId,
        userId,
        db
    );

    if (!application) {
        throw new AppError("Application not found", 404);
    }

    if (!EDITABLE_STATUSES.has(application.status)) {
        throw new AppError(
            "Application is not editable",
            409
        );
    }

    const user = await lockApplicantIdentity(
        userId,
        db
    );

    assertEligibleApplicant(user);

    const expert = await findExpertByUserId(userId, db);

    if (expert) {
        throw new AppError(
            "An expert account already exists",
            409
        );
    }

    let revision = await lockEditableApplicationRevision(
        { applicationId, revisionId },
        db
    );

    if (!revision) {
        throw new AppError(
            "Editable revision not found",
            404
        );
    }

    const latestRevision =
        await findLatestApplicationRevision(
            applicationId,
            userId,
            db
        );

    if (
        !latestRevision ||
        latestRevision.revision_id !== revisionId
    ) {
        throw new AppError(
            "This revision is outdated",
            409
        );
    }

    // ============================================
    // VERIFIED EMAIL IDENTITY SYNCHRONIZATION
    // ============================================

    if (
        revision.contact_email !== user.email ||
        String(revision.email_identity_version) !==
            String(user.email_identity_version)
    ) {
        if (!synchronizeIdentity) {
            throw new AppError(
                "Your email identity has changed. Save your application details before continuing.",
                409
            );
        }

        revision = await refreshApplicationEmailIdentity(
            {
                revisionId,
                email: user.email,
                emailIdentityVersion:
                    user.email_identity_version
            },
            db
        );

        if (!revision) {
            throw new AppError(
                "Unable to synchronize application email identity",
                409
            );
        }
    }

    return {
        application,
        revision,
        user
    };
}

// ============================================
// CREATE OR RESUME APPLICATION
// ============================================

export async function startExpertApplication(userId) {
    return withTransaction(async (db) => {
        const user = await lockApplicantIdentity(
            userId,
            db
        );

        assertEligibleApplicant(user);

        const expert = await findExpertByUserId(
            userId,
            db
        );

        if (expert) {
            throw new AppError(
                "An expert account already exists",
                409
            );
        }

        const existingApplication =
            await findActiveApplication(userId, db);

        if (existingApplication) {
            const revision =
                await findLatestApplicationRevision(
                    existingApplication.application_id,
                    userId,
                    db
                );

            return {
                application: existingApplication,
                revision,
                resumed: true
            };
        }

        const application = await createApplication(
            userId,
            db
        );

        const revision = await createInitialRevision(
            {
                applicationId:
                    application.application_id,

                fullName:
                    user.full_name ?? null,

                contactEmail:
                    user.email,

                emailIdentityVersion:
                    user.email_identity_version
            },
            db
        );

        await createApplicationEvent(
            {
                applicationId:
                    application.application_id,

                revisionId:
                    revision.revision_id,

                actorUserId: userId,

                eventType: "application_created",

                nextStatus: "draft"
            },
            db
        );

        return {
            application,
            revision,
            resumed: false
        };
    });
}


// ============================================
// GET APPLICATION DETAILS
// ============================================

export async function getExpertApplication({
    applicationId,
    userId
}) {
    const application = await findOwnedApplication(
        applicationId,
        userId
    );

    if (!application) {
        throw new AppError("Application not found", 404);
    }

    const revision = await findLatestApplicationRevision(
        applicationId,
        userId
    );

    if (!revision) {
        throw new AppError(
            "Application revision not found",
            404
        );
    }

    const [qualifications, documents] =
        await Promise.all([
            listApplicationQualifications(
                revision.revision_id
            ),

            listApplicationDocumentsForOwner(
                revision.revision_id,
                userId
            )
        ]);

    return {
        application,
        revision,
        qualifications,
        documents
    };
}


// ============================================
// GET CURRENT APPLICATION
// ============================================

export async function getCurrentExpertApplication(
    userId
) {
    const application = await findActiveApplication(
        userId
    );

    if (!application) {
        return null;
    }

    return getExpertApplication({
        applicationId: application.application_id,
        userId
    });
}


// ============================================
// GET APPLICATION HISTORY
// ============================================

export async function getExpertApplicationHistory(
    userId
) {
    return listOwnedApplications(userId);
}


// ============================================
// SAVE PERSONAL INFORMATION
// ============================================

export async function saveApplicationPersonalInformation({
    applicationId,
    revisionId,
    userId,
    input
}) {
    const data = personalInformationSchema.parse(input);

    return withTransaction(async (db) => {
        await authorizeEditableApplication(
            { applicationId, revisionId, userId },
            db
        );

        const revision = await updatePersonalInformation(
            {
                applicationId,
                revisionId,
                userId,
                data
            },
            db
        );

        if (!revision) {
            throw new AppError(
                "Application update failed",
                409
            );
        }

        return revision;
    });
}


// ============================================
// SAVE PROFESSIONAL INFORMATION
// ============================================

export async function saveApplicationProfessionalInformation({
    applicationId,
    revisionId,
    userId,
    input
}) {
    const data =
        professionalInformationSchema.parse(input);

    return withTransaction(async (db) => {
        await authorizeEditableApplication(
            { applicationId, revisionId, userId },
            db
        );

        const revision =
            await updateProfessionalInformation(
                {
                    applicationId,
                    revisionId,
                    userId,
                    data
                },
                db
            );

        if (!revision) {
            throw new AppError(
                "Application update failed",
                409
            );
        }

        return revision;
    });
}


// ============================================
// ADD QUALIFICATION
// ============================================

export async function addExpertApplicationQualification({
    applicationId,
    revisionId,
    userId,
    input
}) {
    const data = qualificationInputSchema.parse(input);

    return withTransaction(async (db) => {
        await authorizeEditableApplication(
            { applicationId, revisionId, userId },
            db
        );

        const qualifications =
            await listApplicationQualifications(
                revisionId,
                db
            );

        if (qualifications.length >= MAX_QUALIFICATIONS) {
            throw new AppError(
                "Maximum qualification limit reached",
                400
            );
        }

        const qualification =
            await createApplicationQualification(
                { revisionId, data },
                db
            );

        await invalidateApplicationDeclaration(
            revisionId,
            db
        );

        return qualification;
    });
}


// ============================================
// EDIT QUALIFICATION
// ============================================

export async function editExpertApplicationQualification({
    applicationId,
    revisionId,
    qualificationId,
    userId,
    input
}) {
    const data = qualificationInputSchema.parse(input);

    return withTransaction(async (db) => {
        await authorizeEditableApplication(
            { applicationId, revisionId, userId },
            db
        );

        const qualification =
            await updateApplicationQualification(
                {
                    revisionId,
                    qualificationId,
                    data
                },
                db
            );

        if (!qualification) {
            throw new AppError(
                "Qualification not found",
                404
            );
        }

        await invalidateApplicationDeclaration(
            revisionId,
            db
        );

        return qualification;
    });
}


// ============================================
// REMOVE QUALIFICATION
// ============================================

export async function removeExpertApplicationQualification({
    applicationId,
    revisionId,
    qualificationId,
    userId
}) {
    return withTransaction(async (db) => {
        await authorizeEditableApplication(
            { applicationId, revisionId, userId },
            db
        );

        const hasDocuments =
            await qualificationHasDocuments(
                { revisionId, qualificationId },
                db
            );

        if (hasDocuments) {
            throw new AppError(
                "Remove supporting documents first",
                409
            );
        }

        const qualification =
            await deleteApplicationQualification(
                { revisionId, qualificationId },
                db
            );

        if (!qualification) {
            throw new AppError(
                "Qualification not found",
                404
            );
        }

        await invalidateApplicationDeclaration(
            revisionId,
            db
        );

        return {
            qualificationId,
            removed: true
        };
    });
}

// ============================================
// APPLICATION READINESS
// ============================================

async function evaluateDraftReadiness(
    { revision, userId },
    db
) {
    const qualifications =
        await listApplicationQualifications(
            revision.revision_id,
            db
        );

    const documents =
        await listApplicationDocumentsForOwner(
            revision.revision_id,
            userId,
            db
        );

    return evaluateApplicationReadiness({
        revision,
        qualifications,
        documents
    });
}


// ============================================
// CHECK SUBMISSION READINESS
// ============================================

export async function getApplicationReadiness({
    applicationId,
    revisionId,
    userId
}) {
    return withTransaction(async (db) => {
        const { revision } =
            await authorizeEditableApplication(
                {
                    applicationId,
                    revisionId,
                    userId,
                    synchronizeIdentity: false
                },
                db
            );

        return evaluateDraftReadiness(
            { revision, userId },
            db
        );
    });
}


// ============================================
// ACCEPT DECLARATION
// ============================================

export async function saveApplicationDeclaration({
    applicationId,
    revisionId,
    userId,
    input
}) {
    const data = declarationSchema.parse(input);

    if (
        data.declarationVersion !==
        APPLICATION_DECLARATION_VERSION
    ) {
        throw new AppError(
            "The declaration has changed. Review the latest version.",
            409
        );
    }

    return withTransaction(async (db) => {
        await authorizeEditableApplication(
            { applicationId, revisionId, userId },
            db
        );

        const revision =
            await acceptApplicationDeclaration(
                {
                    revisionId,
                    declarationVersion:
                        APPLICATION_DECLARATION_VERSION
                },
                db
            );

        if (!revision) {
            throw new AppError(
                "Unable to accept declaration",
                409
            );
        }

        return revision;
    });
}


// ============================================
// FINAL APPLICATION SUBMISSION
// ============================================

export async function submitExpertApplication({
    applicationId,
    userId,
    input
}) {
    const data = submitApplicationSchema.parse(input);

    return withTransaction(async (db) => {
        const { application, revision } =
            await authorizeEditableApplication(
                {
                    applicationId,
                    revisionId: data.revisionId,
                    userId
                },
                db
            );

        if (application.status !== "draft") {
            throw new AppError(
                "Use the correction submission process",
                409
            );
        }

        const readiness =
            await evaluateDraftReadiness(
                { revision, userId },
                db
            );

        if (!readiness.ready) {
            throw new AppError(
                "Complete all application requirements before submitting",
                409
            );
        }

        const submittedRevision =
            await markApplicationRevisionSubmitted(
                revision.revision_id,
                db
            );

        if (!submittedRevision) {
            throw new AppError(
                "Unable to submit application revision",
                409
            );
        }

        const submittedApplication =
            await markApplicationSubmitted(
                applicationId,
                db
            );

        if (!submittedApplication) {
            throw new AppError(
                "Unable to submit application",
                409
            );
        }

        await createApplicationEvent(
            {
                applicationId,
                revisionId: revision.revision_id,
                actorUserId: userId,
                eventType: "application_submitted",
                previousStatus: application.status,
                nextStatus: "submitted"
            },
            db
        );

        return {
            application: submittedApplication,
            revision: submittedRevision
        };
    });
}


// ============================================
// WITHDRAW APPLICATION
// ============================================

export async function withdrawExpertApplication({
    applicationId,
    userId,
    input
}) {
    const data = withdrawApplicationSchema.parse(input);

    return withTransaction(async (db) => {
        const application =
            await lockOwnedApplication(
                applicationId,
                userId,
                db
            );

        if (!application) {
            throw new AppError(
                "Application not found",
                404
            );
        }

        const user = await lockApplicantIdentity(
            userId,
            db
        );

        if (!user || user.account_status !== "active") {
            throw new AppError(
                "An active account is required",
                403
            );
        }

        const revision =
            await findLatestApplicationRevision(
                applicationId,
                userId,
                db
            );

        const withdrawnApplication =
            await markApplicationWithdrawn(
                applicationId,
                db
            );

        if (!withdrawnApplication) {
            throw new AppError(
                "Application cannot be withdrawn in its current state",
                409
            );
        }

        // ========================================
        // NEW: CANCEL UNRESOLVED INFORMATION REQUESTS
        // ========================================

        const cancelledRequests =
            await cancelApplicationInformationRequests(
                applicationId,
                db
            );

        for (const request of cancelledRequests) {
            await createApplicationEvent(
                {
                    applicationId,

                    revisionId:
                        revision?.revision_id ?? null,

                    actorUserId: userId,

                    eventType:
                        "information_cancelled",

                    metadata: {
                        requestId: request.request_id
                    }
                },
                db
            );
        }

        // ========================================
        // EXISTING WITHDRAWAL AUDIT EVENT
        // ========================================

        await createApplicationEvent(
            {
                applicationId,
                revisionId:
                    revision?.revision_id ?? null,

                actorUserId: userId,

                eventType: "application_withdrawn",

                previousStatus: application.status,

                nextStatus: "withdrawn",

                metadata: {
                    reason: data.reason ?? null
                }
            },
            db
        );

        return withdrawnApplication;
    });
}

// ============================================
// START OR RESUME CORRECTION
// ============================================

export async function startApplicationCorrection({
    applicationId,
    userId
}) {
    return withTransaction(async (db) => {
        const application =
            await lockOwnedApplication(
                applicationId,
                userId,
                db
            );

        if (!application) {
            throw new AppError(
                "Application not found",
                404
            );
        }

        if (
            application.status !==
            "information_requested"
        ) {
            throw new AppError(
                "Corrections are not currently permitted",
                409
            );
        }

        const user = await lockApplicantIdentity(
            userId,
            db
        );

        assertEligibleApplicant(user);

        if (await findExpertByUserId(userId, db)) {
            throw new AppError(
                "An expert account already exists",
                409
            );
        }

        const latestRevision =
            await findLatestApplicationRevision(
                applicationId,
                userId,
                db
            );

        if (!latestRevision) {
            throw new AppError(
                "Application revision not found",
                409
            );
        }

        const requests =
            await listOpenInformationRequests(
                applicationId,
                db
            );

        if (!requests.length) {
            throw new AppError(
                "No open information requests",
                409
            );
        }

        if (!latestRevision.submitted_at) {
            return {
                application,
                revision: latestRevision,
                requests,
                resumed: true
            };
        }

        const revision =
            await createCorrectionRevision(
                {
                    applicationId,

                    sourceRevisionId:
                        latestRevision.revision_id,

                    email: user.email,

                    emailIdentityVersion:
                        user.email_identity_version
                },
                db
            );

        if (!revision) {
            throw new AppError(
                "Unable to create correction revision",
                409
            );
        }

        const qualificationMap =
            await copyRevisionQualifications(
                {
                    sourceRevisionId:
                        latestRevision.revision_id,

                    targetRevisionId:
                        revision.revision_id
                },
                db
            );

        const copiedDocuments =
            await copyRevisionDocuments(
                {
                    sourceRevisionId:
                        latestRevision.revision_id,

                    targetRevisionId:
                        revision.revision_id,

                    qualificationMap
                },
                db
            );

        return {
            application,
            revision,
            requests,
            copiedQualifications:
                qualificationMap.size,
            copiedDocuments,
            resumed: false
        };
    });
}


// ============================================
// RESUBMIT CORRECTED APPLICATION
// ============================================

export async function resubmitExpertApplication({
    applicationId,
    userId,
    input
}) {
    const data =
        resubmitApplicationSchema.parse(input);

    return withTransaction(async (db) => {
        const { application, revision } =
            await authorizeEditableApplication(
                {
                    applicationId,
                    revisionId: data.revisionId,
                    userId
                },
                db
            );

        if (
            application.status !==
            "information_requested"
        ) {
            throw new AppError(
                "Application is not awaiting corrections",
                409
            );
        }

        const requests =
            await listOpenInformationRequests(
                applicationId,
                db
            );

        if (!requests.length) {
            throw new AppError(
                "No open information requests",
                409
            );
        }

        const readiness =
            await evaluateDraftReadiness(
                { revision, userId },
                db
            );

        if (!readiness.ready) {
            throw new AppError(
                "Complete all correction requirements",
                409
            );
        }

        const submittedRevision =
            await markApplicationRevisionSubmitted(
                revision.revision_id,
                db
            );

        if (!submittedRevision) {
            throw new AppError(
                "Unable to submit correction revision",
                409
            );
        }

        const responses =
            await respondToInformationRequests(
                {
                    applicationId,

                    responseRevisionId:
                        revision.revision_id,

                    response: data.response
                },
                db
            );

        if (responses.length !== requests.length) {
            throw new AppError(
                "Information request state changed",
                409
            );
        }

        const submittedApplication =
            await markApplicationResubmitted(
                applicationId,
                db
            );

        if (!submittedApplication) {
            throw new AppError(
                "Unable to resubmit application",
                409
            );
        }

        for (const request of responses) {
            await createApplicationEvent(
                {
                    applicationId,
                    revisionId: revision.revision_id,
                    actorUserId: userId,
                    eventType: "information_responded",
                    metadata: {
                        requestId: request.request_id
                    }
                },
                db
            );
        }

        await createApplicationEvent(
            {
                applicationId,

                revisionId:
                    revision.revision_id,

                actorUserId: userId,

                eventType:
                    "application_resubmitted",

                previousStatus:
                    "information_requested",

                nextStatus:
                    "submitted",

                metadata: {
                    respondedRequests:
                        responses.length
                }
            },
            db
        );

        return {
            application: submittedApplication,
            revision: submittedRevision,
            respondedRequests: responses.length
        };
    });
}