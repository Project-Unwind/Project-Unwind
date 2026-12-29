import pool from "../../config/database.js";

import AppError from "../../utils/AppError.js";

import {
    findClientReceipt
} from "../../models/booking/bookingReceipt.model.js";

import {
    generateBookingReceipt
} from "../../utils/booking/generateBookingReceipt.util.js";


export async function downloadClientReceipt(
    userId,
    reference
) {

    const receipt = await findClientReceipt(

        pool,

        userId,

        reference

    );

    if (!receipt) {

        throw new AppError(
            "Payment receipt not available",
            404
        );

    }

    if (
        !/^UW-RC-\d{4}-[A-F0-9]{16}$/.test(
            receipt.receipt_reference
        )
    ) {

        throw new AppError(
            "Invalid receipt reference",
            500
        );

    }

    const buffer = await generateBookingReceipt(
        receipt.receipt_snapshot
    );

    return {

        buffer,

        filename:
            `${receipt.receipt_reference}.pdf`,

        size: buffer.length

    };

}