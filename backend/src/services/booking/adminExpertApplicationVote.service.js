import pool from "../../config/database.js";

import AppError from "../../utils/AppError.js";

import * as applicationModel from
    "../../models/booking/adminExpertApplication.model.js";

import * as voteModel from
    "../../models/booking/adminExpertApplicationVote.model.js";

import {
    lockApplicantIdentity
} from "../../models/booking/expertApplication.model.js";
import {
    prepareMajorityApprovedConfirmation
} from "./onboarding.service.js";

import {
    deliverExpertConfirmation
} from "./expertOnboardingWorkflow.service.js";
import {
    applicationVoteSchema,
    applicationVotingParamsSchema
} from "../../validators/booking/adminExpertApplicationVote.validator.js";

import {
    generateApplicationRevisionHash
} from "../../utils/booking/applicationRevisionHash.js";

import {
    assertEligibleReviewAdmin
} from "./adminExpertApplication.service.js";

import {
    evaluateApplicationReadiness
} from "../../utils/booking/expertApplicationReadiness.js";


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
// MAJORITY DECISION HELPERS
// ============================================

const DECISION_MAP = Object.freeze({
    approved: "approve",
    rejected: "reject",
    information_requested: "information_requested"
});


const EVENT_MAP = Object.freeze({
    approved: "application_approved",
    rejected: "application_rejected",
    information_requested: "information_requested"
});


function aggregateVerification(votes) {
    return {
        identityVerified:
            votes.every(
                vote => vote.identity_verified
            ),

        qualificationsVerified:
            votes.every(
                vote => vote.qualifications_verified
            ),

        credentialsVerified:
            votes.every(
                vote => vote.credentials_verified
            ),

        experienceVerified:
            votes.every(
                vote => vote.experience_verified
            )
    };
}


function aggregateApplicantFeedback(votes) {
    const feedback = votes
        .map(vote => vote.applicant_feedback?.trim())
        .filter(Boolean);

    const uniqueFeedback = [...new Set(feedback)];

    return uniqueFeedback.length
        ? uniqueFeedback.join("\n\n")
        : null;
}


// ============================================
// REVISION VALIDATION
// ============================================

