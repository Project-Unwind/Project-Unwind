import pool from "../../config/database.js";

import AppError from "../../utils/AppError.js";


// ============================================
// TRANSACTION REQUIREMENT
// ============================================

function requireTransaction(db) {

    if (!db || db === pool) {

        throw new Error(
            "A transaction client is required"
        );

    }

}


async function findOne(db, sql, values = []) {

    const { rows } = await db.query(
        sql,
        values
    );

    return rows[0] ?? null;

}


// ============================================
// PROFILE LIST AND REVIEW STATUS
// ============================================

const PROFILE_LIST_QUERY = `

    SELECT

        p.profile_id,
        p.expert_id,
        p.publication_status,
        p.published_revision_id,
        p.published_at,
        p.created_at,
        p.updated_at,

        e.onboarding_status,
        e.is_listed,

        r.revision_id,
        r.revision_number,
        r.display_name,
        r.professional_category,
        r.professional_title,
        r.years_of_experience,
        r.submitted_at,

        vr.round_id,
        vr.status AS voting_status,
        vr.required_approvals,
        vr.admin_count_snapshot,

        CASE

            WHEN r.submitted_at IS NULL
                THEN 'draft'

            WHEN review.decision IS NOT NULL
                THEN review.decision

            WHEN vr.status = 'pending'
                THEN 'voting'

            WHEN vr.status = 'inconclusive'
                THEN 'inconclusive'

            ELSE 'pending_review'

        END AS review_status

    FROM public.booking_expert_profiles p

    JOIN public.booking_experts e
      ON e.expert_id = p.expert_id

    JOIN LATERAL (

        SELECT *

        FROM public.booking_expert_profile_revisions

        WHERE profile_id = p.profile_id

        ORDER BY revision_number DESC

        LIMIT 1

    ) r ON TRUE

    LEFT JOIN LATERAL (

        SELECT *

        FROM public.booking_expert_profile_voting_rounds

        WHERE revision_id = r.revision_id

        ORDER BY round_number DESC

        LIMIT 1

    ) vr ON TRUE

    LEFT JOIN LATERAL (

        SELECT decision

        FROM public.booking_expert_profile_reviews

        WHERE revision_id = r.revision_id

        ORDER BY created_at DESC

        LIMIT 1

    ) review ON TRUE

`;


export async function listAdminExpertProfiles({

    page = 1,

    limit = 20,

    status = "all",

    reviewStatus = "all",

    search = null

}, db = pool) {

    const filters = `

        WHERE ($1 = 'all' OR publication_status = $1)

          AND ($2 = 'all' OR review_status = $2)

          AND (

              $3::TEXT IS NULL

              OR strpos(
                  lower(display_name),
                  lower($3)
              ) > 0

              OR strpos(
                  lower(professional_title),
                  lower($3)
              ) > 0

          )

    `;

    const values = [

        status,

        reviewStatus,

        search || null

    ];

    const count = await findOne(

        db,

        `
        SELECT COUNT(*)::INTEGER AS total

        FROM (${PROFILE_LIST_QUERY}) profiles

        ${filters}
        `,

        values

    );

    const { rows } = await db.query(

        `
        SELECT *

        FROM (${PROFILE_LIST_QUERY}) profiles

        ${filters}

        ORDER BY updated_at DESC, profile_id

        LIMIT $4 OFFSET $5
        `,

        [
            ...values,
            limit,
            (page - 1) * limit
        ]

    );

    return {

        profiles: rows,

        pagination: {

            page,

            limit,

            total: count.total,

            totalPages:
                Math.ceil(count.total / limit)

        }

    };

}


// ============================================
// DASHBOARD STATISTICS
// ============================================

export async function getAdminProfileStatistics(
    db = pool
) {

    return findOne(

        db,

        `
        SELECT

            COUNT(*)::INTEGER AS total,

            COUNT(*) FILTER (
                WHERE review_status = 'pending_review'
            )::INTEGER AS pending_review,

            COUNT(*) FILTER (
                WHERE review_status = 'voting'
            )::INTEGER AS voting,

            COUNT(*) FILTER (
                WHERE publication_status = 'published'
            )::INTEGER AS published,

            COUNT(*) FILTER (
                WHERE review_status = 'changes_requested'
            )::INTEGER AS changes_requested,

            COUNT(*) FILTER (
                WHERE review_status = 'rejected'
            )::INTEGER AS rejected,

            COUNT(*) FILTER (
                WHERE review_status = 'inconclusive'
            )::INTEGER AS inconclusive

        FROM (${PROFILE_LIST_QUERY}) profiles
        `

    );

}


