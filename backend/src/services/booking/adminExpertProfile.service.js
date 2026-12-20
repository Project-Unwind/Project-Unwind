import pool from "../../config/database.js";

import AppError from "../../utils/AppError.js";

import { createHash } from "node:crypto";

import * as model
    from "../../models/booking/adminExpertProfile.model.js";

import {
    validateVotingAdminSession
} from "../../models/booking/adminExpertApplicationVote.model.js";

import {
    assertEligibleReviewAdmin
} from "./adminExpertApplication.service.js";

import {
    assertExpertProvisioningAuthorization
} from "./expertProvisioning.service.js";

import {
    evaluateExpertProfileReadiness
} from "./expertProfile.service.js";

import {
    evaluateMajorityVoting
} from "../../utils/booking/majorityVoting.js";

import {
    profileVoteSchema,
    profileVotingParamsSchema
} from "../../validators/booking/adminExpertProfile.validator.js";

import {
    retrieveExpertDocument
} from "./expertDocument.service.js";


// ============================================
// TRANSACTION MANAGEMENT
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

        if (error instanceof AppError) {
            throw error;
        }

        if (
            ["23505", "23514", "55000", "23503"]
                .includes(error.code)
        ) {

            throw new AppError(
                "Profile review conflicts with its current state",
                409
            );

        }

        if (error.code === "42501") {

            throw new AppError(
                "Profile operation is not authorized",
                403
            );

        }

        if (
            ["40001", "40P01", "55P03"]
                .includes(error.code)
        ) {

            throw new AppError(
                "Profile review is temporarily busy",
                503
            );

        }

        throw error;

    } finally {

        db.release();

    }

}


// ============================================
// ADMIN AUTHORIZATION
// ============================================

async function authorizeAdmin(context, db) {

    await assertEligibleReviewAdmin(
        context.adminId,
        db
    );

    const session =
        await validateVotingAdminSession({

            adminId:
                context.adminId,

            adminSessionId:
                context.adminSessionId

        }, db);

    if (!session) {

        throw new AppError(
            "Verified administrator session required",
            401
        );

    }

}


// ============================================
// EXPERT ELIGIBILITY
// ============================================

async function assertReviewableProfile(
    profile,
    adminId,
    db
) {

    if (!profile) {

        throw new AppError(
            "Professional profile not found",
            404
        );

    }

    if (profile.user_id === adminId) {

        throw new AppError(
            "Self-review is prohibited",
            403
        );

    }

    if (

        profile.onboarding_status !== "active" ||

        profile.account_status !== "active" ||

        profile.email_verified !== true ||

        profile.user_role !== "user" ||

        !profile.verified_email_version ||

        String(profile.verified_email_version) !==
        String(profile.email_identity_version) ||

        !["unpublished", "published"].includes(
            profile.publication_status
        )

    ) {

        throw new AppError(
            "Expert is no longer eligible for professional profile review",
            409
        );

    }

    await assertExpertProvisioningAuthorization(
        profile.expert_id,
        db
    );

}


// ============================================
// CANONICAL REVISION HASH
// ============================================

function canonicalize(value) {

    if (value instanceof Date) {
        return value.toISOString();
    }

    if (Array.isArray(value)) {

        return value.map(canonicalize);

    }

    if (value && typeof value === "object") {

        return Object.fromEntries(

            Object.keys(value)

                .sort()

                .map(key => [

                    key,

                    canonicalize(value[key])

                ])

        );

    }

    return value;

}


export function generateProfileRevisionHash({

    revision,

    qualifications,

    credentials,

    documents

}) {

    const payload = canonicalize({

        revision,

        qualifications: [...qualifications].sort(
            (a, b) =>
                a.qualification_id.localeCompare(
                    b.qualification_id
                )
        ),

        credentials: [...credentials].sort(
            (a, b) =>
                a.credential_id.localeCompare(
                    b.credential_id
                )
        ),

        documents: [...documents].sort(
            (a, b) =>
                a.document_id.localeCompare(
                    b.document_id
                )
        )

    });

    return createHash("sha256")

        .update(JSON.stringify(payload))

        .digest("hex");

}


// ============================================
// LOAD REVIEW EVIDENCE
// ============================================

async function loadReviewEvidence(
    profileId,
    revisionId,
    db
) {

    const revision =
        await model.findAdminProfileRevision({

            profileId,

            revisionId

        }, db);

    if (!revision?.submitted_at) {

        throw new AppError(
            "Submitted professional profile revision required",
            409
        );

    }

    const evidence =
        await model.getAdminProfileEvidence(
            revisionId,
            db
        );

    const revisionHash =
        generateProfileRevisionHash({

            revision,

            ...evidence

        });

    const readiness =
        evaluateExpertProfileReadiness({

            revision,

            evidence,

            summary: evidence.summary

        });

    return {

        revision,

        ...evidence,

        revisionHash,

        readiness

    };

}


