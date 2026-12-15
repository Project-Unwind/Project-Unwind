import { randomUUID } from "node:crypto";

import cloudinary from "../../config/cloudinary.js";
import AppError from "../../utils/AppError.js";
import { createHash } from "node:crypto";
import {
  validateExpertDocument
} from "../../utils/booking/expertDocumentValidation.js";

const DOCUMENT_FOLDER = "unwind/booking/expert-documents";

const ALLOWED_CONTEXTS = new Set([
  "application",
  "profile"
]);

export async function uploadExpertDocument({
  file,
  context
}) {
  if (!ALLOWED_CONTEXTS.has(context)) {
    throw new AppError("Invalid document context", 400);
  }

  const metadata = validateExpertDocument(file);

  const resourceType =
    metadata.mimeType === "application/pdf"
      ? "raw"
      : "image";

  const documentKey = randomUUID();

  const publicId =
    resourceType === "raw"
      ? `${DOCUMENT_FOLDER}/${context}/${documentKey}.${metadata.extension}`
      : `${DOCUMENT_FOLDER}/${context}/${documentKey}`;

  const result = await new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        public_id: publicId,
        resource_type: resourceType,
        type: "authenticated",
        overwrite: false,
        use_filename: false,
        unique_filename: false
      },
      (error, uploadedAsset) => {
        if (error || !uploadedAsset) {
          return reject(
            new AppError(
              "Unable to securely store expert document",
              502
            )
          );
        }

        resolve(uploadedAsset);
      }
    );

    uploadStream.once("error", () => {
      reject(
        new AppError("Document storage failed", 502)
      );
    });

    uploadStream.end(file.buffer);
  });

  return {
    originalFilename: metadata.originalFilename,
    mimeType: metadata.mimeType,
    fileSizeBytes: metadata.fileSizeBytes,
    sha256Checksum: metadata.sha256Checksum,

    storageProvider: "cloudinary",
    storageAssetId: result.asset_id,
    storagePublicId: result.public_id,
    storageResourceType: resourceType,
    storageDeliveryType: "authenticated",

    scanStatus: "pending",
    scannedAt: null
  };
}

export async function deleteExpertDocumentAsset({
  publicId,
  resourceType
}) {
  if (
    typeof publicId !== "string" ||
    !publicId.startsWith(`${DOCUMENT_FOLDER}/`) ||
    !["image", "raw"].includes(resourceType)
  ) {
    throw new AppError("Invalid document asset", 400);
  }

  let result;

  try {
    result = await cloudinary.uploader.destroy(publicId, {
      resource_type: resourceType,
      type: "authenticated",
      invalidate: true
    });
  } catch {
    throw new AppError(
      "Unable to delete expert document",
      502
    );
  }

  if (!["ok", "not found"].includes(result.result)) {
    throw new AppError(
      "Document deletion could not be confirmed",
      502
    );
  }

  return {
    success: true,
    alreadyDeleted: result.result === "not found"
  };
}
const MAX_DOWNLOAD_SIZE = 10 * 1024 * 1024;

export async function retrieveExpertDocument(document) {
  if (!document) {
    throw new AppError("Document not found", 404);
  }

 if (
  document.scan_status !== "clean" ||
  !document.scanned_at
) {
  throw new AppError(
    "Document is unavailable until security checks are completed",
    409
  );
}

  if (
    document.storage_delivery_type !== "authenticated" ||
    !["image", "raw"].includes(
      document.storage_resource_type
    ) ||
    typeof document.storage_public_id !== "string" ||
    !document.storage_public_id.startsWith(
      `${DOCUMENT_FOLDER}/`
    )
  ) {
    throw new AppError(
      "Invalid document storage configuration",
      500
    );
  }

  const expectedSize = Number(document.file_size_bytes);

  if (
    !Number.isSafeInteger(expectedSize) ||
    expectedSize < 1 ||
    expectedSize > MAX_DOWNLOAD_SIZE
  ) {
    throw new AppError("Invalid document size", 500);
  }

  const formatMap = {
    "application/pdf": "pdf",
    "image/jpeg": "jpg",
    "image/png": "png"
  };

  const format = formatMap[document.mime_type];

  if (!format) {
    throw new AppError("Unsupported document format", 500);
  }

  const downloadUrl = cloudinary.utils.private_download_url(
    document.storage_public_id,
    document.storage_resource_type === "raw"
      ? ""
      : format,
    {
      resource_type: document.storage_resource_type,
      type: "authenticated",
      expires_at: Math.floor(Date.now() / 1000) + 60
    }
  );

  let response;

  try {
    response = await fetch(downloadUrl, {
      redirect: "error",
      signal: AbortSignal.timeout(15000)
    });
  } catch {
    throw new AppError(
      "Unable to retrieve document",
      502
    );
  }

  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});

    throw new AppError(
      "Document storage is unavailable",
      502
    );
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalSize = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      totalSize += value.byteLength;

      if (
        totalSize > MAX_DOWNLOAD_SIZE ||
        totalSize > expectedSize
      ) {
        throw new AppError(
          "Document integrity verification failed",
          502
        );
      }

      chunks.push(Buffer.from(value));
    }
  } catch {
    throw new AppError(
      "Document retrieval failed",
      502
    );
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }

  const buffer = Buffer.concat(chunks);

  const checksum = createHash("sha256")
    .update(buffer)
    .digest("hex");

  if (
    buffer.length !== expectedSize ||
    checksum !== document.sha256_checksum
  ) {
    throw new AppError(
      "Document integrity verification failed",
      502
    );
  }

  return {
    buffer,
    mimeType: document.mime_type,
    filename: document.original_filename,
    size: buffer.length
  };
}