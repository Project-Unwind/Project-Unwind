import pool from "../../config/database.js";


// ============================================
// SELECT FIELDS
// ============================================

const APPLICATION_FIELDS = `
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
    a.provisioned_at
`;

const REVISION_FIELDS = `
    r.revision_id,
    r.application_id,
    r.revision_number,
    r.full_name,
    r.contact_email,
    r.contact_phone,
    r.professional_category,
    r.professional_title,
    r.specialization,
    r.years_of_experience,
    r.professional_summary,
    r.motivation,
    r.country,
    r.state,
    r.city,
    r.languages,
    r.professional_details,
    r.email_identity_version,
    r.declaration_accepted,
    r.declaration_version,
    r.declaration_accepted_at,
    r.created_at,
    r.updated_at,
    r.submitted_at
`;


// ============================================
// REQUIRE TRANSACTION
// ============================================

function requireTransaction(db) {
    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required"
        );
    }
}


// ============================================
// LOCK APPLICANT IDENTITY
// ============================================

export async function lockApplicantIdentity(
    userId,
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            SELECT
                u.user_id,
                u.email,
                u.role,
                u.account_status,
                u.email_verified,
                u.email_identity_version,
                p.full_name
            FROM public.users u
            LEFT JOIN public.user_profiles p
                ON p.user_id = u.user_id
            WHERE u.user_id = $1
            FOR UPDATE OF u
        `,
        [userId]
    );

    return rows[0] ?? null;
}


// ============================================
// FIND ACTIVE APPLICATION
// ============================================

export async function findActiveApplication(
    userId,
    db = pool
) {
    const { rows } = await db.query(
        `
            SELECT ${APPLICATION_FIELDS}
            FROM public.booking_expert_applications a
            WHERE a.user_id = $1
              AND a.status IN (
                  'draft',
                  'submitted',
                  'under_review',
                  'information_requested',
                  'approved',
                  'provisioned'
              )
            LIMIT 1
        `,
        [userId]
    );

    return rows[0] ?? null;
}


// ============================================
// CREATE APPLICATION
// ============================================

export async function createApplication(
    userId,
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            INSERT INTO
                public.booking_expert_applications (
                    user_id,
                    status
                )
            VALUES ($1, 'draft')
            RETURNING
                application_id,
                user_id,
                status,
                created_at,
                updated_at
        `,
        [userId]
    );

    return rows[0];
}


// ============================================
// CREATE INITIAL REVISION
// ============================================

export async function createInitialRevision(
    {
        applicationId,
        fullName,
        contactEmail,
        emailIdentityVersion
    },
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            INSERT INTO
                public.booking_expert_application_revisions (
                    application_id,
                    revision_number,
                    full_name,
                    contact_email,
                    email_identity_version
                )
            VALUES ($1, 1, $2, $3, $4)
            RETURNING
                revision_id,
                application_id,
                revision_number,
                full_name,
                contact_email,
                created_at
        `,
        [
            applicationId,
            fullName,
            contactEmail,
            emailIdentityVersion
        ]
    );

    return rows[0];
}


// ============================================
// FIND OWNED APPLICATION
// ============================================

export async function findOwnedApplication(
    applicationId,
    userId,
    db = pool
) {
    const { rows } = await db.query(
        `
            SELECT ${APPLICATION_FIELDS}
            FROM public.booking_expert_applications a
            WHERE a.application_id = $1
              AND a.user_id = $2
            LIMIT 1
        `,
        [applicationId, userId]
    );

    return rows[0] ?? null;
}


// ============================================
// LOCK OWNED APPLICATION
// ============================================

export async function lockOwnedApplication(
    applicationId,
    userId,
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            SELECT ${APPLICATION_FIELDS}
            FROM public.booking_expert_applications a
            WHERE a.application_id = $1
              AND a.user_id = $2
            FOR UPDATE
        `,
        [applicationId, userId]
    );

    return rows[0] ?? null;
}


// ============================================
// FIND LATEST REVISION
// ============================================

export async function findLatestApplicationRevision(
    applicationId,
    userId,
    db = pool
) {
    const { rows } = await db.query(
        `
            SELECT ${REVISION_FIELDS}
            FROM
                public.booking_expert_application_revisions r
            JOIN
                public.booking_expert_applications a
                ON a.application_id = r.application_id
            WHERE a.application_id = $1
              AND a.user_id = $2
            ORDER BY r.revision_number DESC
            LIMIT 1
        `,
        [applicationId, userId]
    );

    return rows[0] ?? null;
}


// ============================================
// UPDATE PERSONAL INFORMATION
// ============================================

export async function updatePersonalInformation(
    {
        applicationId,
        revisionId,
        userId,
        data
    },
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            UPDATE
                public.booking_expert_application_revisions r
            SET
                full_name = $4,
                contact_phone = $5,
                country = $6,
                state = $7,
                city = $8,
                languages = $9::jsonb,
                declaration_accepted = FALSE,
                declaration_version = NULL,
                declaration_accepted_at = NULL
            FROM public.booking_expert_applications a
            WHERE r.revision_id = $2
              AND r.application_id = $1
              AND a.application_id = r.application_id
              AND a.user_id = $3
              AND a.status IN (
                  'draft',
                  'information_requested'
              )
              AND r.submitted_at IS NULL
            RETURNING ${REVISION_FIELDS}
        `,
        [
            applicationId,
            revisionId,
            userId,
            data.fullName,
            data.contactPhone ?? null,
            data.country,
            data.state ?? null,
            data.city,
            JSON.stringify(data.languages)
        ]
    );

    return rows[0] ?? null;
}


// ============================================
// UPDATE PROFESSIONAL INFORMATION
// ============================================

export async function updateProfessionalInformation(
    {
        applicationId,
        revisionId,
        userId,
        data
    },
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            UPDATE
                public.booking_expert_application_revisions r
            SET
                professional_category = $4,
                professional_title = $5,
                specialization = $6,
                years_of_experience = $7,
                professional_summary = $8,
                motivation = $9,
                professional_details = $10::jsonb,
                declaration_accepted = FALSE,
                declaration_version = NULL,
                declaration_accepted_at = NULL
            FROM public.booking_expert_applications a
            WHERE r.revision_id = $2
              AND r.application_id = $1
              AND a.application_id = r.application_id
              AND a.user_id = $3
              AND a.status IN (
                  'draft',
                  'information_requested'
              )
              AND r.submitted_at IS NULL
            RETURNING ${REVISION_FIELDS}
        `,
        [
            applicationId,
            revisionId,
            userId,
            data.professionalCategory,
            data.professionalTitle,
            data.specialization ?? null,
            data.yearsOfExperience,
            data.professionalSummary,
            data.motivation,
            JSON.stringify(
                data.professionalDetails ?? {}
            )
        ]
    );

    return rows[0] ?? null;
}


