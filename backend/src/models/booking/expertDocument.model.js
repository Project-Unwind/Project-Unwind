import pool from "../../config/database.js";

// =====================================================
// APPLICATION DOCUMENTS
// =====================================================

export async function createApplicationDocument(
  {
    revisionId,
    qualificationId = null,
    documentType,
    metadata
  },
  db = pool
) {
  const result = await db.query(
    `
      INSERT INTO public.booking_expert_application_documents (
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
storage_delivery_type
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        'cloudinary', $8, $9, $10,
        'authenticated'
      )
      RETURNING
        document_id,
        revision_id,
        qualification_id,
        document_type,
        original_filename,
        mime_type,
        file_size_bytes,
        scan_status,
        created_at
    `,
    [
      revisionId,
      qualificationId,
      documentType,
      metadata.originalFilename,
      metadata.mimeType,
      metadata.fileSizeBytes,
      metadata.sha256Checksum,
      metadata.storageAssetId,
      metadata.storagePublicId,
      metadata.storageResourceType
    ]
  );

  return result.rows[0];
}

export async function findApplicationDocumentForOwner(
  documentId,
  userId,
  db = pool
) {
  const result = await db.query(
    `
      SELECT
        d.document_id,
        d.revision_id,
        d.document_type,
        d.original_filename,
        d.mime_type,
        d.file_size_bytes,
        d.sha256_checksum,
        d.storage_asset_id,
        d.storage_public_id,
        d.storage_resource_type,
        d.storage_delivery_type,
        d.scan_status,
        r.submitted_at
      FROM public.booking_expert_application_documents d
      JOIN public.booking_expert_application_revisions r
        ON r.revision_id = d.revision_id
      JOIN public.booking_expert_applications a
        ON a.application_id = r.application_id
      WHERE d.document_id = $1
        AND a.user_id = $2
      LIMIT 1
    `,
    [documentId, userId]
  );

  return result.rows[0] ?? null;
}

export async function listApplicationDocumentsForOwner(
  revisionId,
  userId,
  db = pool
) {
  const result = await db.query(
    `
      SELECT
        d.document_id,
        d.qualification_id,
        d.document_type,
        d.original_filename,
        d.mime_type,
        d.file_size_bytes,
        d.scan_status,
        d.created_at
      FROM public.booking_expert_application_documents d
      JOIN public.booking_expert_application_revisions r
        ON r.revision_id = d.revision_id
      JOIN public.booking_expert_applications a
        ON a.application_id = r.application_id
      WHERE d.revision_id = $1
        AND a.user_id = $2
      ORDER BY d.created_at DESC
    `,
    [revisionId, userId]
  );

  return result.rows;
}

// =====================================================
// PROFESSIONAL PROFILE DOCUMENTS
// =====================================================

export async function createProfileDocument(
  {
    revisionId,
    qualificationId = null,
    credentialId = null,
    documentType,
    metadata
  },
  db = pool
) {
  const result = await db.query(
    `
      INSERT INTO public.booking_expert_credential_documents (
        revision_id,
        qualification_id,
        credential_id,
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
        scan_status
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8,
        'cloudinary', $9, $10, $11,
        'authenticated'
      )
      RETURNING
        document_id,
        revision_id,
        qualification_id,
        credential_id,
        document_type,
        original_filename,
        mime_type,
        file_size_bytes,
        scan_status,
        created_at
    `,
    [
      revisionId,
      qualificationId,
      credentialId,
      documentType,
      metadata.originalFilename,
      metadata.mimeType,
      metadata.fileSizeBytes,
      metadata.sha256Checksum,
      metadata.storageAssetId,
      metadata.storagePublicId,
      metadata.storageResourceType
    ]
  );

  return result.rows[0];
}

export async function findProfileDocumentForExpert(
  documentId,
  expertId,
  db = pool
) {
  const result = await db.query(
    `
      SELECT
        d.document_id,
        d.revision_id,
        d.document_type,
        d.original_filename,
        d.mime_type,
        d.file_size_bytes,
        d.sha256_checksum,
        d.storage_asset_id,
        d.storage_public_id,
        d.storage_resource_type,
        d.storage_delivery_type,
        d.scan_status,
d.scanned_at,
r.submitted_at
      FROM public.booking_expert_credential_documents d
      JOIN public.booking_expert_profile_revisions r
        ON r.revision_id = d.revision_id
      JOIN public.booking_expert_profiles p
        ON p.profile_id = r.profile_id
      WHERE d.document_id = $1
        AND p.expert_id = $2
      LIMIT 1
    `,
    [documentId, expertId]
  );

  return result.rows[0] ?? null;
}

