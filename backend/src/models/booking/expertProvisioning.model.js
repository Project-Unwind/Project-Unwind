import pool from "../../config/database.js";


// ============================================
// REQUIRE TRANSACTION CLIENT
// ============================================

const requireTransaction = (db) => {

    if (!db || db === pool) {

        throw new Error(
            "A transaction client is required for expert provisioning"
        );

    }

};


// ============================================
// VALIDATE ADMINISTRATOR SESSION
// ============================================

export const lockProvisioningAdminSession = async (
    {
        adminUserId,
        adminSessionId
    },
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT
            u.user_id,
            s.admin_access_session_id

        FROM public.users u

        INNER JOIN public.admin_access_sessions s
            ON s.admin_id = u.user_id

        WHERE u.user_id = $1::uuid

          AND s.admin_access_session_id = $2::uuid

          AND u.role = 'admin'

          AND u.account_status = 'active'

          AND u.email_verified = TRUE

          AND s.revoked_at IS NULL

          AND s.expires_at > clock_timestamp()

        FOR SHARE OF u, s
        `,
        [
            adminUserId,
            adminSessionId
        ]
    );

    return rows[0] || null;

};


// ============================================
// EXECUTE CONTROLLED DATABASE PROVISIONING
// ============================================
export const issueApprovedApplicationGrant = async (
    applicationId,
    db
) => {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT public.booking_issue_expert_access_grant(
            $1::uuid,
            $2::text,
            $3::integer
        ) AS grant_id
        `,
        [
            applicationId,
            "Automatic authorization following majority approval",
            24
        ]
    );

    return rows[0]?.grant_id ?? null;
};
export const provisionExpertFromGrant = async (
    grantId,
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT
            public.booking_provision_expert(
                $1::uuid
            ) AS expert_id
        `,
        [grantId]
    );

    return rows[0]?.expert_id ?? null;

};


// ============================================
// RETRIEVE NEWLY PROVISIONED EXPERT
// ============================================

export const findProvisionedExpert = async (
    expertId,
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT
            e.expert_id,
            e.user_id,
            e.expert_username,
            e.display_name,
            e.bio,
            e.specialization,
            e.onboarding_status,
            e.verified_email_version,
            e.is_listed,
            e.created_at,
            e.updated_at

        FROM public.booking_experts e

        WHERE e.expert_id = $1::uuid

          AND e.onboarding_status = 'invited'

          AND e.expert_username IS NULL

          AND e.expert_password_hash IS NULL

          AND e.verified_email_version IS NULL

          AND e.is_listed = FALSE

        LIMIT 1
        `,
        [expertId]
    );

    return rows[0] || null;

};

// ============================================
// VALIDATE EXISTING EXPERT ACCESS AUTHORIZATION
// ============================================

