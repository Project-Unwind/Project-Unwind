import {
    randomUUID,
    createHash
} from "node:crypto";

import AppError from "../../utils/AppError.js";

import cloudinary from "../../config/cloudinary.js";

import {
    BOOKING_PAYMENT_CONFIG
} from "../../config/booking/payment.config.js";


const config = BOOKING_PAYMENT_CONFIG.proof;


export async function uploadPaymentProof(buffer, metadata) {

    const publicId =
        `${config.storageFolder}/${randomUUID()}`;

    const result = await new Promise((resolve, reject) => {

        const stream = cloudinary.uploader.upload_stream({

            public_id: publicId,

            resource_type: "image",

            type: "authenticated",

            allowed_formats: config.allowedFormats,

            overwrite: false,

            use_filename: false

        }, (error, result) => {

            if (error) {
                return reject(error);
            }

            resolve(result);

        });

        stream.end(buffer);

    });

    if (
        !result?.asset_id ||
        result.public_id !== publicId ||
        result.type !== "authenticated" ||
        result.format !== metadata.format ||
        result.bytes !== metadata.sizeBytes
    ) {

        await deletePaymentProof(publicId)
            .catch(() => {});

        throw new Error(
            "Payment proof storage verification failed"
        );

    }

    return {

        publicId: result.public_id,

        assetId: result.asset_id,

        format: metadata.format,

        sizeBytes: metadata.sizeBytes,

        sha256: metadata.sha256

    };

}


export async function deletePaymentProof(publicId) {

    if (
        typeof publicId !== "string" ||
        !publicId.startsWith(`${config.storageFolder}/`)
    ) {
        throw new Error("Invalid payment proof identifier");
    }

    return cloudinary.uploader.destroy(publicId, {

        resource_type: "image",

        type: "authenticated",

        invalidate: true

    });

}

export async function retrievePaymentProof(payment) {

    if (!payment?.proof_public_id) {

        throw new AppError(
            "Payment proof not found",
            404
        );

    }

    const publicId = payment.proof_public_id;

    const expectedSize = Number(
        payment.proof_size_bytes
    );

    const format = payment.proof_format;

    if (
        !publicId.startsWith(
            `${config.storageFolder}/`
        ) ||

        !config.allowedFormats.includes(format) ||

        !Number.isSafeInteger(expectedSize) ||

        expectedSize < 1 ||

        expectedSize > config.maxSizeBytes ||

        !/^[a-f0-9]{64}$/.test(
            payment.proof_sha256 ?? ""
        )
    ) {

        throw new AppError(
            "Invalid payment proof configuration",
            500
        );

    }

    const downloadUrl =
        cloudinary.utils.private_download_url(

            publicId,

            format,

            {
                resource_type: "image",

                type: "authenticated",

                expires_at:
                    Math.floor(Date.now() / 1000) + 60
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
            "Unable to retrieve payment proof",
            502
        );

    }

    if (!response.ok || !response.body) {

        await response.body?.cancel()
            .catch(() => {});

        throw new AppError(
            "Payment proof storage unavailable",
            502
        );

    }

    const reader = response.body.getReader();

    const chunks = [];

    let totalSize = 0;

    try {

        while (true) {

            const { done, value } =
                await reader.read();

            if (done) break;

            totalSize += value.byteLength;

            if (
                totalSize > config.maxSizeBytes ||

                totalSize > expectedSize
            ) {

                throw new AppError(
                    "Payment proof size mismatch",
                    502
                );

            }

            chunks.push(Buffer.from(value));

        }

    } catch {

        throw new AppError(
            "Payment proof retrieval failed",
            502
        );

    } finally {

        await reader.cancel()
            .catch(() => {});

        reader.releaseLock();

    }

    const buffer = Buffer.concat(chunks);

    const checksum = createHash("sha256")
        .update(buffer)
        .digest("hex");

    if (
        buffer.length !== expectedSize ||

        checksum !== payment.proof_sha256
    ) {

        throw new AppError(
            "Payment proof integrity verification failed",
            502
        );

    }

    return {

        buffer,

        mimeType:
            format === "png"
                ? "image/png"
                : "image/jpeg",

        filename: `payment-proof.${format}`,

        size: buffer.length

    };

}