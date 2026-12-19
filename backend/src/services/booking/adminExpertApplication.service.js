import pool from "../../config/database.js";

import AppError from "../../utils/AppError.js";

import * as model from
    "../../models/booking/adminExpertApplication.model.js";

import {
    adminApplicationListQuerySchema
} from "../../validators/booking/adminExpertApplication.validator.js";

import {
    generateApplicationRevisionHash
} from "../../utils/booking/applicationRevisionHash.js";

import {
    evaluateMajorityVoting
} from "../../utils/booking/majorityVoting.js";

import {
    lockApplicantIdentity
} from "../../models/booking/expertApplication.model.js";


// ============================================
// TRANSACTION HELPER
// ============================================

async function withTransaction(operation) {
    const db = await pool.connect();

    try {
        await db.query("BEGIN");

        const result = await operation(db);

        await db.query("COMMIT");

        return result;

    } catch (error) {
        await db.query("ROLLBACK").catch(() => {});

        throw error;

    } finally {
        db.release();
    }
}


// ============================================
// ADMIN AUTHORIZATION
// ============================================

export async function assertEligibleReviewAdmin(
    adminId,
    db = pool
) {
    const admin = await model.findEligibleAdmin(
        adminId,
        db
    );

    if (!admin) {
        throw new AppError(
            "Administrator is not eligible to review applications",
            403
        );
    }

    return admin;
}


async function requireVisibleApplication(
    applicationId,
    adminId,
    db = pool
) {
    await assertEligibleReviewAdmin(adminId, db);

    const application =
        await model.findAdminApplication(
            applicationId,
            db
        );

    if (!application) {
        throw new AppError(
            "Application not found",
            404
        );
    }

    if (application.user_id === adminId) {
        throw new AppError(
            "Administrators cannot review their own applications",
            403
        );
    }

    return application;
}


// ============================================
// REVISION EVIDENCE
// ============================================

async function loadRevisionEvidence(
    revision,
    db = pool
) {
    const qualifications =
        await model.listAdminRevisionQualifications(
            revision.revision_id,
            db
        );

    const documents =
        await model.listAdminRevisionDocuments(
            revision.revision_id,
            db
        );

    return {
        revision,
        qualifications,
        documents
    };
}


function publicRevisionEvidence(evidence) {
    return {
        revision: evidence.revision,

        qualifications: evidence.qualifications,

        documents: evidence.documents.map(
            ({
                sha256_checksum,
                ...document
            }) => document
        )
    };
}


// ============================================
// DASHBOARD
// ============================================

export async function getAdminApplicationStatistics(
    adminId
) {
    await assertEligibleReviewAdmin(adminId);

    return model.getApplicationStatistics();
}


export async function getAdminApplications({
    adminId,
    filters
}) {
    await assertEligibleReviewAdmin(adminId);

    const input =
        adminApplicationListQuerySchema.parse(filters);

    return model.listAdminApplications(input);
}


// ============================================
// APPLICATION DETAILS
// ============================================

export async function getAdminApplicationDetails({
    applicationId,
    adminId
}) {
    const application =
        await requireVisibleApplication(
            applicationId,
            adminId
        );

    const revision =
        await model.findLatestSubmittedRevision(
            applicationId
        );

    if (!revision) {
        throw new AppError(
            "Submitted revision not found",
            404
        );
    }

    const evidence =
        await loadRevisionEvidence(revision);

    const [
        reviews,
        informationRequests,
        votingRounds
    ] = await Promise.all([
        model.listAdminApplicationReviews(
            applicationId
        ),

        model.listAdminInformationRequests(
            applicationId
        ),

        model.listApplicationVotingRounds(
            applicationId
        )
    ]);
const { rows: workflows } = await pool.query(`
    SELECT
        status,
        confirmed_at,
        scheduled_at,
        completed_at,
        confirmation_email_status,
        invitation_email_status,
        attempt_count,
        failure_code
    FROM public.booking_expert_onboarding_workflows
    WHERE application_id = $1::uuid
`, [applicationId]);
    return {
    application,

    ...publicRevisionEvidence(evidence),

    reviews,
    informationRequests,
    votingRounds,

    onboardingWorkflow: workflows[0] || null
};
}


// ============================================
// REVISION HISTORY
// ============================================

export async function getAdminApplicationRevisions({
    applicationId,
    adminId
}) {
    await requireVisibleApplication(
        applicationId,
        adminId
    );

    return model.listSubmittedRevisions(
        applicationId
    );
}


export async function getAdminApplicationRevision({
    applicationId,
    revisionId,
    adminId
}) {
    await requireVisibleApplication(
        applicationId,
        adminId
    );

    const revision =
        await model.findSubmittedRevision({
            applicationId,
            revisionId
        });

    if (!revision) {
        throw new AppError(
            "Submitted revision not found",
            404
        );
    }

    const evidence =
        await loadRevisionEvidence(revision);

    return publicRevisionEvidence(evidence);
}


// ============================================
// APPLICATION TIMELINE
// ============================================

export async function getAdminApplicationEvents({
    applicationId,
    adminId
}) {
    await requireVisibleApplication(
        applicationId,
        adminId
    );

    return model.listAdminApplicationEvents(
        applicationId
    );
}


// ============================================
// VOTING PROGRESS
// ============================================