export const findExpertProvisioningAuthorization = async (
    expertId,
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT
            g.grant_id,
            g.application_id,
            g.revision_id,
            g.email_identity_version::text
                AS authorized_email_version,
            g.consumed_at,

            e.expert_id,
            e.user_id,
            e.onboarding_status,

            u.email_identity_version::text
                AS current_email_version

        FROM public.booking_expert_access_grants g

        INNER JOIN public.booking_experts e
            ON e.expert_id = g.consumed_expert_id

        INNER JOIN public.booking_expert_applications a
            ON a.application_id = g.application_id
            AND a.user_id = e.user_id

        INNER JOIN public.booking_expert_application_revisions r
            ON r.revision_id = g.revision_id
            AND r.application_id = a.application_id

        INNER JOIN public.users u
            ON u.user_id = e.user_id

        WHERE e.expert_id = $1::uuid

          AND g.status = 'consumed'

          AND g.consumed_at IS NOT NULL

          AND a.status = 'provisioned'

          AND a.provisioned_at IS NOT NULL

          AND r.submitted_at IS NOT NULL

          AND u.account_status = 'active'

          AND u.role IN ('user', 'admin')

          AND u.email_verified = TRUE

          AND u.email_identity_version =
              g.email_identity_version

          AND r.email_identity_version =
              g.email_identity_version

          AND LOWER(u.email) =
              LOWER(r.contact_email)

          AND e.onboarding_status IN (
              'invited',
              'otp_verified',
              'active'
          )

        LIMIT 1
        `,
        [expertId]
    );

    return rows[0] || null;

};

// ============================================
// INITIALIZE PROFESSIONAL PROFILE
// ============================================

export const initializeProvisionedExpertProfile = async (
    expertId,
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        INSERT INTO public.booking_expert_profiles (
            expert_id,
            source_application_id,
            publication_status
        )

        SELECT
            e.expert_id,
            a.application_id,
            'unpublished'

        FROM public.booking_experts e

        INNER JOIN public.booking_expert_access_grants g
            ON g.consumed_expert_id = e.expert_id

        INNER JOIN public.booking_expert_applications a
            ON a.application_id = g.application_id
            AND a.user_id = e.user_id

        WHERE e.expert_id = $1::uuid

          AND e.onboarding_status = 'invited'

          AND e.is_listed = FALSE

          AND g.status = 'consumed'

          AND a.status = 'provisioned'

        ON CONFLICT (expert_id)
        DO NOTHING

        RETURNING
            profile_id,
            expert_id,
            source_application_id,
            publication_status,
            created_at,
            updated_at
        `,
        [expertId]
    );

    return rows[0] || null;

};


// ============================================
// RETRIEVE INITIALIZED PROFESSIONAL PROFILE
// ============================================

export const findProvisionedExpertProfile = async (
    expertId,
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT
            p.profile_id,
            p.expert_id,
            p.source_application_id,
            p.publication_status,
            p.published_revision_id,
            p.created_at,
            p.updated_at

        FROM public.booking_expert_profiles p

        INNER JOIN public.booking_expert_access_grants g
            ON g.consumed_expert_id = p.expert_id
            AND g.application_id = p.source_application_id

        WHERE p.expert_id = $1::uuid

          AND g.status = 'consumed'

          AND p.publication_status = 'unpublished'

          AND p.published_revision_id IS NULL

        FOR UPDATE OF p
        `,
        [expertId]
    );

    return rows[0] || null;

};


// ============================================
// INITIALIZE PROFESSIONAL PROFILE REVISION
// ============================================

export const initializeExpertProfileRevision = async (
    {
        expertId,
        profileId
    },
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        INSERT INTO
            public.booking_expert_profile_revisions (
                profile_id,
                revision_number,
                source_application_revision_id,
                display_name,
                professional_category,
                professional_title,
                specialization,
                professional_summary,
                years_of_experience,
                country,
                state,
                city,
                languages,
                professional_details
            )

        SELECT
            p.profile_id,
            1,
            r.revision_id,
            r.full_name,
            r.professional_category,
            r.professional_title,
            r.specialization,
            r.professional_summary,
            r.years_of_experience,
            r.country,
            r.state,
            r.city,
            r.languages,
            r.professional_details

        FROM public.booking_expert_profiles p

        INNER JOIN public.booking_expert_access_grants g
            ON g.consumed_expert_id = p.expert_id
            AND g.application_id = p.source_application_id

        INNER JOIN
            public.booking_expert_application_revisions r
            ON r.revision_id = g.revision_id
            AND r.application_id = g.application_id

        WHERE p.profile_id = $1::uuid

          AND p.expert_id = $2::uuid

          AND p.publication_status = 'unpublished'

          AND p.published_revision_id IS NULL

          AND g.status = 'consumed'

          AND r.submitted_at IS NOT NULL

        ON CONFLICT (
            profile_id,
            revision_number
        )
        DO NOTHING

        RETURNING
            revision_id,
            profile_id,
            revision_number,
            source_application_revision_id,
            display_name,
            professional_category,
            professional_title,
            submitted_at
        `,
        [
            profileId,
            expertId
        ]
    );

    return rows[0] || null;

};