// ============================================
// PROFILE IDENTITY
// ============================================

export async function findAdminProfile(
    profileId,
    db = pool
) {

    return findOne(

        db,

        `
        SELECT

            p.*,

            e.user_id,

            e.onboarding_status,

            e.is_listed,

            e.verified_email_version,

            u.account_status,

            u.email_verified,

            u.email_identity_version,

            u.role AS user_role

        FROM public.booking_expert_profiles p

        JOIN public.booking_experts e
          ON e.expert_id = p.expert_id

        JOIN public.users u
          ON u.user_id = e.user_id

        WHERE p.profile_id = $1
        `,

        [profileId]

    );

}


// ============================================
// LOCK PROFILE AND EXPERT IDENTITY
// ============================================

export async function lockAdminProfile(
    profileId,
    db
) {

    requireTransaction(db);

    const identity =
        await findAdminProfile(profileId, db);

    if (!identity) {
        return null;
    }

    // Consistent with the profile editing service:
    // Expert -> User -> Profile

    await db.query(

        `
        SELECT expert_id

        FROM public.booking_experts

        WHERE expert_id = $1

        FOR UPDATE
        `,

        [identity.expert_id]

    );

    await db.query(

        `
        SELECT user_id

        FROM public.users

        WHERE user_id = $1

        FOR UPDATE
        `,

        [identity.user_id]

    );

    await db.query(

        `
        SELECT profile_id

        FROM public.booking_expert_profiles

        WHERE profile_id = $1

        FOR UPDATE
        `,

        [profileId]

    );

    return findAdminProfile(
        profileId,
        db
    );

}


// ============================================
// PROFILE REVISIONS
// ============================================

export async function findLatestAdminProfileRevision(
    profileId,
    db = pool
) {

    return findOne(

        db,

        `
        SELECT *

        FROM public.booking_expert_profile_revisions

        WHERE profile_id = $1

        ORDER BY revision_number DESC

        LIMIT 1
        `,

        [profileId]

    );

}


export async function findAdminProfileRevision({

    profileId,

    revisionId

}, db = pool) {

    return findOne(

        db,

        `
        SELECT *

        FROM public.booking_expert_profile_revisions

        WHERE profile_id = $1

          AND revision_id = $2
        `,

        [profileId, revisionId]

    );

}


export async function listAdminProfileRevisions(
    profileId,
    db = pool
) {

    const { rows } = await db.query(

        `
        SELECT

            revision_id,

            revision_number,

            display_name,

            professional_title,

            submitted_at,

            created_at

        FROM public.booking_expert_profile_revisions

        WHERE profile_id = $1

        ORDER BY revision_number DESC
        `,

        [profileId]

    );

    return rows;

}


// ============================================
// PROFESSIONAL EVIDENCE
// ============================================

