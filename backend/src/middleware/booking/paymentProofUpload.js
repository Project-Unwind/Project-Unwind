import multer from "multer";

import AppError from "../../utils/AppError.js";

import {
    BOOKING_PAYMENT_CONFIG
} from "../../config/booking/payment.config.js";

import {
    validatePaymentProof
} from "../../utils/booking/paymentProofValidation.js";


const config = BOOKING_PAYMENT_CONFIG.proof;


const upload = multer({

    storage: multer.memoryStorage(),

    limits: {

        fileSize: config.maxSizeBytes,

        files: 1,

        fields: 2,

        fieldSize: 256,

        parts: 4

    },

    fileFilter(req, file, callback) {

        if (!config.allowedMimeTypes.includes(file.mimetype)) {

            return callback(
                new AppError(
                    "Only JPEG and PNG screenshots are allowed",
                    400
                )
            );

        }

        callback(null, true);

    }

}).single("paymentProof");


export function paymentProofUpload(req, res, next) {

    upload(req, res, error => {

        if (error instanceof multer.MulterError) {

            if (error.code === "LIMIT_FILE_SIZE") {

                return next(
                    new AppError(
                        "Payment screenshot exceeds 5 MB",
                        413
                    )
                );

            }

            return next(
                new AppError(
                    "Invalid payment screenshot upload",
                    400
                )
            );

        }

        if (error) {
            return next(error);
        }

        try {

            req.paymentProofMetadata =
                validatePaymentProof(req.file);

            return next();

        } catch (validationError) {

            return next(validationError);

        }

    });

}


export default paymentProofUpload;