// ============================================
// RETRIEVE INITIAL PROFILE REVISION
// ============================================

export const findInitialExpertProfileRevision = async (
    profileId,
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT
            r.revision_id,
            r.profile_id,
            r.revision_number,
            r.source_application_revision_id,
            r.display_name,
            r.professional_category,
            r.professional_title,
            r.submitted_at

        FROM public.booking_expert_profile_revisions r

        INNER JOIN public.booking_expert_profiles p
            ON p.profile_id = r.profile_id

        INNER JOIN public.booking_expert_access_grants g
            ON g.consumed_expert_id = p.expert_id
            AND g.application_id = p.source_application_id
            AND g.revision_id =
                r.source_application_revision_id

        WHERE r.profile_id = $1::uuid

          AND r.revision_number = 1

          AND r.submitted_at IS NULL

          AND g.status = 'consumed'

          AND p.publication_status = 'unpublished'

          AND p.published_revision_id IS NULL

        FOR UPDATE OF r
        `,
        [profileId]
    );

    return rows[0] || null;

};
// ============================================
// INHERIT APPROVED APPLICATION QUALIFICATIONS
// ============================================

export const inheritExpertProfileQualifications = async (
    profileRevisionId,
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        INSERT INTO public.booking_expert_qualifications (
            revision_id,
            source_qualification_id,
            qualification_type,
            qualification_name,
            institution_name,
            specialization,
            completion_year
        )

        SELECT
            pr.revision_id,
            q.qualification_id,
            q.qualification_type,
            q.qualification_name,
            q.institution_name,
            q.specialization,
            q.completion_year

        FROM public.booking_expert_profile_revisions pr

        INNER JOIN public.booking_expert_profiles p
            ON p.profile_id = pr.profile_id

        INNER JOIN public.booking_expert_access_grants g
            ON g.consumed_expert_id = p.expert_id
            AND g.application_id = p.source_application_id
            AND g.revision_id =
                pr.source_application_revision_id

        INNER JOIN
            public.booking_expert_application_qualifications q
            ON q.revision_id = g.revision_id

        WHERE pr.revision_id = $1::uuid

          AND pr.revision_number = 1

          AND pr.submitted_at IS NULL

          AND p.publication_status = 'unpublished'

          AND g.status = 'consumed'

          AND q.qualification_type IN (
              'degree',
              'diploma',
              'certification',
              'training',
              'other'
          )

          AND NOT EXISTS (
              SELECT 1

              FROM public.booking_expert_qualifications existing

              WHERE existing.revision_id = pr.revision_id

                AND existing.source_qualification_id =
                    q.qualification_id
          )

        RETURNING
            qualification_id,
            source_qualification_id,
            qualification_type,
            qualification_name
        `,
        [profileRevisionId]
    );

    return rows;

};
// ============================================
// INHERIT APPROVED PROFESSIONAL CREDENTIALS
// ============================================

