import pool from "../../config/database.js";


// ============================================
// TRANSACTION REQUIREMENT
// ============================================

const requireTransaction = (db) => {
    if (!db || db === pool) {
        throw new Error(
            "Profile mutations require a transaction client"
        );
    }
};


// ============================================
// PROFILE FIELD PROJECTION
// ============================================

const PROFILE_FIELDS = `
    p.profile_id,
    p.expert_id,
    p.source_application_id,
    p.publication_status,
    p.published_revision_id,
    p.published_at,
    p.created_at,
    p.updated_at
`;

const REVISION_FIELDS = `
    r.revision_id,
    r.profile_id,
    r.revision_number,
    r.source_application_revision_id,
    r.display_name,
    r.professional_category,
    r.professional_title,
    r.specialization,
    r.professional_summary,
    r.biography,
    r.years_of_experience,
    r.country,
    r.state,
    r.city,
    r.languages,
    r.professional_details,
    r.profile_image_asset_id,
    r.profile_image_public_id,
    r.created_at,
    r.updated_at,
    r.submitted_at
`;


// ============================================
// FIND CURRENT EXPERT PROFILE
// ============================================

export async function findCurrentExpertProfile(
    expertId,
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT ${PROFILE_FIELDS}

        FROM booking_expert_profiles p

        WHERE p.expert_id = $1

        LIMIT 1
        `,
        [expertId]
    );

    return rows[0] || null;
}


// ============================================
// FIND OWNED PROFILE
// ============================================

export async function findOwnedExpertProfile(
    { profileId, expertId },
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT ${PROFILE_FIELDS}

        FROM booking_expert_profiles p

        WHERE p.profile_id = $1
          AND p.expert_id = $2

        LIMIT 1
        `,
        [profileId, expertId]
    );

    return rows[0] || null;
}


// ============================================
// LOCK EXPERT PROFILE
// ============================================

export async function lockOwnedExpertProfile(
    { profileId, expertId },
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT ${PROFILE_FIELDS}

        FROM booking_expert_profiles p

        WHERE p.profile_id = $1
          AND p.expert_id = $2

        FOR UPDATE OF p
        `,
        [profileId, expertId]
    );

    return rows[0] || null;
}


// ============================================
// FIND LATEST PROFILE REVISION
// ============================================

export async function findLatestProfileRevision(
    { profileId, expertId },
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT ${REVISION_FIELDS}

        FROM booking_expert_profile_revisions r

        JOIN booking_expert_profiles p
          ON p.profile_id = r.profile_id

        WHERE r.profile_id = $1
          AND p.expert_id = $2

        ORDER BY r.revision_number DESC

        LIMIT 1
        `,
        [profileId, expertId]
    );

    return rows[0] || null;
}


// ============================================
// FIND SPECIFIC OWNED REVISION
// ============================================

export async function findOwnedProfileRevision(
    { profileId, revisionId, expertId },
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT ${REVISION_FIELDS}

        FROM booking_expert_profile_revisions r

        JOIN booking_expert_profiles p
          ON p.profile_id = r.profile_id

        WHERE r.profile_id = $1
          AND r.revision_id = $2
          AND p.expert_id = $3

        LIMIT 1
        `,
        [profileId, revisionId, expertId]
    );

    return rows[0] || null;
}


// ============================================
// LOCK EDITABLE PROFILE REVISION
// ============================================

export async function lockEditableProfileRevision(
    { profileId, revisionId, expertId },
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT ${REVISION_FIELDS}

        FROM booking_expert_profile_revisions r

        JOIN booking_expert_profiles p
          ON p.profile_id = r.profile_id

        WHERE r.profile_id = $1
          AND r.revision_id = $2
          AND p.expert_id = $3

          AND r.submitted_at IS NULL

          AND p.publication_status IN (
              'unpublished',
              'published'
          )

          AND NOT EXISTS (
              SELECT 1
              FROM booking_expert_profile_revisions newer

              WHERE newer.profile_id = r.profile_id
                AND newer.revision_number >
                    r.revision_number
          )

        FOR UPDATE OF r
        `,
        [profileId, revisionId, expertId]
    );

    return rows[0] || null;
}


// ============================================
// FIND EXISTING DRAFT
// ============================================

