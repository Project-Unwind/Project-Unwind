import {
  sanitizeDocumentFilename
} from "./expertDocumentValidation.js";

export function sendExpertDocument(res, document) {
  const filename = sanitizeDocumentFilename(
    document.filename
  );

  res.set({
    "Content-Type": document.mimeType,

    "Content-Length": String(document.size),

    "Content-Disposition":
      `attachment; filename="${filename}"`,

    "Cache-Control":
      "private, no-store, no-cache, max-age=0",

    "Pragma": "no-cache",

    "Expires": "0",

    "X-Content-Type-Options": "nosniff",

    "X-Frame-Options": "DENY",

    "Content-Security-Policy":
      "default-src 'none'; sandbox; frame-ancestors 'none'",

    "Referrer-Policy": "no-referrer",

    "Cross-Origin-Resource-Policy": "same-origin"
  });

  return res.status(200).send(document.buffer);
}