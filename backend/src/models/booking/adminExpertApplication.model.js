import pool from "../../config/database.js";


function requireTransaction(db) {
    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required"
        );
    }
}


// ============================================
// ADMIN ELIGIBILITY
// ============================================

export async function findEligibleAdmin(
    adminId,
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT
            user_id,
            username,
            role,
            account_status,
            email_verified
        FROM public.users
        WHERE user_id = $1
          AND role = 'admin'
          AND account_status = 'active'
          AND email_verified = TRUE
        `,
        [adminId]
    );

    return rows[0] ?? null;
}


export async function listEligibleApplicationVoters(
    applicantUserId,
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
        [applicantUserId]
    );

    return rows;
}


// ============================================
// DASHBOARD STATISTICS
// ============================================

export async function getApplicationStatistics(
    db = pool
) {
    const { rows } = await db.query(`
        SELECT
            COUNT(*)::INTEGER AS total,

            COUNT(*) FILTER (
                WHERE a.status = 'submitted'
            )::INTEGER AS submitted,

            COUNT(*) FILTER (
                WHERE a.status = 'under_review'
            )::INTEGER AS under_review,

            COUNT(*) FILTER (
                WHERE a.status = 'information_requested'
            )::INTEGER AS information_requested,

            COUNT(*) FILTER (
                WHERE a.status = 'approved'
            )::INTEGER AS approved,

            COUNT(*) FILTER (
                WHERE a.status = 'rejected'
            )::INTEGER AS rejected,

            COUNT(*) FILTER (
                WHERE a.status = 'withdrawn'
            )::INTEGER AS withdrawn,

            COUNT(*) FILTER (
                WHERE a.status = 'provisioned'
            )::INTEGER AS provisioned

        FROM public.booking_expert_applications a

        WHERE EXISTS (
            SELECT 1
            FROM public.booking_expert_application_revisions r
            WHERE r.application_id = a.application_id
              AND r.submitted_at IS NOT NULL
        )
    `);

    return rows[0];
}


// ============================================
// APPLICATION LISTING
// ============================================

export async function listAdminApplications(
    filters,
    db = pool
) {
    const {
        page,
        limit,
        status,
        category,
        search,
        sort
    } = filters;

    const offset = (page - 1) * limit;

    const values = [
        status ?? null,
        category ?? null,
        search || null
    ];

    const baseQuery = `
        FROM public.booking_expert_applications a

        JOIN LATERAL (
            SELECT
                revision_id,
                revision_number,
                full_name,
                contact_email,
                professional_category,
                professional_title,
                years_of_experience,
                city,
                country,
                submitted_at
            FROM public.booking_expert_application_revisions
            WHERE application_id = a.application_id
              AND submitted_at IS NOT NULL
            ORDER BY revision_number DESC
            LIMIT 1
        ) r ON TRUE

        WHERE (
            $1::TEXT IS NULL
            OR a.status = $1
        )
        AND (
            $2::TEXT IS NULL
            OR r.professional_category = $2
        )
        AND (
            $3::TEXT IS NULL

            OR strpos(
                lower(coalesce(r.full_name, '')),
                lower($3)
            ) > 0

            OR strpos(
                lower(coalesce(r.contact_email, '')),
                lower($3)
            ) > 0

            OR strpos(
                lower(coalesce(r.professional_title, '')),
                lower($3)
            ) > 0

            OR a.application_id::TEXT = $3
        )
    `;

    const direction =
        sort === "oldest" ? "ASC" : "DESC";

    const result = await db.query(
        `
        SELECT
            a.application_id,
            a.user_id,
            a.status,
            a.created_at,
            a.updated_at,

            r.revision_id,
            r.revision_number,
            r.full_name,
            r.contact_email,
            r.professional_category,
            r.professional_title,
            r.years_of_experience,
            r.city,
            r.country,
            r.submitted_at

        ${baseQuery}

        ORDER BY
            r.submitted_at ${direction},
            a.application_id ASC

        LIMIT $4 OFFSET $5
        `,
        [...values, limit, offset]
    );

    const countResult = await db.query(
        `
        SELECT COUNT(*)::INTEGER AS total
        ${baseQuery}
        `,
        values
    );

    return {
        applications: result.rows,
        pagination: {
            page,
            limit,
            total: countResult.rows[0].total,

            totalPages: Math.ceil(
                countResult.rows[0].total / limit
            )
        }
    };
}


// ============================================
// APPLICATION DETAILS
// ============================================

export async function findAdminApplication(
    applicationId,
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT
            a.application_id,
            a.user_id,
            a.status,
            a.created_at,
            a.updated_at,
            a.submitted_at,
            a.reviewed_at,
            a.approved_at,
            a.rejected_at,
            a.withdrawn_at,
            a.provisioned_at,

            u.account_status,
            u.email_verified

        FROM public.booking_expert_applications a

        JOIN public.users u
            ON u.user_id = a.user_id

        WHERE a.application_id = $1

          AND EXISTS (
              SELECT 1
              FROM public.booking_expert_application_revisions r
              WHERE r.application_id = a.application_id
                AND r.submitted_at IS NOT NULL
          )
        `,
        [applicationId]
    );

    return rows[0] ?? null;
}