export async function getAdminProfileEvidence(
    revisionId,
    db = pool
) {

    const qualifications = await db.query(

        `
        SELECT

            q.*,

            (
                SELECT COUNT(*)::INTEGER

                FROM public.booking_expert_credential_documents d

                WHERE d.qualification_id = q.qualification_id

                  AND d.revision_id = q.revision_id

                  AND d.scan_status = 'clean'

                  AND d.scanned_at IS NOT NULL

                  AND d.storage_delivery_type = 'authenticated'

            ) AS clean_document_count

        FROM public.booking_expert_qualifications q

        WHERE q.revision_id = $1

        ORDER BY q.qualification_id
        `,

        [revisionId]

    );

    const credentials = await db.query(

        `
        SELECT

            c.*,

            (
                SELECT COUNT(*)::INTEGER

                FROM public.booking_expert_credential_documents d

                WHERE d.credential_id = c.credential_id

                  AND d.revision_id = c.revision_id

                  AND d.scan_status = 'clean'

                  AND d.scanned_at IS NOT NULL

                  AND d.storage_delivery_type = 'authenticated'

            ) AS clean_document_count

        FROM public.booking_expert_credentials c

        WHERE c.revision_id = $1

        ORDER BY c.credential_id
        `,

        [revisionId]

    );

    const documents = await db.query(

        `
        SELECT *

        FROM public.booking_expert_credential_documents

        WHERE revision_id = $1

        ORDER BY document_id
        `,

        [revisionId]

    );

    const summary = await findOne(

        db,

        `
        SELECT

            (
                SELECT COUNT(*)::INTEGER

                FROM public.booking_expert_credential_documents

                WHERE revision_id = $1

            ) AS document_count,

            (
                SELECT COUNT(*)::INTEGER

                FROM public.booking_expert_credential_documents

                WHERE revision_id = $1

                  AND scan_status = 'clean'

                  AND scanned_at IS NOT NULL

                  AND storage_delivery_type = 'authenticated'

            ) AS clean_document_count,

            (
                SELECT COUNT(*)::INTEGER

                FROM public.booking_expert_credential_documents

                WHERE revision_id = $1

               AND (

    scan_status IS DISTINCT FROM 'clean'

    OR scanned_at IS NULL

    OR storage_delivery_type
        IS DISTINCT FROM 'authenticated'

)

            ) AS unsafe_document_count,

            (
                SELECT COUNT(*)::INTEGER

                FROM public.booking_expert_credentials

                WHERE revision_id = $1

                  AND expires_on < CURRENT_DATE

            ) AS expired_credential_count
        `,

        [revisionId]

    );

    return {

        qualifications: qualifications.rows,

        credentials: credentials.rows,

        documents: documents.rows,

        summary

    };

}


// ============================================
// PROFILE REVIEW HISTORY
// ============================================

export async function listAdminProfileReviews(
    profileId,
    db = pool
) {

    const { rows } = await db.query(

        `
        SELECT *

        FROM public.booking_expert_profile_reviews

        WHERE profile_id = $1

        ORDER BY created_at DESC
        `,

        [profileId]

    );

    return rows;

}


// ============================================
// ELIGIBLE ADMINISTRATORS
// ============================================

export async function listEligibleProfileVoters(
    expertUserId,
    db
) {

    requireTransaction(db);

    const { rows } = await db.query(

        `
        SELECT user_id

        FROM public.users

        WHERE role = 'admin'

          AND account_status = 'active'

          AND email_verified = TRUE

          AND user_id <> $1

        ORDER BY user_id

        FOR SHARE
        `,

        [expertUserId]

    );

    return rows.map(
        row => row.user_id
    );

}


// ============================================
// VOTING ROUND MANAGEMENT
// ============================================

export async function findPendingProfileRound(
    profileId,
    db
) {

    requireTransaction(db);

    return findOne(

        db,

        `
        SELECT *

        FROM public.booking_expert_profile_voting_rounds

        WHERE profile_id = $1

          AND status = 'pending'

        FOR UPDATE
        `,

        [profileId]

    );

}


export async function createProfileVotingRound({

    profileId,

    revisionId,

    adminId,

    eligibleVoters,

    revisionHash

}, db) {

    requireTransaction(db);

    const round = await findOne(

        db,

        `
        INSERT INTO public.booking_expert_profile_voting_rounds (

            profile_id,

            revision_id,

            round_number,

            opened_by,

            admin_count_snapshot,

            revision_hash

        )

        VALUES (

            $1,

            $2,

            (

                SELECT COALESCE(
                    MAX(round_number), 0
                ) + 1

                FROM public.booking_expert_profile_voting_rounds

                WHERE revision_id = $2

            ),

            $3,

            $4,

            $5

        )

        RETURNING *
        `,

        [

            profileId,

            revisionId,

            adminId,

            eligibleVoters.length,

            revisionHash

        ]

    );

    await db.query(

        `
        INSERT INTO public.booking_expert_profile_voters (

            round_id,

            admin_id

        )

        SELECT

            $1::UUID,

            admin_id

        FROM unnest($2::UUID[]) AS admin_id
        `,

        [
            round.round_id,
            eligibleVoters
        ]

    );

    return round;

}


export async function findProfileVotingRound({

    profileId,

    roundId

}, db = pool) {

    return findOne(

        db,

        `
        SELECT *

        FROM public.booking_expert_profile_voting_rounds

        WHERE profile_id = $1

          AND round_id = $2
        `,

        [profileId, roundId]

    );

}


