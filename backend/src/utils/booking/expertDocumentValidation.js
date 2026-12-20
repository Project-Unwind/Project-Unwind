import { createHash } from "node:crypto";
import AppError from "../AppError.js";

export const MAX_EXPERT_DOCUMENT_SIZE = 10 * 1024 * 1024;

export const ALLOWED_EXPERT_DOCUMENT_TYPES = Object.freeze({
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png"
});

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47,
  0x0d, 0x0a, 0x1a, 0x0a
]);

export function detectDocumentMimeType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
    return null;
  }

  if (buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
    return "application/pdf";
  }

  if (
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return "image/jpeg";
  }

  if (buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return "image/png";
  }

  return null;
}

export function sanitizeDocumentFilename(filename) {
  const sanitized = String(filename || "document")
    .normalize("NFKC")
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^a-zA-Z0-9._ -]/g, "_")
    .trim()
    .slice(0, 200);

  return sanitized || "document";
}

export function validateExpertDocument(file) {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    throw new AppError("A document is required", 400);
  }

  const size = file.buffer.length;

  if (size === 0 || size > MAX_EXPERT_DOCUMENT_SIZE) {
    throw new AppError(
      "Document must be between 1 byte and 10 MB",
      400
    );
  }

  const detectedMimeType = detectDocumentMimeType(file.buffer);

  if (
    !detectedMimeType ||
    detectedMimeType !== file.mimetype ||
    !Object.hasOwn(
      ALLOWED_EXPERT_DOCUMENT_TYPES,
      detectedMimeType
    )
  ) {
    throw new AppError(
      "Invalid document format. Use PDF, JPEG or PNG",
      400
    );
  }

  return {
    originalFilename: sanitizeDocumentFilename(
      file.originalname
    ),
    mimeType: detectedMimeType,
    extension: ALLOWED_EXPERT_DOCUMENT_TYPES[detectedMimeType],
    fileSizeBytes: size,
    sha256Checksum: createHash("sha256")
      .update(file.buffer)
      .digest("hex")
  };
}