async function verifyVotingRevision({
    application,
    applicant,
    round,
    submittedHash
}, db) {

    const revision =
        await applicationModel.findLatestSubmittedRevision(
            application.application_id,
            db
        );

    if (
        !revision ||
        revision.revision_id !== round.revision_id
    ) {
        throw new AppError(
            "Voting round references an outdated revision",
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

    const qualifications =
        await applicationModel.listAdminRevisionQualifications(
            revision.revision_id,
            db
        );

    const documents =
        await applicationModel.listAdminRevisionDocuments(
            revision.revision_id,
            db
        );

    const currentHash =
        generateApplicationRevisionHash({
            revision,
            qualifications,
            documents
        });

    if (
        currentHash !== round.revision_hash ||
        submittedHash !== round.revision_hash
    ) {
        throw new AppError(
            "Application revision integrity check failed",
            409
        );
    }

    if (
        documents.length === 0 ||
        documents.some(
            document => !["pending", "clean"].includes(document.scan_status)
        )
    ) {
        throw new AppError(
            "Application documents are unavailable for review",
            409
        );
    }

    return {
        revision,
        qualifications,
        documents
    };
}


// ============================================
// FINALIZE MAJORITY DECISION
// ============================================

async function executeMajorityDecision({
    application,
    round,
    adminId,
    adminSessionId,
    outcome,
    evidence
}, db) {

    const voteDecision = DECISION_MAP[outcome];

    if (!voteDecision) {
        throw new AppError(
            "Invalid final voting decision",
            500
        );
    }

    const majorityVotes =
        await voteModel.listMajorityVotes({
            roundId: round.round_id,
            decision: voteDecision
        }, db);

    if (
        majorityVotes.length <
        round.required_approvals
    ) {
        throw new AppError(
            "Required majority has not been reached",
            409
        );
    }

    if (outcome === "approved") {

        const readiness =
            evaluateApplicationReadiness(evidence);

        if (!readiness.ready) {
            throw new AppError(
                "Application no longer satisfies approval requirements",
                409
            );
        }
    }

    const verification =
        aggregateVerification(majorityVotes);

    const applicantFeedback =
        aggregateApplicantFeedback(majorityVotes);

    const review =
        await voteModel.createFinalApplicationReview({
            applicationId:
                application.application_id,

            revisionId:
                round.revision_id,

            reviewerId: adminId,

            decision: outcome,

            verification,

            verificationDetails: {
                votingRoundId: round.round_id,

                revisionHash: round.revision_hash,

                majorityVotes: majorityVotes.length,

                requiredApprovals:
                    round.required_approvals,

                eligibleVoters:
                    round.admin_count_snapshot,

                supportingVoteIds:
                    majorityVotes.map(
                        vote => vote.vote_id
                    )
            },

            applicantFeedback
        }, db);

    const resolvedRequests =
        await voteModel.resolvePreviousInformationRequests(
            application.application_id,
            db
        );

    for (const request of resolvedRequests) {

        await applicationModel.createAdminApplicationEvent({
            applicationId:
                application.application_id,

            revisionId:
                round.revision_id,

            adminId,

            eventType:
                "information_resolved",

            metadata: {
                requestId: request.request_id,
                reviewId: review.review_id
            }
        }, db);
    }

    let informationRequest = null;

    if (outcome === "information_requested") {

        informationRequest =
            await voteModel.createApplicationInformationRequest({
                applicationId:
                    application.application_id,

                revisionId:
                    round.revision_id,

                reviewId:
                    review.review_id,

                message:
                    applicantFeedback
            }, db);
    }

    const finalizedRound =
        await voteModel.finalizeApplicationVotingRound({
            roundId: round.round_id,
            status: outcome,
            reviewId: review.review_id
        }, db);

    if (!finalizedRound) {
        throw new AppError(
            "Voting round could not be finalized",
            409
        );
    }

    const updatedApplication =
        await voteModel.applyFinalApplicationDecision({
            applicationId:
                application.application_id,

            decision: outcome
        }, db);

    if (!updatedApplication) {
        throw new AppError(
            "Application decision could not be applied",
            409
        );
    }

    await applicationModel.createAdminApplicationEvent({
        applicationId:
            application.application_id,

        revisionId:
            round.revision_id,

        adminId,

        eventType:
            EVENT_MAP[outcome],

        previousStatus:
            "under_review",

        nextStatus:
            outcome,

        metadata: {
            roundId: round.round_id,
            reviewId: review.review_id,

            informationRequestId:
                informationRequest?.request_id ?? null,

            majorityVotes:
                majorityVotes.length
        }
    }, db);

let provisioning = null;

if (outcome === "approved") {

    provisioning =
        await prepareMajorityApprovedConfirmation({
            applicationId: application.application_id,
            adminUserId: adminId,
            adminSessionId
        }, db);
}

const finalApplication = provisioning
    ? await applicationModel.lockAdminApplication(
        application.application_id,
        db
    )
    : updatedApplication;

if (!finalApplication) {
    throw new AppError(
        "Unable to retrieve finalized application",
        500
    );
}

return {
    application: finalApplication,
    round: finalizedRound,
    review,
    informationRequest,
    provisioning
};
}


// ============================================
// SUBMIT ADMINISTRATOR VOTE
// ============================================

export async function submitAdminApplicationVote({
    applicationId,
    roundId,
    adminId,
    adminSessionId,
    input
}) {

    applicationVotingParamsSchema.parse({
        applicationId,
        roundId
    });

    const data =
        applicationVoteSchema.parse(input);

    if (!adminSessionId) {
        throw new AppError(
            "Verified administrator session required",
            403
        );
    }

    const result = await withTransaction(async db => {

        await assertEligibleReviewAdmin(
            adminId,
            db
        );

        // Lock order:
        // Application -> Applicant -> Round

        const application =
            await applicationModel.lockAdminApplication(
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
                "Self-review is prohibited",
                403
            );
        }

        if (application.status !== "under_review") {
            throw new AppError(
                "Application is not under review",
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

        const round =
            await voteModel.lockVotingRound({
                applicationId,
                roundId
            }, db);

        if (!round) {
            throw new AppError(
                "Voting round not found",
                404
            );
        }

        if (round.status !== "pending") {
            throw new AppError(
                "Voting round is closed",
                409
            );
        }

        const voter =
            await voteModel.findEligibleVoter({
                roundId,
                adminId
            }, db);

        if (!voter) {
            throw new AppError(
                "Administrator is not eligible for this voting round",
                403
            );
        }

        const session =
            await voteModel.validateVotingAdminSession({
                adminId,
                adminSessionId
            }, db);

        if (!session) {
            throw new AppError(
                "Administrator session is no longer valid",
                401
            );
        }

        const existingVote =
            await voteModel.findExistingApplicationVote({
                roundId,
                adminId
            }, db);

        if (existingVote) {
            throw new AppError(
                "You have already voted in this round",
                409
            );
        }

        const previousOutcome =
            await voteModel.getPersistedVotingOutcome(
                roundId,
                db
            );

        if (previousOutcome !== "pending") {
            throw new AppError(
                "Voting round already has a final outcome",
                409
            );
        }

        const evidence =
            await verifyVotingRevision({
                application,
                applicant,
                round,
                submittedHash: data.revisionHash
            }, db);

        if (data.decision === "approve") {

            const readiness =
                evaluateApplicationReadiness(evidence);

            if (!readiness.ready) {
                throw new AppError(
                    "Application does not satisfy approval requirements",
                    409
                );
            }
        }

        const vote =
            await voteModel.insertApplicationVote({
                roundId,
                adminId,
                adminSessionId,
                revisionHash: round.revision_hash,
                input: data
            }, db);

        const outcome =
            await voteModel.getPersistedVotingOutcome(
                roundId,
                db
            );

        const counts =
            await voteModel.getApplicationVoteCounts(
                roundId,
                db
            );

        await applicationModel.createAdminApplicationAuditLog({
            adminId,

            action:
                "expert_application_vote_submitted",

            targetId:
                applicationId,

            metadata: {
                roundId,
                voteId: vote.vote_id,
                adminSessionId,
                decision: data.decision,
                revisionHash: round.revision_hash
            }
        }, db);

        let finalization = null;

        if (outcome === "inconclusive") {

            const finalizedRound =
                await voteModel.finalizeApplicationVotingRound({
                    roundId,
                    status: "inconclusive"
                }, db);

            if (!finalizedRound) {
                throw new AppError(
                    "Unable to finalize voting round",
                    409
                );
            }

            finalization = {
                round: finalizedRound,
                application,
                review: null
            };

        } else if (outcome !== "pending") {
finalization =
    await executeMajorityDecision({
        application,
        round,
        adminId,
        adminSessionId,
        outcome,
        evidence
    }, db);
        }

        if (finalization) {

            await applicationModel.createAdminApplicationAuditLog({
                adminId,

                action:
                    "expert_application_voting_finalized",

                targetId:
                    applicationId,

                oldValue: {
                    status: "under_review"
                },

                newValue: {
                    status:
                        finalization.application.status,

                    votingOutcome:
                        outcome
                },

                metadata: {
                    roundId,

                    reviewId:
                        finalization.review?.review_id ?? null,

                    ...counts,

                    requiredApprovals:
                        round.required_approvals
                }
            }, db);
        }

        return {
            vote,

            voting: {
                ...counts,

                eligibleVoters:
                    round.admin_count_snapshot,

                requiredApprovals:
                    round.required_approvals,

                remainingVotes:
                    round.admin_count_snapshot -
                    counts.total_votes,

                outcome
            },

        finalized:
            finalization !== null,

        finalization
    };
});

// The transaction has successfully committed.
if (result.finalization?.provisioning) {

    const {
        provisioning,
        ...safeFinalization
    } = result.finalization;

    const delivery =
        await deliverExpertConfirmation(
            provisioning
        );

    return {
        ...result,

        finalization: {
            ...safeFinalization,

            provisioning: {
                completed: true,

                expertId:
                    provisioning.expert.expert_id,

                onboardingStatus:
                    provisioning.expert.onboarding_status,

                profileId:
                    provisioning.profile.profileId,

                profilePublicationRequired: true,

                workflowId:
                    delivery.workflowId,

                workflowStatus:
                    delivery.status,

                confirmationRequired: true,

                confirmationExpiresAt:
                    delivery.confirmationExpiresAt,

                emailSent:
                    delivery.emailSent,

                emailDeliveryStatus:
                    delivery.emailDeliveryStatus,

                emailTrackingPersisted:
                    delivery.emailTrackingPersisted,

                emailRecoveryRequired:
                    delivery.emailRecoveryRequired,

                recoveryAction:
                    delivery.emailRecoveryRequired
                        ? "resend_confirmation"
                        : null
            }
        }
    };
}

return result;
}