export async function lockProfileVotingRound({

    profileId,

    roundId

}, db) {

    requireTransaction(db);

    return findOne(

        db,

        `
        SELECT *

        FROM public.booking_expert_profile_voting_rounds

        WHERE profile_id = $1

          AND round_id = $2

        FOR UPDATE
        `,

        [profileId, roundId]

    );

}


export async function listProfileVotingRounds(
    profileId,
    db = pool
) {

    const { rows } = await db.query(

        `
        SELECT *

        FROM public.booking_expert_profile_voting_rounds

        WHERE profile_id = $1

        ORDER BY created_at DESC
        `,

        [profileId]

    );

    return rows;

}


// ============================================
// VOTER AUTHORIZATION
// ============================================

export async function findEligibleProfileVoter({

    roundId,

    adminId

}, db) {

    requireTransaction(db);

    return findOne(

        db,

        `
        SELECT v.admin_id

        FROM public.booking_expert_profile_voters v

        JOIN public.users u
          ON u.user_id = v.admin_id

        WHERE v.round_id = $1

          AND v.admin_id = $2

          AND u.role = 'admin'

          AND u.account_status = 'active'

          AND u.email_verified = TRUE

        FOR SHARE OF u
        `,

        [roundId, adminId]

    );

}


export async function findExistingProfileVote({

    roundId,

    adminId

}, db) {

    return findOne(

        db,

        `
        SELECT vote_id, decision, signed_at

        FROM public.booking_expert_profile_votes

        WHERE round_id = $1

          AND admin_id = $2
        `,

        [roundId, adminId]

    );

}


// ============================================
// INSERT IMMUTABLE VOTE
// ============================================

export async function insertProfileVote({

    roundId,

    adminId,

    adminSessionId,

    input

}, db) {

    requireTransaction(db);

    return findOne(

        db,

        `
        INSERT INTO public.booking_expert_profile_votes (

            round_id,

            admin_id,

            admin_session_id,

            revision_hash,

            decision,

            qualifications_verified,

            credentials_verified,

            professional_details_verified,

            internal_notes,

            expert_feedback

        )

        VALUES (

            $1, $2, $3, $4, $5,

            $6, $7, $8, $9, $10

        )

        RETURNING

            vote_id,

            round_id,

            admin_id,

            decision,

            signed_at
        `,

        [

            roundId,

            adminId,

            adminSessionId,

            input.revisionHash,

            input.decision,

            input.qualificationsVerified,

            input.credentialsVerified,

            input.professionalDetailsVerified,

            input.internalNotes ?? null,

            input.expertFeedback ?? null

        ]

    );

}


// ============================================
// VOTING COUNTS AND OUTCOME
// ============================================

export async function getProfileVoteCounts(
    roundId,
    db = pool
) {

    return findOne(

        db,

        `
        SELECT

            COUNT(*) FILTER (
                WHERE decision = 'approve'
            )::INTEGER AS approvals,

            COUNT(*) FILTER (
                WHERE decision = 'reject'
            )::INTEGER AS rejections,

            COUNT(*) FILTER (
                WHERE decision = 'changes_requested'
            )::INTEGER AS changes_requests,

            COUNT(*)::INTEGER AS total_votes

        FROM public.booking_expert_profile_votes

        WHERE round_id = $1
        `,

        [roundId]

    );

}


export async function getProfileVotingOutcome(
    roundId,
    db
) {

    requireTransaction(db);

    const result = await findOne(

        db,

        `
        SELECT public.booking_get_profile_voting_outcome(
            $1::UUID
        ) AS outcome
        `,

        [roundId]

    );

    return result.outcome;

}


export async function listProfileMajorityVotes({

    roundId,

    decision

}, db) {

    requireTransaction(db);

    const { rows } = await db.query(

        `
        SELECT *

        FROM public.booking_expert_profile_votes

        WHERE round_id = $1

          AND decision = $2

        ORDER BY signed_at, vote_id
        `,

        [roundId, decision]

    );

    return rows;

}


// ============================================
// CREATE FINAL PROFILE REVIEW
// ============================================