// ============================================
// SAFE DOCUMENT METADATA
// ============================================

function sanitizeDocumentMetadata(document) {

    return {

        document_id:
            document.document_id,

        revision_id:
            document.revision_id,

        qualification_id:
            document.qualification_id,

        credential_id:
            document.credential_id,

        document_type:
            document.document_type,

        original_filename:
            document.original_filename,

        mime_type:
            document.mime_type,

        file_size_bytes:
            document.file_size_bytes,

        scan_status:
            document.scan_status,

        scanned_at:
            document.scanned_at,

        created_at:
            document.created_at

    };

}


// ============================================
// ADMIN DASHBOARD
// ============================================

export async function getAdminExpertProfileStatistics(
    context
) {

    return withTransaction(async db => {

        await authorizeAdmin(context, db);

        return model.getAdminProfileStatistics(db);

    });

}


export async function listAdminExpertProfiles(
    context
) {

    return withTransaction(async db => {

        await authorizeAdmin(context, db);

        return model.listAdminExpertProfiles(
            context.query,
            db
        );

    });

}


// ============================================
// ADMIN PROFILE DETAILS
// ============================================

export async function getAdminExpertProfile(
    context
) {

    return withTransaction(async db => {

        await authorizeAdmin(context, db);

        const profile =
            await model.findAdminProfile(
                context.profileId,
                db
            );

        if (!profile) {

            throw new AppError(
                "Professional profile not found",
                404
            );

        }

        const revisions =
            await model.listAdminProfileRevisions(
                context.profileId,
                db
            );

        const reviews =
            await model.listAdminProfileReviews(
                context.profileId,
                db
            );

        const votingRounds =
            await model.listProfileVotingRounds(
                context.profileId,
                db
            );

        return {

            profile,

            revisions,

            reviews,

            votingRounds

        };

    });

}


// ============================================
// SUBMITTED REVISION DETAILS
// ============================================

export async function getAdminExpertProfileRevision(
    context
) {

    return withTransaction(async db => {

        await authorizeAdmin(context, db);

        const evidence =
            await loadReviewEvidence(

                context.profileId,

                context.revisionId,

                db

            );

        return {

            ...evidence,

            documents:
                evidence.documents.map(
                    sanitizeDocumentMetadata
                )

        };

    });

}


// ============================================
// OPEN ADMINISTRATOR VOTING ROUND
// ============================================

export async function startAdminProfileReview(
    context
) {

    if (context.confirmation !== true) {

        throw new AppError(
            "Review confirmation required",
            400
        );

    }

    return withTransaction(async db => {

        await authorizeAdmin(context, db);

        const profile =
            await model.lockAdminProfile(
                context.profileId,
                db
            );

        await assertReviewableProfile(
            profile,
            context.adminId,
            db
        );

        const revision =
            await model.findLatestAdminProfileRevision(
                context.profileId,
                db
            );

        if (

            !revision?.submitted_at ||

            revision.revision_id !== context.revisionId

        ) {

            throw new AppError(
                "Only the latest submitted revision can be reviewed",
                409
            );

        }

        const reviews =
            await model.listAdminProfileReviews(
                context.profileId,
                db
            );

        if (
            reviews.some(
                review =>
                    review.revision_id ===
                    revision.revision_id
            )
        ) {

            throw new AppError(
                "This revision has already been reviewed",
                409
            );

        }

        const existingRound =
            await model.findPendingProfileRound(
                context.profileId,
                db
            );

        if (existingRound) {

            if (
                existingRound.revision_id !==
                context.revisionId
            ) {

                throw new AppError(
                    "Another revision is currently under review",
                    409
                );

            }

            return {

                created: false,

                round: existingRound

            };

        }

        const evidence =
            await loadReviewEvidence(

                context.profileId,

                context.revisionId,

                db

            );

        const eligibleVoters =
            await model.listEligibleProfileVoters(
                profile.user_id,
                db
            );

        if (
            !eligibleVoters.includes(
                context.adminId
            )
        ) {

            throw new AppError(
                "Administrator is not eligible to open this round",
                403
            );

        }

        const round =
            await model.createProfileVotingRound({

                profileId:
                    context.profileId,

                revisionId:
                    context.revisionId,

                adminId:
                    context.adminId,

                eligibleVoters,

                revisionHash:
                    evidence.revisionHash

            }, db);

        await model.createAdminProfileAudit({

            adminId:
                context.adminId,

            profileId:
                context.profileId,

            action:
                "expert_profile_review_started",

            metadata: {

                roundId:
                    round.round_id,

                revisionId:
                    round.revision_id,

                revisionHash:
                    round.revision_hash,

                eligibleVoters:
                    eligibleVoters.length,

                requiredApprovals:
                    round.required_approvals

            }

        }, db);

        return {

            created: true,

            round,

            readiness:
                evidence.readiness

        };

    });

}


