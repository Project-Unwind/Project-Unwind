import pool from "../../config/database.js";

import AppError from "../../utils/AppError.js";

import {
    EXPERT_PROFILE_LIMITS
} from "../../validators/booking/expertProfile.validator.js";

import {
    lockOwnedExpertProfile,
    lockEditableProfileRevision
} from "./expertProfile.model.js";


// ============================================
// ENTITY CONFIGURATION
// ============================================

const QUALIFICATION = Object.freeze({

    table: "booking_expert_qualifications",

    id: "qualification_id",

    label: "Qualification",

    limit: EXPERT_PROFILE_LIMITS.MAX_QUALIFICATIONS,

    fields: Object.freeze([
        "qualification_type",
        "qualification_name",
        "institution_name",
        "specialization",
        "completion_year"
    ]),

    getValues: data => [
        data.qualificationType,
        data.qualificationName,
        data.institutionName,
        data.specialization ?? null,
        data.completionYear ?? null
    ]

});


const CREDENTIAL = Object.freeze({

    table: "booking_expert_credentials",

    id: "credential_id",

    label: "Credential",

    limit: EXPERT_PROFILE_LIMITS.MAX_CREDENTIALS,

    fields: Object.freeze([
        "credential_type",
        "credential_name",
        "issuing_authority",
        "registration_number",
        "issued_on",
        "expires_on"
    ]),

    getValues: data => [
        data.credentialType,
        data.credentialName,
        data.issuingAuthority,
        data.registrationNumber ?? null,
        data.issuedOn ?? null,
        data.expiresOn ?? null
    ]

});


// ============================================
// TRANSACTION REQUIREMENT
// ============================================

function requireTransaction(db) {

    if (!db || db === pool) {

        throw new Error(
            "Profile evidence mutations require a transaction client"
        );

    }

}


// ============================================
// SAFE ENTITY CONFIGURATION
// ============================================

function assertEntityConfiguration(entity) {

    if (
        entity !== QUALIFICATION &&
        entity !== CREDENTIAL
    ) {

        throw new Error(
            "Unsupported profile evidence entity"
        );

    }

}


// ============================================
// BUILD EXPLICIT FIELD PROJECTION
// ============================================

function getEntityFields(entity, alias = "") {

    assertEntityConfiguration(entity);

    const prefix =
        alias ? `${alias}.` : "";

    return [

        entity.id,

        "revision_id",

        "source_qualification_id",

        ...entity.fields,

        "created_at"

    ]
        .map(field => `${prefix}${field}`)
        .join(", ");

}


// ============================================
// AUTHORIZE EDITABLE PROFILE REVISION
// ============================================

async function authorizeEditableRevision(
    context,
    db
) {

    requireTransaction(db);

    const profile =
        await lockOwnedExpertProfile(
            {
                profileId: context.profileId,
                expertId: context.expertId
            },
            db
        );

    if (!profile) {

        throw new AppError(
            "Professional profile not found",
            404
        );

    }

    const revision =
        await lockEditableProfileRevision(
            {
                profileId: context.profileId,
                revisionId: context.revisionId,
                expertId: context.expertId
            },
            db
        );

    if (!revision) {

        throw new AppError(
            "Professional profile revision is not editable",
            409
        );

    }

    return revision;

}


// ============================================
// LIST OWNED EVIDENCE
// ============================================

