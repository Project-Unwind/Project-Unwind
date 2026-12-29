import { createHash } from "node:crypto";

import AppError from "../../utils/AppError.js";

import {
    BOOKING_PAYMENT_CONFIG
} from "../../config/booking/payment.config.js";


export function validatePaymentProof(file) {

    const config = BOOKING_PAYMENT_CONFIG.proof;

    if (!file || !Buffer.isBuffer(file.buffer)) {
        throw new AppError(
            "Payment screenshot is required",
            400
        );
    }

    const buffer = file.buffer;

    if (
        buffer.length === 0 ||
        buffer.length > config.maxSizeBytes
    ) {
        throw new AppError(
            "Payment screenshot must not exceed 5 MB",
            400
        );
    }

    const isPng =
        buffer.length >= 8 &&
        buffer.subarray(0, 8).equals(
            Buffer.from([
                0x89, 0x50, 0x4E, 0x47,
                0x0D, 0x0A, 0x1A, 0x0A
            ])
        );

    const isJpeg =
        buffer.length >= 5 &&
        buffer[0] === 0xFF &&
        buffer[1] === 0xD8 &&
        buffer[2] === 0xFF &&
        buffer[buffer.length - 2] === 0xFF &&
        buffer[buffer.length - 1] === 0xD9;

    const validPng =
        isPng && file.mimetype === "image/png";

    const validJpeg =
        isJpeg && file.mimetype === "image/jpeg";

    if (!validPng && !validJpeg) {
        throw new AppError(
            "Only valid JPEG and PNG screenshots are allowed",
            400
        );
    }

    return {

        format: validPng ? "png" : "jpg",

        sizeBytes: buffer.length,

        sha256: createHash("sha256")
            .update(buffer)
            .digest("hex")

    };

}