// ============================================
// VOTING STATUS
// ============================================

export async function getAdminProfileVoting(
    context
) {

    return withTransaction(async db => {

        await authorizeAdmin(context, db);

        const round =
            await model.findProfileVotingRound(
                context,
                db
            );

        if (!round) {

            throw new AppError(
                "Voting round not found",
                404
            );

        }

        const counts =
            await model.getProfileVoteCounts(
                round.round_id,
                db
            );

        const existingVote =
            await model.findExistingProfileVote(
                context,
                db
            );

        const voter =
            await model.findEligibleProfileVoter(
                context,
                db
            );

        return {

            round,

            counts,

            myVote:
                existingVote,

            canVote:
                round.status === "pending" &&
                Boolean(voter) &&
                !existingVote,

            remainingVotes:
                round.admin_count_snapshot -
                counts.total_votes

        };

    });

}


// ============================================
// MAJORITY FINALIZATION
// ============================================

const DECISION_MAP = Object.freeze({

    approved: "approve",

    rejected: "reject",

    changes_requested: "changes_requested"

});


async function finalizeMajorityDecision({

    profile,

    round,

    adminId,

    outcome,

    evidence

}, db) {

    const majorityVotes =
        await model.listProfileMajorityVotes({

            roundId:
                round.round_id,

            decision:
                DECISION_MAP[outcome]

        }, db);

    if (
        majorityVotes.length <
        round.required_approvals
    ) {

        throw new AppError(
            "Required administrator majority has not been reached",
            409
        );

    }

    if (
        outcome === "approved" &&
        !evidence.readiness.ready
    ) {

        throw new AppError(
            "Professional profile does not satisfy publication requirements",
            409
        );

    }

    const verification = {

        qualificationsVerified:
            majorityVotes.every(
                vote => vote.qualifications_verified
            ),

        credentialsVerified:
            majorityVotes.every(
                vote => vote.credentials_verified
            ),

        professionalDetailsVerified:
            majorityVotes.every(
                vote => vote.professional_details_verified
            )

    };

    const feedback = [...new Set(

        majorityVotes

            .map(
                vote =>
                    vote.expert_feedback?.trim()
            )

            .filter(Boolean)

    )];

    const review =
        await model.createFinalProfileReview({

            profileId:
                profile.profile_id,

            revisionId:
                round.revision_id,

            adminId,

            decision:
                outcome,

            verification,

            expertFeedback:
                feedback.length
                    ? feedback.join("\n\n").slice(0, 5000)
                    : null

        }, db);

    const finalizedRound =
        await model.finalizeProfileVotingRound({

            roundId:
                round.round_id,

            status:
                outcome,

            reviewId:
                review.review_id

        }, db);

    if (!finalizedRound) {

        throw new AppError(
            "Voting round finalization failed",
            409
        );

    }

    let publication = null;

    if (outcome === "approved") {

        publication =
            await model.publishApprovedProfile({

                profileId:
                    profile.profile_id,

                revisionId:
                    round.revision_id,

                expertId:
                    profile.expert_id

            }, db);

    }

    // Rejection or changes requested must not
    // remove a previously approved public revision.

    return {

        round:
            finalizedRound,

        review,

        publication,

        publishedRevisionId:

            publication?.profile.published_revision_id ??

            profile.published_revision_id

    };

}


// ============================================
// SUBMIT ADMINISTRATOR VOTE
// ============================================

