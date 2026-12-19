import pool from "../../config/database.js";
import AppError from "../../utils/AppError.js";

import {
  uploadExpertDocument,
  deleteExpertDocumentAsset,
  retrieveExpertDocument
} from "./expertDocument.service.js";
import {
    authorizeEditableApplication
} from "./expertApplication.service.js";

import {
    authorizeActiveProfileExpert,
    authorizeEditableProfile
} from "./expertProfile.service.js";
import {
    MAX_APPLICATION_DOCUMENTS,
    APPLICATION_DOCUMENT_SLOTS,
    QUALIFICATION_EVIDENCE_TYPES,
    getApplicationDocumentSlot
} from "../../config/booking/expertApplicationPolicy.js";
import {
    EXPERT_PROFILE_LIMITS,
    expertProfileDocumentBodySchema
} from "../../validators/booking/expertProfile.validator.js";
import {
  
  createApplicationDocument,
  createProfileDocument,
  findApplicationDocumentForOwner,
  findProfileDocumentForExpert,
  removeOwnedApplicationDocument,
  removeOwnedProfileDocument
} from "../../models/booking/expertDocument.model.js";

import {
    applicationDocumentUploadSchema
} from "../../validators/booking/expertDocument.validator.js";


// =====================================================
// TRANSACTION HELPER
// =====================================================

async function withTransaction(operation) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const result = await operation(client);

    await client.query("COMMIT");

    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}


// =====================================================
// UPLOAD ORCHESTRATION
// =====================================================

async function storeDraftDocument({
  file,
  context,
  authorize,
  persist
}) {
  // Preliminary authorization before external upload.
  await withTransaction(async (db) => {
    const draft = await authorize(db);

    if (!draft) {
      throw new AppError(
        "Editable revision not found",
        404
      );
    }
  });

  const metadata = await uploadExpertDocument({
    file,
    context
  });

  // Recheck ownership and revision status after upload.
  // No database locks are held during Cloudinary requests.

  let persistenceAttempted = false;

  try {
    return await withTransaction(async (db) => {
      const draft = await authorize(db);

      if (!draft) {
        throw new AppError(
          "Editable revision is no longer available",
          409
        );
      }

      persistenceAttempted = true;

      return persist(metadata, db);
    });
  } catch (error) {
    // Only immediately delete when persistence was
    // never attempted. Otherwise retain for reconciliation
    // because the transaction outcome may be uncertain.

    if (!persistenceAttempted) {
      try {
        await deleteExpertDocumentAsset({
          publicId: metadata.storagePublicId,
          resourceType: metadata.storageResourceType
        });
      } catch {
        console.error({
          event: "expert_document_cleanup_required"
        });
      }
    } else {
      console.error({
        event: "expert_document_reconciliation_required"
      });
    }

    throw error;
  }
}


// =====================================================
// APPLICATION DOCUMENT UPLOAD
// =====================================================

export async function uploadApplicationDraftDocument({
    applicationId,
    revisionId,
    userId,
    file,
    input
}) {
   const data =
    applicationDocumentUploadSchema.parse(input);

const slot = getApplicationDocumentSlot(
    data.documentType
);

if (!slot) {
    throw new AppError(
        "Unsupported document category",
        400
    );
}

const requiresQualification = [
    "academic",
    "registration",
    "additional"
].includes(slot);

if (
    requiresQualification &&
    !data.qualificationId
) {
    throw new AppError(
        "Link this document to its corresponding qualification",
        400
    );
}

if (
    slot === "identity" &&
    data.qualificationId
) {
    throw new AppError(
        "Identity proof cannot be linked to a qualification",
        400
    );
}

    return storeDraftDocument({
        file,
        context: "application",

        authorize: async (db) => {
            const draft =
                await authorizeEditableApplication(
                    {
                        applicationId,
                        revisionId,
                        userId
                    },
                    db
                );

           const { rows } = await db.query(
    `
        SELECT
            COUNT(*)::integer AS total,

            COUNT(*) FILTER (
                WHERE document_type::text = ANY($2::text[])
            )::integer AS slot_total

        FROM public.booking_expert_application_documents

        WHERE revision_id = $1
    `,
    [
        revisionId,
        APPLICATION_DOCUMENT_SLOTS[slot]
    ]
);

if (rows[0].total >= MAX_APPLICATION_DOCUMENTS) {
    throw new AppError(
        "A maximum of five documents is allowed",
        409
    );
}

if (rows[0].slot_total > 0) {
    throw new AppError(
        "Remove the existing document in this category before uploading another",
        409
    );
}

if (data.qualificationId) {

    const qualification = await db.query(
        `
            SELECT
                qualification_id,
                qualification_type

            FROM public.booking_expert_application_qualifications

            WHERE revision_id = $1
              AND qualification_id = $2
        `,
        [
            revisionId,
            data.qualificationId
        ]
    );

    if (!qualification.rows.length) {
        throw new AppError(
            "Qualification not found",
            404
        );
    }

    if (requiresQualification) {

        const allowedTypes =
            QUALIFICATION_EVIDENCE_TYPES[
                qualification.rows[0].qualification_type
            ] || [];

        if (!allowedTypes.includes(data.documentType)) {
            throw new AppError(
                "Document type does not match the selected qualification",
                400
            );
        }
    }
}

            return draft;
        },

        persist: (metadata, db) =>
            createApplicationDocument(
                {
                    revisionId,
                    qualificationId:
                        data.qualificationId,
                    documentType:
                        data.documentType,
                    metadata
                },
                db
            )
    });
}