export async function lockAdminApplication(
    applicationId,
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT
            application_id,
            user_id,
            provisioned_at,
            status
        FROM public.booking_expert_applications
        WHERE application_id = $1
        FOR UPDATE
        `,
        [applicationId]
    );

    return rows[0] ?? null;
}


// ============================================
// SUBMITTED REVISIONS
// ============================================

const REVISION_FIELDS = `
    revision_id,
    application_id,
    revision_number,
    full_name,
    contact_email,
    contact_phone,
    professional_category,
    professional_title,
    specialization,
    years_of_experience,
    professional_summary,
    motivation,
    country,
    state,
    city,
    languages,
    professional_details,
    email_identity_version,
    declaration_accepted,
    declaration_version,
    declaration_accepted_at,
    created_at,
    updated_at,
    submitted_at
`;


export async function findSubmittedRevision(
    { applicationId, revisionId },
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT ${REVISION_FIELDS}
        FROM public.booking_expert_application_revisions
        WHERE application_id = $1
          AND revision_id = $2
          AND submitted_at IS NOT NULL
        `,
        [applicationId, revisionId]
    );

    return rows[0] ?? null;
}


export async function findLatestSubmittedRevision(
    applicationId,
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT ${REVISION_FIELDS}
        FROM public.booking_expert_application_revisions
        WHERE application_id = $1
          AND submitted_at IS NOT NULL
        ORDER BY revision_number DESC
        LIMIT 1
        `,
        [applicationId]
    );

    return rows[0] ?? null;
}


export async function listSubmittedRevisions(
    applicationId,
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT
            revision_id,
            application_id,
            revision_number,
            professional_category,
            professional_title,
            created_at,
            submitted_at
        FROM public.booking_expert_application_revisions
        WHERE application_id = $1
          AND submitted_at IS NOT NULL
        ORDER BY revision_number DESC
        `,
        [applicationId]
    );

    return rows;
}


// ============================================
// QUALIFICATIONS AND DOCUMENTS
// ============================================

export async function listAdminRevisionQualifications(
    revisionId,
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT
            qualification_id,
            revision_id,
            qualification_type,
            qualification_name,
            institution_name,
            specialization,
            completion_year,
            registration_number,
            issuing_authority,
            issued_on,
            expires_on,
            additional_details,
            created_at,
            updated_at
        FROM public.booking_expert_application_qualifications
        WHERE revision_id = $1
        ORDER BY qualification_id
        `,
        [revisionId]
    );

    return rows;
}


export async function listAdminRevisionDocuments(
    revisionId,
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT
            document_id,
            revision_id,
            qualification_id,
            document_type,
            original_filename,
            mime_type,
            file_size_bytes,
            sha256_checksum,
            scan_status,
            scanned_at,
            created_at
        FROM public.booking_expert_application_documents
        WHERE revision_id = $1
        ORDER BY document_id
        `,
        [revisionId]
    );

    return rows;
}