export async function findProfileDraft(
    { profileId, expertId },
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT ${REVISION_FIELDS}

        FROM booking_expert_profile_revisions r

        JOIN booking_expert_profiles p
          ON p.profile_id = r.profile_id

        WHERE r.profile_id = $1
          AND p.expert_id = $2
          AND r.submitted_at IS NULL

        LIMIT 1
        `,
        [profileId, expertId]
    );

    return rows[0] || null;
}


// ============================================
// FIND LATEST PROFILE REVIEW
// ============================================

export async function findLatestProfileReview(
    { profileId, revisionId, expertId },
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT
            review.review_id,
            review.profile_id,
            review.revision_id,
            review.decision,
            review.qualifications_verified,
            review.credentials_verified,
            review.professional_details_verified,
            review.expert_feedback,
            review.created_at

        FROM booking_expert_profile_reviews review

        JOIN booking_expert_profiles p
          ON p.profile_id = review.profile_id

        WHERE review.profile_id = $1
          AND review.revision_id = $2
          AND p.expert_id = $3

        ORDER BY
            review.created_at DESC,
            review.review_id DESC

        LIMIT 1
        `,
        [profileId, revisionId, expertId]
    );

    return rows[0] || null;
}


// ============================================
// LIST PROFILE REVISION HISTORY
// ============================================

export async function listProfileRevisionHistory(
    {
        profileId,
        expertId,
        page = 1,
        limit = 20
    },
    db = pool
) {
    if (
        !Number.isInteger(page) ||
        page < 1 ||
        page > 10000 ||
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 50
    ) {
        throw new Error("Invalid profile history pagination");
    }

    const offset = (page - 1) * limit;

    const countResult = await db.query(
        `
        SELECT COUNT(*)::integer AS total

        FROM booking_expert_profile_revisions r

        JOIN booking_expert_profiles p
          ON p.profile_id = r.profile_id

        WHERE r.profile_id = $1
          AND p.expert_id = $2
        `,
        [profileId, expertId]
    );

    const { rows } = await db.query(
        `
        SELECT
            r.revision_id,
            r.revision_number,
            r.display_name,
            r.professional_category,
            r.professional_title,
            r.created_at,
            r.updated_at,
            r.submitted_at,

            COALESCE(
                p.published_revision_id = r.revision_id,
                FALSE
            ) AS is_published_revision,

            latest_review.decision AS review_decision,
            latest_review.created_at AS reviewed_at

        FROM booking_expert_profile_revisions r

        JOIN booking_expert_profiles p
          ON p.profile_id = r.profile_id

        LEFT JOIN LATERAL (
            SELECT
                review.decision,
                review.created_at

            FROM booking_expert_profile_reviews review

            WHERE review.profile_id = r.profile_id
              AND review.revision_id = r.revision_id

            ORDER BY
                review.created_at DESC,
                review.review_id DESC

            LIMIT 1
        ) latest_review ON TRUE

        WHERE r.profile_id = $1
          AND p.expert_id = $2

        ORDER BY r.revision_number DESC

        LIMIT $3
        OFFSET $4
        `,
        [profileId, expertId, limit, offset]
    );

    const total = countResult.rows[0].total;

    return {
        revisions: rows,

        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit)
        }
    };
}


// ============================================
// CREATE NEXT PROFILE DRAFT
// ============================================