// =====================================================
// PROFILE DOCUMENT UPLOAD
// =====================================================

export async function uploadProfileDraftDocument({
    profileId,
    revisionId,
    expertId,
    sessionId,
    file,
    input
}) {

    const validation =
        expertProfileDocumentBodySchema.safeParse(input);

    if (!validation.success) {

        throw new AppError(
            validation.error.issues[0]?.message ||
            "Invalid profile document information",
            400
        );

    }

    const data = validation.data;

    return storeDraftDocument({

        file,

        context: "profile",

        authorize: async (db) => {

            // Lock order:
            // Expert -> User -> Profile -> Revision

            const authorization =
                await authorizeEditableProfile(
                    {
                        profileId,
                        revisionId,
                        expertId,
                        sessionId
                    },
                    db
                );

            // Enforce the document limit while
            // holding the editable revision lock.

            const countResult = await db.query(
                `
                SELECT COUNT(*)::integer AS total

                FROM public.booking_expert_credential_documents

                WHERE revision_id = $1
                `,
                [revisionId]
            );

            if (
                countResult.rows[0].total >=
                EXPERT_PROFILE_LIMITS.MAX_DOCUMENTS
            ) {

                throw new AppError(
                    "Maximum professional profile document limit reached",
                    409
                );

            }

            // Verify qualification ownership.

            if (data.qualificationId) {

                const { rows } = await db.query(
                    `
                    SELECT qualification_id

                    FROM public.booking_expert_qualifications

                    WHERE revision_id = $1
                      AND qualification_id = $2
                    `,
                    [
                        revisionId,
                        data.qualificationId
                    ]
                );

                if (!rows.length) {

                    throw new AppError(
                        "Professional qualification not found",
                        404
                    );

                }

            }

            // Verify credential ownership.

            if (data.credentialId) {

                const { rows } = await db.query(
                    `
                    SELECT credential_id

                    FROM public.booking_expert_credentials

                    WHERE revision_id = $1
                      AND credential_id = $2
                    `,
                    [
                        revisionId,
                        data.credentialId
                    ]
                );

                if (!rows.length) {

                    throw new AppError(
                        "Professional credential not found",
                        404
                    );

                }

            }

            return authorization;

        },

        persist: async (metadata, db) => {

            const document =
                await createProfileDocument(
                    {
                        revisionId,

                        qualificationId:
                            data.qualificationId ?? null,

                        credentialId:
                            data.credentialId ?? null,

                        documentType:
                            data.documentType,

                        metadata
                    },
                    db
                );

            if (!document) {

                throw new AppError(
                    "Unable to persist professional profile document",
                    500
                );

            }

            return {

                documentId:
                    document.document_id,

                revisionId,

                qualificationId:
                    data.qualificationId ?? null,

                credentialId:
                    data.credentialId ?? null,

                documentType:
                    data.documentType,

                scanStatus:
                    document.scan_status,

                uploaded:
                    true

            };

        }

    });

}


// =====================================================
// AUTHORIZED DOCUMENT RETRIEVAL
// =====================================================

export async function getApplicationDocument({
  documentId,
  userId
}) {
  const document =
    await findApplicationDocumentForOwner(
      documentId,
      userId
    );

  if (!document) {
    throw new AppError("Document not found", 404);
  }

  return retrieveExpertDocument(document);
}

// =====================================================
// AUTHORIZE PROFILE DOCUMENT ACCESS
// =====================================================

