import pool from "../../config/database.js";

import AppError from "../../utils/AppError.js";

import {
    findAdminApplicationDocument,
    createAdminApplicationAuditLog
} from "../../models/booking/adminExpertApplication.model.js";

import {
    retrieveExpertDocument
} from "./expertDocument.service.js";

import {
    assertEligibleReviewAdmin
} from "./adminExpertApplication.service.js";


export async function getAdminExpertApplicationDocument({
    documentId,
    adminId,
    adminSessionId
}) {
    if (!adminSessionId) {
        throw new AppError(
            "Verified administrator session required",
            403
        );
    }

    await assertEligibleReviewAdmin(adminId);

    const document =
        await findAdminApplicationDocument(
            documentId,
            adminId
        );

    if (!document) {
        throw new AppError(
            "Document not found",
            404
        );
    }

    if (document.storage_provider !== "cloudinary") {
        throw new AppError(
            "Unsupported document storage provider",
            500
        );
    }

    if (document.scan_status !== "clean") {
        throw new AppError(
            "Document is unavailable for viewing",
            409
        );
    }

    // External retrieval occurs outside a DB transaction.

    const retrievedDocument =
        await retrieveExpertDocument(document);

    const db = await pool.connect();

    try {
        await db.query("BEGIN");

        // Revalidate administrator and session
        // after the external download.

        await assertEligibleReviewAdmin(
            adminId,
            db
        );

        const sessionResult = await db.query(
            `
            SELECT admin_access_session_id
            FROM public.admin_access_sessions
            WHERE admin_access_session_id = $1
              AND admin_id = $2
              AND revoked_at IS NULL
              AND expires_at > clock_timestamp()
            FOR SHARE
            `,
            [adminSessionId, adminId]
        );

        if (sessionResult.rowCount !== 1) {
            throw new AppError(
                "Administrator session is no longer valid",
                401
            );
        }

        const currentDocument =
            await findAdminApplicationDocument(
                documentId,
                adminId,
                db
            );

        if (
            !currentDocument ||
            currentDocument.scan_status !== "clean" ||
            currentDocument.sha256_checksum !==
                document.sha256_checksum
        ) {
            throw new AppError(
                "Document is no longer available",
                409
            );
        }

        await createAdminApplicationAuditLog(
            {
                adminId,

                action:
                    "expert_application_document_accessed",

                targetId:
                    document.application_id,

                metadata: {
                    documentId,

                    revisionId:
                        document.revision_id,

                    adminSessionId,

                    documentType:
                        document.document_type
                }
            },
            db
        );

        await db.query("COMMIT");

        return retrievedDocument;

    } catch (error) {
        await db.query("ROLLBACK").catch(() => {});

        throw error;

    } finally {
        db.release();
    }
}