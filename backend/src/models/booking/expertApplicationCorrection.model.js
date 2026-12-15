import pool from "../../config/database.js";

function requireTransaction(db) {
    if (!db || db === pool) {
        throw new Error(
            "A transaction client is required"
        );
    }
}


// ============================================
// CREATE CORRECTION REVISION
// ============================================

export async function createCorrectionRevision({
    applicationId,
    sourceRevisionId,
    email,
    emailIdentityVersion
}, db) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            INSERT INTO
                public.booking_expert_application_revisions (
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
                    declaration_accepted
                )
            SELECT
                application_id,
                revision_number + 1,
                full_name,
                $3,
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
                $4,
                FALSE
            FROM public.booking_expert_application_revisions
            WHERE application_id = $1
              AND revision_id = $2
              AND submitted_at IS NOT NULL
            RETURNING
                revision_id,
                application_id,
                revision_number,
                created_at
        `,
        [
            applicationId,
            sourceRevisionId,
            email,
            emailIdentityVersion
        ]
    );

    return rows[0] ?? null;
}


// ============================================
// COPY QUALIFICATIONS
// ============================================

export async function copyRevisionQualifications({
    sourceRevisionId,
    targetRevisionId
}, db) {
    requireTransaction(db);

    const { rows: qualifications } = await db.query(
        `
            SELECT
                qualification_id,
                qualification_type,
                qualification_name,
                institution_name,
                specialization,
                completion_year,
                registration_number,
                issuing_authority,
                issued_on,
                expires_on,
                additional_details
            FROM public.booking_expert_application_qualifications
            WHERE revision_id = $1
        `,
        [sourceRevisionId]
    );

    const qualificationMap = new Map();

    for (const qualification of qualifications) {
        const { rows } = await db.query(
            `
                INSERT INTO
                    public.booking_expert_application_qualifications (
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
                        additional_details
                    )
                VALUES (
                    $1, $2, $3, $4, $5, $6,
                    $7, $8, $9, $10, $11::jsonb
                )
                RETURNING qualification_id
            `,
            [
                targetRevisionId,
                qualification.qualification_type,
                qualification.qualification_name,
                qualification.institution_name,
                qualification.specialization,
                qualification.completion_year,
                qualification.registration_number,
                qualification.issuing_authority,
                qualification.issued_on,
                qualification.expires_on,
                JSON.stringify(
                    qualification.additional_details
                )
            ]
        );

        qualificationMap.set(
            qualification.qualification_id,
            rows[0].qualification_id
        );
    }

    return qualificationMap;
}


// ============================================
// COPY CLEAN DOCUMENT REFERENCES
// ============================================

export async function copyRevisionDocuments({
    sourceRevisionId,
    targetRevisionId,
    qualificationMap
}, db) {
    requireTransaction(db);

    const { rows: documents } = await db.query(
        `
            SELECT
                document_id,
                qualification_id
            FROM public.booking_expert_application_documents
          WHERE revision_id = $1
  AND scan_status = 'clean'
  AND scanned_at IS NOT NULL
  AND storage_delivery_type = 'authenticated'
        `,
        [sourceRevisionId]
    );

    for (const document of documents) {
        const qualificationId =
            document.qualification_id
                ? qualificationMap.get(
                    document.qualification_id
                )
                : null;

        if (
            document.qualification_id &&
            !qualificationId
        ) {
            throw new Error(
                "Missing copied qualification reference"
            );
        }

        await db.query(
            `
                INSERT INTO
                    public.booking_expert_application_documents (
                        revision_id,
                        qualification_id,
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
                    $3,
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
                FROM public.booking_expert_application_documents
                WHERE document_id = $1
  AND revision_id = $4
  AND scan_status = 'clean'
  AND scanned_at IS NOT NULL
  AND storage_delivery_type = 'authenticated'
            `,
            [
                document.document_id,
                targetRevisionId,
                qualificationId,
                sourceRevisionId
            ]
        );
    }

    return documents.length;
}


// ============================================
// LIST OPEN INFORMATION REQUESTS
// ============================================

export async function listOpenInformationRequests(
    applicationId,
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            SELECT
                request_id,
                revision_id,
                request_type,
                request_message,
                requested_fields,
                created_at
            FROM
                public.booking_expert_application_information_requests
            WHERE application_id = $1
              AND status = 'open'
            ORDER BY created_at ASC
            FOR UPDATE
        `,
        [applicationId]
    );

    return rows;
}


// ============================================
// RESPOND TO INFORMATION REQUESTS
// ============================================

export async function respondToInformationRequests({
    applicationId,
    responseRevisionId,
    response
}, db) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            UPDATE
                public.booking_expert_application_information_requests
            SET
                status = 'responded',
                applicant_response = $3,
                response_revision_id = $2,
                responded_at = clock_timestamp()
            WHERE application_id = $1
              AND status = 'open'
            RETURNING request_id
        `,
        [
            applicationId,
            responseRevisionId,
            response
        ]
    );

    return rows;
}


// ============================================
// RESUBMIT APPLICATION
// ============================================

export async function markApplicationResubmitted(
    applicationId,
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            UPDATE public.booking_expert_applications
            SET
                status = 'submitted',
                submitted_at = clock_timestamp(),
                reviewed_at = NULL
            WHERE application_id = $1
              AND status = 'information_requested'
            RETURNING
                application_id,
                user_id,
                status,
                submitted_at,
                updated_at
        `,
        [applicationId]
    );

    return rows[0] ?? null;
}


// ============================================
// CANCEL UNRESOLVED INFORMATION REQUESTS
// ============================================

export async function cancelApplicationInformationRequests(
    applicationId,
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            UPDATE
                public.booking_expert_application_information_requests
            SET status = 'cancelled'
            WHERE application_id = $1
              AND status IN ('open', 'responded')
            RETURNING request_id
        `,
        [applicationId]
    );

    return rows;
}