export async function findAdminApplicationDocument(
    documentId,
    adminId,
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT
            d.document_id,
            d.revision_id,
            d.document_type,
            d.original_filename,
            d.mime_type,
            d.file_size_bytes,
            d.sha256_checksum,
            d.storage_provider,
            d.storage_public_id,
            d.storage_resource_type,
            d.storage_delivery_type,
            d.scan_status,

            a.application_id,
            a.user_id

        FROM public.booking_expert_application_documents d

        JOIN public.booking_expert_application_revisions r
            ON r.revision_id = d.revision_id

        JOIN public.booking_expert_applications a
            ON a.application_id = r.application_id

        JOIN public.users admin
            ON admin.user_id = $2

        WHERE d.document_id = $1
          AND r.submitted_at IS NOT NULL
          AND admin.role = 'admin'
          AND admin.account_status = 'active'
          AND admin.email_verified = TRUE
          AND admin.user_id <> a.user_id
        `,
        [documentId, adminId]
    );

    return rows[0] ?? null;
}


// ============================================
// APPLICATION HISTORY
// ============================================

export async function listAdminApplicationReviews(
    applicationId,
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT
            review_id,
            application_id,
            revision_id,
            reviewer_user_id,
            decision,
            identity_verified,
            qualifications_verified,
            credentials_verified,
            experience_verified,
            verification_details,
            internal_notes,
            applicant_feedback,
            created_at
        FROM public.booking_expert_application_reviews
        WHERE application_id = $1
        ORDER BY created_at DESC
        LIMIT 100
        `,
        [applicationId]
    );

    return rows;
}


export async function listAdminInformationRequests(
    applicationId,
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT
            request_id,
            application_id,
            revision_id,
            review_id,
            request_type,
            request_message,
            requested_fields,
            status,
            applicant_response,
            response_revision_id,
            created_at,
            responded_at,
            resolved_at
        FROM public.booking_expert_application_information_requests
        WHERE application_id = $1
        ORDER BY created_at DESC
        LIMIT 100
        `,
        [applicationId]
    );

    return rows;
}


export async function listAdminApplicationEvents(
    applicationId,
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT
            event_id,
            application_id,
            revision_id,
            actor_user_id,
            actor_type,
            event_type,
            previous_status,
            next_status,
            metadata,
            created_at
        FROM public.booking_expert_application_events
        WHERE application_id = $1
        ORDER BY created_at DESC, event_id
        LIMIT 200
        `,
        [applicationId]
    );

    return rows;
}


// ============================================
// VOTING HISTORY
// ============================================

export async function listApplicationVotingRounds(
    applicationId,
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT
            vr.round_id,
            vr.application_id,
            vr.revision_id,
            vr.round_number,
            vr.opened_by,
            vr.status,
            vr.admin_count_snapshot,
            vr.required_approvals,
            vr.revision_hash,
            vr.final_review_id,
            vr.created_at,
            vr.finalized_at,

            COUNT(v.vote_id) FILTER (
                WHERE v.decision = 'approve'
            )::INTEGER AS approvals,

            COUNT(v.vote_id) FILTER (
                WHERE v.decision = 'reject'
            )::INTEGER AS rejections,

            COUNT(v.vote_id) FILTER (
                WHERE v.decision = 'information_requested'
            )::INTEGER AS information_requests,

            COUNT(v.vote_id)::INTEGER AS total_votes

        FROM public.booking_expert_application_voting_rounds vr

        LEFT JOIN public.booking_expert_application_votes v
            ON v.round_id = vr.round_id

        WHERE vr.application_id = $1

        GROUP BY vr.round_id

        ORDER BY vr.created_at DESC
        LIMIT 100
        `,
        [applicationId]
    );

    return rows;
}


export async function listApplicationRoundVotes(
    roundId,
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT
            v.vote_id,
            v.round_id,
            v.admin_id,
            u.username AS admin_username,
            v.decision,
            v.identity_verified,
            v.qualifications_verified,
            v.credentials_verified,
            v.experience_verified,
            v.verification_details,
            v.internal_notes,
            v.applicant_feedback,
            v.signed_at
        FROM public.booking_expert_application_votes v
        JOIN public.users u
            ON u.user_id = v.admin_id
        WHERE v.round_id = $1
        ORDER BY v.signed_at
        `,
        [roundId]
    );

    return rows;
}


