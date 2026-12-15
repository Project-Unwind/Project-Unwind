import { createHash } from "node:crypto";


function canonicalize(value) {
    if (value instanceof Date) {
        return value.toISOString();
    }

    if (Array.isArray(value)) {
        return value.map(canonicalize);
    }

    if (value !== null && typeof value === "object") {
        return Object.fromEntries(
            Object.keys(value)
                .sort()
                .map(key => [
                    key,
                    canonicalize(value[key])
                ])
        );
    }

    return value;
}


export function generateApplicationRevisionHash({
    revision,
    qualifications,
    documents
}) {
    if (
        !revision?.revision_id ||
        !revision?.submitted_at ||
        !Array.isArray(qualifications) ||
        !Array.isArray(documents)
    ) {
        throw new TypeError(
            "A submitted revision and its evidence are required"
        );
    }

    const sortedQualifications = [...qualifications]
        .sort((a, b) =>
            a.qualification_id.localeCompare(
                b.qualification_id
            )
        );

    const sortedDocuments = [...documents]
        .sort((a, b) =>
            a.document_id.localeCompare(
                b.document_id
            )
        )
        .map(document => ({
            document_id: document.document_id,

            qualification_id:
                document.qualification_id ?? null,

            document_type: document.document_type,

            original_filename:
                document.original_filename,

            mime_type: document.mime_type,

            file_size_bytes:
                String(document.file_size_bytes),

            sha256_checksum:
                document.sha256_checksum,

            scan_status:
                document.scan_status
        }));

    const payload = canonicalize({
        version: 1,
        revision,
        qualifications: sortedQualifications,
        documents: sortedDocuments
    });

    return createHash("sha256")
        .update(JSON.stringify(payload), "utf8")
        .digest("hex");
}