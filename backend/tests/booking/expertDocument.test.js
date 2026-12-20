import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import {
  validateExpertDocument,
  detectDocumentMimeType,
  sanitizeDocumentFilename,
  MAX_EXPERT_DOCUMENT_SIZE
} from "../../src/utils/booking/expertDocumentValidation.js";

import {
  applicationDocumentUploadSchema,
  profileDocumentUploadSchema,
  expertDocumentParamsSchema
} from "../../src/validators/booking/expertDocument.validator.js";

const UUID = "550e8400-e29b-41d4-a716-446655440000";

// Synthetic signatures for unit testing.
// These are not complete, valid documents.

const PDF = Buffer.from("%PDF-1.7\nTest document");

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47,
  0x0d, 0x0a, 0x1a, 0x0a
]);

const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0,
  0x00, 0x10, 0x4a, 0x46
]);

function makeFile(
  buffer = PDF,
  mimetype = "application/pdf",
  originalname = "certificate.pdf"
) {
  return {
    buffer,
    mimetype,
    originalname,
    size: buffer.length
  };
}

// =====================================================
// FILE SIGNATURE VALIDATION
// =====================================================

test("01 - Detect PDF signature", () => {
  assert.equal(
    detectDocumentMimeType(PDF),
    "application/pdf"
  );
});

test("02 - Detect PNG signature", () => {
  assert.equal(
    detectDocumentMimeType(PNG),
    "image/png"
  );
});

test("03 - Detect JPEG signature", () => {
  assert.equal(
    detectDocumentMimeType(JPEG),
    "image/jpeg"
  );
});

test("04 - Reject unknown file signature", () => {
  assert.equal(
    detectDocumentMimeType(
      Buffer.from("Unknown document")
    ),
    null
  );
});

test("05 - Reject missing document", () => {
  assert.throws(
    () => validateExpertDocument(null)
  );
});

test("06 - Reject empty document", () => {
  assert.throws(() =>
    validateExpertDocument(
      makeFile(Buffer.alloc(0))
    )
  );
});

test("07 - Reject oversized document", () => {
  assert.throws(() =>
    validateExpertDocument(
      makeFile(
        Buffer.alloc(MAX_EXPERT_DOCUMENT_SIZE + 1)
      )
    )
  );
});

test("08 - Reject MIME type spoofing", () => {
  assert.throws(() =>
    validateExpertDocument(
      makeFile(PDF, "image/png")
    )
  );
});

test("09 - Reject HTML disguised as PDF", () => {
  assert.throws(() =>
    validateExpertDocument(
      makeFile(
        Buffer.from("<script>alert(1)</script>")
      )
    )
  );
});

test("10 - Reject SVG uploads", () => {
  assert.throws(() =>
    validateExpertDocument(
      makeFile(
        Buffer.from("<svg onload='alert(1)'/>"),
        "image/svg+xml"
      )
    )
  );
});

// =====================================================
// DOCUMENT METADATA AND INTEGRITY
// =====================================================

test("11 - Generate correct SHA-256 checksum", () => {
  const metadata = validateExpertDocument(makeFile());

  const expected = createHash("sha256")
    .update(PDF)
    .digest("hex");

  assert.equal(metadata.sha256Checksum, expected);
});

test("12 - Derive size from actual buffer", () => {
  const file = makeFile();
  file.size = 999999;

  const metadata = validateExpertDocument(file);

  assert.equal(metadata.fileSizeBytes, PDF.length);
});

test("13 - Generate correct file extension", () => {
  const metadata = validateExpertDocument(makeFile());

  assert.equal(metadata.extension, "pdf");
});

// =====================================================
// FILENAME SANITIZATION
// =====================================================

test("14 - Remove Unix path traversal", () => {
  assert.equal(
    sanitizeDocumentFilename("../../certificate.pdf"),
    "certificate.pdf"
  );
});

test("15 - Remove Windows path traversal", () => {
  assert.equal(
    sanitizeDocumentFilename(
      "..\\..\\certificate.pdf"
    ),
    "certificate.pdf"
  );
});

test("16 - Sanitize HTML characters in filename", () => {
  const result = sanitizeDocumentFilename(
    "<img onerror=alert(1)>.pdf"
  );

  assert.match(result, /^[a-zA-Z0-9._ -]+$/);
});

test("17 - Remove header injection characters", () => {
  const result = sanitizeDocumentFilename(
    "certificate\r\nInjected-Header.pdf"
  );

  assert.doesNotMatch(result, /[\r\n]/);
});

test("18 - Restrict filename length", () => {
  const result = sanitizeDocumentFilename(
    "a".repeat(1000)
  );

  assert.ok(result.length <= 200);
});