export async function createNextProfileRevision(
    {
        profileId,
        expertId,
        sourceRevisionId
    },
    db
) {
    requireTransaction(db);

    const profile = await lockOwnedExpertProfile(
        { profileId, expertId },
        db
    );

    if (
        !profile ||
        !["unpublished", "published"]
            .includes(profile.publication_status)
    ) {
        return null;
    }

    const { rows } = await db.query(
        `
        INSERT INTO booking_expert_profile_revisions (
            profile_id,
            revision_number,
            source_application_revision_id,
            display_name,
            professional_category,
            professional_title,
            specialization,
            professional_summary,
            biography,
            years_of_experience,
            country,
            state,
            city,
            languages,
            professional_details,
            profile_image_asset_id,
            profile_image_public_id
        )

        SELECT
            source.profile_id,
            source.revision_number + 1,
            source.source_application_revision_id,
            source.display_name,
            source.professional_category,
            source.professional_title,
            source.specialization,
            source.professional_summary,
            source.biography,
            source.years_of_experience,
            source.country,
            source.state,
            source.city,
            source.languages,
            source.professional_details,
            source.profile_image_asset_id,
            source.profile_image_public_id

        FROM booking_expert_profile_revisions source

        JOIN booking_expert_profiles p
          ON p.profile_id = source.profile_id

        WHERE source.profile_id = $1
          AND p.expert_id = $2
          AND source.revision_id = $3
          AND source.submitted_at IS NOT NULL

          AND EXISTS (
              SELECT 1
              FROM booking_expert_profile_reviews review

              WHERE review.profile_id = source.profile_id
                AND review.revision_id = source.revision_id
          )

          AND NOT EXISTS (
              SELECT 1
              FROM booking_expert_profile_revisions newer

              WHERE newer.profile_id = source.profile_id
                AND newer.revision_number >
                    source.revision_number
          )

          AND NOT EXISTS (
              SELECT 1
              FROM booking_expert_profile_revisions draft

              WHERE draft.profile_id = source.profile_id
                AND draft.submitted_at IS NULL
          )

        RETURNING
            revision_id,
            profile_id,
            revision_number,
            source_application_revision_id,
            submitted_at,
            created_at,
            updated_at
        `,
        [profileId, expertId, sourceRevisionId]
    );

    return rows[0] || null;
}


// ============================================
// VERIFY REVISION COPY CONTEXT
// ============================================

