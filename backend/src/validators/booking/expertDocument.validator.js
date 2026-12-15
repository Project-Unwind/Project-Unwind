import { z } from "zod";

import {
  secureInputSchema
} from "../../utils/booking/secureInput.js";

const uuidSchema = z.uuid();

export const expertDocumentTypeSchema = z.enum([
  "identity_proof",
  "degree_certificate",
  "diploma_certificate",
  "professional_license",
  "registration_certificate",
  "experience_certificate",
  "training_certificate",
  "other"
]);

export const applicationDocumentUploadSchema =
  secureInputSchema(
    z.strictObject({
      documentType: expertDocumentTypeSchema,
      qualificationId: uuidSchema.optional()
    })
  );

export const profileDocumentUploadSchema =
  secureInputSchema(
    z.strictObject({
      documentType: expertDocumentTypeSchema,
      qualificationId: uuidSchema.optional(),
      credentialId: uuidSchema.optional()
    }).refine(
      (data) =>
        Number(Boolean(data.qualificationId)) +
        Number(Boolean(data.credentialId)) === 1,
      {
        message:
          "Document must belong to exactly one qualification or credential"
      }
    )
  );

export const applicationRevisionParamsSchema =
  secureInputSchema(
    z.strictObject({
      applicationId: uuidSchema,
      revisionId: uuidSchema
    })
  );

export const profileRevisionParamsSchema =
  secureInputSchema(
    z.strictObject({
      profileId: uuidSchema,
      revisionId: uuidSchema
    })
  );

export const expertDocumentParamsSchema =
  secureInputSchema(
    z.strictObject({
      documentId: uuidSchema
    })
  );