export async function submitAdminProfileVote(
    context
) {

    const params =
        profileVotingParamsSchema.safeParse({

            profileId:
                context.profileId,

            roundId:
                context.roundId

        });

    const validation =
        profileVoteSchema.safeParse(
            context.input
        );

    if (!params.success || !validation.success) {

        throw new AppError(
            "Invalid professional profile vote",
            400
        );

    }

    const input = validation.data;

    return withTransaction(async db => {

        await authorizeAdmin(context, db);

        const profile =
            await model.lockAdminProfile(
                context.profileId,
                db
            );

        await assertReviewableProfile(
            profile,
            context.adminId,
            db
        );

        const round =
            await model.lockProfileVotingRound(
                context,
                db
            );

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
            await model.findEligibleProfileVoter(
                context,
                db
            );

        if (!voter) {

            throw new AppError(
                "Administrator is not eligible for this round",
                403
            );

        }

        const existingVote =
            await model.findExistingProfileVote(
                context,
                db
            );

        if (existingVote) {

            throw new AppError(
                "You have already voted in this round",
                409
            );

        }

        const latestRevision =
            await model.findLatestAdminProfileRevision(
                context.profileId,
                db
            );

        if (
            latestRevision?.revision_id !==
            round.revision_id
        ) {

            throw new AppError(
                "Voting round references an outdated revision",
                409
            );

        }

        const evidence =
            await loadReviewEvidence(

                context.profileId,

                round.revision_id,

                db

            );

        if (

            evidence.revisionHash !==
                round.revision_hash ||

            input.revisionHash !==
                round.revision_hash

        ) {

            throw new AppError(
                "Professional profile revision integrity check failed",
                409
            );

        }

        if (

            input.decision === "approve" &&

            !evidence.readiness.ready

        ) {

            throw new AppError(
                "Professional profile does not satisfy approval requirements",
                409
            );

        }

        const vote =
            await model.insertProfileVote({

                roundId:
                    context.roundId,

                adminId:
                    context.adminId,

                adminSessionId:
                    context.adminSessionId,

                input

            }, db);

        const counts =
            await model.getProfileVoteCounts(
                context.roundId,
                db
            );

        const calculation =
            evaluateMajorityVoting({

                eligibleVoters:
                    round.admin_count_snapshot,

                approvals:
                    counts.approvals,

                rejections:
                    counts.rejections,

                informationRequests:
                    counts.changes_requests

            });

        const calculatedOutcome =

            calculation.status === "information_requested"

                ? "changes_requested"

                : calculation.status;

        const outcome =
            await model.getProfileVotingOutcome(
                context.roundId,
                db
            );

        if (calculatedOutcome !== outcome) {

            throw new AppError(
                "Voting outcome consistency check failed",
                500
            );

        }

        await model.createAdminProfileAudit({

            adminId:
                context.adminId,

            profileId:
                context.profileId,

            action:
                "expert_profile_vote_submitted",

            metadata: {

                roundId:
                    context.roundId,

                voteId:
                    vote.vote_id,

                adminSessionId:
                    context.adminSessionId,

                decision:
                    input.decision,

                revisionHash:
                    round.revision_hash

            }

        }, db);

        let finalization = null;

        if (outcome === "inconclusive") {

            const finalizedRound =
                await model.finalizeProfileVotingRound({

                    roundId:
                        context.roundId,

                    status:
                        "inconclusive"

                }, db);

            if (!finalizedRound) {

                throw new AppError(
                    "Voting round finalization failed",
                    409
                );

            }

            finalization = {

                round:
                    finalizedRound,

                review:
                    null,

                publication:
                    null

            };

        } else if (outcome !== "pending") {

            finalization =
                await finalizeMajorityDecision({

                    profile,

                    round,

                    adminId:
                        context.adminId,

                    outcome,

                    evidence

                }, db);

        }

        if (finalization) {

            await model.createAdminProfileAudit({

                adminId:
                    context.adminId,

                profileId:
                    context.profileId,

                action:
                    "expert_profile_voting_finalized",

                oldValue: {

                    publishedRevisionId:
                        profile.published_revision_id

                },

                newValue: {

                    votingOutcome:
                        outcome,

                    publishedRevisionId:

                        finalization.publication
                            ?.profile.published_revision_id ??

                        profile.published_revision_id

                },

                metadata: {

                    roundId:
                        context.roundId,

                    reviewId:
                        finalization.review?.review_id ??
                        null,

                    ...counts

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
                    calculation.remainingVotes,

                outcome

            },

            finalized:
                Boolean(finalization),

            finalization

        };

    });

}


// ============================================
// SECURE ADMIN DOCUMENT RETRIEVAL
// ============================================

export async function getAdminProfileDocument(
    context
) {

    const document =
        await withTransaction(async db => {

            await authorizeAdmin(context, db);

            const record =
                await model.findAdminProfileDocument(
                    context,
                    db
                );

            if (!record) {

                throw new AppError(
                    "Professional profile document not found",
                    404
                );

            }

            return record;

        });

    const result =
        await retrieveExpertDocument(document);

    await withTransaction(async db => {

        await authorizeAdmin(context, db);

        const current =
            await model.findAdminProfileDocument(
                context,
                db
            );

        if (

            !current ||

            current.storage_asset_id !==
                document.storage_asset_id ||

            current.storage_public_id !==
                document.storage_public_id ||

            current.sha256_checksum !==
                document.sha256_checksum ||

            current.file_size_bytes !==
                document.file_size_bytes

        ) {

            throw new AppError(
                "Document authorization is no longer valid",
                409
            );

        }

        await model.createAdminProfileAudit({

            adminId:
                context.adminId,

            profileId:
                context.profileId,

            action:
                "expert_profile_document_accessed",

            metadata: {

                revisionId:
                    context.revisionId,

                documentId:
                    context.documentId,

                adminSessionId:
                    context.adminSessionId

            }

        }, db);

    });

    return result;

}