export async function getAdminApplicationVoting({
    applicationId,
    adminId
}) {
    await requireVisibleApplication(
        applicationId,
        adminId
    );

    const rounds =
        await model.listApplicationVotingRounds(
            applicationId
        );

    const result = [];

    for (const round of rounds) {
        const [votes, voters] = await Promise.all([
            model.listApplicationRoundVotes(
                round.round_id
            ),

            model.listApplicationRoundVoters(
                round.round_id
            )
        ]);

        const progress = evaluateMajorityVoting({
            eligibleVoters:
                round.admin_count_snapshot,

            approvals:
                round.approvals,

            rejections:
                round.rejections,

            informationRequests:
                round.information_requests
        });

        result.push({
            ...round,

            progress,

            voters,

            votes,

            currentAdminVote:
                votes.find(
                    vote => vote.admin_id === adminId
                ) ?? null,

            canVote:
                round.status === "pending" &&
                voters.some(
                    voter => voter.admin_id === adminId
                ) &&
                !votes.some(
                    vote => vote.admin_id === adminId
                )
        });
    }

    return result;
}


// ============================================
// START OR RESUME REVIEW
// ============================================

export async function startAdminApplicationReview({
    applicationId,
    adminId,
    adminSessionId = null
}) {
    return withTransaction(async db => {

        await assertEligibleReviewAdmin(
            adminId,
            db
        );

        // Lock order:
        // Application -> Applicant -> Voting round

        const application =
            await model.lockAdminApplication(
                applicationId,
                db
            );

        if (!application) {
            throw new AppError(
                "Application not found",
                404
            );
        }

        if (application.user_id === adminId) {
            throw new AppError(
                "Self-review is not permitted",
                403
            );
        }

        if (
            !["submitted", "under_review"].includes(
                application.status
            )
        ) {
            throw new AppError(
                "Application is not available for review",
                409
            );
        }

        const applicant =
            await lockApplicantIdentity(
                application.user_id,
                db
            );

        if (
            !applicant ||
            !["user", "admin"].includes(applicant.role) ||
            applicant.account_status !== "active" ||
            !applicant.email_verified
        ) {
            throw new AppError(
                "Applicant is no longer eligible",
                409
            );
        }

        const revision =
            await model.findLatestSubmittedRevision(
                applicationId,
                db
            );

        if (!revision) {
            throw new AppError(
                "Submitted revision not found",
                409
            );
        }

        if (
            revision.contact_email !== applicant.email ||
            String(revision.email_identity_version) !==
                String(applicant.email_identity_version)
        ) {
            throw new AppError(
                "Applicant email identity has changed",
                409
            );
        }

        const existingRound =
            await model.findPendingVotingRound(
                applicationId,
                db
            );

        if (existingRound) {
            if (
                existingRound.revision_id !==
                revision.revision_id
            ) {
                throw new AppError(
                    "Existing voting round references an outdated revision",
                    409
                );
            }

            return {
                application,
                round: existingRound,
                resumed: true
            };
        }

        const evidence =
            await loadRevisionEvidence(
                revision,
                db
            );

        if (
            evidence.documents.length === 0 ||
            evidence.documents.some(
                document =>
                   !["pending", "clean"].includes(document.scan_status)
            )
        ) {
            throw new AppError(
                "Application documents are not ready for review",
                409
            );
        }

        const revisionHash =
            generateApplicationRevisionHash(evidence);

        const eligibleVoters =
            await model.listEligibleApplicationVoters(
                application.user_id,
                db
            );

        if (
            !eligibleVoters.some(
                voter => voter.user_id === adminId
            )
        ) {
            throw new AppError(
                "Administrator is not eligible for this review",
                403
            );
        }

        const adminIds = eligibleVoters.map(
            voter => voter.user_id
        );

        const round =
            await model.createApplicationVotingRound(
                {
                    applicationId,

                    revisionId:
                        revision.revision_id,

                    adminId,

                    adminCount:
                        adminIds.length,

                    revisionHash
                },
                db
            );

        const insertedVoters =
            await model.insertApplicationVoterSnapshot(
                {
                    roundId: round.round_id,
                    adminIds
                },
                db
            );

        if (insertedVoters !== adminIds.length) {
            throw new AppError(
                "Unable to initialize voter snapshot",
                500
            );
        }

        let updatedApplication = application;

        if (application.status === "submitted") {
            updatedApplication =
                await model.markApplicationUnderReview(
                    applicationId,
                    db
                );

            if (!updatedApplication) {
                throw new AppError(
                    "Unable to start application review",
                    409
                );
            }
        }

        await model.createAdminApplicationEvent(
            {
                applicationId,

                revisionId:
                    revision.revision_id,

                adminId,

                eventType:
                    "review_started",

                previousStatus:
                    application.status,

                nextStatus:
                    "under_review",

                metadata: {
                    roundId:
                        round.round_id,

                    roundNumber:
                        round.round_number,

                    eligibleVoters:
                        adminIds.length,

                    requiredApprovals:
                        round.required_approvals
                }
            },
            db
        );

        await model.createAdminApplicationAuditLog(
            {
                adminId,

                action:
                    "expert_application_review_started",

                targetId:
                    applicationId,

                oldValue: {
                    status: application.status
                },

                newValue: {
                    status: "under_review"
                },

                metadata: {
                    roundId:
                        round.round_id,

                    revisionId:
                        revision.revision_id,

                    adminSessionId,

                    revisionHash
                }
            },
            db
        );

        return {
            application: updatedApplication,
            round,
            resumed: false
        };
    });
}