export async function createFinalProfileReview({

    profileId,

    revisionId,

    adminId,

    decision,

    verification,

    expertFeedback

}, db) {

    requireTransaction(db);

    return findOne(

        db,

        `
        INSERT INTO public.booking_expert_profile_reviews (

            profile_id,

            revision_id,

            reviewer_user_id,

            decision,

            qualifications_verified,

            credentials_verified,

            professional_details_verified,

            expert_feedback

        )

        VALUES (

            $1, $2, $3, $4,

            $5, $6, $7, $8

        )

        RETURNING *
        `,

        [

            profileId,

            revisionId,

            adminId,

            decision,

            verification.qualificationsVerified,

            verification.credentialsVerified,

            verification.professionalDetailsVerified,

            expertFeedback

        ]

    );

}


// ============================================
// FINALIZE VOTING ROUND
// ============================================

export async function finalizeProfileVotingRound({

    roundId,

    status,

    reviewId = null

}, db) {

    requireTransaction(db);

    return findOne(

        db,

        `
        UPDATE public.booking_expert_profile_voting_rounds

        SET

            status = $2,

            final_review_id = $3,

            finalized_at = clock_timestamp()

        WHERE round_id = $1

          AND status = 'pending'

        RETURNING *
        `,

        [
            roundId,
            status,
            reviewId
        ]

    );

}


// ============================================
// ATOMIC PROFESSIONAL PROFILE PUBLICATION
// ============================================

export async function publishApprovedProfile({

    profileId,

    revisionId,

    expertId

}, db) {

    requireTransaction(db);

    const profile = await findOne(

        db,

        `
        UPDATE public.booking_expert_profiles

        SET

            publication_status = 'published',

            published_revision_id = $2,

            published_at = clock_timestamp()

        WHERE profile_id = $1

          AND expert_id = $3

          AND publication_status IN (
    'unpublished',
    'published'
)

AND EXISTS (
    SELECT 1

    FROM public.booking_expert_profile_revisions r

    WHERE r.profile_id = $1
      AND r.revision_id = $2
      AND r.submitted_at IS NOT NULL
)

AND public.booking_has_majority_profile_approval(
    $1::UUID,
    $2::UUID
)

RETURNING *
        `,

        [
            profileId,
            revisionId,
            expertId
        ]

    );

    if (!profile) {

        throw new AppError(
            "Profile publication failed",
            409
        );

    }

    const expert = await findOne(

        db,

        `
        UPDATE public.booking_experts

        SET

            is_listed = TRUE,

            updated_at = clock_timestamp()

        WHERE expert_id = $1

          AND onboarding_status = 'active'

        RETURNING

            expert_id,

            is_listed
        `,

        [expertId]

    );

    if (!expert?.is_listed) {

        throw new AppError(
            "Expert listing could not be activated",
            409
        );

    }

    return {

        profile,

        expert

    };

}


// ============================================
// ADMIN AUDIT LOG
// ============================================

export async function createAdminProfileAudit({

    adminId,

    action,

    profileId,

    metadata = {},

    oldValue = null,

    newValue = null

}, db) {

    requireTransaction(db);

    await db.query(

        `
        INSERT INTO public.admin_audit_logs (

            admin_id,

            action,

            target_type,

            target_id,

            old_value,

            new_value,

            metadata

        )

        VALUES (

            $1,

            $2,

            'expert_profile',

            $3,

            $4::JSONB,

            $5::JSONB,

            $6::JSONB

        )
        `,

        [

            adminId,

            action,

            profileId,

            JSON.stringify(oldValue),

            JSON.stringify(newValue),

            JSON.stringify(metadata)

        ]

    );

}


// ============================================
// ADMIN PRIVATE DOCUMENT LOOKUP
// ============================================

export async function findAdminProfileDocument({

    profileId,

    revisionId,

    documentId

}, db = pool) {

    return findOne(

        db,

        `
        SELECT d.*

        FROM public.booking_expert_credential_documents d

        JOIN public.booking_expert_profile_revisions r

          ON r.revision_id = d.revision_id

        WHERE r.profile_id = $1

          AND r.revision_id = $2

          AND d.document_id = $3

          AND r.submitted_at IS NOT NULL

          AND d.scan_status = 'clean'

          AND d.scanned_at IS NOT NULL

          AND d.storage_delivery_type = 'authenticated'
        `,

        [
            profileId,
            revisionId,
            documentId
        ]

    );

}