async function listOwnedEvidence(
    entity,
    {
        profileId,
        revisionId,
        expertId
    },
    db = pool
) {

    assertEntityConfiguration(entity);

    const { rows } = await db.query(
        `
        SELECT
            ${getEntityFields(entity, "e")},

            (
                SELECT COUNT(*)::integer

                FROM booking_expert_credential_documents d

                WHERE d.revision_id = e.revision_id
                  AND d.${entity.id} = e.${entity.id}

            ) AS document_count,

            (
                SELECT COUNT(*)::integer

                FROM booking_expert_credential_documents d

                WHERE d.revision_id = e.revision_id
                  AND d.${entity.id} = e.${entity.id}
                  AND d.scan_status = 'clean'
                  AND d.scanned_at IS NOT NULL
                  AND d.delivery_type = 'authenticated'

            ) AS clean_document_count

        FROM ${entity.table} e

        JOIN booking_expert_profile_revisions r
          ON r.revision_id = e.revision_id

        JOIN booking_expert_profiles p
          ON p.profile_id = r.profile_id

        WHERE p.profile_id = $1
          AND r.revision_id = $2
          AND p.expert_id = $3

        ORDER BY
            e.created_at ASC,
            e.${entity.id} ASC
        `,
        [
            profileId,
            revisionId,
            expertId
        ]
    );

    return rows;

}


// ============================================
// LOCK OWNED EVIDENCE RECORD
// ============================================

