import multer from "multer";
import AppError from "../../utils/AppError.js";

import {
  MAX_EXPERT_DOCUMENT_SIZE,
  ALLOWED_EXPERT_DOCUMENT_TYPES,
  validateExpertDocument
} from "../../utils/booking/expertDocumentValidation.js";

const upload = multer({
  storage: multer.memoryStorage(),

  limits: {
    fileSize: MAX_EXPERT_DOCUMENT_SIZE,
    files: 1,
    fields: 5,
    fieldSize: 4096,
    parts: 6
  },

  fileFilter(req, file, callback) {
    if (
      !Object.hasOwn(
        ALLOWED_EXPERT_DOCUMENT_TYPES,
        file.mimetype
      )
    ) {
      return callback(
        new AppError(
          "Only PDF, JPEG and PNG documents are allowed",
          400
        )
      );
    }

    callback(null, true);
  }
}).single("document");

export function expertDocumentUpload(req, res, next) {
  upload(req, res, (error) => {
    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") {
        return next(
          new AppError("Document exceeds the 10 MB limit", 413)
        );
      }

      return next(
        new AppError("Invalid document upload request", 400)
      );
    }

    if (error) {
      return next(error);
    }

    try {
      req.expertDocumentMetadata = validateExpertDocument(
        req.file
      );

      return next();
    } catch (validationError) {
      return next(validationError);
    }
  });
}

export default expertDocumentUpload;