async function authorizeProfileDocument({
    profileId,
    revisionId,
    documentId,
    expertId,
    sessionId
}, db) {

    await authorizeActiveProfileExpert(
        expertId,
        db,
        sessionId
    );

    const { rows } = await db.query(
        `
        SELECT d.document_id

        FROM public.booking_expert_credential_documents d

        JOIN public.booking_expert_profile_revisions r
          ON r.revision_id = d.revision_id

        JOIN public.booking_expert_profiles p
          ON p.profile_id = r.profile_id

        WHERE d.document_id = $1
          AND r.revision_id = $2
          AND p.profile_id = $3
          AND p.expert_id = $4

          AND p.publication_status IN (
              'unpublished',
              'published'
          )
        `,
        [
            documentId,
            revisionId,
            profileId,
            expertId
        ]
    );

    if (!rows.length) {

        throw new AppError(
            "Professional profile document not found",
            404
        );

    }

    const document =
        await findProfileDocumentForExpert(
            documentId,
            expertId,
            db
        );

    if (!document) {

        throw new AppError(
            "Professional profile document not found",
            404
        );

    }

if (
    !["pending", "clean"].includes(
        document.scan_status
    ) ||
    document.storage_delivery_type !== "authenticated"
) {
    throw new AppError(
        "This document is unavailable",
        409
    );
}

    return document;

}


// =====================================================
// SECURE PROFILE DOCUMENT RETRIEVAL
// =====================================================

export async function getProfileDocument({
    profileId,
    revisionId,
    documentId,
    expertId,
    sessionId
}) {

    const context = {
        profileId,
        revisionId,
        documentId,
        expertId,
        sessionId
    };

    // Authorize before contacting external storage.

    const document =
        await withTransaction(
            db =>
                authorizeProfileDocument(
                    context,
                    db
                )
        );

    // Retrieve and verify the private document.
    // No database locks are held during retrieval.

    const result =
        await retrieveExpertDocument(document);

    // Revalidate authorization before returning
    // the retrieved document to the controller.

    await withTransaction(async db => {

        const currentDocument =
            await authorizeProfileDocument(
                context,
                db
            );

        if (
            currentDocument.storage_asset_id !==
                document.storage_asset_id ||

            currentDocument.storage_public_id !==
                document.storage_public_id ||

            currentDocument.sha256_checksum !==
                document.sha256_checksum ||

            currentDocument.file_size_bytes !==
                document.file_size_bytes
        ) {

            throw new AppError(
                "Document changed during retrieval",
                409
            );

        }

    });

    return result;

}


// =====================================================
// DRAFT DOCUMENT REMOVAL
// =====================================================

export async function deleteApplicationDraftDocument({
    documentId,
    userId
}) {
    return withTransaction(async (db) => {
        const { rows } = await db.query(
            `
                SELECT
                    a.application_id,
                    r.revision_id
                FROM public.booking_expert_application_documents d
                JOIN public.booking_expert_application_revisions r
                    ON r.revision_id = d.revision_id
                JOIN public.booking_expert_applications a
                    ON a.application_id = r.application_id
                WHERE d.document_id = $1
                  AND a.user_id = $2
            `,
            [documentId, userId]
        );

        const target = rows[0];

        if (!target) {
            throw new AppError(
                "Document not found",
                404
            );
        }

        await authorizeEditableApplication(
            {
                applicationId:
                    target.application_id,
                revisionId:
                    target.revision_id,
                userId
            },
            db
        );

        const document =
            await removeOwnedApplicationDocument(
                { documentId, userId },
                db
            );

        if (!document) {
            throw new AppError(
                "Editable document not found",
                404
            );
        }

        return {
            documentId: document.document_id,
            removed: true,
            storageCleanupPending: true
        };
    });
}

export async function deleteProfileDraftDocument({
    profileId,
    revisionId,
    documentId,
    expertId,
    sessionId
}) {

    return withTransaction(async db => {

        // Enforce active expert authorization,
        // ownership and editable revision status.

        await authorizeEditableProfile(
            {
                profileId,
                revisionId,
                expertId,
                sessionId
            },
            db
        );

        // Verify that the requested document belongs
        // to the exact authorized revision.

        const { rows } = await db.query(
            `
            SELECT document_id

            FROM public.booking_expert_credential_documents

            WHERE document_id = $1
              AND revision_id = $2

            FOR UPDATE
            `,
            [
                documentId,
                revisionId
            ]
        );

        if (!rows.length) {

            throw new AppError(
                "Professional profile document not found",
                404
            );

        }

        const document =
            await removeOwnedProfileDocument(
                {
                    documentId,
                    expertId
                },
                db
            );

        if (!document) {

            throw new AppError(
                "Editable professional profile document not found",
                404
            );

        }

        // Do not immediately delete the Cloudinary asset.
        // Historical revisions or the original application
        // may still reference the same private document.

        return {

            documentId:
                document.document_id,

            profileId,

            revisionId,

            removed:
                true,

            storageCleanupPending:
                true

        };

    });

}