// ============================================
// APPLICATION HISTORY
// ============================================

export async function listOwnedApplications(
    userId,
    db = pool
) {
    const { rows } = await db.query(
        `
            SELECT ${APPLICATION_FIELDS}
            FROM public.booking_expert_applications a
            WHERE a.user_id = $1
            ORDER BY a.created_at DESC
            LIMIT 50
        `,
        [userId]
    );

    return rows;
}


// ============================================
// APPLICATION AUDIT EVENT
// ============================================

export async function createApplicationEvent(
    {
        applicationId,
        revisionId = null,
        actorUserId,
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
                $1, $2, $3,
                'applicant',
                $4, $5, $6, $7::jsonb
            )
            RETURNING
                event_id,
                event_type,
                created_at
        `,
        [
            applicationId,
            revisionId,
            actorUserId,
            eventType,
            previousStatus,
            nextStatus,
            JSON.stringify(metadata)
        ]
    );

    return rows[0];
}
// ============================================
// LOCK EDITABLE REVISION
// ============================================

export async function lockEditableApplicationRevision(
    { applicationId, revisionId },
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            SELECT ${REVISION_FIELDS}
            FROM
                public.booking_expert_application_revisions r
            WHERE r.application_id = $1
              AND r.revision_id = $2
              AND r.submitted_at IS NULL
            FOR UPDATE
        `,
        [applicationId, revisionId]
    );

    return rows[0] ?? null;
}


// ============================================
// INVALIDATE PREVIOUS DECLARATION
// ============================================

export async function invalidateApplicationDeclaration(
    revisionId,
    db
) {
    requireTransaction(db);

    await db.query(
        `
            UPDATE
                public.booking_expert_application_revisions
            SET
                declaration_accepted = FALSE,
                declaration_version = NULL,
                declaration_accepted_at = NULL
            WHERE revision_id = $1
              AND submitted_at IS NULL
        `,
        [revisionId]
    );
}


// ============================================
// REFRESH VERIFIED EMAIL IDENTITY
// ============================================

export async function refreshApplicationEmailIdentity(
    {
        revisionId,
        email,
        emailIdentityVersion
    },
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            UPDATE
                public.booking_expert_application_revisions r
            SET
                contact_email = $2,
                email_identity_version = $3,
                declaration_accepted = FALSE,
                declaration_version = NULL,
                declaration_accepted_at = NULL
            WHERE revision_id = $1
              AND submitted_at IS NULL
            RETURNING ${REVISION_FIELDS}
        `,
        [
            revisionId,
            email,
            emailIdentityVersion
        ]
    );

    return rows[0] ?? null;
}
// ============================================
// ACCEPT APPLICATION DECLARATION
// ============================================

export async function acceptApplicationDeclaration(
    { revisionId, declarationVersion },
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            UPDATE
                public.booking_expert_application_revisions r
            SET
                declaration_accepted = TRUE,
                declaration_version = $2,
                declaration_accepted_at = clock_timestamp()
            WHERE revision_id = $1
              AND submitted_at IS NULL
            RETURNING ${REVISION_FIELDS}
        `,
        [revisionId, declarationVersion]
    );

    return rows[0] ?? null;
}


// ============================================
// SUBMIT APPLICATION REVISION
// ============================================

export async function markApplicationRevisionSubmitted(
    revisionId,
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            UPDATE
                public.booking_expert_application_revisions r
            SET
                submitted_at = clock_timestamp()
            WHERE revision_id = $1
              AND submitted_at IS NULL
              AND declaration_accepted = TRUE
            RETURNING ${REVISION_FIELDS}
        `,
        [revisionId]
    );

    return rows[0] ?? null;
}


// ============================================
// SUBMIT APPLICATION
// ============================================

export async function markApplicationSubmitted(
    applicationId,
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            UPDATE public.booking_expert_applications a
            SET
                status = 'submitted',
                submitted_at = clock_timestamp()
            WHERE application_id = $1
              AND status = 'draft'
            RETURNING ${APPLICATION_FIELDS}
        `,
        [applicationId]
    );

    return rows[0] ?? null;
}


// ============================================
// WITHDRAW APPLICATION
// ============================================

export async function markApplicationWithdrawn(
    applicationId,
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            UPDATE public.booking_expert_applications a
            SET
                status = 'withdrawn',
                withdrawn_at = clock_timestamp()
            WHERE application_id = $1
              AND status IN (
                  'draft',
                  'submitted',
                  'under_review',
                  'information_requested'
              )
            RETURNING ${APPLICATION_FIELDS}
        `,
        [applicationId]
    );

    return rows[0] ?? null;
}