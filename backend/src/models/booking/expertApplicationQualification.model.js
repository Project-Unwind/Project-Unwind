import pool from "../../config/database.js";

const QUALIFICATION_FIELDS = `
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
`;

function requireTransaction(db) {
    if (!db || db === pool) {
        throw new Error("A transaction client is required");
    }
}

function qualificationValues(data) {
    return [
        data.qualificationType,
        data.qualificationName,
        data.institutionName,
        data.specialization ?? null,
        data.completionYear ?? null,
        data.registrationNumber ?? null,
        data.issuingAuthority ?? null,
        data.issuedOn ?? null,
        data.expiresOn ?? null,
        JSON.stringify(data.additionalDetails ?? {})
    ];
}


// ============================================
// LIST QUALIFICATIONS
// ============================================

export async function listApplicationQualifications(
    revisionId,
    db = pool
) {
    const { rows } = await db.query(
        `
            SELECT ${QUALIFICATION_FIELDS}
            FROM public.booking_expert_application_qualifications
            WHERE revision_id = $1
            ORDER BY created_at ASC, qualification_id ASC
        `,
        [revisionId]
    );

    return rows;
}


// ============================================
// CREATE QUALIFICATION
// ============================================

export async function createApplicationQualification(
    { revisionId, data },
    db
) {
    requireTransaction(db);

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
            RETURNING ${QUALIFICATION_FIELDS}
        `,
        [
            revisionId,
            ...qualificationValues(data)
        ]
    );

    return rows[0];
}


// ============================================
// UPDATE QUALIFICATION
// ============================================

export async function updateApplicationQualification(
    { revisionId, qualificationId, data },
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            UPDATE
                public.booking_expert_application_qualifications
            SET
                qualification_type = $3,
                qualification_name = $4,
                institution_name = $5,
                specialization = $6,
                completion_year = $7,
                registration_number = $8,
                issuing_authority = $9,
                issued_on = $10,
                expires_on = $11,
                additional_details = $12::jsonb
            WHERE revision_id = $1
              AND qualification_id = $2
            RETURNING ${QUALIFICATION_FIELDS}
        `,
        [
            revisionId,
            qualificationId,
            ...qualificationValues(data)
        ]
    );

    return rows[0] ?? null;
}


// ============================================
// CHECK SUPPORTING DOCUMENTS
// ============================================

export async function qualificationHasDocuments(
    { revisionId, qualificationId },
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            SELECT EXISTS (
                SELECT 1
                FROM public.booking_expert_application_documents
                WHERE revision_id = $1
                  AND qualification_id = $2
            ) AS has_documents
        `,
        [revisionId, qualificationId]
    );

    return rows[0].has_documents;
}


// ============================================
// DELETE QUALIFICATION
// ============================================

export async function deleteApplicationQualification(
    { revisionId, qualificationId },
    db
) {
    requireTransaction(db);

    const { rows } = await db.query(
        `
            DELETE FROM
                public.booking_expert_application_qualifications
            WHERE revision_id = $1
              AND qualification_id = $2
            RETURNING qualification_id
        `,
        [revisionId, qualificationId]
    );

    return rows[0] ?? null;
}