export async function listProfileDocumentsForExpert(
  revisionId,
  expertId,
  db = pool
) {
  const result = await db.query(
    `
      SELECT
        d.document_id,
        d.qualification_id,
        d.credential_id,
        d.document_type,
        d.original_filename,
        d.mime_type,
        d.file_size_bytes,
        d.scan_status,
        d.created_at
      FROM public.booking_expert_credential_documents d
      JOIN public.booking_expert_profile_revisions r
        ON r.revision_id = d.revision_id
      JOIN public.booking_expert_profiles p
        ON p.profile_id = r.profile_id
      WHERE d.revision_id = $1
        AND p.expert_id = $2
      ORDER BY d.created_at DESC
    `,
    [revisionId, expertId]
  );

  return result.rows;
}

// =====================================================
// APPLICATION REVISION AUTHORIZATION
// =====================================================

export async function lockOwnedApplicationDraft(
  { applicationId, revisionId, userId },
  db
) {
  const result = await db.query(
    `
      SELECT
        a.application_id,
        a.user_id,
        a.status,
        r.revision_id,
        r.submitted_at
      FROM public.booking_expert_applications a
      JOIN public.booking_expert_application_revisions r
        ON r.application_id = a.application_id
      WHERE a.application_id = $1
        AND r.revision_id = $2
        AND a.user_id = $3
        AND a.status IN (
          'draft',
          'information_requested'
        )
        AND r.submitted_at IS NULL
      FOR UPDATE OF a, r
    `,
    [applicationId, revisionId, userId]
  );

  return result.rows[0] ?? null;
}

// =====================================================
// PROFILE REVISION AUTHORIZATION
// =====================================================

export async function lockOwnedProfileDraft(
  { profileId, revisionId, expertId },
  db
) {
  const result = await db.query(
    `
      SELECT
        p.profile_id,
        p.expert_id,
        p.publication_status,
        r.revision_id,
        r.submitted_at
      FROM public.booking_expert_profiles p
      JOIN public.booking_expert_profile_revisions r
        ON r.profile_id = p.profile_id
      JOIN public.booking_experts e
        ON e.expert_id = p.expert_id
      JOIN public.users u
        ON u.user_id = e.user_id
      WHERE p.profile_id = $1
        AND r.revision_id = $2
        AND p.expert_id = $3
        AND r.submitted_at IS NULL
        AND p.publication_status IN (
          'unpublished',
          'published'
        )
        AND e.onboarding_status = 'active'
        AND u.account_status = 'active'
        AND u.email_verified = TRUE
        AND e.verified_email_version =
            u.email_identity_version
      FOR UPDATE OF p, r
    `,
    [profileId, revisionId, expertId]
  );

  return result.rows[0] ?? null;
}

// =====================================================
// APPLICATION DOCUMENT REMOVAL
// =====================================================

export async function removeOwnedApplicationDocument(
  { documentId, userId },
  db
) {
  const result = await db.query(
    `
      DELETE FROM
        public.booking_expert_application_documents d
      USING
        public.booking_expert_application_revisions r,
        public.booking_expert_applications a
      WHERE d.document_id = $1
        AND a.user_id = $2
        AND d.revision_id = r.revision_id
        AND r.application_id = a.application_id
        AND r.submitted_at IS NULL
        AND a.status IN (
          'draft',
          'information_requested'
        )
      RETURNING
        d.document_id,
        d.storage_asset_id,
        d.storage_public_id,
        d.storage_resource_type
    `,
    [documentId, userId]
  );

  return result.rows[0] ?? null;
}

// =====================================================
// PROFILE DOCUMENT REMOVAL
// =====================================================

export async function removeOwnedProfileDocument(
  { documentId, expertId },
  db
) {
  const result = await db.query(
    `
      DELETE FROM
        public.booking_expert_credential_documents d
      USING
        public.booking_expert_profile_revisions r,
        public.booking_expert_profiles p
      WHERE d.document_id = $1
        AND p.expert_id = $2
        AND d.revision_id = r.revision_id
        AND r.profile_id = p.profile_id
        AND r.submitted_at IS NULL
        AND p.publication_status IN (
          'unpublished',
          'published'
        )
      RETURNING
        d.document_id,
        d.storage_asset_id,
        d.storage_public_id,
        d.storage_resource_type
    `,
    [documentId, expertId]
  );

  return result.rows[0] ?? null;
}

// =====================================================
// SHARED STORAGE REFERENCE CHECK
// =====================================================

export async function countDocumentAssetReferences(
  storageAssetId,
  db
) {
  const result = await db.query(
    `
      SELECT (
        (
          SELECT COUNT(*)
          FROM public.booking_expert_application_documents
          WHERE storage_asset_id = $1
        )
        +
        (
          SELECT COUNT(*)
          FROM public.booking_expert_credential_documents
          WHERE storage_asset_id = $1
        )
      )::INTEGER AS reference_count
    `,
    [storageAssetId]
  );

  return result.rows[0].reference_count;
}