export async function listApplicationRoundVoters(
    roundId,
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT
            av.admin_id,
            u.username,
            av.added_at
        FROM public.booking_expert_application_voters av
        JOIN public.users u
            ON u.user_id = av.admin_id
        WHERE av.round_id = $1
        ORDER BY u.username
        `,
        [roundId]
    );

    return rows;
}


// ============================================
// START REVIEW
// ============================================

export async function markApplicationUnderReview(
    applicationId,
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        UPDATE public.booking_expert_applications
        SET status = 'under_review'
        WHERE application_id = $1
          AND status = 'submitted'
        RETURNING
            application_id,
            user_id,
            status,
            updated_at
        `,
        [applicationId]
    );

    return rows[0] ?? null;
}


export async function findPendingVotingRound(
    applicationId,
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT
            round_id,
            application_id,
            revision_id,
            round_number,
            status,
            admin_count_snapshot,
            required_approvals,
            revision_hash,
            created_at
        FROM public.booking_expert_application_voting_rounds
        WHERE application_id = $1
          AND status = 'pending'
        FOR UPDATE
        `,
        [applicationId]
    );

    return rows[0] ?? null;
}


export async function createApplicationVotingRound(
    {
        applicationId,
        revisionId,
        adminId,
        adminCount,
        revisionHash
    },
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        INSERT INTO
            public.booking_expert_application_voting_rounds (
                application_id,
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
                SELECT COALESCE(MAX(round_number), 0) + 1
                FROM public.booking_expert_application_voting_rounds
                WHERE revision_id = $2
            ),
            $3,
            $4,
            $5
        )
        RETURNING
            round_id,
            application_id,
            revision_id,
            round_number,
            status,
            admin_count_snapshot,
            required_approvals,
            revision_hash,
            created_at
        `,
        [
            applicationId,
            revisionId,
            adminId,
            adminCount,
            revisionHash
        ]
    );

    return rows[0];
}


export async function insertApplicationVoterSnapshot(
    { roundId, adminIds },
    db
) {
    requireTransaction(db);

    const result = await db.query(
        `
        INSERT INTO
            public.booking_expert_application_voters (
                round_id,
                admin_id
            )
        SELECT
            $1::UUID,
            voter_id
        FROM unnest($2::UUID[]) AS voters(voter_id)
        `,
        [roundId, adminIds]
    );

    return result.rowCount;
}


// ============================================
// ADMIN APPLICATION EVENTS
// ============================================

export async function createAdminApplicationEvent(
    {
        applicationId,
        revisionId,
        adminId,
        eventType,
        previousStatus = null,
        nextStatus = null,
        metadata = {}
    },
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        INSERT INTO
            public.booking_expert_application_events (
                application_id,
                revision_id,
                actor_user_id,
                actor_type,
                event_type,
                previous_status,
                next_status,
                metadata
            )
        VALUES (
            $1, $2, $3, 'admin',
            $4, $5, $6, $7::JSONB
        )
        RETURNING event_id, created_at
        `,
        [
            applicationId,
            revisionId,
            adminId,
            eventType,
            previousStatus,
            nextStatus,
            JSON.stringify(metadata)
        ]
    );

    return rows[0];
}


export async function createAdminApplicationAuditLog(
    {
        adminId,
        action,
        targetId,
        reason = null,
        oldValue = null,
        newValue = null,
        metadata = {}
    },
    db
) {
    requireTransaction(db);

    await db.query(
        `
        INSERT INTO public.admin_audit_logs (
            admin_id,
            action,
            target_type,
            target_id,
            reason,
            old_value,
            new_value,
            metadata
        )
        VALUES (
            $1,
            $2,
            'expert_application',
            $3,
            $4,
            $5::JSONB,
            $6::JSONB,
            $7::JSONB
        )
        `,
        [
            adminId,
            action,
            targetId,
            reason,
            oldValue === null
                ? null
                : JSON.stringify(oldValue),
            newValue === null
                ? null
                : JSON.stringify(newValue),
            JSON.stringify(metadata)
        ]
    );
}