export const inheritExpertProfileCredentials = async (
    profileRevisionId,
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        INSERT INTO public.booking_expert_credentials (
            revision_id,
            source_qualification_id,
            credential_type,
            credential_name,
            issuing_authority,
            registration_number,
            issued_on,
            expires_on
        )

        SELECT
            pr.revision_id,
            q.qualification_id,
            q.qualification_type,
            q.qualification_name,

            COALESCE(
                NULLIF(BTRIM(q.issuing_authority), ''),
                q.institution_name
            ),

            q.registration_number,
            q.issued_on,
            q.expires_on

        FROM public.booking_expert_profile_revisions pr

        INNER JOIN public.booking_expert_profiles p
            ON p.profile_id = pr.profile_id

        INNER JOIN public.booking_expert_access_grants g
            ON g.consumed_expert_id = p.expert_id
            AND g.application_id = p.source_application_id
            AND g.revision_id =
                pr.source_application_revision_id

        INNER JOIN
            public.booking_expert_application_qualifications q
            ON q.revision_id = g.revision_id

        WHERE pr.revision_id = $1::uuid

          AND pr.revision_number = 1

          AND pr.submitted_at IS NULL

          AND p.publication_status = 'unpublished'

          AND g.status = 'consumed'

          AND q.qualification_type IN (
              'professional_registration',
              'professional_license'
          )

          AND NOT EXISTS (
              SELECT 1

              FROM public.booking_expert_credentials existing

              WHERE existing.revision_id = pr.revision_id

                AND existing.source_qualification_id =
                    q.qualification_id
          )

        RETURNING
            credential_id,
            source_qualification_id,
            credential_type,
            credential_name
        `,
        [profileRevisionId]
    );

    return rows;

};
// ============================================
// INHERIT APPROVED PRIVATE CREDENTIAL DOCUMENTS
// ============================================

export const inheritExpertProfileDocuments = async (
    profileRevisionId,
    db
) => {

    requireTransaction(db);

    const { rows } = await db.query(
        `
        INSERT INTO
            public.booking_expert_credential_documents (
                revision_id,
                credential_id,
                qualification_id,
                source_application_document_id,
                document_type,
                original_filename,
                mime_type,
                file_size_bytes,
                sha256_checksum,
                storage_provider,
                storage_asset_id,
                storage_public_id,
                storage_resource_type,
                storage_delivery_type,
                scan_status,
                scanned_at
            )

        SELECT
            pr.revision_id,
            c.credential_id,
            q.qualification_id,
            d.document_id,
            d.document_type,
            d.original_filename,
            d.mime_type,
            d.file_size_bytes,
            d.sha256_checksum,
            d.storage_provider,
            d.storage_asset_id,
            d.storage_public_id,
            d.storage_resource_type,
            d.storage_delivery_type,
            d.scan_status,
            d.scanned_at

        FROM public.booking_expert_profile_revisions pr

        INNER JOIN public.booking_expert_profiles p
            ON p.profile_id = pr.profile_id

        INNER JOIN public.booking_expert_access_grants g
            ON g.consumed_expert_id = p.expert_id
            AND g.application_id = p.source_application_id
            AND g.revision_id =
                pr.source_application_revision_id

        INNER JOIN
            public.booking_expert_application_documents d
            ON d.revision_id = g.revision_id

        LEFT JOIN public.booking_expert_qualifications q
            ON q.revision_id = pr.revision_id
            AND q.source_qualification_id =
                d.qualification_id

        LEFT JOIN public.booking_expert_credentials c
            ON c.revision_id = pr.revision_id
            AND c.source_qualification_id =
                d.qualification_id

        WHERE pr.revision_id = $1::uuid

          AND pr.revision_number = 1

          AND pr.submitted_at IS NULL

          AND p.publication_status = 'unpublished'

          AND g.status = 'consumed'

         AND d.scan_status IN ('pending', 'clean')

          AND d.storage_provider = 'cloudinary'

          AND d.storage_delivery_type = 'authenticated'

     AND d.document_type IN (
    'degree_certificate',
    'diploma_certificate',
    'professional_license',
    'registration_certificate',
    'experience_certificate',
    'training_certificate',
    'other'
)

          AND (
              (
                  q.qualification_id IS NOT NULL
                  AND c.credential_id IS NULL
              )
              OR
              (
                  q.qualification_id IS NULL
                  AND c.credential_id IS NOT NULL
              )
          )

          AND NOT EXISTS (
              SELECT 1

              FROM
                  public.booking_expert_credential_documents existing

              WHERE existing.revision_id = pr.revision_id

                AND existing.source_application_document_id =
                    d.document_id
          )

        ON CONFLICT (
            revision_id,
            storage_asset_id
        )
        DO NOTHING

        RETURNING
            document_id,
            qualification_id,
            credential_id,
            source_application_document_id,
            document_type,
            scan_status
        `,
        [profileRevisionId]
    );

    return rows;

};