async function lockOwnedEvidence(
    entity,
    {
        profileId,
        revisionId,
        expertId,
        recordId
    },
    db
) {

    assertEntityConfiguration(entity);

    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT ${getEntityFields(entity, "e")}

        FROM ${entity.table} e

        JOIN booking_expert_profile_revisions r
          ON r.revision_id = e.revision_id

        JOIN booking_expert_profiles p
          ON p.profile_id = r.profile_id

        WHERE p.profile_id = $1
          AND r.revision_id = $2
          AND p.expert_id = $3
          AND e.${entity.id} = $4
          AND r.submitted_at IS NULL

        FOR UPDATE OF e
        `,
        [
            profileId,
            revisionId,
            expertId,
            recordId
        ]
    );

    return rows[0] || null;

}


// ============================================
// CHECK LINKED DOCUMENTS
// ============================================

async function evidenceHasDocuments(
    entity,
    {
        revisionId,
        recordId
    },
    db
) {

    assertEntityConfiguration(entity);

    requireTransaction(db);

    const { rows } = await db.query(
        `
        SELECT EXISTS (

            SELECT 1

            FROM booking_expert_credential_documents d

            WHERE d.revision_id = $1
              AND d.${entity.id} = $2

        ) AS has_documents
        `,
        [
            revisionId,
            recordId
        ]
    );

    return rows[0].has_documents === true;

}


// ============================================
// CREATE EVIDENCE RECORD
// ============================================

async function createEvidence(
    entity,
    context,
    data,
    db
) {

    assertEntityConfiguration(entity);

    await authorizeEditableRevision(
        context,
        db
    );

    const countResult = await db.query(
        `
        SELECT COUNT(*)::integer AS total

        FROM ${entity.table}

        WHERE revision_id = $1
        `,
        [context.revisionId]
    );

    if (
        countResult.rows[0].total >= entity.limit
    ) {

        throw new AppError(
            `Maximum ${entity.label.toLowerCase()} limit reached`,
            409
        );

    }

    const values =
        entity.getValues(data);

    const placeholders =
        values.map(
            (_, index) => `$${index + 2}`
        );

    const { rows } = await db.query(
        `
        INSERT INTO ${entity.table} (

            revision_id,

            ${entity.fields.join(", ")}

        )

        VALUES (

            $1,

            ${placeholders.join(", ")}

        )

        RETURNING ${getEntityFields(entity)}
        `,
        [
            context.revisionId,
            ...values
        ]
    );

    return rows[0] || null;

}


// ============================================
// UPDATE EVIDENCE RECORD
// ============================================

async function updateEvidence(
    entity,
    context,
    data,
    db
) {

    assertEntityConfiguration(entity);

    await authorizeEditableRevision(
        context,
        db
    );

    const existing =
        await lockOwnedEvidence(
            entity,
            context,
            db
        );

    if (!existing) {

        throw new AppError(
            `${entity.label} not found`,
            404
        );

    }

    // Evidence must be removed before changing
    // the professional claim it supports.

    const hasDocuments =
        await evidenceHasDocuments(
            entity,
            context,
            db
        );

    if (hasDocuments) {

        throw new AppError(
            `Remove supporting documents before editing this ${entity.label.toLowerCase()}`,
            409
        );

    }

    const values =
        entity.getValues(data);

    const assignments =
        entity.fields.map(
            (field, index) =>
                `${field} = $${index + 3}`
        );

    const { rows } = await db.query(
        `
        UPDATE ${entity.table}

        SET

            ${assignments.join(", ")},

            source_qualification_id = NULL

        WHERE revision_id = $1
          AND ${entity.id} = $2

        RETURNING ${getEntityFields(entity)}
        `,
        [
            context.revisionId,
            context.recordId,
            ...values
        ]
    );

    return rows[0] || null;

}


// ============================================
// DELETE EVIDENCE RECORD
// ============================================

async function deleteEvidence(
    entity,
    context,
    db
) {

    assertEntityConfiguration(entity);

    await authorizeEditableRevision(
        context,
        db
    );

    const existing =
        await lockOwnedEvidence(
            entity,
            context,
            db
        );

    if (!existing) {

        throw new AppError(
            `${entity.label} not found`,
            404
        );

    }

    const hasDocuments =
        await evidenceHasDocuments(
            entity,
            context,
            db
        );

    if (hasDocuments) {

        throw new AppError(
            `Remove supporting documents before deleting this ${entity.label.toLowerCase()}`,
            409
        );

    }

    const { rows } = await db.query(
        `
        DELETE FROM ${entity.table}

        WHERE revision_id = $1
          AND ${entity.id} = $2

        RETURNING
            ${entity.id},
            revision_id
        `,
        [
            context.revisionId,
            context.recordId
        ]
    );

    return rows[0] || null;

}


// ============================================
// QUALIFICATION OPERATIONS
// ============================================

export async function listProfileQualifications(
    context,
    db = pool
) {

    return listOwnedEvidence(
        QUALIFICATION,
        context,
        db
    );

}


export async function createProfileQualification(
    context,
    data,
    db
) {

    return createEvidence(
        QUALIFICATION,
        context,
        data,
        db
    );

}


export async function updateProfileQualification(
    context,
    data,
    db
) {

    return updateEvidence(
        QUALIFICATION,
        {
            ...context,

            recordId:
                context.qualificationId
        },
        data,
        db
    );

}


export async function deleteProfileQualification(
    context,
    db
) {

    return deleteEvidence(
        QUALIFICATION,
        {
            ...context,

            recordId:
                context.qualificationId
        },
        db
    );

}


// ============================================
// CREDENTIAL OPERATIONS
// ============================================

export async function listProfileCredentials(
    context,
    db = pool
) {

    return listOwnedEvidence(
        CREDENTIAL,
        context,
        db
    );

}


export async function createProfileCredential(
    context,
    data,
    db
) {

    return createEvidence(
        CREDENTIAL,
        context,
        data,
        db
    );

}


export async function updateProfileCredential(
    context,
    data,
    db
) {

    return updateEvidence(
        CREDENTIAL,
        {
            ...context,

            recordId:
                context.credentialId
        },
        data,
        db
    );

}


export async function deleteProfileCredential(
    context,
    db
) {

    return deleteEvidence(
        CREDENTIAL,
        {
            ...context,

            recordId:
                context.credentialId
        },
        db
    );

}


// ============================================
// LIST PROFILE EVIDENCE FOR READINESS
// ============================================

export async function getProfileProfessionalEvidence(
    context,
    db = pool
) {

    const qualifications =
        await listProfileQualifications(
            context,
            db
        );

    const credentials =
        await listProfileCredentials(
            context,
            db
        );

    return {

        qualifications,

        credentials,

        qualificationCount:
            qualifications.length,

        credentialCount:
            credentials.length,

        qualificationsWithoutDocuments:
            qualifications
                .filter(
                    item =>
                        item.clean_document_count === 0
                )
                .map(
                    item => item.qualification_id
                ),

        credentialsWithoutDocuments:
            credentials
                .filter(
                    item =>
                        item.clean_document_count === 0
                )
                .map(
                    item => item.credential_id
                )

    };

}