test("19 - Handle missing filename", () => {
  assert.equal(
    sanitizeDocumentFilename(null),
    "document"
  );
});

// =====================================================
// STRICT APPLICATION INPUT VALIDATION
// =====================================================

test("20 - Accept valid application document input", () => {
  const result =
    applicationDocumentUploadSchema.safeParse({
      documentType: "degree_certificate",
      qualificationId: UUID
    });

  assert.equal(result.success, true);
});

test("21 - Reject invalid document type", () => {
  const result =
    applicationDocumentUploadSchema.safeParse({
      documentType: "executable"
    });

  assert.equal(result.success, false);
});

test("22 - Reject client-controlled scan status", () => {
  const result =
    applicationDocumentUploadSchema.safeParse({
      documentType: "degree_certificate",
      scanStatus: "clean"
    });

  assert.equal(result.success, false);
});

test("23 - Reject client-controlled storage identifier", () => {
  const result =
    applicationDocumentUploadSchema.safeParse({
      documentType: "degree_certificate",
      storagePublicId: "unauthorized-asset"
    });

  assert.equal(result.success, false);
});

test("24 - Reject client-controlled ownership", () => {
  const result =
    applicationDocumentUploadSchema.safeParse({
      documentType: "degree_certificate",
      userId: UUID
    });

  assert.equal(result.success, false);
});

test("25 - Reject unexpected prototype property", () => {
  const input = JSON.parse(
    '{"documentType":"degree_certificate","__proto__":{"admin":true}}'
  );

  const result =
    applicationDocumentUploadSchema.safeParse(input);

  assert.equal(result.success, false);
});

// =====================================================
// MALICIOUS IDENTIFIER VALIDATION
// =====================================================

test("26 - Accept valid document UUID", () => {
  assert.equal(
    expertDocumentParamsSchema.safeParse({
      documentId: UUID
    }).success,
    true
  );
});

test("27 - Reject SQL injection identifier", () => {
  assert.equal(
    expertDocumentParamsSchema.safeParse({
      documentId: "' OR '1'='1"
    }).success,
    false
  );
});

test("28 - Reject time-based SQL injection identifier", () => {
  assert.equal(
    expertDocumentParamsSchema.safeParse({
      documentId: "1; SELECT pg_sleep(5);--"
    }).success,
    false
  );
});

test("29 - Reject XSS identifier", () => {
  assert.equal(
    expertDocumentParamsSchema.safeParse({
      documentId: "<script>alert(1)</script>"
    }).success,
    false
  );
});

// =====================================================
// PROFILE DOCUMENT VALIDATION
// =====================================================

test("30 - Accept qualification document", () => {
  assert.equal(
    profileDocumentUploadSchema.safeParse({
      documentType: "degree_certificate",
      qualificationId: UUID
    }).success,
    true
  );
});

test("31 - Accept professional credential document", () => {
  assert.equal(
    profileDocumentUploadSchema.safeParse({
      documentType: "professional_license",
      credentialId: UUID
    }).success,
    true
  );
});

test("32 - Reject document without evidence association", () => {
  assert.equal(
    profileDocumentUploadSchema.safeParse({
      documentType: "degree_certificate"
    }).success,
    false
  );
});

test("33 - Reject multiple evidence associations", () => {
  assert.equal(
    profileDocumentUploadSchema.safeParse({
      documentType: "degree_certificate",
      qualificationId: UUID,
      credentialId: UUID
    }).success,
    false
  );
});

import {
  containsUnsafeKeys
} from "../../src/utils/booking/secureInput.js";

test("34 - Reject constructor property", () => {
  const input = JSON.parse(
    '{"documentType":"degree_certificate","constructor":{"prototype":{"admin":true}}}'
  );

  assert.equal(
    applicationDocumentUploadSchema.safeParse(input).success,
    false
  );
});

test("35 - Reject prototype property", () => {
  const input = JSON.parse(
    '{"documentType":"degree_certificate","prototype":{"admin":true}}'
  );

  assert.equal(
    applicationDocumentUploadSchema.safeParse(input).success,
    false
  );
});

test("36 - Detect nested prohibited properties", () => {
  const input = JSON.parse(
    '{"details":{"nested":{"__proto__":{"admin":true}}}}'
  );

  assert.equal(containsUnsafeKeys(input), true);
});

test("37 - Detect prohibited properties inside arrays", () => {
  const input = JSON.parse(
    '{"qualifications":[{"constructor":{"prototype":{}}}]}'
  );

  assert.equal(containsUnsafeKeys(input), true);
});

test("38 - Accept legitimate nested input", () => {
  const input = {
    qualifications: [
      {
        name: "Master of Psychology",
        institution: "Example University"
      }
    ]
  };

  assert.equal(containsUnsafeKeys(input), false);
});