async function lockRevisionCopyContext(
    {
        profileId,
        expertId,
        sourceRevisionId,
        targetRevisionId
    },
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT target.revision_id

        FROM booking_expert_profile_revisions target

        JOIN booking_expert_profiles p
          ON p.profile_id = target.profile_id

        JOIN booking_expert_profile_revisions source
          ON source.profile_id = target.profile_id

        WHERE p.profile_id = $1
          AND p.expert_id = $2
          AND source.revision_id = $3
          AND target.revision_id = $4

          AND p.publication_status IN (
              'unpublished',
              'published'
          )

          AND source.submitted_at IS NOT NULL
          AND target.submitted_at IS NULL

          AND target.revision_number =
              source.revision_number + 1

          AND NOT EXISTS (
              SELECT 1
              FROM booking_expert_profile_revisions newer

              WHERE newer.profile_id = target.profile_id
                AND newer.revision_number >
                    target.revision_number
          )

        FOR UPDATE OF target
        `,
        [
            profileId,
            expertId,
            sourceRevisionId,
            targetRevisionId
        ]
    );

    if (!rows[0]) {
        throw new Error("Invalid profile revision copy context");
    }
}


// ============================================
// COPY QUALIFICATIONS, CREDENTIALS AND DOCUMENTS
// ============================================

export async function copyProfileRevisionEvidence(
    context,
    db
) {
    requireTransaction(db);

    await lockRevisionCopyContext(context, db);

    const {
        sourceRevisionId,
        targetRevisionId
    } = context;

    // Prevent repeated copying into an existing draft.

    const existing = await db.query(
        `
        SELECT EXISTS (
            SELECT 1
            FROM booking_expert_qualifications
            WHERE revision_id = $1

            UNION ALL

            SELECT 1
            FROM booking_expert_credentials
            WHERE revision_id = $1

            UNION ALL

            SELECT 1
            FROM booking_expert_credential_documents
            WHERE revision_id = $1
        ) AS has_evidence
        `,
        [targetRevisionId]
    );

    if (existing.rows[0].has_evidence) {
        throw new Error(
            "Target revision already contains evidence"
        );
    }

    // Generate explicit old-to-new identifier mappings.
    // This preserves document ownership even when
    // multiple qualifications contain identical data.

    const qualificationResult = await db.query(
        `
        WITH source_rows AS MATERIALIZED (
            SELECT
                q.*,
                gen_random_uuid() AS new_id

            FROM booking_expert_qualifications q

            WHERE q.revision_id = $1
        ),

        inserted AS (
            INSERT INTO booking_expert_qualifications (
                qualification_id,
                revision_id,
                source_qualification_id,
                qualification_type,
                qualification_name,
                institution_name,
                specialization,
                completion_year
            )

            SELECT
                new_id,
                $2,
                source_qualification_id,
                qualification_type,
                qualification_name,
                institution_name,
                specialization,
                completion_year

            FROM source_rows

            RETURNING qualification_id
        )

        SELECT
            source_rows.qualification_id AS old_id,
            inserted.qualification_id AS new_id

        FROM source_rows

        JOIN inserted
          ON inserted.qualification_id =
             source_rows.new_id
        `,
        [sourceRevisionId, targetRevisionId]
    );


    const credentialResult = await db.query(
        `
        WITH source_rows AS MATERIALIZED (
            SELECT
                c.*,
                gen_random_uuid() AS new_id

            FROM booking_expert_credentials c

            WHERE c.revision_id = $1
        ),

        inserted AS (
            INSERT INTO booking_expert_credentials (
                credential_id,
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
                new_id,
                $2,
                source_qualification_id,
                credential_type,
                credential_name,
                issuing_authority,
                registration_number,
                issued_on,
                expires_on

            FROM source_rows

            RETURNING credential_id
        )

        SELECT
            source_rows.credential_id AS old_id,
            inserted.credential_id AS new_id

        FROM source_rows

        JOIN inserted
          ON inserted.credential_id =
             source_rows.new_id
        `,
        [sourceRevisionId, targetRevisionId]
    );


    const qualificationMap =
        qualificationResult.rows;

    const credentialMap =
        credentialResult.rows;


    // Copy private asset references rather than
    // uploading duplicate Cloudinary files.

    const documentResult = await db.query(
        `
        WITH qualification_map AS (
            SELECT *
            FROM jsonb_to_recordset($3::jsonb)
            AS mapping(old_id uuid, new_id uuid)
        ),

        credential_map AS (
            SELECT *
            FROM jsonb_to_recordset($4::jsonb)
            AS mapping(old_id uuid, new_id uuid)
        )

        INSERT INTO booking_expert_credential_documents (
            revision_id,
            qualification_id,
            credential_id,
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
            $2,
            qm.new_id,
            cm.new_id,
            d.source_application_document_id,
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

        FROM booking_expert_credential_documents d

        LEFT JOIN qualification_map qm
          ON qm.old_id = d.qualification_id

        LEFT JOIN credential_map cm
          ON cm.old_id = d.credential_id

        WHERE d.revision_id = $1

          AND d.scan_status = 'clean'
          AND d.scanned_at IS NOT NULL
          AND d.storage_delivery_type = 'authenticated'

          AND (
              (
                  qm.new_id IS NOT NULL
                  AND cm.new_id IS NULL
              )
              OR
              (
                  qm.new_id IS NULL
                  AND cm.new_id IS NOT NULL
              )
          )

        RETURNING document_id
        `,
        [
            sourceRevisionId,
            targetRevisionId,
            JSON.stringify(qualificationMap),
            JSON.stringify(credentialMap)
        ]
    );


    // Verify that every eligible document was copied.
    // A mismatch must roll back the entire revision.

    const expectedDocuments = await db.query(
        `
        SELECT COUNT(*)::integer AS total

        FROM booking_expert_credential_documents

        WHERE revision_id = $1
          AND scan_status = 'clean'
          AND scanned_at IS NOT NULL
          AND storage_delivery_type = 'authenticated'
        `,
        [sourceRevisionId]
    );

    if (
        documentResult.rowCount !==
        expectedDocuments.rows[0].total
    ) {
        throw new Error(
            "Profile document inheritance is incomplete"
        );
    }

    return {
        copiedQualifications:
            qualificationResult.rowCount,

        copiedCredentials:
            credentialResult.rowCount,

        copiedDocuments:
            documentResult.rowCount
    };
}


// ============================================
// UPDATE PROFESSIONAL INFORMATION
// ============================================

export async function updateProfileInformation(
    {
        profileId,
        revisionId,
        expertId,
        information
    },
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        UPDATE booking_expert_profile_revisions r

        SET
            display_name = $4,
            professional_category = $5,
            professional_title = $6,
            specialization = $7,
            professional_summary = $8,
            biography = $9,
            years_of_experience = $10,
            country = $11,
            state = $12,
            city = $13,
            languages = $14::jsonb,
            professional_details = $15::jsonb,
            updated_at = clock_timestamp()

        FROM booking_expert_profiles p

        WHERE r.profile_id = p.profile_id
          AND r.profile_id = $1
          AND r.revision_id = $2
          AND p.expert_id = $3
          AND r.submitted_at IS NULL

          AND p.publication_status IN (
              'unpublished',
              'published'
          )

          AND NOT EXISTS (
              SELECT 1
              FROM booking_expert_profile_revisions newer

              WHERE newer.profile_id = r.profile_id
                AND newer.revision_number >
                    r.revision_number
          )

        RETURNING ${REVISION_FIELDS}
        `,
        [
            profileId,
            revisionId,
            expertId,

            information.displayName,
            information.professionalCategory,
            information.professionalTitle,
            information.specialization ?? null,
            information.professionalSummary,
            information.biography ?? null,
            information.yearsOfExperience,
            information.country,
            information.state ?? null,
            information.city,

            JSON.stringify(information.languages),

            JSON.stringify(
                information.professionalDetails ?? {}
            )
        ]
    );

    return rows[0] || null;
}


// ============================================
// GET PROFILE EVIDENCE SUMMARY
// ============================================

export async function getProfileEvidenceSummary(
    { profileId, revisionId, expertId },
    db = pool
) {
    const { rows } = await db.query(
        `
        SELECT
            r.revision_id,

            (
                SELECT COUNT(*)::integer

                FROM booking_expert_qualifications q

                WHERE q.revision_id = r.revision_id
            ) AS qualification_count,

            (
                SELECT COUNT(*)::integer

                FROM booking_expert_credentials c

                WHERE c.revision_id = r.revision_id
            ) AS credential_count,

            (
                SELECT COUNT(*)::integer

                FROM booking_expert_credential_documents d

                WHERE d.revision_id = r.revision_id
            ) AS document_count,

            (
                SELECT COUNT(*)::integer

                FROM booking_expert_credential_documents d

                WHERE d.revision_id = r.revision_id
                  AND d.scan_status = 'clean'
                  AND d.scanned_at IS NOT NULL
                  AND d.storage_delivery_type = 'authenticated'
            ) AS clean_document_count,

            (
                SELECT COUNT(*)::integer

                FROM booking_expert_credential_documents d

                WHERE d.revision_id = r.revision_id
                  AND (
                      d.scan_status <> 'clean'
                      OR d.scanned_at IS NULL
                      OR d.storage_delivery_type <> 'authenticated'
                  )
            ) AS unsafe_document_count,

            (
                SELECT COUNT(*)::integer

                FROM booking_expert_credentials c

                WHERE c.revision_id = r.revision_id
                  AND c.expires_on IS NOT NULL
                  AND c.expires_on < CURRENT_DATE
            ) AS expired_credential_count

        FROM booking_expert_profile_revisions r

        JOIN booking_expert_profiles p
          ON p.profile_id = r.profile_id

        WHERE r.profile_id = $1
          AND r.revision_id = $2
          AND p.expert_id = $3
        `,
        [profileId, revisionId, expertId]
    );

    return rows[0] || null;
}


// ============================================
// SUBMIT PROFILE REVISION
// ============================================

export async function markProfileRevisionSubmitted(
    { profileId, revisionId, expertId },
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
        UPDATE booking_expert_profile_revisions r

        SET
            submitted_at = clock_timestamp(),
            updated_at = clock_timestamp()

        FROM booking_expert_profiles p

        WHERE r.profile_id = p.profile_id
          AND r.profile_id = $1
          AND r.revision_id = $2
          AND p.expert_id = $3

          AND r.submitted_at IS NULL

          AND p.publication_status IN (
              'unpublished',
              'published'
          )

          AND NOT EXISTS (
              SELECT 1
              FROM booking_expert_profile_revisions newer

              WHERE newer.profile_id = r.profile_id
                AND newer.revision_number >
                    r.revision_number
          )

          AND NOT EXISTS (
              SELECT 1
              FROM booking_expert_credential_documents d

              WHERE d.revision_id = r.revision_id

                AND (
                    d.scan_status <> 'clean'
                    OR d.scanned_at IS NULL
                    OR d.storage_delivery_type <> 'authenticated'
                )
          )

          AND NOT EXISTS (
              SELECT 1
              FROM booking_expert_credentials c

              WHERE c.revision_id = r.revision_id
                AND c.expires_on IS NOT NULL
                AND c.expires_on < CURRENT_DATE
          )

        RETURNING ${REVISION_FIELDS}
        `,
        [profileId, revisionId, expertId]
    );

    return rows[0] || null;
}